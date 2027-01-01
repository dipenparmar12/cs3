package com.cloudstream.desktop.sidecar;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;

/**
 * The JVM sidecar's entry point: a line-delimited JSON-RPC server over stdio.
 *
 * <p>Framing is one JSON object per line on stdout. Everything else the process
 * writes — plugin logs, JVM warnings, stack traces — goes to stderr, because a
 * single stray {@code println} from plugin code would otherwise desynchronise
 * the channel.
 *
 * <p>Every call runs on a bounded worker lane with a hard timeout (PLG-S-5). A
 * plugin that hangs fails its own call and leaves the rest of the sidecar
 * usable; a plugin that kills the JVM takes down only this process, and the
 * supervisor in the Electron main process restarts it (DROP-26, AC-D4).
 */
public final class Main {

    private static final long DEFAULT_TIMEOUT_MS = 60_000;

    private final PluginHost host;

    /**
     * Runs plugin code. Bounded, because plugin calls are the expensive ones, and
     * split in two so a source lookup never waits behind a scrape. See RpcLanes.
     */
    private final RpcLanes lanes = new RpcLanes(
            Math.max(2, Runtime.getRuntime().availableProcessors()),
            daemonFactory("cs3-rpc-sources"),
            daemonFactory("cs3-rpc-background"),
            r -> {
                Thread t = daemonFactory("cs3-rpc-upkeep").newThread(r);
                t.setPriority(Thread.MIN_PRIORITY);
                return t;
            });

    /**
     * Waits on results and enforces per-call timeouts.
     *
     * Deliberately a separate, unbounded pool. If waiters shared the bounded
     * worker pool, enough concurrent calls would fill it with threads blocked on
     * futures whose own work could never be scheduled — a deadlock that would
     * only appear under load.
     */
    private final ExecutorService waiters =
            Executors.newCachedThreadPool(daemonFactory("cs3-rpc-waiter"));

    /** Calls not answered yet, so one can be stopped when nobody waits for it any more. */
    private final Map<Object, Future<?>> running = new ConcurrentHashMap<>();

    private static ThreadFactory daemonFactory(String name) {
        return r -> {
            Thread t = new Thread(r, name);
            t.setDaemon(true);
            return t;
        };
    }

    /** stdout is the control channel and nothing else may write to it. */
    private final PrintStream out;

    /**
     * The same pipe, run backwards. Created here because it needs {@link #emitRaw},
     * and handed to the bridge so {@code WebViewResolver} can ask for a browser.
     */
    private final HostChannel hostChannel = new HostChannel(this::emitRaw);

    Main(PluginHost host, PrintStream out) {
        this.host = host;
        this.out = out;
        host.setHostChannel(hostChannel);
    }

    /**
     * Every RPC name `handle` answers.
     *
     * Read by the host at startup and compared against what it intends to call,
     * so a jar older than the build that ships with it is named at the
     * handshake instead of surfacing later as one unexplained failure per
     * feature.
     */
    private static final List<String> METHODS = List.of(
            "ping", "status", "cancel", "inspect", "load", "unload", "hostCapabilities",
            "providers", "providerSearch", "providerLoad", "providerLoadLinks",
            "providerMainPageSections", "providerMainPage", "clearTranslationCache");

    public static void main(String[] args) throws Exception {
        Map<String, String> opts = parseArgs(args);
        Path dataDir = Paths.get(opts.getOrDefault("data-dir",
                System.getProperty("java.io.tmpdir") + "/cs3-sidecar"));
        Path classpathDir = Paths.get(opts.getOrDefault("runtime-classpath",
                dataDir.resolve("runtime").toString()));

        PrintStream stdout = new PrintStream(new java.io.FileOutputStream(java.io.FileDescriptor.out),
                true, StandardCharsets.UTF_8);
        // Redirect anything that reaches System.out — including from plugin code
        // — to stderr, so only framed RPC replies can reach the real stdout.
        System.setOut(new PrintStream(new java.io.FileOutputStream(java.io.FileDescriptor.err),
                true, StandardCharsets.UTF_8));

        // A `jar:` URL opened with caching on parks its JarFile in a JVM-wide
        // cache that no class loader owns, so closing the plugin's loader does
        // not release it — and on Windows an open JarFile is a lock on the
        // archive that refuses the rename every extension update needs. Plugins
        // reach this through `getResource(...).openStream()`. Uncached, the file
        // is held exactly as long as the stream reading it.
        java.net.URLConnection.setDefaultUseCaches("jar", false);

        // The classpath is handed to the translator as well as the host: it is
        // what tells the Kotlin name repair which mangled names actually exist.
        DexTranslator translator = new DexTranslator(dataDir.resolve("translated"), classpathDir);
        PluginHost host = new PluginHost(translator, classpathDir);
        new Main(host, stdout).run();
        System.exit(0);
    }

    private void run() throws IOException {
        try (BufferedReader in = new BufferedReader(
                new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = in.readLine()) != null) {
                if (line.isBlank()) continue;
                handle(line);
            }
        }

        // stdin has closed, but replies for already-accepted calls may still be
        // in flight. Shutting the pool down immediately would drop them, so the
        // queue is drained first and only then abandoned.
        waiters.shutdown();
        try {
            if (!waiters.awaitTermination(DEFAULT_TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
                waiters.shutdownNow();
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            waiters.shutdownNow();
        }
        lanes.shutdownNow();
        // Anything still waiting on the host will never be answered now.
        hostChannel.shutdown(
                "The desktop app closed the connection while the request was in flight.");
    }

    void handle(String line) {
        Map<String, Object> req;
        try {
            req = Json.parseObject(line);
        } catch (RuntimeException e) {
            emit(Map.of("id", "", "ok", false, "error", "Malformed request: " + e.getMessage()));
            return;
        }

        // An answer to something *we* asked the host for. Completed inline, on
        // the reader thread, because the worker pool is bounded: once every
        // worker is blocked waiting for a browser, there is no worker left to
        // deliver the reply that would release one. See HostChannel.
        if (hostChannel.complete(req)) return;

        Object id = req.getOrDefault("id", "");
        String method = String.valueOf(req.getOrDefault("method", ""));
        @SuppressWarnings("unchecked")
        Map<String, Object> params = req.get("params") instanceof Map<?, ?> m
                ? (Map<String, Object>) m : Map.of();

        // Nobody waits for that call any more. It is interrupted, which also ends
        // its open web requests, and needs no answer.
        if (method.equals("cancel")) {
            Future<?> stopped = running.get(params.get("id"));
            if (stopped != null) stopped.cancel(true);
            return;
        }

        long timeout = params.get("timeoutMs") instanceof Number n
                ? n.longValue() : DEFAULT_TIMEOUT_MS;

        boolean urgent = Boolean.TRUE.equals(params.get("urgent"));
        RpcLanes.Submitted<Map<String, Object>> call = lanes.submit(method, urgent, () -> {
            HostChannel.CALL.set(String.valueOf(id));
            HostChannel.VISIT.set(params.get("visit") instanceof String visit ? visit : null);
            return dispatch(id, method, params);
        });
        Future<Map<String, Object>> future = call.future;
        running.put(id, future);
        waiters.execute(() -> {
            Map<String, Object> reply = new LinkedHashMap<>();
            reply.put("id", id);
            try {
                reply.put("ok", true);
                reply.put("result", future.get(timeout, TimeUnit.MILLISECONDS));
            } catch (TimeoutException e) {
                future.cancel(true);
                reply.put("ok", false);
                reply.put("errorKind", "TIMEOUT");
                reply.put("error", method + " exceeded " + timeout + " ms and was abandoned.");
            } catch (ExecutionException e) {
                Throwable cause = e.getCause() == null ? e : e.getCause();
                reply.put("ok", false);
                reply.put("errorKind", errorKind(cause));
                reply.put("error", describe(cause));
                // The stack is the only way to find out *which* plugin class was
                // loading when a linkage error hit. stdout carries RPC frames and
                // nothing else, so it goes to stderr, where the supervisor
                // surfaces it.
                cause.printStackTrace();
            } catch (CancellationException e) {
                reply.put("ok", false);
                reply.put("errorKind", "CANCELLED");
                reply.put("error", method + " was cancelled: nobody was waiting for it any more.");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                reply.put("ok", false);
                reply.put("errorKind", "INTERRUPTED");
                reply.put("error", "Call interrupted.");
            }
            running.remove(id);
            // How long it waited for a worker: the host subtracts it from the
            // provider's latency and logs it when it is long enough to matter.
            reply.put("queuedMs", call.queuedMs());
            emit(reply);
        });
    }

    /**
     * Renders a failure as something a human can act on.
     *
     * <p>Reflection wrappers are the problem this solves. {@code load} reaches a
     * plugin through {@code Method.invoke}, so anything it throws arrives inside
     * an {@link java.lang.reflect.InvocationTargetException} — whose own message
     * is <em>always</em> null. Reporting the outermost cause verbatim produced
     * exactly {@code "InvocationTargetException: null"}, which names the
     * reflection layer and says nothing about the failure. An entire repository
     * (Kraptor123/cs-kraptor, 65 plugins) failed that way and could not be
     * diagnosed from the message at all, while {@link #errorKind} — which does
     * walk the chain — had correctly classified it as a linkage failure the
     * whole time.
     *
     * <p>So: the first cause, working inwards, that actually says something. That
     * keeps a deliberate {@code RuntimeException("could not parse the page")}
     * as the headline while unwrapping the wrappers that have nothing to say.
     */
    static String describe(Throwable t) {
        for (Throwable c = t; c != null; c = c.getCause()) {
            String message = c.getMessage();
            if (message != null && !message.isBlank()) {
                return c.getClass().getSimpleName() + ": " + message;
            }
        }
        // Nothing in the chain carries a message; the innermost type is still
        // more informative than the wrapper that caught it.
        Throwable deepest = t;
        while (deepest.getCause() != null) deepest = deepest.getCause();
        return deepest.getClass().getSimpleName();
    }

    /**
     * Classifies a failure so the host can act on it rather than just display it.
     * An unimplemented Android API in particular is a compatibility finding that
     * demotes the plugin's tier (DROP-7, DROP-28), not a generic error.
     */
    static String errorKind(Throwable t) {
        for (Throwable c = t; c != null; c = c.getCause()) {
            String n = c.getClass().getName();
            /**
             * Named so the host can recognise it structurally. Matching on the
             * message would break the moment the sentence is reworded, and this
             * is the one failure the host can genuinely explain better than the
             * runtime can — it knows whether the extension is disabled,
             * uninstalled or blocked, and the runtime only knows it is absent.
             */
            if (c instanceof PluginHost.ProviderNotLoadedException) return "PROVIDER_NOT_LOADED";
            if (n.equals("android.content.UnsupportedAndroidApiException")) return "UNSUPPORTED_ANDROID_API";
            /**
             * The whole linkage family, not only the missing-class half.
             *
             * A missing class is one way a shim can be wrong and not the most
             * common one. The rest are a class that is <em>present and wrong</em>:
             * {@code SharedPreferences} declared as a class where Android's is an
             * interface ({@code IncompatibleClassChangeError}, 112 plugins),
             * {@code Context.getResources} returning {@code Object}
             * ({@code NoSuchMethodError}), {@code AccountManager.aniListApi}
             * typed as the wrapper. Every one of those is a defect here, and
             * every one was reported as {@code PLUGIN_ERROR} — which reads as
             * the extension having thrown, and sends the reader to blame a
             * scraper's author for a method we failed to provide.
             *
             * The host's own text classifier was fixed for exactly this and
             * files them as {@code runtime-unavailable}; the two must not
             * disagree about the same failure.
             *
             * <p>{@code ExceptionInInitializerError} is the one exclusion. It is
             * a {@code LinkageError} by inheritance and a plugin's own static
             * initializer throwing in fact, so claiming it here would stop the
             * walk one frame short of the cause that actually matters — and
             * report the plugin's own bug as ours.
             */
            if ((c instanceof LinkageError && !(c instanceof ExceptionInInitializerError))
                    || c instanceof ClassNotFoundException) {
                return "LINKAGE_FAILED";
            }
            if (c instanceof OutOfMemoryError) return "OUT_OF_MEMORY";
            if (c instanceof StackOverflowError) return "STACK_OVERFLOW";
        }
        return "PLUGIN_ERROR";
    }

    private Map<String, Object> dispatch(Object id, String method, Map<String, Object> params) throws Exception {
        return switch (method) {
            case "ping" -> Map.of(
                    "pong", true,
                    "javaVersion", System.getProperty("java.version"),
                    "pid", ProcessHandle.current().pid());

            case "status" -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("canExecute", host.canExecute());
                m.put("reason", host.classpathProblem());
                m.put("loadedPlugins", host.loadedPluginIds());
                m.put("sandboxGaps", new ArrayList<>(PluginClassLoader.SANDBOX_GAPS));
                m.put("hostChannel", hostChannel.describe());
                /*
                 * What this build can actually be asked to do.
                 *
                 * The generation stamp compares a number the *host* writes, so
                 * it cannot notice a host that is newer than the jar beside it
                 * — which is exactly what happens when the TypeScript is
                 * rebuilt and `mvn package` is not. The symptom was every OTT
                 * catalogue reporting `UnsupportedOperationException: Unknown
                 * method: providerMainPageSections`, naming the RPC layer and
                 * offering the reader nothing to do about it.
                 *
                 * Declared rather than derived by reflection: the dispatch is a
                 * switch over string literals and there is nothing to enumerate.
                 * Add a case above, add its name here.
                 */
                m.put("methods", METHODS);
                yield m;
            }

            // Translate and analyse without executing. Safe to run on install for
            // every plugin, and it is what produces the compatibility tier.
            case "inspect" -> host.install(
                    str(params, "pluginId"),
                    Paths.get(str(params, "path")));

            case "load" -> {
                PluginHost.Loaded l = host.load(
                        str(params, "pluginId"), Paths.get(str(params, "path")), Boolean.TRUE.equals(params.get("urgent")));
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("pluginId", l.pluginId());
                m.put("entryClass", l.entryClass());
                m.put("name", l.name());
                m.put("version", l.version());
                m.put("providers", l.providers());
                m.put("tier", l.linkage().tier());
                m.put("tierReason", l.linkage().tierReason());
                yield m;
            }

            case "unload" -> Map.of("unloaded", host.unload(str(params, "pluginId")));

            /*
             * The host declaring what it can do for us (PRD 36 step 7).
             *
             * Until this arrives every reverse call fails immediately with a
             * reason, which is the honest answer for a host that is not
             * listening — an older build, or one whose window has gone. Waiting
             * out a 60s browser timeout to discover the same thing would turn a
             * missing feature into a hung provider.
             */
            case "hostCapabilities" -> {
                boolean webview = Boolean.TRUE.equals(params.get("webview"));
                hostChannel.setAvailable(webview);
                yield Map.of("webview", webview);
            }

            /*
             * Provider execution (PRD 36 step 4).
             *
             * Replies carry the bridge's JSON verbatim under `json` rather than
             * being re-parsed into a Map here. The bridge already produced a
             * document shaped for the renderer, and round-tripping it through a
             * minimal Java parser would only add a place to lose fields.
             */
            case "providerSearch" -> {
                @SuppressWarnings("unchecked")
                List<String> names = params.get("providers") instanceof List<?> l
                        ? (List<String>) l : null;
                yield Map.of("byProvider", host.searchProviders(
                        names, str(params, "query"), timeoutFor(params)));
            }

            case "providerLoad" -> Map.of("json", host.loadFromProvider(
                    str(params, "provider"), str(params, "url"), timeoutFor(params)));

            // `stream`: each link also goes out by itself, as {"partOf": id, "json": link}, before the reply.
            case "providerLoadLinks" -> {
                Consumer<String> onLink = Boolean.TRUE.equals(params.get("stream"))
                        ? link -> emit(Map.of("partOf", id, "json", link)) : null;
                yield Map.of("json", host.loadLinksFromProvider(
                        str(params, "provider"), str(params, "data"), timeoutFor(params), onLink));
            }

            case "providerMainPageSections" -> Map.of("json",
                    host.mainPageSectionsFromProvider(str(params, "provider")));

            case "providerMainPage" -> Map.of("json", host.mainPageFromProvider(
                    str(params, "provider"),
                    str(params, "section"),
                    str(params, "data"),
                    params.get("page") instanceof Number n ? n.intValue() : 1,
                    Boolean.TRUE.equals(params.get("horizontalImages")),
                    timeoutFor(params)));

            case "providers" -> Map.of("names", host.providerNames());

            case "clearTranslationCache" -> Map.of("removed", host.clearTranslationCache());

            default -> throw new UnsupportedOperationException("Unknown method: " + method);
        };
    }

    /**
     * The deadline handed to a provider call.
     *
     * Shorter than the RPC's own timeout on purpose: the bridge's `withTimeout`
     * names the provider that hung, whereas the outer timeout can only say the
     * whole call was abandoned. Leaving the inner one room to win makes the
     * difference between an actionable message and a shrug.
     */
    private static long timeoutFor(Map<String, Object> params) {
        long outer = params.get("timeoutMs") instanceof Number n
                ? n.longValue() : DEFAULT_TIMEOUT_MS;
        return Math.max(5_000, outer - 10_000);
    }

    private static String str(Map<String, Object> params, String key) {
        Object v = params.get(key);
        if (v == null) throw new IllegalArgumentException("Missing required parameter: " + key);
        return String.valueOf(v);
    }

    private synchronized void emit(Map<String, Object> reply) {
        out.println(Json.write(reply));
    }

    /**
     * Writes one pre-rendered frame.
     *
     * <p>Shares {@link #emit}'s monitor rather than merely being thread-safe on its
     * own: host calls are emitted from worker threads while replies are emitted
     * from the waiter pool, and two interleaved {@code println}s would put half of
     * one frame inside another. There is no recovering from that — the host
     * discards the unparsable line and the call it belonged to hangs until it
     * times out.
     */
    private synchronized void emitRaw(String frame) {
        out.println(frame);
    }

    private static Map<String, String> parseArgs(String[] args) {
        Map<String, String> m = new LinkedHashMap<>();
        for (String a : args) {
            if (!a.startsWith("--")) continue;
            int eq = a.indexOf('=');
            if (eq < 0) m.put(a.substring(2), "true");
            else m.put(a.substring(2, eq), a.substring(eq + 1));
        }
        return m;
    }
}
