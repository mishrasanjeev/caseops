/* SPDX-License-Identifier: Apache-2.0
 * CaseOps expected-old-source adapter. Liveness rules are derived from
 * Guardsquare ProGuardCORE 9.1.1, Copyright (c) 2002-2020 Guardsquare NV.
 * Its exact Apache-2.0 license and immutable source authority accompany this
 * tool. This limited adapter does not reproduce the full ProGuard pipeline.
 */
package ai.caseops.compat;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.tree.*;

/** Source-CFG-only projection of existing frame locals. No actual target input. */
public final class ExpectedFrameLiveness {
    private ExpectedFrameLiveness() {}
    public static final String SOURCE_AUTHORITY_SHA256 = "bb621dbcea42d26e3504c0d7f3a5e4f9396f920dac888a4cf358334bf2ae0645";
    private static final Object SECOND = new Object();
    private static final long MAX_WORK = 4_000_000L;
    private static void require(boolean ok, String why) {
        if (!ok) throw new ShadowCompatCore.Refusal(why);
    }
    public static final class Projection {
        private final byte[] bytes;
        private final int changedFrames, removedSlots, inspectedMethods;
        private Projection(byte[] bytes, int changedFrames, int removedSlots, int inspectedMethods) {
            this.bytes = bytes.clone(); this.changedFrames = changedFrames;
            this.removedSlots = removedSlots; this.inspectedMethods = inspectedMethods;
        }
        public byte[] bytes() { return bytes.clone(); }
        public int changedFrames() { return changedFrames; }
        public int removedSlots() { return removedSlots; }
        public int inspectedMethods() { return inspectedMethods; }
    }
    private record Handler(int start, int end, int target) {}
    private static final class Work {
        long steps;
        void add(long n) { require(n >= 0 && steps <= MAX_WORK - n, "EXPECTED_FRAME_ANALYSIS_WORK_BOUND"); steps += n; }
    }
    private static boolean wideType(Object type) {
        return Opcodes.LONG.equals(type) || Opcodes.DOUBLE.equals(type);
    }
    private static long mask(int variable, int width, int maxLocals) {
        require(variable >= 0 && width > 0 && variable <= maxLocals - width, "EXPECTED_FRAME_LOCAL_INSTRUCTION_BOUND");
        long result = 0;
        // Vendor variable visitor tracks the first slot; the existing
        // category-2 verification type preserves its second slot as a pair.
        if (variable < 64) result = 1L << variable;
        return result;
    }
    private static int label(LabelNode node, IdentityHashMap<AbstractInsnNode, Integer> positions, int count, boolean allowEnd) {
        Integer at = positions.get(node);
        require(at != null && at >= 0 && (at < count || allowEnd && at == count), "EXPECTED_FRAME_EXACT_SOURCE_LABEL_REQUIRED");
        return at;
    }
    private static int[] targets(AbstractInsnNode node, int at, int count,
                                 IdentityHashMap<AbstractInsnNode, Integer> positions) {
        int op = node.getOpcode();
        require(op != Opcodes.JSR && op != Opcodes.RET, "EXPECTED_FRAME_SUBROUTINE_NOT_SUPPORTED");
        if (node instanceof JumpInsnNode jump) {
            int target = label(jump.label, positions, count, false);
            if (op == Opcodes.GOTO) return new int[]{target};
            require((op >= Opcodes.IFEQ && op <= Opcodes.IF_ACMPNE) || op == Opcodes.IFNULL || op == Opcodes.IFNONNULL,
                    "EXPECTED_FRAME_UNKNOWN_JUMP_OPCODE");
            require(at + 1 < count, "EXPECTED_FRAME_CONDITIONAL_FALLTHROUGH");
            return new int[]{target, at + 1};
        }
        if (node instanceof TableSwitchInsnNode table) {
            int[] result = new int[table.labels.size() + 1]; result[0] = label(table.dflt, positions, count, false);
            for (int i = 0; i < table.labels.size(); i++) result[i + 1] = label(table.labels.get(i), positions, count, false);
            return result;
        }
        if (node instanceof LookupSwitchInsnNode lookup) {
            require(lookup.keys.size() == lookup.labels.size(), "EXPECTED_FRAME_SWITCH_SHAPE");
            int[] result = new int[lookup.labels.size() + 1]; result[0] = label(lookup.dflt, positions, count, false);
            for (int i = 0; i < lookup.labels.size(); i++) result[i + 1] = label(lookup.labels.get(i), positions, count, false);
            return result;
        }
        if (op == Opcodes.ATHROW || op >= Opcodes.IRETURN && op <= Opcodes.RETURN) return new int[0];
        require(op >= 0 && op <= Opcodes.IFNONNULL && at + 1 < count, "EXPECTED_FRAME_UNKNOWN_OR_FALLTHROUGH_OPCODE");
        return new int[]{at + 1};
    }
    private static int[] method(MethodNode method, Work work) {
        if ((method.access & (Opcodes.ACC_ABSTRACT | Opcodes.ACC_NATIVE)) != 0) {
            require(method.instructions.size() == 0, "EXPECTED_FRAME_ABSTRACT_BODY"); return new int[]{0, 0};
        }
        require(method.attrs == null || method.attrs.isEmpty(), "EXPECTED_FRAME_OPAQUE_METHOD_ATTRIBUTE");
        List<AbstractInsnNode> real = new ArrayList<>();
        IdentityHashMap<AbstractInsnNode, Integer> positions = new IdentityHashMap<>();
        List<FrameNode> frames = new ArrayList<>();
        for (AbstractInsnNode node : method.instructions) {
            positions.put(node, real.size());
            if (node.getOpcode() >= 0) real.add(node);
            if (node instanceof FrameNode frame) frames.add(frame);
        }
        int count = real.size(); require(count > 0 && count <= 65535, "EXPECTED_FRAME_CODE_SIZE");
        require(method.maxLocals >= 0 && method.maxLocals <= 65535, "EXPECTED_FRAME_MAX_LOCALS");
        int[][] next = new int[count][];
        long[] read = new long[count], write = new long[count], before = new long[count], after = new long[count];
        Set<Integer> requiredFrames = new java.util.HashSet<>();
        for (int i = 0; i < count; i++) {
            work.add(1); AbstractInsnNode node = real.get(i); int op = node.getOpcode();
            next[i] = targets(node, i, count, positions);
            if (node instanceof JumpInsnNode || node instanceof TableSwitchInsnNode || node instanceof LookupSwitchInsnNode)
                for (int t : next[i]) if (t != i + 1 || op == Opcodes.GOTO) requiredFrames.add(t);
            if (node instanceof VarInsnNode variable) {
                require(op >= Opcodes.ILOAD && op <= Opcodes.ALOAD || op >= Opcodes.ISTORE && op <= Opcodes.ASTORE,
                        "EXPECTED_FRAME_UNKNOWN_VARIABLE_OPCODE");
                require(!method.name.equals("<init>") || variable.var != 0 || op < Opcodes.ISTORE,
                        "EXPECTED_FRAME_CONSTRUCTOR_LOCAL0_WRITE_NOT_ADMITTED");
                int width = op == Opcodes.LLOAD || op == Opcodes.DLOAD || op == Opcodes.LSTORE || op == Opcodes.DSTORE ? 2 : 1;
                long value = mask(variable.var, width, method.maxLocals);
                if (op <= Opcodes.ALOAD) read[i] = value; else write[i] = value;
            } else if (node instanceof IincInsnNode increment) {
                require(!method.name.equals("<init>") || increment.var != 0, "EXPECTED_FRAME_CONSTRUCTOR_LOCAL0_WRITE_NOT_ADMITTED");
                read[i] = write[i] = mask(increment.var, 1, method.maxLocals);
            }
        }
        List<Handler> handlers = new ArrayList<>();
        for (TryCatchBlockNode block : method.tryCatchBlocks) {
            int start = label(block.start, positions, count, false);
            int end = label(block.end, positions, count, true);
            int target = label(block.handler, positions, count, false);
            require(start < end, "EXPECTED_FRAME_EXCEPTION_RANGE");
            handlers.add(new Handler(start, end, target)); requiredFrames.add(target);
        }
        boolean[] reachable = new boolean[count]; ArrayDeque<Integer> queue = new ArrayDeque<>(); queue.add(0);
        while (!queue.isEmpty()) {
            work.add(1); int at = queue.removeFirst(); if (reachable[at]) continue; reachable[at] = true;
            for (int t : next[at]) queue.add(t);
            for (Handler handler : handlers) { work.add(1); if (at >= handler.start && at < handler.end) queue.add(handler.target); }
        }
        for (boolean traced : reachable) require(traced, "EXPECTED_FRAME_UNREACHABLE_CODE_NOT_ADMITTED");
        Set<Integer> framed = new java.util.HashSet<>();
        for (FrameNode frame : frames) {
            require(frame.type == Opcodes.F_NEW, "EXPECTED_FRAME_EXPANDED_SOURCE_ONLY");
            int at = positions.get(frame); require(at >= 0 && at < count && framed.add(at), "EXPECTED_FRAME_UNIQUE_SOURCE_FRAME");
        }
        for (int target : requiredFrames) require(target == 0 || framed.contains(target), "EXPECTED_FRAME_NEW_FRAME_INFERENCE_NOT_ADMITTED");
        boolean changed;
        do {
            changed = false;
            for (int at = count - 1; at >= 0; at--) {
                work.add(1); long successors = 0;
                for (int t : next[at]) successors |= before[t];
                long out = after[at] | successors | write[at];
                long in = before[at] | (out & ~write[at]) | read[at];
                if (out != after[at] || in != before[at]) { after[at] = out; before[at] = in; changed = true; }
            }
            // Vendor deliberately propagates handler liveness over the WHOLE
            // protected range, before AND after stores, not only throwing ops.
            for (Handler handler : handlers) {
                long alive = before[handler.target];
                for (int at = handler.start; at < handler.end; at++) {
                    work.add(1); long in = before[at] | alive, out = after[at] | alive;
                    if (in != before[at] || out != after[at]) { before[at] = in; after[at] = out; changed = true; }
                }
            }
        } while (changed);
        int changedFrames = 0, removedSlots = 0;
        for (FrameNode frame : frames) {
            int at = positions.get(frame);
            // Explicit Code frame offset0 is distinct from vendor implicit AT_METHOD_ENTRY=-1.
            List<Object> old = frame.local == null ? List.of() : frame.local;
            List<Object> slots = new ArrayList<>();
            for (Object type : old) { slots.add(type); if (wideType(type)) slots.add(SECOND); }
            require(slots.size() <= method.maxLocals, "EXPECTED_FRAME_SOURCE_LOCAL_SLOT_EXTENT");
            List<Object> resultSlots = new ArrayList<>(Collections.nCopies(slots.size(), Opcodes.TOP));
            int lastLive = -1;
            for (int slot = 0; slot < slots.size(); slot++) {
                Object type = slots.get(slot); if (type == SECOND) continue;
                require(type instanceof Integer || type instanceof String || type instanceof LabelNode, "EXPECTED_FRAME_UNKNOWN_SOURCE_LOCAL_TYPE");
                int width = wideType(type) ? 2 : 1;
                boolean alive = !Opcodes.TOP.equals(type) && (slot >= 64 || (before[at] & 1L << slot) != 0
                        || Opcodes.UNINITIALIZED_THIS.equals(type));
                if (width == 2 && slot == 63 && !alive)
                    throw new ShadowCompatCore.Refusal("EXPECTED_FRAME_CATEGORY2_CROSS64_ANALYSIS_NOT_ADMITTED");
                if (type instanceof LabelNode && !alive)
                    throw new ShadowCompatCore.Refusal("EXPECTED_FRAME_UNINITIALIZED_OBJECT_REMOVAL_NOT_ADMITTED");
                if (alive) {
                    resultSlots.set(slot, type);
                    if (width == 2) resultSlots.set(slot + 1, SECOND);
                    lastLive = slot + width - 1;
                }
            }
            List<Object> projected = new ArrayList<>();
            for (int slot = 0; slot <= lastLive; slot++) if (resultSlots.get(slot) != SECOND) projected.add(resultSlots.get(slot));
            if (!old.equals(projected)) {
                changedFrames++;
                for (int slot = 0; slot < slots.size(); slot++)
                    if (slots.get(slot) != SECOND && !Opcodes.TOP.equals(slots.get(slot))
                            && (slot > lastLive || Opcodes.TOP.equals(resultSlots.get(slot)))) removedSlots++;
                frame.local = projected;
            }
        }
        return new int[]{changedFrames, removedSlots};
    }
    private record Code(int maxStack, int maxLocals, byte[] instructions) {}
    private static Map<String, Code> code(byte[] raw) {
        ClassReader reader = new ClassReader(raw); char[] chars = new char[reader.getMaxStringLength()];
        int p = reader.header + 6; int interfaces = reader.readUnsignedShort(p); p += 2 + 2 * interfaces;
        int fields = reader.readUnsignedShort(p); p += 2;
        for (int i = 0; i < fields; i++) {
            int attrs = reader.readUnsignedShort(p + 6); p += 8;
            for (int a = 0; a < attrs; a++) { int n = reader.readInt(p + 2); require(n >= 0 && p <= raw.length - 6 - n, "EXPECTED_FRAME_FIELD_ATTRIBUTE_EXTENT"); p += 6 + n; }
        }
        Map<String, Code> result = new LinkedHashMap<>(); int methods = reader.readUnsignedShort(p); p += 2;
        for (int i = 0; i < methods; i++) {
            String name = reader.readUTF8(p + 2, chars), desc = reader.readUTF8(p + 4, chars);
            int attrs = reader.readUnsignedShort(p + 6); p += 8;
            for (int a = 0; a < attrs; a++) {
                String attribute = reader.readUTF8(p, chars); int n = reader.readInt(p + 2);
                require(n >= 0 && p <= raw.length - 6 - n, "EXPECTED_FRAME_METHOD_ATTRIBUTE_EXTENT");
                if (attribute.equals("Code")) {
                    int start = p + 6; require(n >= 8, "EXPECTED_FRAME_CODE_HEADER"); int length = reader.readInt(start + 4);
                    require(length >= 0 && length <= n - 8, "EXPECTED_FRAME_RAW_CODE_EXTENT");
                    require(result.putIfAbsent(name + desc, new Code(reader.readUnsignedShort(start), reader.readUnsignedShort(start + 2),
                            Arrays.copyOfRange(raw, start + 8, start + 8 + length))) == null, "EXPECTED_FRAME_DUPLICATE_CODE");
                }
                p += 6 + n;
            }
        }
        return result;
    }
    public static Projection project(String entryName, byte[] expectedOldSource,
                                      ShadowCompatCore.ExpectedRole role, String sourceAuthoritySha) {
        require(SOURCE_AUTHORITY_SHA256.equals(sourceAuthoritySha) && role != null, "EXPECTED_FRAME_SOURCE_AUTHORITY_REQUIRED");
        require(expectedOldSource != null && expectedOldSource.length > 0 && expectedOldSource.length <= 2097152,
                "EXPECTED_FRAME_CLASS_BOUND");
        ShadowCompatCore.validateEntryName(entryName);
        ClassReader reader = new ClassReader(expectedOldSource); String name = reader.getClassName();
        require(entryName.equals(name + ".class") && (name.startsWith("com/google/common/") || name.startsWith("com/google/thirdparty/")),
                "EXPECTED_FRAME_QUALIFIED_OLD_SOURCE_SCOPE");
        if (role == ShadowCompatCore.ExpectedRole.KGP_20) return new Projection(expectedOldSource, 0, 0, 0);
        ClassNode node = new ClassNode(Opcodes.ASM9); reader.accept(node, ClassReader.EXPAND_FRAMES);
        require(node.attrs == null || node.attrs.isEmpty(), "EXPECTED_FRAME_OPAQUE_CLASS_ATTRIBUTE");
        for (FieldNode field : node.fields) require(field.attrs == null || field.attrs.isEmpty(), "EXPECTED_FRAME_OPAQUE_FIELD_ATTRIBUTE");
        require(node.recordComponents == null || node.recordComponents.isEmpty(), "EXPECTED_FRAME_RECORD_SCOPE_NOT_ADMITTED");
        int changed = 0, removed = 0, methods = 0; Work work = new Work();
        for (MethodNode method : node.methods) { int[] counts = method(method, work); changed += counts[0]; removed += counts[1]; methods++; }
        if (changed == 0) return new Projection(expectedOldSource, 0, 0, methods);
        // Copy the original pool to retain instruction encodings. No max/frame
        // computation flags and no hierarchy/type guessing are used.
        ClassWriter writer = new ClassWriter(reader, 0); node.accept(writer); byte[] projected = writer.toByteArray();
        require(projected.length <= 2097152, "EXPECTED_FRAME_RESULT_CLASS_BOUND");
        Map<String, Code> oldCode = code(expectedOldSource), newCode = code(projected);
        require(oldCode.keySet().equals(newCode.keySet()), "EXPECTED_FRAME_METHOD_CODE_INVENTORY_CHANGED");
        for (String key : oldCode.keySet()) {
            Code a = oldCode.get(key), b = newCode.get(key);
            require(a.maxStack == b.maxStack && a.maxLocals == b.maxLocals && Arrays.equals(a.instructions, b.instructions),
                    "EXPECTED_FRAME_INSTRUCTION_BYTES_OR_MAX_VALUES_CHANGED");
        }
        return new Projection(projected, changed, removed, methods);
    }
}
