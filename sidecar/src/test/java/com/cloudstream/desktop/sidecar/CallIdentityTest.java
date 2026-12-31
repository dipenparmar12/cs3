package com.cloudstream.desktop.sidecar;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.OutputStream;
import java.io.PrintStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/**
 * A call is known by its id until it ends: the app can stop it once nobody waits
 * for it, and a browser page opened for it says whose it is.
 *
 * <p>Driven through {@link Main} itself. A title the viewer had left kept its
 * site working for up to a minute, in a worker and in one of three browser pages.
 */
class CallIdentityTest {

    /** A sidecar with one extension, and the frames it writes. */
    static final class Rig {
        final BlockingQueue<Map<String, Object>> frames = new LinkedBlockingQueue<>();
        final Main main;
        final ClassLoader shared;

        Rig(Path temp, Path runtime) throws Exception {
            PluginHost host = new PluginHost(new DexTranslator(temp.resolve("cache"), runtime), runtime);
            shared = host.shared();
            main = new Main(host, new PrintStream(OutputStream.nullOutputStream()) {
                @Override
                public void println(String line) {
                    frames.add(Json.parseObject(line));
                }
            });
            main.handle("{\"id\":\"0\",\"method\":\"hostCapabilities\",\"params\":{\"webview\":true}}");
            assertEquals(true, frame().get("ok"));
            providers = PluginHost.class.getDeclaredField("providersByName");
            providers.setAccessible(true);
            this.host = host;
        }

        private final PluginHost host;
        private final java.lang.reflect.Field providers;

        /** Asks the site for links as the app's call {@code 7}. */
        void askForLinks(Function<Object, Object> site) throws Exception {
            askForLinks("7", null, site);
        }

        /** The same, with what the viewer's visit to the site left. */
        @SuppressWarnings("unchecked")
        void askForLinks(String id, String visit, Function<Object, Object> site) throws Exception {
            ((Map<String, Object>) providers.get(host)).put("Site", LinkStreamTest.provider(shared, 5, site));
            Map<String, Object> params = new java.util.HashMap<>(
                    Map.of("provider", "Site", "data", "film", "timeoutMs", 60000));
            if (visit != null) params.put("visit", visit);
            main.handle(Json.write(Map.of("id", id, "method", "providerLoadLinks", "params", params)));
        }

        Map<String, Object> frame() throws InterruptedException {
            Map<String, Object> frame = frames.poll(3, TimeUnit.SECONDS);
            assertNotNull(frame, "nothing was written for three seconds");
            return frame;
        }
    }

    static Rig rig(Path temp) throws Exception {
        Path runtime = Paths.get("runtime").toAbsolutePath();
        assumeTrue(Files.isRegularFile(runtime.resolve("cs3-provider-bridge.jar")), "sidecar/runtime is not built");
        return new Rig(temp, runtime);
    }

    @Test
    void aCallNobodyWaitsForIsStoppedAndTheSiteIsLeftAlone(@TempDir Path temp) throws Exception {
        Rig rig = rig(temp);
        CountDownLatch working = new CountDownLatch(1);
        CountDownLatch stopped = new CountDownLatch(1);
        rig.askForLinks(coroutine -> {
            working.countDown();
            try {
                Thread.sleep(30_000);
            } catch (InterruptedException e) {
                stopped.countDown();
            }
            return Boolean.FALSE;
        });
        assertTrue(working.await(5, TimeUnit.SECONDS));

        rig.main.handle("{\"id\":\"8\",\"method\":\"cancel\",\"params\":{\"id\":\"7\"}}");

        assertTrue(stopped.await(3, TimeUnit.SECONDS), "the site went on working for nobody");
        Map<String, Object> answer = rig.frame();
        assertEquals("7", answer.get("id"));
        assertEquals("CANCELLED", answer.get("errorKind"));

        // One that has ended already, and one that never was: nothing to stop, nothing to say.
        rig.main.handle("{\"id\":\"9\",\"method\":\"cancel\",\"params\":{\"id\":\"7\"}}");
        rig.main.handle("{\"id\":\"10\",\"method\":\"cancel\",\"params\":{\"id\":\"99\"}}");
        assertNull(rig.frames.poll(200, TimeUnit.MILLISECONDS));
    }

    @Test
    void aBrowserPageSaysWhichCallItWasOpenedFor(@TempDir Path temp) throws Exception {
        Rig rig = rig(temp);
        Object madeBefore = WebViewBridgeTest.resolver(rig.shared, "\\.m3u8");
        rig.askForLinks(coroutine -> {
            try {
                // On another thread of the provider's own coroutine.
                Class<?> contexts = Class.forName("kotlin.coroutines.CoroutineContext", true, rig.shared);
                Object own = Class.forName("kotlin.coroutines.Continuation", true, rig.shared)
                        .getMethod("getContext").invoke(coroutine);
                Object elsewhere = Class.forName("kotlinx.coroutines.Dispatchers", true, rig.shared)
                        .getMethod("getDefault").invoke(null);
                BridgeTestSupport.awaitResolve(rig.shared, madeBefore, "https://site.test/coroutine",
                        contexts.getMethod("plus", contexts).invoke(own, elsewhere));

                // As an interceptor, on a thread of the HTTP client that knows nothing of it.
                Object madeHere = WebViewBridgeTest.resolver(rig.shared, "\\.m3u8");
                Thread http = new Thread(() -> {
                    try {
                        BridgeTestSupport.awaitResolve(rig.shared, madeHere, "https://site.test/interceptor");
                    } catch (Exception e) {
                        throw new AssertionError(e);
                    }
                });
                http.start();
                http.join();
            } catch (Exception e) {
                throw new AssertionError(e);
            }
            return Boolean.TRUE;
        });

        for (String page : List.of("https://site.test/coroutine", "https://site.test/interceptor")) {
            Map<String, Object> asked = rig.frame();
            assertEquals("webview.resolve", asked.get("hostCall"));
            Map<?, ?> params = (Map<?, ?>) asked.get("params");
            assertEquals(page, params.get("url"));
            assertEquals("7", params.get("forCall"));
            rig.main.handle("{\"hostReply\":\"" + asked.get("hostId") + "\",\"ok\":true,"
                    + "\"json\":\"{\\\"ok\\\":true}\"}");
        }
        assertEquals("7", rig.frame().get("id"));
    }
}
