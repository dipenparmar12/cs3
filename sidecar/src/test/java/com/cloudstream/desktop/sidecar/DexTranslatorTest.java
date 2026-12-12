package com.cloudstream.desktop.sidecar;

import com.googlecode.d2j.dex.writer.DexFileWriter;
import com.googlecode.d2j.smali.Smali;
import org.junit.jupiter.api.Test;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;
import org.junit.jupiter.api.io.TempDir;

import java.lang.reflect.InvocationTargetException;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.*;

/**
 * The two ways one archive used to take the sidecar down with it.
 *
 * Found on a 468-archive install: StreamPlay's translation exhausted a 4 GB
 * heap on every launch, and the resulting {@code OutOfMemoryError} stalled
 * every other extension for fourteen minutes. See {@link OversizedMethods}.
 */
class DexTranslatorTest {

    private static Path archive(Path dir, String name, byte[] dex) throws Exception {
        Path cs3 = dir.resolve(name);
        try (ZipOutputStream z = new ZipOutputStream(Files.newOutputStream(cs3))) {
            z.putNextEntry(new ZipEntry("manifest.json"));
            z.write("{\"pluginClassName\":\"t.Big\",\"name\":\"Big\",\"version\":1}".getBytes(StandardCharsets.UTF_8));
            z.closeEntry();
            z.putNextEntry(new ZipEntry("classes.dex"));
            z.write(dex);
            z.closeEntry();
        }
        return cs3;
    }

    /** A class with one ordinary method and one past {@link OversizedMethods#STATEMENT_LIMIT}. */
    private static byte[] dexWithAnOversizedMethod() {
        StringBuilder smali = new StringBuilder()
                .append(".class public Lt/Big;\n.super Ljava/lang/Object;\n")
                .append(".method public static small()I\n  .registers 1\n  const/4 v0, 0x7\n  return v0\n.end method\n")
                .append(".method public static huge()I\n  .registers 2\n");
        for (int i = 0; i <= OversizedMethods.STATEMENT_LIMIT; i++) smali.append("  const/4 v0, 0x1\n");
        smali.append("  return v0\n.end method\n");
        DexFileWriter writer = new DexFileWriter();
        Smali.smaliFile("Big.smali", smali.toString(), writer);
        writer.visitEnd();
        return writer.toByteArray();
    }

    @Test
    void anOversizedMethodThrowsWhenCalledAndTheRestOfTheClassWorks(@TempDir Path dir) throws Exception {
        Path cs3 = archive(dir, "big.cs3", dexWithAnOversizedMethod());

        DexTranslator.Outcome o = new DexTranslator(dir.resolve("cache")).translate(cs3);

        // The extension is not lost over one method.
        assertTrue(o.ok(), o.failureKind() + ": " + o.failureDetail());
        try (URLClassLoader loader = new URLClassLoader(new URL[] {o.translatedJar().toUri().toURL()}, null)) {
            Class<?> big = loader.loadClass("t.Big");
            assertEquals(7, big.getMethod("small").invoke(null));
            InvocationTargetException thrown =
                    assertThrows(InvocationTargetException.class, () -> big.getMethod("huge").invoke(null));
            assertEquals("java.lang.UnsupportedOperationException", thrown.getCause().getClass().getName());
        }
    }

    /**
     * DEX 037 and later came out as Java 8 class files without stack-map frames,
     * and every method with a branch failed verification: Latanime, Netcinez,
     * OHLI24, AnimeUnity and MovieBox (2026-12-12). See {@link ClassVersions}.
     * The method has Latanime's {@code load()} shape: a guarded call, then
     * {@code this.register(new Provider())}, whose stack size dex2jar got wrong.
     */
    @Test
    void aPluginLoadShapedMethodVerifiesWhenTheDexIsVersion038(@TempDir Path dir) throws Exception {
        String smali = ".class public Lt/Big;\n.super Ljava/lang/Object;\n"
                + ".method public constructor <init>()V\n  .registers 1\n"
                + "  invoke-direct {p0}, Ljava/lang/Object;-><init>()V\n  return-void\n.end method\n"
                + ".method public register(Ljava/lang/Object;)V\n  .registers 2\n  return-void\n.end method\n"
                + ".method public load()I\n  .registers 3\n"
                + "  :start\n  invoke-static {}, Ljava/lang/System;->nanoTime()J\n  :end\n"
                + "  .catch Ljava/lang/Exception; {:start .. :end} :handler\n"
                + "  :after\n  new-instance v0, Ljava/lang/Object;\n"
                + "  invoke-direct {v0}, Ljava/lang/Object;-><init>()V\n"
                + "  invoke-virtual {p0, v0}, Lt/Big;->register(Ljava/lang/Object;)V\n"
                + "  const/4 v0, 0x1\n  return v0\n"
                + "  :handler\n  move-exception v1\n  goto :after\n.end method\n";
        DexFileWriter writer = new DexFileWriter();
        Smali.smaliFile("Big.smali", smali, writer);
        writer.visitEnd();
        byte[] dex = writer.toByteArray();
        // The format version is in the magic, which no checksum covers.
        dex[4] = '0';
        dex[5] = '3';
        dex[6] = '8';

        DexTranslator.Outcome o = new DexTranslator(dir.resolve("cache")).translate(archive(dir, "new.cs3", dex));

        assertTrue(o.ok(), o.failureKind() + ": " + o.failureDetail());
        try (URLClassLoader loader = new URLClassLoader(new URL[] {o.translatedJar().toUri().toURL()}, null)) {
            Class<?> big = loader.loadClass("t.Big");
            assertEquals(1, big.getMethod("load").invoke(big.getConstructor().newInstance()));
        }
    }

    /**
     * Gayxx ships {@code FileMoon} and {@code Filemoon}. Written through a folder
     * on Windows they were one file, and the extension failed with
     * {@code NoClassDefFoundError (wrong name)} (2026-12-12). Only a
     * case-insensitive file system shows the old bug.
     */
    @Test
    void twoClassesOneCaseApartBothSurviveTranslation(@TempDir Path dir) throws Exception {
        DexFileWriter writer = new DexFileWriter();
        for (String[] c : new String[][] {{"FileMoon", "0x1"}, {"Filemoon", "0x2"}}) {
            Smali.smaliFile(c[0] + ".smali", ".class public Lt/" + c[0] + ";\n.super Ljava/lang/Object;\n"
                    + ".method public static id()I\n  .registers 1\n  const/4 v0, " + c[1] + "\n  return v0\n.end method\n",
                    writer);
        }
        writer.visitEnd();

        DexTranslator.Outcome o = new DexTranslator(dir.resolve("cache")).translate(archive(dir, "case.cs3", writer.toByteArray()));

        assertTrue(o.ok(), o.failureKind() + ": " + o.failureDetail());
        try (URLClassLoader loader = new URLClassLoader(new URL[] {o.translatedJar().toUri().toURL()}, null)) {
            assertEquals(1, loader.loadClass("t.FileMoon").getMethod("id").invoke(null));
            assertEquals(2, loader.loadClass("t.Filemoon").getMethod("id").invoke(null));
        }
    }

    @Test
    void aStackSizeDex2jarGotWrongIsRecomputed() throws Exception {
        // What dex2jar wrote for Latanime's load(): ALOAD 0, NEW, DUP under MAXSTACK = 2.
        ClassWriter cw = new ClassWriter(0);
        cw.visit(Opcodes.V1_8, Opcodes.ACC_PUBLIC, "t/Plugin", null, "java/lang/Object", null);
        MethodVisitor init = cw.visitMethod(Opcodes.ACC_PUBLIC, "<init>", "()V", null, null);
        init.visitCode();
        init.visitVarInsn(Opcodes.ALOAD, 0);
        init.visitMethodInsn(Opcodes.INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false);
        init.visitInsn(Opcodes.RETURN);
        init.visitMaxs(1, 1);
        init.visitEnd();
        MethodVisitor register = cw.visitMethod(Opcodes.ACC_PUBLIC, "register", "(Ljava/lang/Object;)V", null, null);
        register.visitCode();
        register.visitInsn(Opcodes.RETURN);
        register.visitMaxs(0, 2);
        register.visitEnd();
        MethodVisitor load = cw.visitMethod(Opcodes.ACC_PUBLIC, "load", "()V", null, null);
        load.visitCode();
        load.visitVarInsn(Opcodes.ALOAD, 0);
        load.visitTypeInsn(Opcodes.NEW, "java/lang/Object");
        load.visitInsn(Opcodes.DUP);
        load.visitMethodInsn(Opcodes.INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false);
        load.visitMethodInsn(Opcodes.INVOKEVIRTUAL, "t/Plugin", "register", "(Ljava/lang/Object;)V", false);
        load.visitInsn(Opcodes.RETURN);
        load.visitMaxs(2, 1);
        load.visitEnd();
        cw.visitEnd();

        byte[] lowered = ClassVersions.lower(cw.toByteArray());

        assertNotNull(lowered);
        assertEquals(50, lowered[7]);
        Class<?> plugin = new ClassLoader(null) {
            Class<?> define() { return defineClass("t.Plugin", lowered, 0, lowered.length); }
        }.define();
        plugin.getMethod("load").invoke(plugin.getConstructor().newInstance());
    }

    @Test
    void anInterfaceWithADefaultMethodKeepsJava8() {
        ClassWriter cw = new ClassWriter(0);
        cw.visit(Opcodes.V1_8, Opcodes.ACC_PUBLIC | Opcodes.ACC_INTERFACE | Opcodes.ACC_ABSTRACT,
                "t/Named", null, "java/lang/Object", null);
        MethodVisitor m = cw.visitMethod(Opcodes.ACC_PUBLIC, "name", "()Ljava/lang/String;", null, null);
        m.visitCode();
        m.visitLdcInsn("x");
        m.visitInsn(Opcodes.ARETURN);
        m.visitMaxs(1, 1);
        m.visitEnd();
        cw.visitEnd();

        assertNull(ClassVersions.lower(cw.toByteArray()));
    }

    @Test
    void aClassCallingAStaticInterfaceMethodKeepsJava8() {
        ClassWriter cw = new ClassWriter(0);
        cw.visit(Opcodes.V1_8, Opcodes.ACC_PUBLIC, "t/Sorts", null, "java/lang/Object", null);
        MethodVisitor m = cw.visitMethod(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC, "order",
                "()Ljava/util/Comparator;", null, null);
        m.visitCode();
        m.visitMethodInsn(Opcodes.INVOKESTATIC, "java/util/Comparator", "naturalOrder",
                "()Ljava/util/Comparator;", true);
        m.visitInsn(Opcodes.ARETURN);
        m.visitMaxs(1, 0);
        m.visitEnd();
        cw.visitEnd();

        assertNull(ClassVersions.lower(cw.toByteArray()));
    }

    @Test
    void aFailedTranslationIsRecordedAndNotAttemptedAgain(@TempDir Path dir) throws Exception {
        Path cs3 = archive(dir, "bad.cs3", new byte[] {'d', 'e', 'x', '\n', 0, 0, 0, 0, 1, 2, 3});
        Path cache = dir.resolve("cache");
        DexTranslator translator = new DexTranslator(cache);

        DexTranslator.Outcome first = translator.translate(cs3);
        assertFalse(first.ok());
        try (Stream<Path> files = Files.list(cache)) {
            assertTrue(files.anyMatch(p -> p.toString().endsWith(DexTranslator.FAILED_SUFFIX)),
                    "the failure must be written down, or every launch pays for it again");
        }

        // Same answer, from the record — and a new translator (a new launch) reads it too.
        DexTranslator.Outcome second = new DexTranslator(cache).translate(cs3);
        assertFalse(second.ok());
        assertEquals("TRANSLATION_FAILED", second.failureKind());
        assertEquals(first.failureDetail(), second.failureDetail());

        // Clearing the cache is how a person asks for another attempt.
        translator.clearCache();
        try (Stream<Path> files = Files.list(cache)) {
            assertFalse(files.anyMatch(p -> p.toString().endsWith(DexTranslator.FAILED_SUFFIX)));
        }
    }

    @Test
    void temporaryFilesFromAnAbandonedRunAreSweptOnlyOnceTheyAreOld(@TempDir Path dir) throws Exception {
        Path cache = Files.createDirectories(dir.resolve("cache"));
        Path abandoned = Files.writeString(cache.resolve("abc.1.jar.tmp"), "x");
        Path current = Files.writeString(cache.resolve("abc.2.jar.tmp"), "x");
        Files.setLastModifiedTime(abandoned,
                java.nio.file.attribute.FileTime.fromMillis(System.currentTimeMillis() - 2 * 60 * 60 * 1000L));

        new DexTranslator(cache);

        assertFalse(Files.exists(abandoned));
        // A recent one may belong to a translation still running.
        assertTrue(Files.exists(current));
    }
}
