/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.objectweb.asm.AnnotationVisitor;
import org.objectweb.asm.Attribute;
import org.objectweb.asm.ByteVector;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.tree.ClassNode;

/** Benign ordinary fixtures only. SOURCE ONLY until the owner admits javac/java. */
public final class ShadowCompatCoreFixtures {
    private static final Map<String, String> RULES = ShadowCompatCore.relocationRules();
    private static int assertions;
    private static void check(boolean condition, String label) {
        assertions++; if (!condition) throw new AssertionError(label);
    }
    private static void refuse(Runnable operation, String label) {
        assertions++;
        try { operation.run(); }
        catch (ShadowCompatCore.Refusal expected) { return; }
        throw new AssertionError("EXPECTED_REFUSAL:" + label);
    }
    private static byte[] text(String value) { return value.getBytes(StandardCharsets.UTF_8); }
    private static byte[] fixture(String name, int answer, String sourceName, boolean opaque, boolean unusedPool) {
        ClassWriter writer = new ClassWriter(0);
        if (unusedPool) writer.newUTF8("unused ordinary fixture constant");
        writer.visit(Opcodes.V1_8, Opcodes.ACC_PUBLIC, name, null, "java/lang/Object", null);
        writer.visitSource(sourceName, "ordinary source debug data");
        writer.visitField(Opcodes.ACC_PUBLIC, "dependency", "[Lcom/google/common/Dependency;",
                "[Lcom/google/common/Dependency;", null).visitEnd();
        writer.visitField(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC | Opcodes.ACC_FINAL, "literal", "Ljava/lang/String;", null,
                "[Lcom.google.common.Dependency;").visitEnd();
        AnnotationVisitor annotation = writer.visitAnnotation("Lcom/google/common/Marker;", true);
        annotation.visit("value", "com.google.common.Dependency"); annotation.visitEnd();
        MethodVisitor method = writer.visitMethod(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC, "answer", "()I", null, null);
        method.visitCode(); method.visitLdcInsn(answer); method.visitInsn(Opcodes.IRETURN);
        method.visitMaxs(1, 0); method.visitEnd();
        if (opaque) writer.visitAttribute(new FixtureOpaqueAttribute());
        writer.visitEnd(); return writer.toByteArray();
    }
    private static final class FixtureOpaqueAttribute extends Attribute {
        FixtureOpaqueAttribute() { super("CaseOpsOrdinaryFixtureAttribute"); }
        @Override protected ByteVector write(ClassWriter writer, byte[] code, int length, int stack, int locals) {
            return new ByteVector().putInt(7);
        }
    }
    private static byte[] plainFixture(String name) {
        ClassWriter writer = new ClassWriter(0);
        writer.newUTF8("unused constant must remain when no relocation occurred");
        writer.visit(Opcodes.V1_8, Opcodes.ACC_PUBLIC, name, null, "java/lang/Object", null);
        writer.visitSource("Plain.java", null); writer.visitEnd(); return writer.toByteArray();
    }
    private static ShadowCompatCore.EntrySummary summary(String name, byte[] bytes) {
        return new ShadowCompatCore.EntrySummary(name, ShadowCompatCore.sha256(bytes), bytes.length, 0100644);
    }
    private static ShadowCompatCore.Replacement replacement(ShadowCompatCore.ProjectedEntry entry, String source) {
        return new ShadowCompatCore.Replacement(entry.summary(0100644), source);
    }
    private static void namesAndClasses() {
        check(ShadowCompatCore.mapName("com.google.common.Fixture", RULES).equals("org.jetbrains.kotlin.com.google.common.Fixture"), "dotted");
        check(ShadowCompatCore.mapName("com/google/common/Fixture", RULES).equals("org/jetbrains/kotlin/com/google/common/Fixture"), "slash");
        check(ShadowCompatCore.mapName("[Lcom/google/common/Fixture;", RULES).equals("[Lorg/jetbrains/kotlin/com/google/common/Fixture;"), "array and trailing semicolon");
        check(ShadowCompatCore.mapName("(Lcom/google/common/A;Lcom/google/thirdparty/B;)", RULES).equals("(Lorg/jetbrains/kotlin/com/google/common/A;Lorg/jetbrains/kotlin/com/google/thirdparty/B;)"), "multiple descriptor parts");
        check(ShadowCompatCore.mapName("/com/google/common/data.properties", RULES).equals("/org/jetbrains/kotlin/com/google/common/data.properties"), "leading slash literal");
        check(ShadowCompatCore.mapName("com.google.commonality.Fixture", RULES).equals("org.jetbrains.kotlin.com.google.commonality.Fixture"), "faithful SimpleRelocator prefix behavior");
        byte[] input = fixture("com/google/common/Fixture", 42, "Fixture.java", false, false);
        var output = ShadowCompatCore.relocateClass("com/google/common/Fixture.class", input, RULES);
        check(output.outputName().equals("org/jetbrains/kotlin/com/google/common/Fixture.class") && output.changed(), "class path");
        ClassNode node = new ClassNode(); new ClassReader(output.bytes()).accept(node, 0);
        check(node.fields.get(0).desc.equals("[Lorg/jetbrains/kotlin/com/google/common/Dependency;"), "field descriptor");
        check(node.fields.get(0).signature.equals("[Lorg/jetbrains/kotlin/com/google/common/Dependency;"), "generic signature");
        check(node.fields.get(1).value.equals("[Lorg.jetbrains.kotlin.com.google.common.Dependency;"), "literal");
        check(node.visibleAnnotations.get(0).desc.equals("Lorg/jetbrains/kotlin/com/google/common/Marker;"), "annotation");
        check(node.sourceFile.equals("Fixture.java") && node.sourceDebug.equals("ordinary source debug data"), "debug retained");
        var multi = ShadowCompatCore.relocateClass("META-INF/versions/11/com/google/common/Fixture.class", input, RULES);
        check(multi.outputName().equals("META-INF/versions/11/" + output.outputName()), "multi-release path");
        byte[] plain = fixture("ordinary/Fixture", 42, "Fixture.java", false, true);
        // Its harmless annotation/field/literal deliberately references Guava, so it must remap.
        check(ShadowCompatCore.relocateClass("ordinary/Fixture.class", plain, RULES).changed(), "references outside owned package are visible");
        byte[] untouched = plainFixture("ordinary/Plain");
        var unchanged = ShadowCompatCore.relocateClass("ordinary/Plain.class", untouched, RULES);
        check(!unchanged.changed() && Arrays.equals(untouched, unchanged.bytes()), "no relocation preserves every original byte including unused pool");
        refuse(() -> ShadowCompatCore.relocateClass("wrong/Name.class", input, RULES), "class path identity");
        refuse(() -> ShadowCompatCore.relocateClass("com/google/common/Fixture.class",
                fixture("com/google/common/Fixture", 42, "Fixture.java", true, false), RULES), "opaque attributes refused");
        refuse(() -> ShadowCompatCore.mapName("com.google.common.Fixture", Map.of("unrelated", "changed")), "unknown rules");
    }
    private static void javaStringLiterals() {
        // Ordinary Java String constants, not file names or executable fixtures.
        String isolated = new String(new char[] {(char) 0xd800});
        String low = new String(new char[] {(char) 0xdc00});
        check(ShadowCompatCore.mapName(isolated, RULES).equals(isolated), "unpaired high surrogate is unchanged Java literal");
        check(ShadowCompatCore.mapName(low, RULES).equals(low), "unpaired low surrogate is unchanged Java literal");
        String prefixed = "com.google.common." + isolated + low + isolated;
        String expected = "org.jetbrains.kotlin.com.google.common." + isolated + low + isolated;
        check(ShadowCompatCore.mapName(prefixed, RULES).equals(expected), "mapped prefix preserves every UTF16 code unit");
        ClassWriter writer = new ClassWriter(0);
        writer.visit(Opcodes.V1_8, Opcodes.ACC_PUBLIC, "ordinary/Literal", null, "java/lang/Object", null);
        writer.visitField(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC | Opcodes.ACC_FINAL,
                "isolated", "Ljava/lang/String;", null, isolated).visitEnd();
        writer.visitField(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC | Opcodes.ACC_FINAL,
                "prefixed", "Ljava/lang/String;", null, prefixed).visitEnd();
        writer.visitEnd(); byte[] original = writer.toByteArray();
        var projected = ShadowCompatCore.relocateClass("ordinary/Literal.class", original, RULES);
        ClassNode node = new ClassNode(); new ClassReader(projected.bytes()).accept(node, 0);
        check(node.fields.get(0).value.equals(isolated), "modified UTF8 field value remains exact");
        check(node.fields.get(1).value.equals(expected), "modified UTF8 prefixed field value maps exactly");
        ClassWriter unchangedWriter = new ClassWriter(0);
        unchangedWriter.visit(Opcodes.V1_8, Opcodes.ACC_PUBLIC, "ordinary/UnchangedLiteral", null, "java/lang/Object", null);
        unchangedWriter.visitField(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC | Opcodes.ACC_FINAL,
                "isolated", "Ljava/lang/String;", null, isolated).visitEnd();
        unchangedWriter.visitEnd(); byte[] unchanged = unchangedWriter.toByteArray();
        check(Arrays.equals(unchanged, ShadowCompatCore.relocateClass("ordinary/UnchangedLiteral.class", unchanged, RULES).bytes()),
                "unmapped surrogate class preserves every original byte");
        refuse(() -> ShadowCompatCore.validateEntryName("ordinary/" + isolated + ".class"), "archive names retain strict UTF8");
        refuse(() -> ShadowCompatCore.relocateResource("ordinary/" + low + ".txt", text("ordinary"), RULES), "resource names retain strict UTF8");
    }
    private static void origins() {
        byte[] old = fixture("com/google/common/Owned", 42, "Owned.java", false, false);
        var expected = ShadowCompatCore.relocateClass("com/google/common/Owned.class", old, RULES);
        var proof = ShadowCompatCore.verifyOldOrigin(expected.outputName(), expected.bytes(), expected);
        check(proof.exactRawBytes() && proof.canonicalSha256() != null, "whole class origin");
        // Unreferenced pool constants are allowed to normalize; no class field is removed.
        ClassReader original = new ClassReader(expected.bytes());
        ClassWriter copiedPool = new ClassWriter(original, 0);
        copiedPool.newUTF8("extra unused ordinary fixture constant");
        original.accept(copiedPool, 0); byte[] differentPool = copiedPool.toByteArray();
        var normalizedProof = ShadowCompatCore.verifyOldOrigin(expected.outputName(), differentPool, expected);
        check(!Arrays.equals(differentPool, expected.bytes()) && !normalizedProof.exactRawBytes()
                && normalizedProof.canonicalSha256().equals(proof.canonicalSha256()), "pool normalization without dropping class fields");
        var changedMethod = ShadowCompatCore.relocateClass("com/google/common/Owned.class",
                fixture("com/google/common/Owned", 43, "Owned.java", false, false), RULES);
        refuse(() -> ShadowCompatCore.verifyOldOrigin(expected.outputName(), changedMethod.bytes(), expected), "method difference");
        var changedDebug = ShadowCompatCore.relocateClass("com/google/common/Owned.class",
                fixture("com/google/common/Owned", 42, "Different.java", false, false), RULES);
        refuse(() -> ShadowCompatCore.verifyOldOrigin(expected.outputName(), changedDebug.bytes(), expected), "debug difference");
        var resource = ShadowCompatCore.relocateResource("com/google/common/data.txt", text("unchanged bytes\n"), RULES);
        check(ShadowCompatCore.verifyOldOrigin(resource.outputName(), resource.bytes(), resource).exactRawBytes(), "resource origin");
        refuse(() -> ShadowCompatCore.verifyOldOrigin(resource.outputName(), text("different"), resource), "resource difference");
    }
    private static void services() {
        var result = ShadowCompatCore.mergeServices("META-INF/services/com.google.common.Service", List.of(
                text("com.google.common.Provider\r\n# retained comment\r\n\r\n"),
                text("com.google.common.Provider\ncom.google.thirdparty.Provider\n")), RULES);
        check(result.outputName().equals("META-INF/services/org.jetbrains.kotlin.com.google.common.Service"), "service name");
        check(new String(result.bytes(), StandardCharsets.UTF_8).equals("org.jetbrains.kotlin.com.google.common.Provider\n# retained comment\n\norg.jetbrains.kotlin.com.google.thirdparty.Provider"), "service ordered set, comments and empty line");
        var literal = ShadowCompatCore.mergeServices("META-INF/services/com.google.common.Service", List.of(text("[Lcom.google.common.NotAProvider;\n")), RULES);
        check(new String(literal.bytes(), StandardCharsets.UTF_8).equals("[Lcom.google.common.NotAProvider;"), "service is plain relocateClass, not descriptor remapper");
        refuse(() -> ShadowCompatCore.mergeServices("META-INF/services/org.codehaus.groovy.runtime.ExtensionModule", List.of(text("x")), RULES), "vendor service exclusion");
    }
    private static void plans() {
        var projected = ShadowCompatCore.relocateClass("com/google/common/Owned.class", fixture("com/google/common/Owned", 42, "Owned.java", false, false), RULES);
        var proof = ShadowCompatCore.verifyOldOrigin(projected.outputName(), projected.bytes(), projected);
        var patch = replacement(projected, "patched-guava:Owned");
        var keep = summary("kotlin/Untouched.class", fixture("kotlin/Untouched", 7, "Untouched.java", false, false));
        var service = summary("META-INF/services/unrelated.Service", text("unrelated.Provider\n"));
        List<ShadowCompatCore.EntrySummary> base = List.of(keep, service, projected.summary(0100644));
        var plan = ShadowCompatCore.deterministicEntryPlan(base, List.of(proof), List.of(patch), List.of(), ShadowCompatCore.Mode.FULL_KOTLIN_ARTIFACT, Set.of());
        check(plan.size() == 3 && plan.stream().filter(x -> x.action() == ShadowCompatCore.Action.KEEP_EXACT).count() == 2, "unowned kept");
        check(plan.stream().filter(x -> x.name().equals(service.name())).findFirst().orElseThrow().expectedOutput().sha256().equals(service.sha256()), "unowned service bytes exact");
        List<String> names = plan.stream().map(ShadowCompatCore.PlanEntry::name).toList();
        List<String> sorted = new ArrayList<>(names); sorted.sort(ShadowCompatCore.UTF8_ORDER); check(names.equals(sorted), "deterministic unsigned UTF8 order");
        refuse(() -> ShadowCompatCore.deterministicEntryPlan(base, List.of(), List.of(patch), List.of(), ShadowCompatCore.Mode.FULL_KOTLIN_ARTIFACT, Set.of()), "unknown old ownership");
        refuse(() -> ShadowCompatCore.deterministicEntryPlan(List.of(keep, keep), List.of(), List.of(), List.of(), ShadowCompatCore.Mode.FULL_KOTLIN_ARTIFACT, Set.of()), "duplicate base");
        refuse(() -> ShadowCompatCore.deterministicEntryPlan(base, List.of(proof), List.of(patch, patch), List.of(), ShadowCompatCore.Mode.FULL_KOTLIN_ARTIFACT, Set.of()), "duplicate patched");
        var added = ShadowCompatCore.relocateClass("com/google/common/NewDependency.class", fixture("com/google/common/NewDependency", 42, "NewDependency.java", false, false), RULES);
        var add = replacement(added, "patched-guava:NewDependency");
        refuse(() -> ShadowCompatCore.deterministicEntryPlan(base, List.of(proof), List.of(patch, add), List.of(), ShadowCompatCore.Mode.MINIMAL_GRADLE_COMPILER, Set.of()), "minimal new closure missing");
        check(ShadowCompatCore.deterministicEntryPlan(base, List.of(proof), List.of(patch, add), List.of(), ShadowCompatCore.Mode.MINIMAL_GRADLE_COMPILER, Set.of(added.outputName())).size() == 4, "minimal exact declared dependency closure");
        refuse(() -> ShadowCompatCore.deterministicEntryPlan(base, List.of(proof), List.of(patch), List.of(), ShadowCompatCore.Mode.MINIMAL_GRADLE_COMPILER, Set.of(added.outputName())), "unused minimal class authority");
        var unknownClass = replacement(ShadowCompatCore.relocateClass("ordinary/Plain.class", plainFixture("ordinary/Plain"), RULES), "not-a-dependency");
        refuse(() -> ShadowCompatCore.deterministicEntryPlan(base, List.of(proof), List.of(patch, unknownClass), List.of(), ShadowCompatCore.Mode.FULL_KOTLIN_ARTIFACT, Set.of()), "unscoped new compiler class");
        var ownedService = ShadowCompatCore.mergeServices("META-INF/services/com.google.common.Service", List.of(text("com.google.common.Provider\n")), RULES);
        var serviceProof = ShadowCompatCore.verifyOldOrigin(ownedService.outputName(), ownedService.bytes(), ownedService);
        refuse(() -> ShadowCompatCore.deterministicEntryPlan(List.of(ownedService.summary(0100644)), List.of(serviceProof), List.of(), List.of(), ShadowCompatCore.Mode.FULL_KOTLIN_ARTIFACT, Set.of()), "owned service loss");
        var oldManifest = summary("META-INF/MANIFEST.MF", text("Manifest-Version: 1.0\nImplementation-Vendor: Upstream\n\n"));
        var newManifest = new ShadowCompatCore.Replacement(summary(oldManifest.name(), text("Manifest-Version: 1.0\nImplementation-Vendor: CaseOps\n\n")), "derived-manifest");
        var manifestChange = new ShadowCompatCore.MetadataChange(oldManifest.name(), oldManifest.sha256(), newManifest);
        check(ShadowCompatCore.deterministicEntryPlan(List.of(oldManifest), List.of(), List.of(), List.of(manifestChange), ShadowCompatCore.Mode.FULL_KOTLIN_ARTIFACT, Set.of()).get(0).action()
                == ShadowCompatCore.Action.CHANGE_EXPLICIT_METADATA, "finite derived manifest change");
        var wrongHash = new ShadowCompatCore.MetadataChange(oldManifest.name(), ShadowCompatCore.sha256(text("wrong")), newManifest);
        refuse(() -> ShadowCompatCore.deterministicEntryPlan(List.of(oldManifest), List.of(), List.of(), List.of(wrongHash), ShadowCompatCore.Mode.FULL_KOTLIN_ARTIFACT, Set.of()), "wrong old metadata hash");
        refuse(() -> new ShadowCompatCore.MetadataChange("project.properties", keep.sha256(), null), "base Kotlin resource protected");
        refuse(() -> new ShadowCompatCore.MetadataChange("META-INF/gradle-plugins/kotlin.properties", keep.sha256(), null), "plugin descriptor protected");
        refuse(() -> new ShadowCompatCore.MetadataChange("META-INF/caseops/Hidden.class", keep.sha256(), null), "runtime class is not metadata");
        refuse(() -> ShadowCompatCore.validateEntryName("ordinary/../path"), "path traversal");
        refuse(() -> ShadowCompatCore.validateEntryName("/absolute"), "absolute path");
    }
    private static void vendorReferences() {
        var kgp = ShadowCompatCore.ReferenceProfile.KGP;
        var compiler = ShadowCompatCore.ReferenceProfile.FULL_COMPILER;
        var ordered = ShadowCompatCore.vendorReferenceRules(kgp);
        check(ordered.get(0).pattern().equals("com.google.protobuf"), "protobuf has first precedence");
        check(ordered.stream().filter(r -> r.pattern().equals("org.fusesource")).count() == 2, "duplicate vendor rules retained");
        check(ordered.get(ordered.size() - 1).exclusions().equals(List.of("org.fusesource.jansi.internal.CLibrary")), "later vendor exclusion kept on its own rule");
        check(ShadowCompatCore.mapName("Lcom/google/protobuf/Message;", kgp).equals("Lorg/jetbrains/kotlin/protobuf/Message;"), "protobuf special reference");
        check(ShadowCompatCore.mapName("Lcom/google/errorprone/annotations/CanIgnoreReturnValue;", kgp).equals("Lorg/jetbrains/kotlin/com/google/errorprone/annotations/CanIgnoreReturnValue;"), "vendor external annotation reference");
        check(ShadowCompatCore.mapName("Lcom/google/errorprone/annotations/CanIgnoreReturnValue;", RULES).equals("Lcom/google/errorprone/annotations/CanIgnoreReturnValue;"), "owned-entry map remains narrow");
        check(ShadowCompatCore.mapName("com.intellij.projectService", kgp).equals("com.intellij.projectService"), "vendor IntelliJ project string exclusion");
        check(ShadowCompatCore.mapName("com/intellij/applicationService", kgp).equals("com/intellij/applicationService"), "vendor IntelliJ application path exclusion");
        check(ShadowCompatCore.mapName("com.intellij.projectService.class", kgp).equals("org.jetbrains.kotlin.com.intellij.projectService.class"), "class branch normalizes dots before exact exclusion");
        check(ShadowCompatCore.mapName("com/intellij/projectService.class", kgp).equals("com/intellij/projectService.class"), "path branch strips class suffix before exact exclusion");
        check(ShadowCompatCore.mapName("Lcom/intellij/ordinary/Service;", kgp).equals("Lorg/jetbrains/kotlin/com/intellij/ordinary/Service;"), "ordinary IntelliJ reference maps");
        check(ShadowCompatCore.mapName("Ljavax/inject/Inject;", kgp).equals("Ljavax/inject/Inject;"), "KGP javax false");
        check(ShadowCompatCore.mapName("Ljavax/inject/Inject;", compiler).equals("Lorg/jetbrains/kotlin/javax/inject/Inject;"), "compiler javax true");
        check(ShadowCompatCore.mapName("Lorg/apache/ordinary/Type;", kgp).equals("Lorg/jetbrains/kotlin/org/apache/ordinary/Type;"), "other vendor reference prefix");
        check(ShadowCompatCore.mapName("Lorg/fusesource/jansi/internal/CLibrary;", kgp).equals("Lorg/jetbrains/kotlin/org/fusesource/jansi/internal/CLibrary;"), "earlier generic vendor rule wins before later exclusion");
        refuse(() -> ShadowCompatCore.mapName("ordinary", (ShadowCompatCore.ReferenceProfile)null), "unknown reference profile refused");
        check(ordered.size() == 20 && ShadowCompatCore.vendorReferenceRules(compiler).size() == 21, "complete profile-specific vendor rule counts");
        ClassWriter writer = new ClassWriter(0);
        writer.visit(Opcodes.V1_8, Opcodes.ACC_PUBLIC, "com/google/common/ReferenceFixture", null, "java/lang/Object", null);
        writer.visitAnnotation("Lcom/google/errorprone/annotations/CanIgnoreReturnValue;", true).visitEnd();
        writer.visitSource("ReferenceFixture.java", null); writer.visitEnd();
        var projected = ShadowCompatCore.relocateClass("com/google/common/ReferenceFixture.class", writer.toByteArray(), kgp);
        ClassNode node = new ClassNode(); new ClassReader(projected.bytes()).accept(node, 0);
        check(node.visibleAnnotations.get(0).desc.equals("Lorg/jetbrains/kotlin/com/google/errorprone/annotations/CanIgnoreReturnValue;"), "real ASM annotation mapping");
        check(node.sourceFile.equals("ReferenceFixture.java"), "debug retained through reference mapping");
        check(ShadowCompatCore.verifyOldOrigin(projected.outputName(), projected.bytes(), projected).exactRawBytes(), "reference-aware whole origin remains exact");
        var unowned = ShadowCompatCore.relocateClass("com/google/errorprone/Unowned.class", plainFixture("com/google/errorprone/Unowned"), kgp);
        refuse(() -> ShadowCompatCore.deterministicEntryPlan(List.of(), List.of(), List.of(replacement(unowned, "not-owned")), List.of(), ShadowCompatCore.Mode.FULL_KOTLIN_ARTIFACT, Set.of()), "reference map does not widen replacement ownership");
    }

    private static byte[] programAnnotationFixture(boolean eligible, boolean other, int typeMode, String source, int answer) {
        String name = "com/google/common/AnnotationFixture";
        ClassWriter w = new ClassWriter(0);
        w.visit(Opcodes.V1_8, Opcodes.ACC_PUBLIC, name, "<T:Ljava/lang/Object;>Ljava/lang/Object;", "java/lang/Object", null);
        w.visitSource(source, "retained ordinary source debug");
        if (eligible) {
            w.visitAnnotation("Lcom/google/common/annotations/GwtCompatible;", true).visitEnd();
            w.visitAnnotation("Lcom/google/common/base/ElementTypesAreNonnullByDefault;", false).visitEnd();
        }
        if (other) {
            AnnotationVisitor a = w.visitAnnotation("Lordinary/LibraryAnnotation;", true);
            a.visit("text", "retained library value"); a.visitEnum("mode", "Ljava/lang/annotation/RetentionPolicy;", "RUNTIME"); a.visitEnd();
            w.visitAnnotation("Lcom/google/errorprone/annotations/CanIgnoreReturnValue;", false).visitEnd();
            w.visitAnnotation("Lcom/google/common/UnknownProgramAnnotation;", false).visitEnd();
        }
        if (typeMode != 0)
            w.visitTypeAnnotation(org.objectweb.asm.TypeReference.newSuperTypeReference(-1).getValue(), null,
                    typeMode == 1 ? "Ljavax/annotation/CheckForNull;" : "Lordinary/UnknownTypeAnnotation;", true).visitEnd();
        var field = w.visitField(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC | Opcodes.ACC_FINAL, "value", "Ljava/lang/String;", null, "retained constant");
        if (eligible) field.visitAnnotation("Ljavax/annotation/CheckForNull;", true).visitEnd();
        if (other) field.visitAnnotation("Lordinary/FieldLibrary;", true).visitEnd();
        field.visitEnd();
        MethodVisitor method = w.visitMethod(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC, "answer", "(Ljava/lang/String;)I", null, null);
        method.visitParameter("input", Opcodes.ACC_FINAL);
        if (eligible) {
            method.visitAnnotation("Ljavax/annotation/CheckForNull;", false).visitEnd();
            method.visitParameterAnnotation(0, "Ljavax/annotation/CheckForNull;", true).visitEnd();
        }
        if (other) {
            method.visitAnnotation("Lordinary/MethodLibrary;", false).visitEnd();
            method.visitParameterAnnotation(0, "Lordinary/ParameterLibrary;", true).visitEnd();
        }
        method.visitCode(); var start = new org.objectweb.asm.Label(); var end = new org.objectweb.asm.Label();
        method.visitLabel(start); method.visitLineNumber(11, start);
        method.visitIntInsn(Opcodes.BIPUSH, answer); method.visitInsn(Opcodes.IRETURN); method.visitLabel(end);
        method.visitLocalVariable("input", "Ljava/lang/String;", null, start, end, 0);
        method.visitMaxs(1, 1); method.visitEnd(); w.visitEnd(); return w.toByteArray();
    }
    private static ShadowCompatCore.ExpectedAnnotationPolicy programPolicy(ShadowCompatCore.ExpectedRole role) {
        return ShadowCompatCore.expectedAnnotationPolicy(role, ShadowCompatCore.PROGRAM_TABLE_SHA256,
                ShadowCompatCore.PROGRAM_MR_REVIEW_SHA256, ShadowCompatCore.PROGRAM_PEER_REVIEW_SHA256);
    }
    private static void expectedProgramAnnotations() {
        String entry = "com/google/common/AnnotationFixture.class";
        var full = programPolicy(ShadowCompatCore.ExpectedRole.COMPILER_20);
        var min = programPolicy(ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21);
        var none = programPolicy(ShadowCompatCore.ExpectedRole.KGP_20);
        check(full.definitionCount() == 74 && min.definitionCount() == 74 && none.definitionCount() == 0, "exact reviewed finite role definition counts");
        check(ShadowCompatCore.reviewedProgramDefinitionHashes().get("Ljavax/annotation/CheckForNull;").equals("5fa59b59f215cba12a540ca090fcb3f962e513c12cf01c868d1927916ca63af4"), "exact reviewed JSR definition identity");
        check(!full.removes("Lcom/google/errorprone/annotations/CanIgnoreReturnValue;")
                && !full.removes("Lcom/google/common/UnknownProgramAnnotation;"), "unresolved library and unknown program names not admitted");
        byte[] original = programAnnotationFixture(true, true, 2, "AnnotationFixture.java", 42);
        byte[] retained = original.clone();
        var projected = ShadowCompatCore.projectExpectedOldProgramAnnotations(entry, original, full);
        check(projected.changed() && projected.removed().size() == 5, "five exact class field method parameter annotation instances");
        check(Arrays.equals(original, retained), "actual input bytes never mutated");
        byte[] control = programAnnotationFixture(false, true, 2, "AnnotationFixture.java", 42);
        check(Arrays.equals(ShadowCompatCore.canonicalClass(projected.bytes()), ShadowCompatCore.canonicalClass(control)),
                "complete code debug signature values and other annotations preserved");
        var noKgp = ShadowCompatCore.projectExpectedOldProgramAnnotations(entry, original, none);
        check(!noKgp.changed() && Arrays.equals(noKgp.bytes(), original), "KGP preserves exact raw old-source bytes");
        var minProjected = ShadowCompatCore.projectExpectedOldProgramAnnotations(entry, original, min);
        check(Arrays.equals(minProjected.bytes(), projected.bytes()), "source-proven compiler20 and compiler21 expected policy equality");
        byte[] only = programAnnotationFixture(true, false, 0, "AnnotationFixture.java", 42);
        byte[] emptyControl = programAnnotationFixture(false, false, 0, "AnnotationFixture.java", 42);
        var emptied = ShadowCompatCore.projectExpectedOldProgramAnnotations(entry, only, full);
        check(Arrays.equals(ShadowCompatCore.canonicalClass(emptied.bytes()), ShadowCompatCore.canonicalClass(emptyControl)),
                "only empty annotation attributes disappear with approved instances");
        var noApproved = ShadowCompatCore.projectExpectedOldProgramAnnotations(entry, control, full);
        check(!noApproved.changed() && Arrays.equals(control, noApproved.bytes()), "no approved annotation returns every original byte");
        ClassNode node = new ClassNode(); new ClassReader(projected.bytes()).accept(node, 0);
        check(node.visibleAnnotations.size() == 1 && node.visibleAnnotations.get(0).desc.equals("Lordinary/LibraryAnnotation;")
                && node.visibleAnnotations.get(0).values.contains("retained library value"), "unknown library annotation values survive");
        check(node.invisibleAnnotations.size() == 2, "unresolved and unknown program annotations survive");
        check(node.visibleTypeAnnotations.size() == 1 && node.visibleTypeAnnotations.get(0).desc.equals("Lordinary/UnknownTypeAnnotation;"),
                "unknown type annotation retained");
        byte[] clone = projected.bytes(); clone[0] = 0;
        check(projected.bytes()[0] == (byte)0xca, "projection bytes are immutable snapshots");
        refuse(() -> ShadowCompatCore.expectedAnnotationPolicy(ShadowCompatCore.ExpectedRole.COMPILER_20, "0".repeat(64),
                ShadowCompatCore.PROGRAM_MR_REVIEW_SHA256, ShadowCompatCore.PROGRAM_PEER_REVIEW_SHA256), "wrong table evidence binding");
        refuse(() -> ShadowCompatCore.expectedAnnotationPolicy(ShadowCompatCore.ExpectedRole.COMPILER_20, ShadowCompatCore.PROGRAM_TABLE_SHA256,
                "0".repeat(64), ShadowCompatCore.PROGRAM_PEER_REVIEW_SHA256), "wrong MR evidence binding");
        refuse(() -> ShadowCompatCore.projectExpectedOldProgramAnnotations(entry, original, null), "missing expected-only policy");
        refuse(() -> ShadowCompatCore.projectExpectedOldProgramAnnotations("ordinary/Other.class", plainFixture("ordinary/Other"), full),
                "unowned source class cannot be projected");
        refuse(() -> ShadowCompatCore.projectExpectedOldProgramAnnotations("com/google/common/Different.class", original, full),
                "expected source path identity preserved");
        refuse(() -> ShadowCompatCore.projectExpectedOldProgramAnnotations(entry,
                programAnnotationFixture(true, true, 1, "AnnotationFixture.java", 42), full), "approved type-annotation scope still refused");
        var relocated = ShadowCompatCore.relocateClass(entry, projected.bytes(), ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        var changedCode = ShadowCompatCore.relocateClass(entry, programAnnotationFixture(false, true, 2, "AnnotationFixture.java", 43),
                ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        refuse(() -> ShadowCompatCore.verifyOldOrigin(relocated.outputName(), changedCode.bytes(), relocated),
                "expected projection cannot mask changed method code");
        var changedDebug = ShadowCompatCore.relocateClass(entry, programAnnotationFixture(false, true, 2, "Different.java", 42),
                ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        refuse(() -> ShadowCompatCore.verifyOldOrigin(relocated.outputName(), changedDebug.bytes(), relocated),
                "expected projection cannot mask changed debug source");
    }
    private static final String FRAME_NAME = "com/google/common/FrameFixture";
    private static byte[] frameFixture(int kind) {
        ClassWriter w = new ClassWriter(0);
        w.visit(kind == 8 ? Opcodes.V1_5 : Opcodes.V1_8, Opcodes.ACC_PUBLIC, FRAME_NAME, null, "java/lang/Object", null);
        w.visitSource("FrameFixture.java", "retained source debug");
        w.visitAnnotation("Lordinary/Keep;", true).visitEnd();
        String desc = kind == 2 ? "(JI)J" : kind == 4 || kind == 9 ? "(Z)V" : kind == 5 || kind == 6 ? "(II)I" : kind == 7 || kind == 8 ? "()V" : "(Ljava/lang/Object;Ljava/lang/Object;)Z";
        MethodVisitor m = w.visitMethod(Opcodes.ACC_PUBLIC | (kind == 4 || kind == 9 ? 0 : Opcodes.ACC_STATIC), kind == 4 || kind == 9 ? "<init>" : "ordinary", desc, null, null);
        m.visitAnnotation("Lordinary/MethodKeep;", false).visitEnd(); m.visitCode();
        org.objectweb.asm.Label start = new org.objectweb.asm.Label(), target = new org.objectweb.asm.Label(), end = new org.objectweb.asm.Label();
        m.visitLabel(start); m.visitLineNumber(31, start);
        if (kind == 0 || kind == 1) {
            m.visitVarInsn(Opcodes.ALOAD, 0); m.visitVarInsn(Opcodes.ALOAD, 1); m.visitJumpInsn(Opcodes.IF_ACMPNE, target);
            m.visitInsn(Opcodes.ICONST_1); m.visitJumpInsn(Opcodes.GOTO, end);
            m.visitLabel(target); m.visitFrame(Opcodes.F_NEW, 2, new Object[]{"java/lang/Object", "java/lang/Object"}, 0, new Object[]{});
            if (kind == 1) { m.visitVarInsn(Opcodes.ALOAD, 1); m.visitInsn(Opcodes.POP); }
            m.visitInsn(Opcodes.ICONST_0); m.visitLabel(end);
            m.visitFrame(Opcodes.F_NEW, 2, new Object[]{"java/lang/Object", "java/lang/Object"}, 1, new Object[]{Opcodes.INTEGER});
            m.visitInsn(Opcodes.IRETURN); m.visitMaxs(2, 2);
        } else if (kind == 2) {
            m.visitVarInsn(Opcodes.ILOAD, 2); m.visitJumpInsn(Opcodes.IFEQ, target);
            m.visitVarInsn(Opcodes.LLOAD, 0); m.visitInsn(Opcodes.LRETURN);
            m.visitLabel(target); m.visitFrame(Opcodes.F_NEW, 2, new Object[]{Opcodes.LONG, Opcodes.INTEGER}, 0, new Object[]{});
            m.visitVarInsn(Opcodes.LLOAD, 0); m.visitInsn(Opcodes.LRETURN); m.visitLabel(end); m.visitMaxs(2, 3);
        } else if (kind == 3) {
            org.objectweb.asm.Label tryEnd = new org.objectweb.asm.Label(), handler = new org.objectweb.asm.Label();
            m.visitTryCatchBlock(start, tryEnd, handler, "java/lang/RuntimeException");
            // The store itself is not a throwing instruction. Handler liveness
            // must still be retained before AND after it over the whole range.
            org.objectweb.asm.Label store = new org.objectweb.asm.Label();
            m.visitInsn(Opcodes.ACONST_NULL); m.visitJumpInsn(Opcodes.GOTO, store); m.visitLabel(store);
            m.visitFrame(Opcodes.F_NEW, 2, new Object[]{"java/lang/Object", "java/lang/Object"}, 1, new Object[]{Opcodes.NULL});
            m.visitVarInsn(Opcodes.ASTORE, 0);
            m.visitInsn(Opcodes.ICONST_0); m.visitJumpInsn(Opcodes.IFEQ, target);
            m.visitInsn(Opcodes.ICONST_1); m.visitInsn(Opcodes.IRETURN);
            m.visitLabel(target); m.visitFrame(Opcodes.F_NEW, 2, new Object[]{"java/lang/Object", "java/lang/Object"}, 0, new Object[]{});
            m.visitInsn(Opcodes.ICONST_0); m.visitInsn(Opcodes.IRETURN); m.visitLabel(tryEnd);
            m.visitLabel(handler); m.visitFrame(Opcodes.F_NEW, 2, new Object[]{"java/lang/Object", "java/lang/Object"}, 1, new Object[]{"java/lang/RuntimeException"});
            m.visitInsn(Opcodes.POP); m.visitVarInsn(Opcodes.ALOAD, 0); m.visitInsn(Opcodes.POP); m.visitInsn(Opcodes.ICONST_0); m.visitInsn(Opcodes.IRETURN);
            m.visitLabel(end); m.visitMaxs(1, 2);
        } else if (kind == 4) {
            m.visitVarInsn(Opcodes.ILOAD, 1); m.visitJumpInsn(Opcodes.IFEQ, target);
            m.visitVarInsn(Opcodes.ALOAD, 0); m.visitMethodInsn(Opcodes.INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false); m.visitInsn(Opcodes.RETURN);
            m.visitLabel(target); m.visitFrame(Opcodes.F_NEW, 2, new Object[]{Opcodes.UNINITIALIZED_THIS, Opcodes.INTEGER}, 0, new Object[]{});
            m.visitVarInsn(Opcodes.ALOAD, 0); m.visitMethodInsn(Opcodes.INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false); m.visitInsn(Opcodes.RETURN);
            m.visitLabel(end); m.visitMaxs(1, 2);
        } else if (kind == 5) {
            m.visitInsn(Opcodes.ICONST_1); m.visitVarInsn(Opcodes.ISTORE, 64);
            m.visitVarInsn(Opcodes.ILOAD, 0); m.visitJumpInsn(Opcodes.IFEQ, target);
            m.visitVarInsn(Opcodes.ILOAD, 1); m.visitInsn(Opcodes.IRETURN);
            Object[] locals = new Object[65]; Arrays.fill(locals, Opcodes.TOP); locals[0] = locals[1] = locals[64] = Opcodes.INTEGER;
            m.visitLabel(target); m.visitFrame(Opcodes.F_NEW, 65, locals, 0, new Object[]{});
            m.visitVarInsn(Opcodes.ILOAD, 1); m.visitInsn(Opcodes.IRETURN); m.visitLabel(end); m.visitMaxs(1, 65);
        } else if (kind == 6) {
            m.visitJumpInsn(Opcodes.GOTO, target);
            m.visitLabel(target); m.visitFrame(Opcodes.F_NEW, 2, new Object[]{Opcodes.INTEGER, Opcodes.INTEGER}, 0, new Object[]{});
            m.visitVarInsn(Opcodes.ILOAD, 0); m.visitJumpInsn(Opcodes.IFEQ, end); m.visitIincInsn(0, -1); m.visitJumpInsn(Opcodes.GOTO, target);
            m.visitLabel(end); m.visitFrame(Opcodes.F_NEW, 2, new Object[]{Opcodes.INTEGER, Opcodes.INTEGER}, 0, new Object[]{});
            m.visitVarInsn(Opcodes.ILOAD, 1); m.visitInsn(Opcodes.IRETURN); m.visitMaxs(1, 2);
        } else if (kind == 7) {
            m.visitInsn(Opcodes.LCONST_0); m.visitVarInsn(Opcodes.LSTORE, 63); m.visitInsn(Opcodes.ICONST_0); m.visitJumpInsn(Opcodes.IFEQ, target);
            m.visitInsn(Opcodes.RETURN);
            Object[] locals = new Object[64]; Arrays.fill(locals, Opcodes.TOP); locals[63] = Opcodes.LONG;
            m.visitLabel(target); m.visitFrame(Opcodes.F_NEW, 64, locals, 0, new Object[]{});
            m.visitInsn(Opcodes.RETURN); m.visitLabel(end); m.visitMaxs(2, 65);
        } else if (kind == 8) {
            m.visitJumpInsn(Opcodes.JSR, target); m.visitInsn(Opcodes.RETURN); m.visitLabel(target);
            m.visitVarInsn(Opcodes.ASTORE, 0); m.visitVarInsn(Opcodes.RET, 0); m.visitLabel(end); m.visitMaxs(1, 1);
        } else if (kind == 9) {
            m.visitVarInsn(Opcodes.ALOAD, 0); m.visitVarInsn(Opcodes.ASTORE, 2); m.visitInsn(Opcodes.ACONST_NULL); m.visitVarInsn(Opcodes.ASTORE, 0);
            m.visitVarInsn(Opcodes.ILOAD, 1); m.visitJumpInsn(Opcodes.IFEQ, target);
            m.visitVarInsn(Opcodes.ALOAD, 2); m.visitMethodInsn(Opcodes.INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false); m.visitInsn(Opcodes.RETURN);
            m.visitLabel(target); m.visitFrame(Opcodes.F_NEW, 3, new Object[]{Opcodes.NULL, Opcodes.INTEGER, Opcodes.UNINITIALIZED_THIS}, 0, new Object[]{});
            m.visitVarInsn(Opcodes.ALOAD, 2); m.visitMethodInsn(Opcodes.INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false); m.visitInsn(Opcodes.RETURN);
            m.visitLabel(end); m.visitMaxs(1, 3);
        } else throw new AssertionError("unknown ordinary fixture");
        if (kind != 7 && kind != 8) m.visitLocalVariable("retainedDebug", kind == 4 ? "L" + FRAME_NAME + ";" : kind == 2 ? "J" : kind == 5 || kind == 6 ? "I" : "Ljava/lang/Object;", null, start, end, 0); m.visitEnd(); w.visitEnd(); return w.toByteArray();
    }
    private static ClassNode frameNode(byte[] bytes) { ClassNode n = new ClassNode(); new ClassReader(bytes).accept(n, ClassReader.EXPAND_FRAMES); return n; }
    private static List<org.objectweb.asm.tree.FrameNode> frameRows(byte[] bytes) {
        var result = new ArrayList<org.objectweb.asm.tree.FrameNode>();
        for (var instruction : frameNode(bytes).methods.get(0).instructions) if (instruction instanceof org.objectweb.asm.tree.FrameNode f) result.add(f);
        return result;
    }
    private static ExpectedFrameLiveness.Projection projectFrames(byte[] bytes) {
        return ExpectedFrameLiveness.project(FRAME_NAME + ".class", bytes, ShadowCompatCore.ExpectedRole.COMPILER_20, ExpectedFrameLiveness.SOURCE_AUTHORITY_SHA256);
    }
    private static void expectedFrameLiveness() {
        byte[] dead = frameFixture(0); var p = projectFrames(dead); var rows = frameRows(p.bytes());
        check(p.changedFrames() == 2 && rows.get(0).local.isEmpty() && rows.get(1).local.isEmpty(), "dead source locals trimmed at both branch frames");
        check(rows.get(1).stack.equals(List.of(Opcodes.INTEGER)), "existing stack types preserved");
        ClassNode before = frameNode(dead), after = frameNode(p.bytes());
        check(before.methods.get(0).maxStack == after.methods.get(0).maxStack && before.methods.get(0).maxLocals == after.methods.get(0).maxLocals, "max stack and locals preserved");
        check(before.sourceFile.equals(after.sourceFile) && before.sourceDebug.equals(after.sourceDebug)
                && after.visibleAnnotations.get(0).desc.equals("Lordinary/Keep;") && after.methods.get(0).invisibleAnnotations.get(0).desc.equals("Lordinary/MethodKeep;"), "debug and annotations preserved");
        check(after.methods.get(0).localVariables.size() == 1 && after.methods.get(0).localVariables.get(0).name.equals("retainedDebug"), "local variable debug retained");
        var live = frameRows(projectFrames(frameFixture(1)).bytes());
        check(live.get(0).local.equals(List.of(Opcodes.TOP, "java/lang/Object")), "live second local retains interior TOP");
        check(live.get(1).local.isEmpty(), "locals become dead only after last read");
        var wide = frameRows(projectFrames(frameFixture(2)).bytes());
        check(wide.get(0).local.equals(List.of(Opcodes.LONG)), "category two live value retained as one verification entry");
        var handler = frameRows(projectFrames(frameFixture(3)).bytes());
        check(handler.size() == 3 && handler.get(0).local.equals(List.of("java/lang/Object")) && handler.get(1).local.equals(List.of("java/lang/Object")) && handler.get(2).local.equals(List.of("java/lang/Object")), "handler local survives before store and whole protected range");
        check(handler.get(0).stack.equals(List.of(Opcodes.NULL)) && handler.get(2).stack.equals(List.of("java/lang/RuntimeException")), "store and handler stack types preserved");
        var ctor = frameRows(projectFrames(frameFixture(4)).bytes());
        check(ctor.get(0).local.equals(List.of(Opcodes.UNINITIALIZED_THIS)), "constructor uninitialized this retained");
        var high = frameRows(projectFrames(frameFixture(5)).bytes()).get(0).local;
        check(high.size() == 65 && high.get(0).equals(Opcodes.TOP) && high.get(1).equals(Opcodes.INTEGER) && high.get(64).equals(Opcodes.INTEGER), "defined local at 64 conservatively retained");
        var loop = frameRows(projectFrames(frameFixture(6)).bytes());
        check(loop.get(0).local.equals(List.of(Opcodes.INTEGER, Opcodes.INTEGER)) && loop.get(1).local.equals(List.of(Opcodes.TOP, Opcodes.INTEGER)), "backward fixed point preserves loop live and trims exit dead");
        check(Arrays.equals(dead, ExpectedFrameLiveness.project(FRAME_NAME + ".class", dead, ShadowCompatCore.ExpectedRole.KGP_20, ExpectedFrameLiveness.SOURCE_AUTHORITY_SHA256).bytes()), "KGP expected bytes never frame projected");
        check(Arrays.equals(p.bytes(), projectFrames(p.bytes()).bytes()), "expected frame projection idempotent");
        byte[] changed = p.bytes(); changed[0] = 0; check(p.bytes()[0] == (byte)0xca, "frame result immutable snapshot");
        refuse(() -> ExpectedFrameLiveness.project(FRAME_NAME + ".class", dead, ShadowCompatCore.ExpectedRole.COMPILER_20, "0".repeat(64)), "wrong frame source authority");
        refuse(() -> ExpectedFrameLiveness.project("com/google/common/Other.class", dead, ShadowCompatCore.ExpectedRole.COMPILER_20, ExpectedFrameLiveness.SOURCE_AUTHORITY_SHA256), "wrong old source header");
        refuse(() -> projectFrames(frameFixture(7)), "category two crossing first64 boundary needs no guessed liveness");
        refuse(() -> projectFrames(frameFixture(8)), "legacy subroutine explicitly unsupported");
        refuse(() -> projectFrames(frameFixture(9)), "constructor local0 alias requires vendor initialization analysis");
        byte[] changedFrame = p.bytes();
        ClassNode mutate = frameNode(changedFrame); mutate.methods.get(0).maxStack++;
        ClassWriter out = new ClassWriter(0); mutate.accept(out);
        var expected = ShadowCompatCore.relocateClass(FRAME_NAME + ".class", p.bytes(), ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        var different = ShadowCompatCore.relocateClass(FRAME_NAME + ".class", out.toByteArray(), ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        refuse(() -> ShadowCompatCore.verifyOldOrigin(expected.outputName(), different.bytes(), expected), "full oracle still rejects changed max stack");
    }


    private static final String LVT_NAME="com/google/common/OrdinaryLvt";
    private static final String LVT_ENTRY=LVT_NAME+".class";
    private static final String LVT_POLICY=ExpectedLocalVariableOrdering.PROFILE_SHA256;
    private static byte[] lvtFixture(int mode, boolean sorted) {
        ClassWriter w=new ClassWriter(0);
        w.visit(Opcodes.V1_8,Opcodes.ACC_PUBLIC,LVT_NAME,null,"java/lang/Object",null);
        w.visitSource(mode==16?"Different.java":"OrdinaryLvt.java",null);
        MethodVisitor m=w.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"answer","(Ljava/lang/Object;)I","<T:Ljava/lang/Object;>(TT;)I",null);
        m.visitCode();
        var start=new org.objectweb.asm.Label();var length=new org.objectweb.asm.Label();
        var inner=new org.objectweb.asm.Label();var end=new org.objectweb.asm.Label();
        m.visitLabel(start);m.visitLineNumber(17,start);
        m.visitIntInsn(Opcodes.SIPUSH,mode==15?301:300);m.visitVarInsn(Opcodes.ISTORE,1);
        m.visitLabel(length);m.visitInsn(Opcodes.ICONST_1);m.visitVarInsn(Opcodes.ISTORE,2);
        m.visitLabel(inner);m.visitVarInsn(Opcodes.ILOAD,1);m.visitVarInsn(Opcodes.ILOAD,2);
        m.visitInsn(Opcodes.IADD);m.visitInsn(Opcodes.IRETURN);m.visitLabel(end);
        String ln=mode==10?"changedLength":"length",ld=mode==12?"F":mode==17?"V":"I";
        String sig=mode==11?"Ljava/lang/Object;":mode==18?"Tbroken":"TT;";
        var ls=mode==14?start:length;int slot=mode==13?3:1;
        if(sorted) {
            m.visitLocalVariable("input","Ljava/lang/Object;",sig,start,end,0);
            m.visitLocalVariable(ln,ld,null,ls,end,slot);
            if(mode==1)m.visitLocalVariable(ln,ld,null,ls,end,slot);
            m.visitLocalVariable("i","I",null,inner,end,2);
        } else {
            m.visitLocalVariable("i","I",null,inner,end,2);
            m.visitLocalVariable("input","Ljava/lang/Object;",sig,start,end,0);
            m.visitLocalVariable(ln,ld,null,ls,end,slot);
            if(mode==1)m.visitLocalVariable(ln,ld,null,ls,end,slot);
        }
        if(mode==2)m.visitLocalVariable("otherLength","I",null,length,end,1);
        if(mode==3)m.visitLocalVariable("length","F",null,length,end,1);
        if(mode==4)m.visitLocalVariable("input","Ljava/lang/Object;","Ljava/lang/Object;",start,end,0);
        if(mode==5){m.visitLocalVariable("wide","J",null,length,end,3);m.visitLocalVariable("high","I",null,inner,end,4);}
        if(mode==7)m.visitLocalVariable("zero","I",null,inner,inner,3);
        if(mode==8)m.visitAttribute(new Attribute("OrdinaryPrivateCodeData") {
            @Override public boolean isCodeAttribute(){return true;}
            @Override protected ByteVector write(ClassWriter cw,byte[] code,int len,int maxStack,int maxLocals){return new ByteVector().putInt(7);}
        });
        m.visitMaxs(2,5);m.visitEnd();w.visitEnd();return w.toByteArray();
    }
    private static byte[] lvtFrames(byte[] original) {
        var policy=ShadowCompatCore.expectedAnnotationPolicy(ShadowCompatCore.ExpectedRole.COMPILER_20,
            ShadowCompatCore.PROGRAM_TABLE_SHA256,ShadowCompatCore.PROGRAM_MR_REVIEW_SHA256,ShadowCompatCore.PROGRAM_PEER_REVIEW_SHA256);
        var a=ShadowCompatCore.projectExpectedOldProgramAnnotations(LVT_ENTRY,original,policy);
        return ExpectedFrameLiveness.project(LVT_ENTRY,a.bytes(),ShadowCompatCore.ExpectedRole.COMPILER_20,ExpectedFrameLiveness.SOURCE_AUTHORITY_SHA256).bytes();
    }
    private static ExpectedLocalVariableOrdering.Projection lvtProject(byte[] original) {
        ExpectedLocalVariableOrdering.validateOriginalLayout(LVT_ENTRY,original,ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY);
        return ExpectedLocalVariableOrdering.project(LVT_ENTRY,original,lvtFrames(original),ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY);
    }
    static void lvtOrderingRegression(boolean beforeFix) {
        byte[] source=lvtFixture(0,false),ordered=lvtFixture(0,true);
        byte[] expected=beforeFix?lvtFrames(source):lvtProject(source).bytes();
        var p=ShadowCompatCore.relocateClass(LVT_ENTRY,expected,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        var actual=ShadowCompatCore.relocateClass(LVT_ENTRY,lvtFrames(ordered),ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        ShadowCompatCore.verifyOldOrigin(p.outputName(),actual.bytes(),p);
    }
    private static int u2(byte[] b,int p){return (b[p]&255)<<8|(b[p+1]&255);}
    private static int u4(byte[] b,int p){return (b[p]&255)<<24|(b[p+1]&255)<<16|(b[p+2]&255)<<8|(b[p+3]&255);}
    private static void put2(byte[] b,int p,int n){b[p]=(byte)(n>>>8);b[p+1]=(byte)n;}
    private static void put4(byte[] b,int p,int n){b[p]=(byte)(n>>>24);b[p+1]=(byte)(n>>>16);b[p+2]=(byte)(n>>>8);b[p+3]=(byte)n;}
    // Ordinary fixture-only raw offsets, independent of the profile parser/sort.
    private static int[] lvtOffsets(byte[] raw) {
        ClassReader r=new ClassReader(raw);char[] chars=new char[r.getMaxStringLength()];
        int p=r.header+6;p+=2+2*u2(raw,p);
        for(int section=0;section<2;section++) {
            int members=u2(raw,p);p+=2;
            for(int i=0;i<members;i++) {
                int attrs=u2(raw,p+6);p+=8;
                for(int j=0;j<attrs;j++) {
                    int header=p,n=u4(raw,p+2);String name=r.readUTF8(p,chars);p+=6;
                    if(section==1&&name.equals("Code")) {
                        int codeHeader=header,code=p+8,codeLength=u4(raw,p+4),q=code+codeLength;
                        q+=2+8*u2(raw,q);int countAt=q,count=u2(raw,q);q+=2;
                        for(int k=0;k<count;k++) {
                            int h=q,z=u4(raw,q+2);String a=r.readUTF8(q,chars);q+=6;
                            if(a.equals("LocalVariableTable"))return new int[]{codeHeader,countAt,h,q,code,codeLength};
                            q+=z;
                        }
                    }
                    p+=n;
                }
            }
        }
        throw new AssertionError("FIXTURE_LVT_ABSENT");
    }
    private static byte[] splitLvt(byte[] raw) {
        int[] x=lvtOffsets(raw);int h=x[2],data=x[3],n=u2(raw,data),old=8+10*n;
        if(n<2)throw new AssertionError("FIXTURE_SPLIT_COUNT");
        byte[] out=new byte[raw.length+8];System.arraycopy(raw,0,out,0,h);
        System.arraycopy(raw,h,out,h,6);put4(out,h+2,12);put2(out,h+6,1);System.arraycopy(raw,data+2,out,h+8,10);
        int h2=h+18;System.arraycopy(raw,h,out,h2,6);put4(out,h2+2,2+10*(n-1));put2(out,h2+6,n-1);
        System.arraycopy(raw,data+12,out,h2+8,10*(n-1));
        System.arraycopy(raw,h+old,out,h+old+8,raw.length-h-old);
        put4(out,x[0]+2,u4(raw,x[0]+2)+8);put2(out,x[1],u2(raw,x[1])+1);return out;
    }

    private static byte[] mutateTypeRows(byte[] raw,boolean duplicate) {
        int[] x=lvtOffsets(raw);ClassReader r=new ClassReader(raw);char[] chars=new char[r.getMaxStringLength()];
        int p=x[1]+2;
        for(int i=0;i<u2(raw,x[1]);i++) {
            int n=u4(raw,p+2);
            if(r.readUTF8(p,chars).equals("LocalVariableTypeTable")) {
                if(u2(raw,p+6)!=1)throw new AssertionError("FIXTURE_ONE_TYPE_ROW");
                if(!duplicate){byte[] out=raw.clone();put2(out,p+12,u2(raw,x[3]+6));return out;}
                byte[] out=new byte[raw.length+10];int end=p+6+n;
                System.arraycopy(raw,0,out,0,end);System.arraycopy(raw,p+8,out,end,10);
                System.arraycopy(raw,end,out,end+10,raw.length-end);put2(out,p+6,2);put4(out,p+2,n+10);
                put4(out,x[0]+2,u4(raw,x[0]+2)+10);return out;
            }
            p+=6+n;
        }
        throw new AssertionError("FIXTURE_TYPE_TABLE_ABSENT");
    }
    private static void lvtOracleRejects(int mode,String label) {
        byte[] source=lvtFixture(0,false);
        var p=ShadowCompatCore.relocateClass(LVT_ENTRY,lvtProject(source).bytes(),ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        var actual=ShadowCompatCore.relocateClass(LVT_ENTRY,lvtFrames(lvtFixture(mode,true)),ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        refuse(()->ShadowCompatCore.verifyOldOrigin(p.outputName(),actual.bytes(),p),label);
    }
    private static void expectedDebugOrdering() {
        byte[] source=lvtFixture(0,false),sourceCopy=source.clone();var p=lvtProject(source);
        lvtOrderingRegression(false);check(true,"new expected ordering closes literal publisher ordering regression");
        var rows=frameNode(p.bytes()).methods.get(0).localVariables;
        check(rows.stream().map(v->v.name).toList().equals(List.of("input","length","i")),"literal expected local names");
        check(rows.get(0).signature.equals("TT;")&&rows.get(0).desc.equals("Ljava/lang/Object;")&&rows.get(0).index==0,"literal generic tuple retained");
        check(p.changedTables()==1&&p.movedRows()==3,"one LVT table and three moved rows");
        check(Arrays.equals(source,sourceCopy),"old source buffer unchanged");
        check(frameNode(p.bytes()).methods.get(0).maxLocals==5&&frameNode(p.bytes()).methods.get(0).maxStack==2,"max locals and stack retained");
        check(frameNode(p.bytes()).sourceFile.equals("OrdinaryLvt.java"),"other class metadata retained");
        var again=ExpectedLocalVariableOrdering.project(LVT_ENTRY,source,p.bytes(),ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY);
        check(Arrays.equals(p.bytes(),again.bytes())&&again.changedTables()==0,"idempotent expected permutation");
        byte[] exposed=p.bytes();exposed[0]=0;check(p.bytes()[0]==(byte)0xca,"debug projection immutable result");
        check(Arrays.equals(source,ExpectedLocalVariableOrdering.project(LVT_ENTRY,source,source,ShadowCompatCore.ExpectedRole.KGP_20,LVT_POLICY).bytes()),"KGP expected bytes never reordered");
        var duplicates=frameNode(lvtProject(lvtFixture(1,false)).bytes()).methods.get(0).localVariables;
        check(duplicates.stream().map(v->v.name).toList().equals(List.of("input","length","length","i")),"literal duplicate count and order retained");
        var zero=frameNode(lvtProject(lvtFixture(7,false)).bytes()).methods.get(0).localVariables;
        check(zero.size()==4&&zero.get(3).name.equals("zero")&&zero.get(3).start==zero.get(3).end,"zero-length row retained");
        refuse(()->ExpectedLocalVariableOrdering.project(LVT_ENTRY,source,source,ShadowCompatCore.ExpectedRole.COMPILER_20,"0".repeat(64)),"wrong debug policy");
        refuse(()->ExpectedLocalVariableOrdering.validateOriginalLayout("com/google/common/Other.class",source,ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY),"wrong original header");
        refuse(()->lvtProject(lvtFixture(2,false)),"ambiguous primary tie name");
        refuse(()->lvtProject(lvtFixture(3,false)),"ambiguous primary tie descriptor");
        refuse(()->lvtProject(lvtFixture(4,false)),"ambiguous primary tie signature");
        refuse(()->lvtProject(lvtFixture(5,false)),"category two occupied-slot overlap");
        refuse(()->lvtProject(lvtFixture(8,false)),"opaque code attribute with changed row order");
        refuse(()->ExpectedLocalVariableOrdering.project(LVT_ENTRY,source,lvtFrames(lvtFixture(10,false)),ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY),"original old-source tuple mutation refused");
        for(int mode:new int[]{10,11,12,13,14,15,16,1})lvtOracleRejects(mode,"unchanged whole oracle property "+mode);
        refuse(()->ExpectedLocalVariableOrdering.validateOriginalLayout(LVT_ENTRY,lvtFixture(17,false),ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY),"malformed void field descriptor");
        refuse(()->ExpectedLocalVariableOrdering.validateOriginalLayout(LVT_ENTRY,lvtFixture(18,false),ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY),"malformed generic field signature");
        byte[] orphanType=mutateTypeRows(source,false);
        refuse(()->ExpectedLocalVariableOrdering.validateOriginalLayout(LVT_ENTRY,orphanType,ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY),"orphan type row exact identity mismatch");
        byte[] duplicateType=mutateTypeRows(source,true);
        refuse(()->ExpectedLocalVariableOrdering.validateOriginalLayout(LVT_ENTRY,duplicateType,ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY),"type to local row cardinality mismatch");
        byte[] trailing=Arrays.copyOf(source,source.length+1);
        refuse(()->ExpectedLocalVariableOrdering.validateOriginalLayout(LVT_ENTRY,trailing,ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY),"trailing class suffix");
        byte[] truncated=Arrays.copyOf(source,source.length-1);
        refuse(()->ExpectedLocalVariableOrdering.validateOriginalLayout(LVT_ENTRY,truncated,ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY),"truncated class suffix");
        byte[] split=splitLvt(source);
        refuse(()->ExpectedLocalVariableOrdering.validateOriginalLayout(LVT_ENTRY,split,ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY),"multiple original LVT attributes refused before ASM");
        byte[] middle=source.clone();int[] offsets=lvtOffsets(middle);put2(middle,offsets[3]+2,1);
        refuse(()->ExpectedLocalVariableOrdering.validateOriginalLayout(LVT_ENTRY,middle,ShadowCompatCore.ExpectedRole.COMPILER_20,LVT_POLICY),"LVT start in SIPUSH operand");
        byte[] wide={(byte)196,(byte)21,0,4,(byte)172};
        int[] wr=ExpectedLocalVariableOrdering.ranks(wide,new ExpectedLocalVariableOrdering.Work());
        check(wr[0]==0&&wr[1]==-1&&wr[4]==1&&wr[5]==2,"literal WIDE opcode ranks");
        refuse(()->ExpectedLocalVariableOrdering.ranks(new byte[]{(byte)196,21,0},new ExpectedLocalVariableOrdering.Work()),"truncated WIDE");
        refuse(()->ExpectedLocalVariableOrdering.ranks(new byte[]{(byte)196,0,0,0},new ExpectedLocalVariableOrdering.Work()),"invalid WIDE opcode");
        byte[] table=new byte[21];table[0]=(byte)170;put4(table,4,20);put4(table,8,0);put4(table,12,0);put4(table,16,20);table[20]=(byte)177;
        int[] tr=ExpectedLocalVariableOrdering.ranks(table,new ExpectedLocalVariableOrdering.Work());
        check(tr[0]==0&&tr[1]==-1&&tr[20]==1&&tr[21]==2,"literal tableswitch opcode ranks");
        refuse(()->ExpectedLocalVariableOrdering.ranks(Arrays.copyOf(table,18),new ExpectedLocalVariableOrdering.Work()),"truncated tableswitch");
        byte[] emptyTable=table.clone();put4(emptyTable,8,1);put4(emptyTable,12,0);
        refuse(()->ExpectedLocalVariableOrdering.ranks(emptyTable,new ExpectedLocalVariableOrdering.Work()),"invalid empty tableswitch");
        byte[] lookup=new byte[21];lookup[0]=(byte)171;put4(lookup,4,20);put4(lookup,8,1);put4(lookup,12,7);put4(lookup,16,20);lookup[20]=(byte)177;
        int[] lr=ExpectedLocalVariableOrdering.ranks(lookup,new ExpectedLocalVariableOrdering.Work());
        check(lr[0]==0&&lr[20]==1&&lr[21]==2,"literal lookupswitch opcode ranks");
        refuse(()->ExpectedLocalVariableOrdering.ranks(Arrays.copyOf(lookup,17),new ExpectedLocalVariableOrdering.Work()),"truncated lookupswitch");
    }

    public static void main(String[] arguments) {
        check(arguments.length == 0, "no external fixture arguments");
        namesAndClasses(); javaStringLiterals(); origins(); services(); plans(); vendorReferences(); expectedProgramAnnotations(); expectedFrameLiveness(); expectedDebugOrdering();
        System.out.println("CASEOPS_ORDINARY_CORE_FIXTURES_PASSED assertions=" + assertions);
    }
}

final class ExpectedLvtBeforeFixRegression {
    public static void main(String[] arguments) {
        if(arguments.length!=0)throw new AssertionError("NO_RED_ARGUMENTS");
        System.out.println("CASEOPS_EXPECTED_DEBUG_ORDER_PREFIX_REGRESSION_ENTERED");
        ShadowCompatCoreFixtures.lvtOrderingRegression(true);
        throw new AssertionError("PRE_FIX_REGRESSION_DID_NOT_FAIL");
    }
}
