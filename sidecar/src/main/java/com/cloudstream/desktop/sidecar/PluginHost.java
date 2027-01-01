package com.cloudstream.desktop.sidecar;

import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

/**
 * Loads translated CloudStream plugins, reproducing Android's load sequence.
 *
 * <p>Every step below is the desktop counterpart of a numbered step in
 * docs/done/31 §3.1, and the ordering is deliberate. In particular the manifest
 * is read <em>through the plugin's class loader</em> rather than straight out of
 * the archive (step 5), because a plugin that ships its own {@code manifest.json}
 * as a resource must resolve the same way it does on Android.
 *
 * <h2>Why reflection</h2>
 * The provider API ({@code MainAPI}, {@code BasePlugin}, {@code ExtractorApi})
 * is supplied at runtime from {@code library-jvm.jar}, not compiled into this
 * sidecar. That is the whole point of the drop-in design — the sidecar links the
 * ecosystem's real API rather than a reimplementation of it, so provider
 * behaviour is upstream's behaviour. The cost is that the sidecar itself can
 * only talk to that API reflectively.
 */
public final class PluginHost {

    public record Loaded(
            String pluginId,
            String entryClass,
            String name,
            Integer version,
            List<Map<String, Object>> providers,
            LinkageAnalyzer.Report linkage) { }

    private final DexTranslator translator;
    private final Path runtimeClasspathDir;
    /** The version in use of each loaded extension. */
    private final Map<String, Live> plugins = new LinkedHashMap<>();

    /**
     * One loaded version of one extension.
     *
     * <p>It is let go only once nobody is inside it (2027-01-01). An update used
     * to close the old loader first and load the new one after, so every search
     * and source lookup in between found the extension missing, and one that was
     * already running inside it failed on the next class it needed. Now the new
     * version is loaded beside the old, takes over in one step, and the old one
     * ends with its last call.
     */
    private static final class Live {
        final PluginClassLoader loader;
        final Object instance;
        /**
         * The archive path this version was stamped with.
         *
         * {@code BasePlugin.registerMainAPI} and {@code registerExtractorAPI} copy
         * the plugin's {@code filename} onto every provider as {@code sourcePlugin},
         * and that stamp is how upstream's {@code unloadPlugin} finds what to remove
         * from the global lists.
         */
        final String filename;
        private int calls;
        private boolean replaced;
        private boolean closed;

        Live(PluginClassLoader loader, Object instance, String filename) {
            this.loader = loader;
            this.instance = instance;
            this.filename = filename;
        }

        /** False once it is closed: the caller looks the provider up again. */
        synchronized boolean enter() {
            if (closed) return false;
            calls++;
            return true;
        }

        synchronized void leave() {
            calls--;
            if (replaced && calls == 0) close();
        }

        /** Closes when the last call ends. */
        synchronized void replaced() {
            replaced = true;
            if (calls == 0) close();
        }

        synchronized void close() {
            if (closed) return;
            closed = true;
            try {
                Method m = instance.getClass().getMethod("beforeUnload");
                m.invoke(instance);
            } catch (ReflectiveOperationException | LinkageError | RuntimeException ignored) {
                // A plugin that does not override beforeUnload is the normal
                // case. LinkageError too: `getMethod` resolves every public
                // method's types, so a plugin that loaded at T3_DEGRADED can
                // throw NoClassDefFoundError here, and letting it escape
                // skipped the close below, leaking the archive's handle.
            }
            closeQuietly(loader);
        }
    }

    /** A provider, and the version of the extension it belongs to. */
    private record Source(Object provider, Live live) { }

    /** One that belongs to no archive, for the tests of what happens around a call. */
    void offer(String name, Object provider) {
        providersByName.put(name, new Source(provider, new Live(null, provider, "")));
    }

    /** A call that never ends must not hold an old version, and on Windows its file, for good. */
    static final long REPLACED_LIMIT_MS = 120_000;

    private final ScheduledExecutorService closer = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "cs3-replaced");
        t.setDaemon(true);
        return t;
    });

    /**
     * Held while what is loaded, and what it registered, changes hands. Never
     * across a plugin's own {@code load()}: some ask a site there, and every
     * search that had to load its extension waited for that (5 s measured).
     *
     * Providers do not return themselves; they self-register into the single
     * global {@code APIHolder.allProviders} list, so registration is observed by
     * remembering that list's size before {@code load()} and reading everything
     * appended after it. Two loads overlapping therefore both read from the same
     * mark and each claimed the other's providers, until a provider was told
     * apart by its own class loader and stamp ({@link #registeredSince}).
     *
     * <p><b>Measured rather than assumed</b>, against the real 124-archive corpus
     * on this machine:
     *
     * <pre>
     *   concurrency=1   61.0s   132 providers   0 mis-attributions
     *   concurrency=8   43.5s   307 providers   176 mis-attributions, 1 provider lost
     * </pre>
     *
     * So overlapping loads buy 1.4x and corrupt the registry — every affected
     * provider is credited to the wrong extension, which is invisible until a
     * user disables one extension and a different one goes quiet. Nothing
     * enforced this before; the host merely happened to issue loads in series,
     * which made it a latent bug rather than an absent one. So loads still take
     * turns ({@link #loadTurn}), and only one somebody waits for passes a slow one.
     *
     * <p>It is deliberately <em>not</em> {@code synchronized} on {@code this}:
     * {@link #shared()} and {@link #bridge()} are, and a load must not block a
     * search that only needs the shared loader.
     */
    private final Object registrationLock = new Object();

    /** One plugin's {@code load()} at a time. */
    private final Semaphore loadTurn = new Semaphore(1, true);
    /** How long a load that somebody waits for gives the one before it. Most take under 50 ms. */
    static final long LOAD_PATIENCE_MS = 250;
    /** After this long a load() is taken to be stuck, and the next one goes on beside it. */
    static final long STUCK_LOAD_MS = 30_000;
    /** The loads under way, with the context each one's helpers read through. Guarded by itself. */
    private final List<Context> loading = new ArrayList<>();
    private int loadsBegun;
    private int loadsRunning;

    private record Context(ClassLoader loader, Object context) { }

    /**
     * Registered provider instances, keyed by the provider's own name.
     *
     * Providers are the addressable unit, not plugins: one `.cs3` commonly
     * registers several, and the user enables or disables them individually.
     */
    private final Map<String, Source> providersByName = new ConcurrentHashMap<>();

    /** What {@link #install} found, for the {@link #load} that follows it. */
    private final Map<String, LinkageAnalyzer.Report> analysed = new ConcurrentHashMap<>();

    /**
     * Providers are queried concurrently: a search across a dozen of them is as
     * slow as the slowest one otherwise, and each is an independent network call.
     */
    private final ExecutorService providerPool = Executors.newCachedThreadPool(r -> {
        Thread t = new Thread(r, "cs3-provider-call");
        t.setDaemon(true);
        return t;
    });

    private ClassLoader shared;
    private String classpathProblem;
    private Class<?> bridgeClass;

    /**
     * The channel back to the desktop app, installed into the bridge once the
     * shared loader exists. Held rather than passed because {@link #shared()}
     * is lazy and may run long after {@code Main} has built the channel.
     */
    private HostChannel hostChannel;

    public PluginHost(DexTranslator translator, Path runtimeClasspathDir) {
        this.translator = translator;
        this.runtimeClasspathDir = runtimeClasspathDir;
    }

    public synchronized void setHostChannel(HostChannel channel) {
        this.hostChannel = channel;
        if (shared != null) installHostChannel();
    }

    /**
     * Builds the classpath every plugin is loaded against: the provider API, the
     * compatibility shims, and the third-party libraries the ecosystem uses.
     *
     * <p>Absence is reported, never faked. If {@code library-jvm.jar} is not
     * present the sidecar still translates and analyses plugins — which is
     * genuinely useful — but says plainly that it cannot execute them, rather
     * than returning empty results that look like "this provider found nothing".
     */
    public synchronized ClassLoader shared() {
        if (shared != null) return shared;

        List<Path> jars = new ArrayList<>();
        boolean hasApi = false;
        if (Files.isDirectory(runtimeClasspathDir)) {
            try (DirectoryStream<Path> ds = Files.newDirectoryStream(runtimeClasspathDir, "*.jar")) {
                for (Path p : ds) {
                    jars.add(p);
                    if (p.getFileName().toString().startsWith("library-jvm")) hasApi = true;
                }
            } catch (IOException e) {
                classpathProblem = "Runtime classpath unreadable: " + e;
            }
        }

        /*
         * The bridge goes first, and that ordering is load-bearing.
         *
         * A URLClassLoader searches its URLs in order, and until now nothing
         * cared: every type the bridge supplied — `Plugin`, `DataStore`,
         * `CloudflareKiller`, the syncproviders cluster — was a class
         * `library-jvm` does not publish, so whichever jar was reached first
         * held the only copy. `WebViewResolver` is the first class the bridge
         * *overrides* rather than adds: library-jvm ships a JVM variant whose
         * `resolveUsingWebView` is `TODO("Not yet implemented")`, and the copy
         * that wins decides whether a provider gets a browser or an exception.
         *
         * `Files.newDirectoryStream` returns entries in an unspecified order.
         * Leaving it to that would make which implementation loads a property of
         * the filesystem — working on the machine it was built on and throwing
         * NotImplementedError on a user's, with nothing in the diff to explain
         * why. Sorted after the bridge so the rest stays reproducible too.
         */
        jars.sort(Comparator
                .comparing((Path p) -> !p.getFileName().toString().startsWith("cs3-provider-bridge"))
                .thenComparing(p -> p.getFileName().toString()));

        List<URL> urls = new ArrayList<>();
        for (Path jar : jars) {
            try {
                urls.add(jar.toUri().toURL());
            } catch (java.net.MalformedURLException e) {
                classpathProblem = "Runtime classpath entry unusable: " + jar + " (" + e + ")";
            }
        }

        if (!hasApi) {
            classpathProblem = "library-jvm.jar is not present in " + runtimeClasspathDir
                    + ". The CloudStream provider API is published only through JitPack"
                    + " (com.github.recloudstream.cloudstream:library), so it is fetched at build time"
                    + " and shipped with the app. Without it, plugins can be installed, translated and"
                    + " analysed, but not executed.";
        }

        shared = new URLClassLoader("cs3-shared", urls.toArray(new URL[0]),
                PluginHost.class.getClassLoader());
        installHostChannel();
        return shared;
    }

    /**
     * Hands the bridge a way to call the desktop app.
     *
     * <p>Reflective and one-way on purpose, in the same shape as {@link #bridge()}:
     * primitives and JSON strings across, nothing else. A direct dependency would
     * have to point <em>from</em> the bridge <em>into</em> the sidecar, which
     * inverts the layering the whole module exists to keep — and would put a
     * sidecar type on a class loader that plugin code can reach through, which
     * DROP-12 rules out.
     *
     * <p>{@code BiFunction} rather than an interface of our own because both
     * loaders must resolve the identical type, and only {@code java.*} is
     * guaranteed to come from the bootstrap loader in both. The timeout travels
     * inside the params document rather than as a third argument for the same
     * reason: there is no three-argument functional interface in the JDK that
     * takes a {@code long}.
     *
     * <p>Absence is not an error. A runtime provisioned before this existed has
     * no {@code HostBridge}, and the right behaviour there is the behaviour that
     * shipped before: providers that need a browser report no results.
     */
    private void installHostChannel() {
        HostChannel channel = this.hostChannel;
        if (channel == null || shared == null) return;
        try {
            Class<?> hostBridge = Class.forName(
                    "com.cloudstream.desktop.bridge.HostBridge", true, shared);
            Method setter = hostBridge.getMethod("setHandler", java.util.function.BiFunction.class);
            setter.invoke(null, (java.util.function.BiFunction<String, String, String>)
                    (method, paramsJson) -> dispatchHostCall(channel, method, paramsJson));
            hostBridge.getMethod("setForCall", ThreadLocal.class).invoke(null, HostChannel.CALL);
            hostBridge.getMethod("setVisit", ThreadLocal.class).invoke(null, HostChannel.VISIT);
        } catch (ClassNotFoundException | NoSuchMethodException e) {
            // An older bridge jar. Say so once; the fallbacks are correct.
            System.err.println("[cs3-sidecar] the provider bridge has no host channel ("
                    + e.getClass().getSimpleName() + "), so extensions needing a browser will"
                    + " report no results. Rebuild cs3-provider-bridge.jar.");
        } catch (ReflectiveOperationException | RuntimeException e) {
            System.err.println("[cs3-sidecar] could not install the host channel: " + Main.describe(e));
        }
    }

    /**
     * One reverse call, rendered as the answer document the bridge parses.
     *
     * <p>A transport failure is turned into the same {@code {"ok":false,…}} shape
     * the host itself would send, so the bridge has one document to read rather
     * than a value and an out-of-band error. {@code null} is never returned:
     * every caller over there would have to check for it, and the one that
     * forgot would throw inside a provider and be reported as a plugin bug.
     */
    private static String dispatchHostCall(HostChannel channel, String method, String paramsJson) {
        Integer declared = null;
        try {
            declared = Json.integer(paramsJson, "timeoutMs");
        } catch (RuntimeException ignored) {
            // Malformed params are the host's problem to report, not ours to
            // refuse; the default deadline still bounds the call.
        }
        long timeout = declared == null ? 60_000L : declared.longValue();

        try {
            HostChannel.Reply reply = channel.call(method, paramsJson, timeout);
            if (reply.ok() && reply.json() != null) return reply.json();
            StringBuilder sb = new StringBuilder("{\"ok\":false,\"error\":");
            Json.writeTo(sb, reply.error() == null ? "The desktop app returned no answer." : reply.error());
            return sb.append('}').toString();
        } catch (InterruptedException e) {
            // Restored rather than swallowed: this call was cancelled, and code
            // further up is entitled to see that and stop too.
            Thread.currentThread().interrupt();
            return "{\"ok\":false,\"error\":\"The request was cancelled.\"}";
        }
    }

    public String classpathProblem() {
        shared();
        return classpathProblem;
    }

    public boolean canExecute() {
        return classpathProblem() == null;
    }

    /**
     * What the two lanes have in common, once each has done its own preparation.
     *
     * <p>{@link #install} and {@link #load} both need the same four things — a
     * jar of JVM bytecode, an entry class, somewhere to read resources from, and
     * a failure to report if any of that is missing. Where those come from is
     * the only thing that differs, so the branch lives in {@link #prepare} and
     * nowhere else. Adding a second copy of the load sequence for the jar lane
     * would be how the two silently drift apart.
     */
    private record Prepared(
            PluginArchive.Lane lane,
            boolean ok,
            Path codeJar,
            /** The archive resources are read from, or null when there are none. */
            Path resourceArchive,
            /** Known up front on the jar lane; read from manifest.json on the DEX lane. */
            String entryClass,
            String name,
            Integer version,
            boolean requiresResources,
            boolean fromCache,
            int dexCount,
            int classCount,
            String failureKind,
            String failureDetail) {
    }

    /**
     * Gets an archive to the point where it is a jar with a known entry class.
     *
     * <p>On the DEX lane that is dex2jar plus the manifest the translator read
     * on the way past. On the jar lane it is neither: the bytecode is already
     * JVM bytecode, and the entry class is found by the {@code @CloudstreamPlugin}
     * annotation because the published jar carries no {@code manifest.json}.
     * See {@link PluginArchive}.
     */
    private Prepared prepare(Path archive) {
        PluginArchive.Lane lane = PluginArchive.detect(archive);

        if (lane == PluginArchive.Lane.DEX) {
            DexTranslator.Outcome t = translator.translate(archive);
            return new Prepared(
                    lane, t.ok(), t.translatedJar(),
                    // Both entries, and both are needed. dex2jar converts
                    // classes.dex and nothing else, so the translated jar holds
                    // the code but none of the archive's other members —
                    // including manifest.json, which the load sequence has to
                    // read through this very loader.
                    archive,
                    t.manifestClassName(), t.manifestName(), t.manifestVersion(),
                    t.requiresResources(), t.fromCache(), t.dexCount(), t.classCount(),
                    t.failureKind(), t.failureDetail());
        }

        int classCount = PluginArchive.countClasses(archive);
        PluginArchive.JarManifest manifest;
        try {
            manifest = PluginArchive.readJarManifest(archive);
        } catch (IOException e) {
            return new Prepared(lane, false, null, null, null, null, null, false, false,
                    0, classCount, "ARCHIVE_UNREADABLE", e.toString());
        }

        if (manifest.entryClass() == null) {
            // Named precisely, because the two causes have different owners. No
            // annotated class means the jar was not built from a CloudStream
            // module; several means the author shipped two entry points and the
            // build should have refused it.
            String detail = manifest.candidates().isEmpty()
                    ? "No class in this jar carries @CloudstreamPlugin, so there is no entry point to construct."
                    : "This jar declares more than one @CloudstreamPlugin entry point: "
                            + String.join(", ", manifest.candidates());
            return new Prepared(lane, false, null, null, null, null, null, false, false,
                    0, classCount, "NO_PLUGIN_ENTRY", detail);
        }

        // No resource archive: the published jar is the module's compiled output
        // and carries nothing to read through the loader. Passing the jar twice
        // would only make the classpath longer.
        return new Prepared(lane, true, archive, null, manifest.entryClass(),
                null, null, false, false, 0, classCount, null, null);
    }

    /**
     * Prepares, analyses and — when the runtime classpath allows — loads an
     * extension archive.
     *
     * @param cs3 the archive, retained byte-for-byte (DROP-3)
     */
    public Map<String, Object> install(String pluginId, Path cs3) {
        Prepared t = prepare(cs3);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("pluginId", pluginId);
        out.put("lane", t.lane().name());
        // Kept spelled "translated" for the host's existing reader. It has always
        // meant "prepared far enough to analyse"; on the jar lane nothing was
        // translated and that is precisely the point, which `lane` now says.
        out.put("translated", t.ok());
        out.put("fromCache", t.fromCache());
        out.put("dexCount", t.dexCount());
        out.put("classCount", t.classCount());

        if (!t.ok()) {
            out.put("tier", "T4_BLOCKED");
            out.put("failureKind", t.failureKind());
            out.put("reason", t.failureDetail());
            return out;
        }

        out.put("entryClass", t.entryClass());
        out.put("name", t.name());
        out.put("version", t.version());
        out.put("requiresResources", t.requiresResources());
        out.put("translatedJar", t.codeJar().toString());

        LinkageAnalyzer.Report report;
        try {
            report = new LinkageAnalyzer(shared()).analyze(t.codeJar(), t.entryClass());
            if (analysed.size() > 64) analysed.clear();
            analysed.put(analysisKey(t.codeJar()), report);
        } catch (IOException e) {
            out.put("tier", "T4_BLOCKED");
            out.put("failureKind", "ANALYSIS_FAILED");
            out.put("reason", e.toString());
            return out;
        }

        out.put("tier", report.tier());
        out.put("reason", report.tierReason());
        out.put("unresolvedCritical", report.unresolvedCritical());
        out.put("unresolvedAndroid", report.unresolvedAndroid());
        out.put("unresolvedOther", report.unresolvedIncidental());
        out.put("suspendMethods", report.suspendMethods());
        out.put("stateMachines", report.stateMachines());
        out.put("executable", canExecute());
        if (!canExecute()) out.put("notExecutableBecause", classpathProblem());
        return out;
    }

    /** The file as it is now: another build under the same name is analysed again. */
    private static String analysisKey(Path jar) throws IOException {
        return jar + "|" + Files.size(jar) + "|" + Files.getLastModifiedTime(jar).toMillis();
    }

    /**
     * Performs the load sequence itself. Mirrors PluginManager.kt:611-670.
     *
     * <p>An id that is loaded already goes on answering until the new version is
     * ready, and stays if that one cannot be loaded.
     *
     * @param awaited somebody is waiting for this one, so it does not wait long
     *                for another plugin's {@code load()}
     */
    public Loaded load(String pluginId, Path cs3, boolean awaited) throws Exception {
        if (!canExecute()) {
            throw new IllegalStateException(classpathProblem());
        }

        Prepared t = prepare(cs3);
        if (!t.ok()) {
            throw new IllegalStateException(t.failureKind() + ": " + t.failureDetail());
        }

        // Step 3 — Android marks the archive read-only before loading.
        try {
            cs3.toFile().setReadOnly();
        } catch (SecurityException ignored) {
            // Advisory on Android too; a failure here does not block the load.
        }

        // Step 4 — the plugin's own loader.
        //
        // On the DEX lane there are two entries and both are needed: dex2jar
        // converts `classes.dex` and nothing else, so the translated jar holds
        // the code but none of the archive's other members — including
        // `manifest.json`, which step 5 has to read through this very loader. On
        // Android the `.cs3` *is* the classpath entry and its resources resolve
        // naturally; adding the original archive alongside the translated
        // classes reproduces that, and leaves the archive untouched (DROP-3).
        //
        // On the jar lane there is one, because the jar is the module's compiled
        // output and there is nothing else in it to resolve.
        List<URL> classpath = new ArrayList<>();
        classpath.add(t.codeJar().toUri().toURL());
        if (t.resourceArchive() != null && !t.resourceArchive().equals(t.codeJar())) {
            classpath.add(t.resourceArchive().toUri().toURL());
        }

        PluginClassLoader loader = new PluginClassLoader(
                pluginId, classpath.toArray(new URL[0]), shared());
        String filename = cs3.toAbsolutePath().toString();
        boolean kept = false;
        Live next = new Live(loader, null, filename);
        try {
            // Step 5 — read manifest.json *through* the loader, not from the zip.
            //
            // DEX lane only. A cross-platform jar has no manifest.json at all
            // [measured], so its entry class came from the @CloudstreamPlugin
            // annotation during `prepare` and its name and version come from the
            // repository entry the host already holds. Demanding a manifest here
            // would refuse every archive on that lane for a file upstream's build
            // never puts in it.
            String entry = t.entryClass();
            String name = t.name();
            Integer version = t.version();

            if (t.lane() == PluginArchive.Lane.DEX) {
                String manifestJson;
                try (InputStream in = loader.getResourceAsStream("manifest.json")) {
                    if (in == null) throw new IllegalStateException("No manifest.json visible to the class loader.");
                    manifestJson = new String(in.readAllBytes(), StandardCharsets.UTF_8);
                }
                entry = Json.string(manifestJson, "pluginClassName");
                name = Json.string(manifestJson, "name");
                version = Json.integer(manifestJson, "version");
                if (entry == null) throw new IllegalStateException("manifest.json has no pluginClassName.");
            }

            // Steps 6 and 7 — load the entry class and construct it reflectively.
            Class<?> pluginClass = loader.loadClass(entry);
            Constructor<?> ctor = pluginClass.getDeclaredConstructor();
            ctor.setAccessible(true);
            Object instance = ctor.newInstance();

            // BasePlugin.filename is what registerMainAPI stamps onto each provider.
            trySetField(instance, "filename", filename);

            // Step 9 — load(context) when the plugin extends the Android-shaped
            // Plugin, else the cross-platform load().
            //
            // What it registered is told apart afterwards; see registeredSince.
            next = new Live(loader, instance, filename);
            List<?> registered = runLoad(next, pluginId, awaited);
            Map<String, Object> byName = new LinkedHashMap<>();
            List<Map<String, Object>> providers = describeAll(registered, byName);

            // The app stopped waiting and goes on with the old version.
            if (Thread.interrupted()) throw new InterruptedException("Loading " + pluginId + " was given up.");

            Live old;
            synchronized (registrationLock) {
                old = plugins.put(pluginId, next);
                // The new one answers from here on, without a moment in between.
                for (Map.Entry<String, Object> e : byName.entrySet()) {
                    providersByName.put(e.getKey(), new Source(e.getValue(), next));
                }
                if (old != null) {
                    Live before = old;
                    providersByName.values().removeIf(source -> source.live() == before);
                    withdrawRegistrations(old, next);
                }
                kept = true;
            }
            if (old != null) {
                // Its file is let go with it: on Windows an open loader is an open
                // handle, and a leaked one failed every later update with EPERM.
                Live ended = old;
                ended.replaced();
                closer.schedule(ended::close, REPLACED_LIMIT_MS, TimeUnit.MILLISECONDS);
            }

            LinkageAnalyzer.Report report = analysed.remove(analysisKey(t.codeJar()));
            if (report == null) report = new LinkageAnalyzer(shared()).analyze(t.codeJar(), entry);

            return new Loaded(pluginId, entry, name, version, providers, report);
        } finally {
            /*
             * A load that fails after the loader exists must close it.
             *
             * It used to be dropped instead — never kept anywhere, so
             * `unload` could not find it — and it kept both the translated jar
             * and the `.cs3` open for the life of the sidecar. The extension
             * that fails at `load()` on every launch (Ultima, which needs the
             * Android app's own `CloudStreamApp`) could therefore never be
             * updated: each rename of its archive failed with EPERM, measured
             * twice in one session. Whatever it registered before throwing is
             * withdrawn first, or those providers would outlive the classes
             * behind them.
             */
            if (!kept) {
                synchronized (registrationLock) {
                    withdrawRegistrations(next, plugins.get(pluginId));
                }
                closeQuietly(loader);
            }
        }
    }

    private static void closeQuietly(PluginClassLoader loader) {
        try {
            loader.close();
        } catch (IOException ignored) {
            // Closing frees the jar handles; a failure leaks them and nothing worse.
        }
    }

    // --- calling providers ---------------------------------------------------

    /**
     * Resolves the Kotlin bridge, which lives on the shared runtime classpath.
     *
     * It cannot be a direct dependency of this class. Provider instances are
     * created by the plugin loader, whose ancestry runs through {@link #shared()}
     * — the loader that owns {@code library-jvm.jar}. Only code loaded by that
     * same loader resolves the identical {@code MainAPI} class, so the bridge
     * ships in {@code runtime/} and is reached from here reflectively.
     */
    private synchronized Class<?> bridge() {
        if (bridgeClass != null) return bridgeClass;
        try {
            bridgeClass = Class.forName(
                    "com.cloudstream.desktop.bridge.ProviderBridge", true, shared());
        } catch (ClassNotFoundException e) {
            throw new IllegalStateException(
                    "cs3-provider-bridge.jar is missing from " + runtimeClasspathDir
                            + ". Build it with \"mvn -f sidecar/bridge/pom.xml package\"."
                            + " Without it, providers can be loaded but not called.", e);
        }
        return bridgeClass;
    }

    /** One reflective hop, carrying only primitives and a JSON string back. */
    private String callBridge(String method, Object provider, Object arg, long timeoutMs)
            throws Exception {
        Class<?> argType = arg instanceof Integer ? int.class : String.class;
        Method m = bridge().getMethod(method, Object.class, argType, long.class);
        return String.valueOf(m.invoke(null, provider, arg, timeoutMs));
    }

    public Set<String> providerNames() {
        return new LinkedHashSet<>(providersByName.keySet());
    }

    /**
     * A provider name that is not registered, reported as its own condition.
     *
     * Extends {@link IllegalArgumentException} so nothing that already catches
     * that changes behaviour, but it is a distinct type because the host has to
     * be able to *recognise* this case rather than match on a sentence: only the
     * host knows whether the extension behind the name is disabled, uninstalled,
     * blocked at load, or simply not there any more, and only it can say what to
     * do about it. See `PluginManager.explainMissingProvider`.
     */
    public static final class ProviderNotLoadedException extends IllegalArgumentException {
        private final String providerName;

        ProviderNotLoadedException(String providerName) {
            super("No loaded provider is named \"" + providerName + "\".");
            this.providerName = providerName;
        }

        public String providerName() {
            return providerName;
        }
    }

    /** The provider, entered: its version stays open until {@code live().leave()}. Null when there is none. */
    private Source enter(String name) {
        for (;;) {
            Source source = providersByName.get(name);
            if (source == null || source.live().enter()) return source;
            // Closed between the two lines: unloaded, or replaced by another.
            if (providersByName.get(name) == source) return null;
        }
    }

    private interface Call {
        Object on(Object provider) throws Exception;
    }

    private String with(String name, Call call) throws Exception {
        Source source = require(name);
        try {
            return String.valueOf(call.on(source.provider()));
        } finally {
            source.live().leave();
        }
    }

    private Source require(String name) {
        Source source = enter(name);
        if (source == null) {
            /**
             * The loaded set goes to stderr, not into the message.
             *
             * It used to be appended to the exception text, and with a
             * bootstrapped install that is a hundred provider names — which the
             * app then rendered at the viewer as the explanation for why one
             * title would not open. A list of everything that *did* work is
             * diagnostics; it is not an answer to "why did this fail?".
             */
            System.err.println("[sidecar] provider \"" + name + "\" is not loaded; loaded: "
                    + providersByName.keySet());
            throw new ProviderNotLoadedException(name);
        }
        return source;
    }

    /**
     * Searches several providers at once.
     *
     * One entry per provider, each carrying that provider's raw JSON reply, so a
     * provider that fails or times out is reported as itself rather than
     * collapsing the whole search. That distinction is what lets the UI say
     * "3 of 5 providers answered" instead of showing an empty result set.
     */
    public Map<String, String> searchProviders(
            Collection<String> names, String query, long timeoutMs) {
        Collection<String> targets =
                (names == null || names.isEmpty()) ? providersByName.keySet() : names;

        Map<String, Future<String>> futures = new LinkedHashMap<>();
        String call = HostChannel.CALL.get();
        // One source's sign-in is not for the others asked with it.
        String visit = targets.size() == 1 ? HostChannel.VISIT.get() : null;
        for (String name : new ArrayList<>(targets)) {
            if (!providersByName.containsKey(name)) continue;
            futures.put(name, providerPool.submit(() -> {
                HostChannel.CALL.set(call);
                HostChannel.VISIT.set(visit);
                return with(name, provider -> callBridge("search", provider, query, timeoutMs));
            }));
        }

        Map<String, String> out = new LinkedHashMap<>();
        for (Map.Entry<String, Future<String>> e : futures.entrySet()) {
            try {
                // The bridge enforces its own deadline; a little slack here
                // covers the reflective hop without masking a hung provider.
                out.put(e.getKey(), e.getValue().get(timeoutMs + 5_000, TimeUnit.MILLISECONDS));
            } catch (Exception ex) {
                e.getValue().cancel(true);
                Throwable cause = ex.getCause() == null ? ex : ex.getCause();
                out.put(e.getKey(), Json.write(Map.of(
                        "ok", false,
                        "error", cause.getClass().getSimpleName() + ": "
                                + String.valueOf(cause.getMessage()))));
            }
        }
        return out;
    }

    public String loadFromProvider(String providerName, String url, long timeoutMs) throws Exception {
        return with(providerName, provider -> callBridge("load", provider, url, timeoutMs));
    }

    /** {@code onLink} gets each link as the site gives it, in the form the answer lists them; may be null. */
    public String loadLinksFromProvider(
            String providerName, String data, long timeoutMs, Consumer<String> onLink) throws Exception {
        Method m = bridge().getMethod(
                "loadLinks", Object.class, String.class, long.class, Consumer.class);
        return with(providerName, provider -> m.invoke(null, provider, data, timeoutMs, onLink));
    }

    /**
     * A provider's declared catalogue rows. No network, so no timeout argument.
     */
    public String mainPageSectionsFromProvider(String providerName) throws Exception {
        Method m = bridge().getMethod("mainPageSections", Object.class);
        return with(providerName, provider -> m.invoke(null, provider));
    }

    /**
     * One page of one catalogue row.
     *
     * Six parameters rather than {@link #callBridge}'s three, because the
     * request is three values and packing them into one string would need an
     * escaping scheme for handles that legitimately contain any character.
     */
    public String mainPageFromProvider(
            String providerName,
            String sectionName,
            String sectionData,
            int page,
            boolean horizontalImages,
            long timeoutMs) throws Exception {
        Method m = bridge().getMethod(
                "mainPage", Object.class, String.class, String.class,
                int.class, boolean.class, long.class);
        return with(providerName, provider -> m.invoke(
                null, provider, sectionName, sectionData, page, horizontalImages, timeoutMs));
    }

    public String describeProviderJson(String providerName) throws Exception {
        Method m = bridge().getMethod("describe", Object.class);
        return with(providerName, provider -> m.invoke(null, provider));
    }

    /** Calls {@code beforeUnload()} then drops the loader (DROP-14), whoever is still inside it. */
    public boolean unload(String pluginId) {
        Live live;
        synchronized (registrationLock) {
            live = plugins.remove(pluginId);
            if (live == null) return false;
            // Withdraw its providers first: leaving them addressable after the
            // loader closes turns the next search into a NoClassDefFoundError.
            Live gone = live;
            providersByName.values().removeIf(source -> source.live() == gone);
            withdrawRegistrations(live, null);
        }
        live.close();
        return true;
    }

    /**
     * Removes what one archive registered from the ecosystem's global lists.
     *
     * <p>Upstream's {@code unloadPlugin} does exactly this, keyed on the same
     * {@code sourcePlugin} stamp: {@code APIHolder.apis}, {@code allProviders}
     * and {@code extractorApis}. This used to drop only the sidecar's own maps,
     * so after an update the previous version's extractors stayed in
     * {@code extractorApis} — ahead of the new ones, because the list is
     * appended to — and {@code loadExtractor} kept choosing an object whose
     * class loader had just been closed.
     *
     * <p>The getter is taken from the API class rather than from each object's
     * own class: {@code getMethod} on a provider resolves every one of its public
     * method signatures, and one missing type there would leave that provider
     * behind.
     *
     * @param stays the other version of the same extension, whose entries carry
     *              the same stamp when both came from one path; may be null
     */
    private void withdrawRegistrations(Live gone, Live stays) {
        String filename = gone.filename;
        ClassLoader api = shared();
        try {
            Class<?> holder = Class.forName("com.lagradost.cloudstream3.APIHolder", true, api);
            Class<?> mainApi = Class.forName("com.lagradost.cloudstream3.MainAPI", true, api);
            Method source = mainApi.getMethod("getSourcePlugin");
            Object inst = holder.getField("INSTANCE").get(null);

            Method removeMapping = holder.getMethod("removePluginMapping", mainApi);
            for (Object provider : registeredBy(holder.getMethod("getApis").invoke(inst), source, gone, stays)) {
                removeMapping.invoke(inst, provider);
            }
            List<Object> providers =
                    registeredBy(holder.getMethod("getAllProviders").invoke(inst), source, gone, stays);
            if (!providers.isEmpty()) {
                ((List<?>) holder.getMethod("getAllProviders").invoke(inst)).removeAll(providers);
            }
        } catch (ReflectiveOperationException | LinkageError | RuntimeException e) {
            System.err.println("[cs3-sidecar] could not withdraw the providers of " + filename
                    + ": " + Main.describe(e));
        }

        try {
            Class<?> extractorApi = Class.forName("com.lagradost.cloudstream3.utils.ExtractorApi", true, api);
            Class<?> extractors = Class.forName("com.lagradost.cloudstream3.utils.ExtractorApiKt", true, api);
            Object list = extractors.getMethod("getExtractorApis").invoke(null);
            List<Object> stale = registeredBy(list, extractorApi.getMethod("getSourcePlugin"), gone, stays);
            if (!stale.isEmpty()) ((List<?>) list).removeAll(stale);
        } catch (ReflectiveOperationException | LinkageError | RuntimeException e) {
            System.err.println("[cs3-sidecar] could not withdraw the extractors of " + filename
                    + ": " + Main.describe(e));
        }
    }

    private static boolean isOf(Object entry, Live live) {
        return live != null && entry.getClass().getClassLoader() == live.loader;
    }

    private static List<Object> registeredBy(Object list, Method source, Live gone, Live stays) {
        List<Object> out = new ArrayList<>();
        if (!(list instanceof List<?> registered)) return out;
        // A copy, so a plugin registering from another thread cannot fail the walk.
        for (Object entry : new ArrayList<>(registered)) {
            try {
                if (isOf(entry, gone) || (!isOf(entry, stays) && gone.filename.equals(source.invoke(entry)))) out.add(entry);
            } catch (ReflectiveOperationException | RuntimeException ignored) {
                // One unreadable entry must not keep the rest in place.
            }
        }
        return out;
    }

    // --- reflective glue -----------------------------------------------------

    private void invokeLoad(Object instance, ClassLoader loader, String pluginId) throws Exception {
        // Plugin.load(Context) exists only on the Android-shaped base class.
        try {
            Class<?> ctx = Class.forName("android.content.Context", false, loader);
            Method load = instance.getClass().getMethod("load", ctx);
            Object shimCtx = newShimContext(loader, pluginId);
            Context mine = new Context(loader, shimCtx);
            synchronized (loading) {
                loading.add(mine);
                pointAt(mine);
            }
            try {
                load.invoke(instance, shimCtx);
            } finally {
                synchronized (loading) {
                    loading.remove(mine);
                    // One that was passed goes on reading its own storage.
                    if (!loading.isEmpty()) pointAt(loading.get(loading.size() - 1));
                }
            }
            return;
        } catch (ClassNotFoundException | NoSuchMethodException e) {
            // Falls through to the cross-platform entry point.
        }
        instance.getClass().getMethod("load").invoke(instance);
    }

    /** Points the process-wide helpers at one plugin's context. */
    private void pointAt(Context at) {
        try {
            Class<?> commonAct = Class.forName("com.lagradost.cloudstream3.CommonActivity", false, at.loader());
            Class<?> actClass = Class.forName("android.app.Activity", false, at.loader());
            Object commonActInstance = commonAct.getField("INSTANCE").get(null);
            Method setActivity = commonAct.getMethod("setActivity", actClass);
            setActivity.invoke(commonActInstance, at.context());
        } catch (Throwable ignored) {
        }
        /*
         * The application context the key/value helpers read through.
         *
         * `CloudStreamApp.setKey`/`getKey` and their `AcraApplication`
         * spelling go through this field, and nothing set it — so even once
         * the descriptors matched, every call would have been a silent
         * no-op and every extension that stores a preference would re-run
         * its first-time setup on each call. CineStream's `load()` opens
         * with exactly that.
         *
         * Set per plugin, immediately before `load()`, because the context
         * carries the plugin's scoped storage: a single shared one would let
         * two extensions overwrite each other's keys.
         */
        setAppContext(at.loader(), "com.lagradost.cloudstream3.CloudStreamApp", at.context());
        setAppContext(at.loader(), "com.lagradost.cloudstream3.AcraApplication", at.context());
    }

    /**
     * Builds the inert capability token passed to {@code load(context)}.
     *
     * Constructed through the plugin's own loader so the instance is of the very
     * {@code android.content.Context} class the plugin links against; a Context
     * built by a different loader would fail the invoke with an
     * IllegalArgumentException even though the class names match.
     */
    private Object newShimContext(ClassLoader loader, String pluginId) throws Exception {
        Class<?> ctx = Class.forName("android.content.Context", false, loader);
        Method factory = ctx.getMethod("cs3CreateScoped", String.class, String.class);
        Path scoped = runtimeClasspathDir.resolveSibling("plugin-data");
        // The plugin's own id, not the literal "plugin". `cs3CreateScoped`
        // sanitises this into a directory name, so passing a constant gave every
        // extension in the process one shared preferences file — which made the
        // "per-plugin scoped storage" the sandbox claims not true, and mattered
        // the moment the key/value helpers above started actually writing.
        return factory.invoke(null, pluginId == null ? "plugin" : pluginId,
                scoped.toAbsolutePath().toString());
    }

    /**
     * Points one of the application shims at this plugin's context.
     *
     * A `@JvmStatic var` on a Kotlin companion emits a static setter on the
     * *outer* class, which is what is looked up here. Failures are ignored on
     * purpose: an older provisioned bridge may not carry the class at all, and a
     * plugin that never touches the key/value helpers is unaffected either way.
     */
    private void setAppContext(ClassLoader loader, String className, Object shimCtx) {
        try {
            Class<?> app = Class.forName(className, false, loader);
            Class<?> ctx = Class.forName("android.content.Context", false, loader);
            app.getMethod("setContext", ctx).invoke(null, shimCtx);
        } catch (Throwable ignored) {
            // Nothing to do: the helpers stay null-backed, as before.
        }
    }

    /**
     * Runs the plugin's own {@code load()} and returns the providers it registered.
     *
     * Providers self-register into {@code APIHolder.allProviders} rather than
     * being returned, so registration is observed by comparing that list around
     * the call (step 10). Loads take turns. One that somebody waits for passes
     * the one before it after {@link #LOAD_PATIENCE_MS}, any other after
     * {@link #STUCK_LOAD_MS}.
     */
    private List<Object> runLoad(Live next, String pluginId, boolean awaited) throws Exception {
        boolean turn = loadTurn.tryAcquire(awaited ? LOAD_PATIENCE_MS : STUCK_LOAD_MS, TimeUnit.MILLISECONDS);
        int begun;
        boolean alone;
        synchronized (loadTurn) {
            begun = ++loadsBegun;
            alone = loadsRunning++ == 0;
        }
        try {
            Set<Object> before = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
            before.addAll(providersNow(next.loader));
            invokeLoad(next.instance, next.loader, pluginId);
            synchronized (loadTurn) {
                alone = alone && loadsBegun == begun;
            }
            return registeredSince(before, next, alone);
        } finally {
            synchronized (loadTurn) {
                loadsRunning--;
            }
            if (turn) loadTurn.release();
        }
    }

    /**
     * What is new in the list and this plugin's: an object of its own classes,
     * or one carrying its stamp. With no other load beside it, anything new that
     * belongs to no plugin is its too, such as an unstamped object of a library class.
     */
    private List<Object> registeredSince(Set<Object> before, Live plugin, boolean alone) throws Exception {
        Method stamp = Class.forName("com.lagradost.cloudstream3.MainAPI", true, shared()).getMethod("getSourcePlugin");
        List<Object> out = new ArrayList<>();
        for (Object provider : providersNow(plugin.loader)) {
            if (before.contains(provider)) continue;
            Object from = stamp.invoke(provider);
            boolean owned = isOf(provider, plugin) || plugin.filename.equals(from)
                    || (alone && from == null && !(provider.getClass().getClassLoader() instanceof PluginClassLoader));
            if (owned) out.add(provider);
        }
        return out;
    }

    /** A copy, so a plugin registering from another thread cannot fail the walk. */
    private static List<Object> providersNow(ClassLoader loader) {
        List<?> all = apiHolderProviders(loader);
        return all == null ? List.of() : new ArrayList<>(all);
    }

    private static List<Map<String, Object>> describeAll(List<?> registered, Map<String, Object> byName) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object provider : registered) {
            // One provider that cannot be described must not cost the others.
            // They are siblings registered by the same extension, and an
            // archive commonly registers a dozen ExtractorApis beside its
            // MainAPI; letting one failure escape here discarded every provider
            // the plugin had already registered.
            Map<String, Object> described;
            try {
                described = describeProvider(provider);
            } catch (RuntimeException | LinkageError e) {
                described = new LinkedHashMap<>();
                described.put("className", provider.getClass().getName());
                described.put("unavailableReason", Main.describe(e));
                out.add(described);
                continue;
            }
            out.add(described);

            // Retaining the instance is what makes the provider callable later.
            // Describing it and dropping it — which is all this did before —
            // produced a UI that listed providers nothing could ever query.
            Object name = described.get("name");
            if (name != null) byName.put(String.valueOf(name), provider);
        }
        return out;
    }

    private static List<?> apiHolderProviders(ClassLoader loader) {
        try {
            Class<?> holder = Class.forName("com.lagradost.cloudstream3.APIHolder", true, loader);
            Object inst = holder.getField("INSTANCE").get(null);
            Method m = holder.getMethod("getAllProviders");
            return (List<?>) m.invoke(inst);
        } catch (ReflectiveOperationException | ClassCastException e) {
            return null;
        }
    }

    private static Map<String, Object> describeProvider(Object provider) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("className", provider.getClass().getName());
        m.put("name", readString(provider, "getName"));
        m.put("mainUrl", readString(provider, "getMainUrl"));
        m.put("lang", readString(provider, "getLang"));
        m.put("hasMainPage", readBool(provider, "getHasMainPage"));
        m.put("hasQuickSearch", readBool(provider, "getHasQuickSearch"));
        Object types = call(provider, "getSupportedTypes");
        if (types instanceof Iterable<?> it) {
            List<String> ts = new ArrayList<>();
            for (Object o : it) ts.add(String.valueOf(o));
            m.put("supportedTypes", ts);
        }
        return m;
    }

    private static String readString(Object o, String getter) {
        Object v = call(o, getter);
        return v == null ? null : String.valueOf(v);
    }

    private static Boolean readBool(Object o, String getter) {
        Object v = call(o, getter);
        return v instanceof Boolean b ? b : null;
    }

    /**
     * Reads one no-argument getter, tolerating a provider whose class references
     * types this runtime does not have.
     *
     * {@code getMethod} does not merely look up one method — it resolves the
     * parameter and return types of <em>every</em> public method on the class, so
     * a single unresolvable type anywhere on the provider throws
     * {@link NoClassDefFoundError} here even when the getter being asked for is a
     * plain {@code String}. That is a {@link LinkageError}, not a
     * {@link ReflectiveOperationException}, so catching only the latter let it
     * escape {@code describeProvider} and abort the whole plugin load.
     *
     * <p>The measured case was {@code CloudflareKiller}: providers that merely
     * declare an interceptor field failed to load entirely, having already
     * registered successfully, and the reported cause named a class they never
     * called. Degrading to a null field keeps the provider usable on every path
     * that does not touch the missing type — which is what {@code T3_DEGRADED}
     * exists to describe.
     */
    private static Object call(Object o, String getter) {
        try {
            Method m = o.getClass().getMethod(getter);
            m.setAccessible(true);
            return m.invoke(o);
        } catch (ReflectiveOperationException | LinkageError e) {
            return null;
        }
    }

    private static void trySetField(Object target, String field, Object value) {
        Class<?> c = target.getClass();
        while (c != null) {
            try {
                Field f = c.getDeclaredField(field);
                f.setAccessible(true);
                f.set(target, value);
                return;
            } catch (NoSuchFieldException e) {
                c = c.getSuperclass();
            } catch (IllegalAccessException e) {
                return;
            }
        }
    }

    public Set<String> loadedPluginIds() {
        synchronized (registrationLock) {
            return new LinkedHashSet<>(plugins.keySet());
        }
    }

    /**
     * Drops every cached translation. Needed when the translator is upgraded,
     * since cache keys are archive hashes and would otherwise keep serving
     * output produced by the previous translator version.
     */
    public int clearTranslationCache() throws IOException {
        return translator.clearCache();
    }
}
