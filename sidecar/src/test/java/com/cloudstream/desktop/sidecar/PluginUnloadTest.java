package com.cloudstream.desktop.sidecar;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;

import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/**
 * Unloading has to let go of the archive, and of everything the archive put in
 * the ecosystem's global lists.
 *
 * <p>Both failures are silent where they happen and loud somewhere else. A class
 * loader left open holds a Windows handle on the {@code .cs3}, and the next
 * update of that extension fails its rename with {@code EPERM} — measured on a
 * real install, for the one extension that fails at {@code load()} on every
 * launch. A provider left in {@code APIHolder.allProviders} after its loader is
 * closed is found later by somebody else's lookup and throws there.
 *
 * <p>The move assertions are what fail without the fix, and only on Windows,
 * which is where the bug lives: elsewhere an open file can be renamed.
 */
class PluginUnloadTest {

    private static final String BASE_PLUGIN = "com/lagradost/cloudstream3/plugins/BasePlugin";
    private static final String MAIN_API = "com/lagradost/cloudstream3/MainAPI";
    private static final String ANNOTATION = "Lcom/lagradost/cloudstream3/plugins/CloudstreamPlugin;";

    private static Path runtimeDir() {
        Path dir = Paths.get("runtime").toAbsolutePath();
        return Files.isDirectory(dir) ? dir : Paths.get("sidecar", "runtime").toAbsolutePath();
    }

    private static boolean runtimeIsBuilt(Path dir) {
        if (!Files.isDirectory(dir)) return false;
        try (var jars = Files.list(dir)) {
            return jars.anyMatch(p -> p.getFileName().toString().startsWith("library-jvm"));
        } catch (IOException e) {
            return false;
        }
    }

    private static PluginHost hostFor(Path runtime, Path temp) throws IOException {
        return new PluginHost(new DexTranslator(temp.resolve("cache"), runtime), runtime);
    }

    /** A plugin whose constructor throws, the way Ultima's load fails on desktop. */
    private static byte[] brokenPlugin() {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(Opcodes.V17, Opcodes.ACC_PUBLIC, "test/BrokenPlugin", null, BASE_PLUGIN, null);
        cw.visitAnnotation(ANNOTATION, true).visitEnd();
        MethodVisitor init = cw.visitMethod(Opcodes.ACC_PUBLIC, "<init>", "()V", null, null);
        init.visitCode();
        init.visitVarInsn(Opcodes.ALOAD, 0);
        init.visitMethodInsn(Opcodes.INVOKESPECIAL, BASE_PLUGIN, "<init>", "()V", false);
        init.visitTypeInsn(Opcodes.NEW, "java/lang/IllegalStateException");
        init.visitInsn(Opcodes.DUP);
        init.visitLdcInsn("needs the Android app");
        init.visitMethodInsn(Opcodes.INVOKESPECIAL, "java/lang/IllegalStateException",
                "<init>", "(Ljava/lang/String;)V", false);
        init.visitInsn(Opcodes.ATHROW);
        init.visitMaxs(0, 0);
        init.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    /** A plugin that registers one provider from `load()`, through the real BasePlugin. */
    private static byte[] registeringPlugin() {
        return registeringPlugin(0);
    }

    /** One whose `load()` first waits, as one asking its site does. */
    private static byte[] registeringPlugin(long waitMs) {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(Opcodes.V17, Opcodes.ACC_PUBLIC, "test/GoodPlugin", null, BASE_PLUGIN, null);
        cw.visitAnnotation(ANNOTATION, true).visitEnd();

        MethodVisitor init = cw.visitMethod(Opcodes.ACC_PUBLIC, "<init>", "()V", null, null);
        init.visitCode();
        init.visitVarInsn(Opcodes.ALOAD, 0);
        init.visitMethodInsn(Opcodes.INVOKESPECIAL, BASE_PLUGIN, "<init>", "()V", false);
        init.visitInsn(Opcodes.RETURN);
        init.visitMaxs(0, 0);
        init.visitEnd();

        MethodVisitor load = cw.visitMethod(Opcodes.ACC_PUBLIC, "load", "()V", null, null);
        load.visitCode();
        load.visitLdcInsn(waitMs);
        load.visitMethodInsn(Opcodes.INVOKESTATIC, "java/lang/Thread", "sleep", "(J)V", false);
        load.visitVarInsn(Opcodes.ALOAD, 0);
        load.visitTypeInsn(Opcodes.NEW, "test/GoodApi");
        load.visitInsn(Opcodes.DUP);
        load.visitMethodInsn(Opcodes.INVOKESPECIAL, "test/GoodApi", "<init>", "()V", false);
        load.visitMethodInsn(Opcodes.INVOKEVIRTUAL, BASE_PLUGIN, "registerMainAPI",
                "(L" + MAIN_API + ";)V", false);
        load.visitInsn(Opcodes.RETURN);
        load.visitMaxs(0, 0);
        load.visitEnd();

        cw.visitEnd();
        return cw.toByteArray();
    }

    private static byte[] provider() {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(Opcodes.V17, Opcodes.ACC_PUBLIC, "test/GoodApi", null, MAIN_API, null);
        MethodVisitor init = cw.visitMethod(Opcodes.ACC_PUBLIC, "<init>", "()V", null, null);
        init.visitCode();
        init.visitVarInsn(Opcodes.ALOAD, 0);
        init.visitMethodInsn(Opcodes.INVOKESPECIAL, MAIN_API, "<init>", "()V", false);
        init.visitInsn(Opcodes.RETURN);
        init.visitMaxs(0, 0);
        init.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    /** One that is asked its name, waits while the property is set, and then needs another class of its archive. */
    private static byte[] slowProvider() {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(Opcodes.V1_6, Opcodes.ACC_PUBLIC, "test/GoodApi", null, MAIN_API, null);
        MethodVisitor init = cw.visitMethod(Opcodes.ACC_PUBLIC, "<init>", "()V", null, null);
        init.visitCode();
        init.visitVarInsn(Opcodes.ALOAD, 0);
        init.visitMethodInsn(Opcodes.INVOKESPECIAL, MAIN_API, "<init>", "()V", false);
        init.visitInsn(Opcodes.RETURN);
        init.visitMaxs(0, 0);
        init.visitEnd();

        MethodVisitor name = cw.visitMethod(Opcodes.ACC_PUBLIC, "getName", "()Ljava/lang/String;", null, null);
        name.visitCode();
        org.objectweb.asm.Label quick = new org.objectweb.asm.Label();
        name.visitLdcInsn("cs3.test.wait");
        name.visitMethodInsn(Opcodes.INVOKESTATIC, "java/lang/Boolean", "getBoolean", "(Ljava/lang/String;)Z", false);
        name.visitJumpInsn(Opcodes.IFEQ, quick);
        name.visitLdcInsn(3_000L);
        name.visitMethodInsn(Opcodes.INVOKESTATIC, "java/lang/Thread", "sleep", "(J)V", false);
        name.visitFieldInsn(Opcodes.GETSTATIC, "test/Later", "NAME", "Ljava/lang/String;");
        name.visitInsn(Opcodes.ARETURN);
        name.visitLabel(quick);
        name.visitLdcInsn("Good");
        name.visitInsn(Opcodes.ARETURN);
        name.visitMaxs(0, 0);
        name.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    private static byte[] later() {
        ClassWriter cw = new ClassWriter(0);
        cw.visit(Opcodes.V17, Opcodes.ACC_PUBLIC, "test/Later", null, "java/lang/Object", null);
        cw.visitField(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC | Opcodes.ACC_FINAL, "NAME",
                "Ljava/lang/String;", null, "from the old version").visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    private static Path jar(Path dir, String name, Object... entries) throws IOException {
        Path file = dir.resolve(name);
        try (ZipOutputStream zip = new ZipOutputStream(Files.newOutputStream(file))) {
            for (int i = 0; i < entries.length; i += 2) {
                zip.putNextEntry(new ZipEntry((String) entries[i]));
                zip.write((byte[]) entries[i + 1]);
                zip.closeEntry();
            }
        }
        return file;
    }

    /** Every provider in the shared APIHolder whose `sourcePlugin` names this archive. */
    private static long registeredFrom(PluginHost host, Path archive) throws Exception {
        ClassLoader shared = host.shared();
        Class<?> holder = Class.forName("com.lagradost.cloudstream3.APIHolder", true, shared);
        Class<?> mainApi = Class.forName("com.lagradost.cloudstream3.MainAPI", true, shared);
        Method source = mainApi.getMethod("getSourcePlugin");
        Object inst = holder.getField("INSTANCE").get(null);
        List<?> all = (List<?>) holder.getMethod("getAllProviders").invoke(inst);
        String stamp = archive.toAbsolutePath().toString();
        long count = 0;
        for (Object provider : List.copyOf(all)) {
            if (stamp.equals(source.invoke(provider))) count++;
        }
        return count;
    }

    @Test
    void aLoadThatFailsReleasesTheArchive(@TempDir Path temp) throws Exception {
        Path runtime = runtimeDir();
        assumeTrue(runtimeIsBuilt(runtime), "sidecar/runtime is not built");

        Path archive = jar(temp, "Broken.cs3", "test/BrokenPlugin.class", brokenPlugin());
        PluginHost host = hostFor(runtime, temp);

        assertThrows(Exception.class, () -> host.load("broken", archive, false));
        assertFalse(host.loadedPluginIds().contains("broken"));

        // An update replaces the archive in place. With the loader leaked this
        // throws "being used by another process" on Windows.
        archive.toFile().setWritable(true);
        Files.move(archive, temp.resolve("Broken.cs3.moved"));
    }

    @Test
    void unloadWithdrawsWhatThePluginRegisteredAndReleasesTheArchive(@TempDir Path temp)
            throws Exception {
        Path runtime = runtimeDir();
        assumeTrue(runtimeIsBuilt(runtime), "sidecar/runtime is not built");

        Path archive = jar(temp, "Good.cs3",
                "test/GoodPlugin.class", registeringPlugin(),
                "test/GoodApi.class", provider());
        PluginHost host = hostFor(runtime, temp);

        PluginHost.Loaded loaded = host.load("good", archive, false);
        assertEquals(1, loaded.providers().size(), "the fixture registers exactly one provider");
        assertEquals(1, registeredFrom(host, archive));

        assertTrue(host.unload("good"));
        assertEquals(0, registeredFrom(host, archive),
                "the provider outlived its unload and would be found by later lookups");

        archive.toFile().setWritable(true);
        Files.move(archive, temp.resolve("Good.cs3.moved"));
    }

    /**
     * Loading an id that is already loaded replaces it rather than leaking the
     * first copy — the host can ask for this after it has lost track of what
     * the JVM holds, and each leaked copy is another handle on the archive.
     */
    @Test
    void loadingTwiceReplacesTheFirstCopy(@TempDir Path temp) throws Exception {
        Path runtime = runtimeDir();
        assumeTrue(runtimeIsBuilt(runtime), "sidecar/runtime is not built");

        Path archive = jar(temp, "Good.cs3",
                "test/GoodPlugin.class", registeringPlugin(),
                "test/GoodApi.class", provider());
        PluginHost host = hostFor(runtime, temp);

        host.load("good", archive, false);
        host.load("good", archive, false);
        assertEquals(1, registeredFrom(host, archive), "the first copy's provider was left behind");

        assertTrue(host.unload("good"));
        archive.toFile().setWritable(true);
        Files.move(archive, temp.resolve("Good.cs3.moved"));
    }

    /**
     * An update (2026: the old version was closed first, and every search until
     * the new one was ready found the source missing).
     */
    @Test
    void theOldVersionAnswersUntilTheNewOneIsReady(@TempDir Path temp) throws Exception {
        Path runtime = runtimeDir();
        assumeTrue(runtimeIsBuilt(runtime), "sidecar/runtime is not built");

        Path first = jar(temp, "Good.1.cs3",
                "test/GoodPlugin.class", registeringPlugin(0),
                "test/GoodApi.class", provider());
        Path second = jar(temp, "Good.2.cs3",
                "test/GoodPlugin.class", registeringPlugin(1_500),
                "test/GoodApi.class", provider());
        PluginHost host = hostFor(runtime, temp);
        host.load("good", first, false);
        String name = host.providerNames().iterator().next();

        var update = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            var loading = update.submit(() -> host.load("good", second, false));
            Thread.sleep(700);
            assertFalse(loading.isDone(), "the new version is still in its load()");
            assertEquals(java.util.Set.of(name), host.providerNames(), "the old version is still offered");
            assertNotNull(host.describeProviderJson(name), "and still answers");
            loading.get(10, java.util.concurrent.TimeUnit.SECONDS);
        } finally {
            update.shutdownNow();
        }
        assertEquals(java.util.Set.of(name), host.providerNames());
        assertEquals(0, registeredFrom(host, first), "the old version's provider was left behind");
        assertEquals(1, registeredFrom(host, second));
        first.toFile().setWritable(true);
        Files.move(first, temp.resolve("Good.1.cs3.moved"));
    }

    @Test
    void aNewVersionThatCannotBeLoadedLeavesTheOldOneWorking(@TempDir Path temp) throws Exception {
        Path runtime = runtimeDir();
        assumeTrue(runtimeIsBuilt(runtime), "sidecar/runtime is not built");

        Path good = jar(temp, "Good.1.cs3",
                "test/GoodPlugin.class", registeringPlugin(0),
                "test/GoodApi.class", provider());
        Path broken = jar(temp, "Good.2.cs3", "test/BrokenPlugin.class", brokenPlugin());
        PluginHost host = hostFor(runtime, temp);
        host.load("good", good, false);
        String name = host.providerNames().iterator().next();

        assertThrows(Exception.class, () -> host.load("good", broken, false));
        assertEquals(java.util.Set.of(name), host.providerNames());
        assertNotNull(host.describeProviderJson(name));
        assertEquals(1, registeredFrom(host, good));
    }

    /** An extension that asks its site inside load() held up every other load, and the search waiting for it. */
    @Test
    void anAwaitedLoadPassesASlowOne(@TempDir Path temp) throws Exception {
        Path runtime = runtimeDir();
        assumeTrue(runtimeIsBuilt(runtime), "sidecar/runtime is not built");

        Path slow = jar(temp, "Slow.cs3",
                "test/GoodPlugin.class", registeringPlugin(3_000),
                "test/GoodApi.class", provider());
        Path quick = jar(temp, "Quick.cs3",
                "test/GoodPlugin.class", registeringPlugin(0),
                "test/GoodApi.class", provider());
        PluginHost host = hostFor(runtime, temp);
        host.load("warm", quick, false);
        host.unload("warm");

        var background = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            var loading = background.submit(() -> host.load("slow", slow, false));
            Thread.sleep(700);
            long began = System.nanoTime();
            PluginHost.Loaded loaded = host.load("quick", quick, true);
            long took = (System.nanoTime() - began) / 1_000_000;
            assertTrue(took < 1_500, "waited " + took + " ms for somebody else's load()");
            assertEquals(1, loaded.providers().size());
            assertFalse(loading.isDone());
            // Overlapping, and still each credited with its own provider only.
            assertEquals(1, loading.get(10, java.util.concurrent.TimeUnit.SECONDS).providers().size());
            assertTrue(host.unload("quick"));
            assertEquals(0, registeredFrom(host, quick));
            assertEquals(1, registeredFrom(host, slow));
        } finally {
            background.shutdownNow();
        }
    }

    /** A search that was inside the old version finishes there, and only then is its archive let go. */
    @Test
    void aCallUnderWayFinishesOnTheVersionItBeganWith(@TempDir Path temp) throws Exception {
        Path runtime = runtimeDir();
        assumeTrue(runtimeIsBuilt(runtime), "sidecar/runtime is not built");

        Path first = jar(temp, "Good.1.cs3",
                "test/GoodPlugin.class", registeringPlugin(),
                "test/GoodApi.class", slowProvider(),
                "test/Later.class", later());
        Path second = jar(temp, "Good.2.cs3",
                "test/GoodPlugin.class", registeringPlugin(),
                "test/GoodApi.class", slowProvider());
        PluginHost host = hostFor(runtime, temp);
        host.load("good", first, false);

        var caller = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            System.setProperty("cs3.test.wait", "true");
            var call = caller.submit(() -> host.describeProviderJson("Good"));
            Thread.sleep(500);
            System.clearProperty("cs3.test.wait");

            host.load("good", second, false);
            assertFalse(call.isDone(), "the call is still inside the old version");
            assertTrue(host.describeProviderJson("Good").contains("\"Good\""), "the new version answers already");
            String answer = call.get(10, java.util.concurrent.TimeUnit.SECONDS);
            assertTrue(answer.contains("from the old version"), answer);
        } finally {
            System.clearProperty("cs3.test.wait");
            caller.shutdownNow();
        }
        Thread.sleep(100);
        first.toFile().setWritable(true);
        Files.move(first, temp.resolve("Good.1.cs3.moved"));
    }
}
