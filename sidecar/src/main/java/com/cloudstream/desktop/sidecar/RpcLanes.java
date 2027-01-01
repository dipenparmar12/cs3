package com.cloudstream.desktop.sidecar;

import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;

/**
 * Which workers run an RPC, so a source lookup never queues behind background
 * work.
 *
 * <p>Every call used to share one bounded pool, in arrival order. A search
 * fan-out (eight providers at a time, each a scrape of up to a minute), a home
 * screen's catalogue rows or an extension update's translation could hold every
 * worker, and the {@code loadLinks} a Play press or an open detail page was
 * waiting on queued behind them. Its deadline runs from submission, here and in
 * the supervisor, so it could time out without ever starting, and the wait was
 * charged to the provider as latency.
 *
 * <p>So there are lanes: one for what a person is waiting on to watch something,
 * and for the cheap control calls (a health check must not wait behind a
 * scrape); one each for loading and translating extensions; one for everything
 * else. A search is background
 * work unless the host marks it {@code urgent}: the open title's own search has
 * workers of its own, so it waits for neither the search screen's nor its own
 * links. Each call reports how long it queued, so the host can see contention
 * instead of inferring it.
 */
final class RpcLanes {

    enum Lane { SOURCES, URGENT, BACKGROUND, LOADS, UPKEEP }

    /**
     * What the viewer is waiting on right now to watch something, plus cheap
     * control calls (a health check must not wait behind a scrape).
     *
     * {@code load} is routed by {@code urgent}: on-demand provider activation
     * for a foreground search, detail page or Play press runs on {@code SOURCES}.
     * Background cold-loads, warm-ups and updates have workers of their own
     * ({@code LOADS}): one that waits on a site inside its load() held a worker
     * the home screen's rows were waiting for, and the other way round.
     * {@code inspect} translates, which is processor work nobody is waiting for:
     * half the processors, at the lowest priority.
     */
    private static final Set<String> SOURCE_METHODS = Set.of(
            "providerLoad", "providerLoadLinks",
            "ping", "status", "hostCapabilities", "providers");

    static Lane laneFor(String method, boolean urgent) {
        if (SOURCE_METHODS.contains(method)) return Lane.SOURCES;
        if ("load".equals(method)) return urgent ? Lane.SOURCES : Lane.LOADS;
        if ("inspect".equals(method)) return Lane.UPKEEP;
        return urgent ? Lane.URGENT : Lane.BACKGROUND;
    }

    /** A call handed to a lane, and how long it waited for a worker. */
    static final class Submitted<T> {
        final Future<T> future;
        private final long submittedAt = System.nanoTime();
        private volatile long startedAt = -1;

        private Submitted(ExecutorService pool, Callable<T> work) {
            this.future = pool.submit(() -> {
                startedAt = System.nanoTime();
                return work.call();
            });
        }

        /** Until it starts, the whole time so far: a call that timed out queued. */
        long queuedMs() {
            long started = startedAt;
            long end = started < 0 ? System.nanoTime() : started;
            return (end - submittedAt) / 1_000_000;
        }
    }

    /**
     * As many as asked, and the host asks for a few per title. These calls wait
     * on sites and use next to no processor. With a worker per processor, four
     * slow sites on a four-core computer held up every other source of the
     * title being played (2027-01-01).
     */
    private final ExecutorService sources;
    /** As many as asked: the host sends one title's searches a few at a time. */
    private final ExecutorService urgent;
    private final ExecutorService background;
    /** The host loads one at a time, so this is about never queueing behind another lane. */
    private final ExecutorService loads;
    private final ExecutorService upkeep;

    RpcLanes(int processors, ThreadFactory sourcesThreads, ThreadFactory backgroundThreads, ThreadFactory upkeepThreads) {
        this.sources = Executors.newCachedThreadPool(sourcesThreads);
        this.urgent = Executors.newCachedThreadPool(sourcesThreads);
        this.background = Executors.newFixedThreadPool(processors, backgroundThreads);
        this.loads = Executors.newCachedThreadPool(backgroundThreads);
        this.upkeep = Executors.newFixedThreadPool(Math.max(1, processors / 2), upkeepThreads);
    }

    <T> Submitted<T> submit(String method, boolean asUrgent, Callable<T> work) {
        ExecutorService pool = switch (laneFor(method, asUrgent)) {
            case SOURCES -> sources;
            case URGENT -> urgent;
            case BACKGROUND -> background;
            case LOADS -> loads;
            case UPKEEP -> upkeep;
        };
        return new Submitted<>(pool, work);
    }

    void shutdownNow() {
        sources.shutdownNow();
        urgent.shutdownNow();
        background.shutdownNow();
        loads.shutdownNow();
        upkeep.shutdownNow();
    }
}
