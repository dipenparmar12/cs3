package com.cloudstream.desktop.sidecar;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.net.InetSocketAddress;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * A viewer who signed in to a source's site is signed in for that source, for
 * that site, and for nothing else.
 *
 * <p>The site is a server on this computer, called {@code 127.0.0.1}; the other
 * host a page sends on to is the same server under the name {@code localhost}.
 */
class SiteVisitTest {

    private HttpServer server;
    private int port;
    /** Path, cookies and agent of every request that arrived. */
    private final List<String> seen = new CopyOnWriteArrayList<>();

    @BeforeEach
    void open() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        port = server.getAddress().getPort();
        server.createContext("/", exchange -> {
            String path = exchange.getRequestURI().getPath();
            var headers = exchange.getRequestHeaders();
            seen.add(path + " | " + headers.getFirst("Cookie") + " | " + headers.getFirst("User-Agent"));
            if (path.equals("/away")) headers(exchange, "http://localhost:" + port + "/elsewhere");
            exchange.sendResponseHeaders(path.equals("/away") ? 302 : 200, -1);
            exchange.close();
        });
        server.start();
    }

    private static void headers(com.sun.net.httpserver.HttpExchange exchange, String location) {
        exchange.getResponseHeaders().add("Location", location);
    }

    @AfterEach
    void close() {
        server.stop(0);
    }

    /** One request of an extension: made in its coroutine, sent on a thread of the HTTP client. */
    private Function<Object, Object> asks(CallIdentityTest.Rig rig, String path, String ownCookie) {
        return coroutine -> {
            try {
                Object app = type(rig, "com.lagradost.cloudstream3.MainActivityKt").getMethod("getApp").invoke(null);
                Object client = app.getClass().getMethod("getBaseClient").invoke(app);
                // As the library does for every request.
                client = call(call(client, "newBuilder"), "build");
                Class<?> builders = type(rig, "okhttp3.Request$Builder");
                Object builder = builders.getConstructor().newInstance();
                builders.getMethod("url", String.class).invoke(builder, "http://127.0.0.1:" + port + path);
                builders.getMethod("header", String.class, String.class).invoke(builder, "User-Agent", "extension");
                if (ownCookie != null) {
                    builders.getMethod("header", String.class, String.class).invoke(builder, "Cookie", ownCookie);
                }
                Object request = call(builder, "build");
                Object made = client.getClass().getMethod("newCall", type(rig, "okhttp3.Request")).invoke(client, request);
                Throwable[] failed = new Throwable[1];
                Thread http = new Thread(() -> {
                    try {
                        call(type(rig, "okhttp3.Call").getMethod("execute").invoke(made), "close");
                    } catch (Throwable t) {
                        failed[0] = t;
                    }
                });
                http.start();
                http.join();
                if (failed[0] != null) throw new AssertionError(failed[0]);
            } catch (ReflectiveOperationException | InterruptedException e) {
                throw new AssertionError(e);
            }
            return Boolean.TRUE;
        };
    }

    private static Class<?> type(CallIdentityTest.Rig rig, String name) throws ClassNotFoundException {
        return Class.forName(name, true, rig.shared);
    }

    private static Object call(Object on, String method) throws ReflectiveOperationException {
        return on.getClass().getMethod(method).invoke(on);
    }

    private static String visit() {
        return Json.write(Map.of("userAgent", "browser", "cookies", List.of(
                Map.of("name", "session", "value", "me", "domain", "127.0.0.1", "path", "/", "hostOnly", true, "secure", false),
                Map.of("name", "admin", "value", "x", "domain", "127.0.0.1", "path", "/admin", "hostOnly", true, "secure", false),
                Map.of("name", "locked", "value", "x", "domain", "127.0.0.1", "path", "/", "hostOnly", true, "secure", true),
                Map.of("name", "other", "value", "x", "domain", "localhost.test", "path", "/", "hostOnly", true, "secure", false))));
    }

    @Test
    void aSignInGoesWithTheSourceItWasMadeForAndToThatSiteOnly(@TempDir Path temp) throws Exception {
        CallIdentityTest.Rig rig = CallIdentityTest.rig(temp);

        rig.askForLinks("1", visit(), asks(rig, "/film", null));
        assertEquals("1", rig.frame().get("id"));
        // The page sends on to another host, which must not learn who the viewer is.
        rig.askForLinks("2", visit(), asks(rig, "/away", null));
        assertEquals("2", rig.frame().get("id"));
        // What the extension sends itself stands, and the rest is added to it.
        rig.askForLinks("3", visit(), asks(rig, "/own", "session=its-own; theme=dark"));
        assertEquals("3", rig.frame().get("id"));
        // Another source, on the same worker threads, right after.
        rig.askForLinks("4", null, asks(rig, "/stranger", null));
        assertEquals("4", rig.frame().get("id"));

        assertEquals(List.of(
                "/film | session=me | browser",
                "/away | session=me | browser",
                "/elsewhere | null | extension",
                "/own | session=its-own; theme=dark | extension",
                "/stranger | null | extension"), seen);
    }
}
