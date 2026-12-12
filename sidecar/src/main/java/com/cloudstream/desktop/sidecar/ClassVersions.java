package com.cloudstream.desktop.sidecar;

import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassVisitor;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Stream;

/**
 * Java 6 class files, with sound stack sizes, for every translated class that
 * needs nothing newer.
 *
 * <p>dex2jar writes Java 8 (version 52) for a whole archive once its DEX format
 * is 037 or newer, never writes stack-map frames, and in that output also gets
 * some methods' maximum stack size wrong. Since Java 7 a class file must carry
 * frames, so every method with a branch failed verification:
 * {@code VerifyError: Expecting a stackmap frame at branch target 10} in
 * {@code Plugin.load} of Latanime, Netcinez, OHLI24, AnimeUnity and MovieBox
 * (2026-12-12; DEX 037 and 038). Version 50 lets the JVM fall back to the
 * type-inference verifier, which is how every other translation loads, but
 * that verifier refused Latanime's {@code load} too: {@code MAXSTACK = 2} for
 * {@code ALOAD 0, NEW, DUP}. So the class is rewritten at version 50 with its
 * sizes recomputed.
 *
 * <p>A class that does need version 52 keeps it: default or static interface
 * methods, a static or super call to an interface's method, invokedynamic,
 * method handle or method type constants.
 */
final class ClassVersions {

    private static final int JAVA_8 = 52;

    private ClassVersions() { }

    /** Rewrites every eligible class file under {@code classFolder}; returns how many. */
    static int lowerWherePossible(Path classFolder) throws IOException {
        List<Path> classes;
        try (Stream<Path> files = Files.walk(classFolder)) {
            classes = files.filter(p -> p.toString().endsWith(".class")).toList();
        }
        int lowered = 0;
        for (Path file : classes) {
            byte[] rewritten = lower(Files.readAllBytes(file));
            if (rewritten != null) {
                Files.write(file, rewritten);
                lowered++;
            }
        }
        return lowered;
    }

    /** The class at version 50 with recomputed sizes, or null when it must stay as it is. */
    static byte[] lower(byte[] bytes) {
        if (bytes.length < 8 || (((bytes[6] & 0xff) << 8) | (bytes[7] & 0xff)) != JAVA_8) return null;
        ClassReader reader = new ClassReader(bytes);
        if (needsJava8(reader)) return null;
        // COMPUTE_MAXS needs no class hierarchy, unlike COMPUTE_FRAMES.
        ClassWriter writer = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        reader.accept(new ClassVisitor(Opcodes.ASM9, writer) {
            @Override
            public void visit(int version, int access, String name, String signature,
                              String superName, String[] interfaces) {
                super.visit(Opcodes.V1_6, access, name, signature, superName, interfaces);
            }
        }, 0);
        return writer.toByteArray();
    }

    private static boolean needsJava8(ClassReader reader) {
        for (int i = 1; i < reader.getItemCount(); i++) {
            int item = reader.getItem(i);
            if (item == 0) continue; // the second slot of a long or a double
            int tag = reader.readByte(item - 1);
            // MethodHandle, MethodType, Dynamic, InvokeDynamic: an invokedynamic needs the last.
            if (tag == 15 || tag == 16 || tag == 17 || tag == 18) return true;
        }
        boolean isInterface = (reader.getAccess() & Opcodes.ACC_INTERFACE) != 0;
        boolean[] needs = { false };
        MethodVisitor calls = new MethodVisitor(Opcodes.ASM9) {
            @Override
            public void visitMethodInsn(int opcode, String owner, String name, String descriptor,
                                        boolean onInterface) {
                // Before Java 8 these may name only a class's method, never an interface's.
                if (onInterface && (opcode == Opcodes.INVOKESTATIC || opcode == Opcodes.INVOKESPECIAL)) {
                    needs[0] = true;
                }
            }
        };
        reader.accept(new ClassVisitor(Opcodes.ASM9) {
            @Override
            public MethodVisitor visitMethod(int access, String name, String descriptor,
                                             String signature, String[] exceptions) {
                if (isInterface && (access & Opcodes.ACC_ABSTRACT) == 0 && !"<clinit>".equals(name)) {
                    needs[0] = true;
                }
                return calls;
            }
        }, ClassReader.SKIP_DEBUG | ClassReader.SKIP_FRAMES);
        return needs[0];
    }
}
