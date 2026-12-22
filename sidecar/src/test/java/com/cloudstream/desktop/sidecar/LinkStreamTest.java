package com.cloudstream.desktop.sidecar;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/**
 * A site's links leave the bridge one by one, while the site is still working.
 *
 * <p>They used to wait for its last one: 47 s for a link found after 1 s, and
 * none at all from a site that broke or ran out of time on the way. The call is
 * reflective, so a rename on either side compiles and simply never connects.
 */
class LinkStreamTest implements Opcodes {

    private static final String BRIDGE = "com.cloudstream.desktop.bridge.ProviderBridge";

    /** A provider whose {@code loadLinks} is {@code site}, called with the bridge's link callback. */
    private static Object provider(ClassLoader shared, Function<Object, Object> site) throws Exception {
        return provider(shared, 4, site);
    }

    /** The same, called with another of its arguments: 5 is the coroutine it runs in. */
    static Object provider(ClassLoader shared, int argument, Function<Object, Object> site) throws Exception {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(V17, ACC_PUBLIC, "TestSite", null, "com/lagradost/cloudstream3/MainAPI", null);
        cw.visitField(ACC_PUBLIC, "site", "Ljava/util/function/Function;", null, null).visitEnd();
        MethodVisitor init = cw.visitMethod(ACC_PUBLIC, "<init>", "()V", null, null);
        init.visitVarInsn(ALOAD, 0);
        init.visitMethodInsn(INVOKESPECIAL, "com/lagradost/cloudstream3/MainAPI", "<init>", "()V", false);
        init.visitInsn(RETURN);
        init.visitMaxs(0, 0);
        MethodVisitor links = cw.visitMethod(ACC_PUBLIC, "loadLinks",
                "(Ljava/lang/String;ZLkotlin/jvm/functions/Function1;Lkotlin/jvm/functions/Function1;"
                        + "Lkotlin/coroutines/Continuation;)Ljava/lang/Object;", null, null);
        links.visitVarInsn(ALOAD, 0);
        links.visitFieldInsn(GETFIELD, "TestSite", "site", "Ljava/util/function/Function;");
        links.visitVarInsn(ALOAD, argument);
        links.visitMethodInsn(INVOKEINTERFACE, "java/util/function/Function", "apply",
                "(Ljava/lang/Object;)Ljava/lang/Object;", true);
        links.visitInsn(ARETURN);
        links.visitMaxs(0, 0);
        cw.visitEnd();
        byte[] code = cw.toByteArray();
        Class<?> type = new ClassLoader(shared) {
            Class<?> define() {
                return defineClass("TestSite", code, 0, code.length);
            }
        }.define();
        Object provider = type.getConstructor().newInstance();
        type.getField("site").set(provider, site);
        return provider;
    }

    private static Object link(ClassLoader shared, String url) throws Exception {
        Class<?> kind = Class.forName("com.lagradost.cloudstream3.utils.ExtractorLinkType", true, shared);
        return Class.forName("com.lagradost.cloudstream3.utils.ExtractorLink", true, shared)
                .getConstructor(String.class, String.class, String.class, String.class, int.class,
                        kind, Map.class, String.class)
                .newInstance("Site", "Film 1080p", url, "", 1080, kind.getField("VIDEO").get(null), Map.of(), null);
    }

    @Test
    void eachLinkLeavesAsItIsFoundAndASiteThatBreaksHasStillHandedThemOver(@TempDir Path temp) throws Exception {
        Path runtime = Paths.get("runtime").toAbsolutePath();
        assumeTrue(Files.isRegularFile(runtime.resolve("cs3-provider-bridge.jar")), "sidecar/runtime is not built");
        ClassLoader shared = new PluginHost(new DexTranslator(temp.resolve("cache"), runtime), runtime).shared();

        List<String> heard = new ArrayList<>();
        List<Integer> heardWhileTheSiteWorked = new ArrayList<>();
        Object site = provider(shared, callback -> {
            try {
                var hand = Class.forName("kotlin.jvm.functions.Function1", true, shared).getMethod("invoke", Object.class);
                hand.invoke(callback, link(shared, "https://a.example/1.mkv"));
                heardWhileTheSiteWorked.add(heard.size());
                hand.invoke(callback, link(shared, "https://a.example/2.mkv"));
                heardWhileTheSiteWorked.add(heard.size());
            } catch (Exception e) {
                throw new AssertionError(e);
            }
            throw new IllegalStateException("the third host is down");
        });

        Class<?> bridge = Class.forName(BRIDGE, true, shared);
        String answer = (String) bridge
                .getMethod("loadLinks", Object.class, String.class, long.class, Consumer.class)
                .invoke(null, site, "film", 5_000L, (Consumer<String>) heard::add);

        assertEquals(List.of(1, 2), heardWhileTheSiteWorked, "each link was handed on before the next was looked for");
        assertEquals("https://a.example/1.mkv", Json.parseObject(heard.get(0)).get("url"));
        assertEquals(false, Json.parseObject(answer).get("ok"), "the failure itself is still reported");

        // The form a sidecar older than this bridge calls, and the listener of a caller that wants none.
        assertNotNull(bridge.getMethod("loadLinks", Object.class, String.class, long.class));
        String unheard = (String) bridge
                .getMethod("loadLinks", Object.class, String.class, long.class, Consumer.class)
                .invoke(null, provider(shared, callback -> Boolean.TRUE), "film", 5_000L, null);
        assertEquals(true, Json.parseObject(unheard).get("ok"));
    }
}
