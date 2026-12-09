/* SPDX-License-Identifier: Apache-2.0
 * Source-only CaseOps compatibility-packaging core.
 * Name mapping adapts the qualified Shadow 9.3.2 SimpleRelocator and
 * RelocatorRemapper; service mapping follows its ServiceFileTransformer.
 * See NOTICE.md for immutable source references and scope.
 */
package ai.caseops.compat;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.StringReader;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.objectweb.asm.Attribute;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassVisitor;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.FieldVisitor;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.RecordComponentVisitor;
import org.objectweb.asm.commons.ClassRemapper;
import org.objectweb.asm.commons.Remapper;

/** Pure bounded per-entry work. No file, process, classloader or network access. */
public final class ShadowCompatCore {
    private ShadowCompatCore() {}
    public static final String ASM_VERSION = "9.10.1";
    public static final String REQUIRED_JDK = "21.0.13.1+2";
    public static final int MAX_ENTRY_BYTES = 2 * 1024 * 1024;
    private static final Pattern CLASS_PATTERN = Pattern.compile("([\\[()BCDFIJSZ]*)?L([^;]+);?");
    private static final Pattern MULTI_RELEASE = Pattern.compile("^META-INF/versions/[0-9]+/");
    private static final String SERVICES = "META-INF/services/";
    private static final String ABSENT = "ABSENT";

    /** The only relocation family admitted by this core; insertion order matters. */
    public static Map<String, String> relocationRules() {
        LinkedHashMap<String, String> rules = new LinkedHashMap<>();
        rules.put("com.google.common", "org.jetbrains.kotlin.com.google.common");
        rules.put("com.google.thirdparty", "org.jetbrains.kotlin.com.google.thirdparty");
        return Collections.unmodifiableMap(rules);
    }

    /** Reference mapping never grants entry ownership. Vendor rule order,
     * duplicate patterns and exact exclusions are retained as source data. */
    public enum ReferenceProfile { KGP, FULL_COMPILER }
    public record ReferenceRule(String pattern, String shaded, List<String> exclusions) {}
    public static List<ReferenceRule> vendorReferenceRules(ReferenceProfile profile) {
        require(profile != null, "EXACT_REFERENCE_PROFILE_REQUIRED");
        ArrayList<ReferenceRule> rules = new ArrayList<>();
        rules.add(new ReferenceRule("com.google.protobuf", "org.jetbrains.kotlin.protobuf", List.of()));
        rules.add(new ReferenceRule("com.intellij", "org.jetbrains.kotlin.com.intellij",
                List.of("com.intellij.projectService", "com.intellij.applicationService")));
        for (String prefix : List.of("com.google", "com.sampullara", "org.apache", "org.jdom",
                "org.picocontainer", "org.jline", "org.fusesource", "net.jpountz", "one.util.streamex",
                "it.unimi.dsi.fastutil", "kotlinx.collections.immutable", "com.fasterxml", "org.codehaus",
                "io.opentelemetry", "io.vavr", "org.antlr", "org.tukaani.xz"))
            rules.add(new ReferenceRule(prefix, "org.jetbrains.kotlin." + prefix, List.of()));
        if (profile == ReferenceProfile.FULL_COMPILER)
            rules.add(new ReferenceRule("javax.inject", "org.jetbrains.kotlin.javax.inject", List.of()));
        rules.add(new ReferenceRule("org.fusesource", "org.jetbrains.kotlin.org.fusesource",
                List.of("org.fusesource.jansi.internal.CLibrary")));
        return List.copyOf(rules);
    }
    private static boolean excludedVendorPath(String name, ReferenceRule rule) {
        String adjusted = name.endsWith(".class") ? name.substring(0, name.length() - 6) : name;
        if (adjusted.startsWith("/")) adjusted = adjusted.substring(1);
        for (String exclusion : rule.exclusions())
            if (adjusted.equals(exclusion.replace('.', '/'))) return true;
        return false;
    }
    private static String mapReferencePart(String name, ReferenceProfile profile) {
        String adjusted = name, prefix = "";
        Matcher matcher = CLASS_PATTERN.matcher(adjusted);
        if (matcher.matches()) { prefix = matcher.group(1) + "L"; adjusted = matcher.group(2); }
        for (ReferenceRule rule : vendorReferenceRules(profile)) {
            if (canClass(adjusted, rule.pattern()) && !excludedVendorPath(adjusted.replace('.', '/'), rule))
                return prefix + replaceFirst(adjusted, rule.pattern(), rule.shaded());
            if (canPath(adjusted, rule.pattern()) && !excludedVendorPath(adjusted, rule))
                return prefix + replaceFirst(adjusted, rule.pattern().replace('.', '/'), rule.shaded().replace('.', '/'));
        }
        return name;
    }
    public static String mapName(String name, ReferenceProfile profile) {
        require(profile != null && name != null && name.length() <= MAX_ENTRY_BYTES / Character.BYTES, "REFERENCE_NAME_BOUND");
        String[] parts = name.split(";", -1);
        for (int i = 0; i < parts.length; i++) parts[i] = mapReferencePart(parts[i], profile);
        return String.join(";", parts);
    }

    public static final class Refusal extends IllegalArgumentException {
        public Refusal(String message) { super(message); }
    }
    private static void require(boolean condition, String label) {
        if (!condition) throw new Refusal(label);
    }
    private static void validateRules(Map<String, String> rules) {
        require(rules != null && new ArrayList<>(rules.entrySet()).equals(
                new ArrayList<>(relocationRules().entrySet())), "EXACT_ORDERED_RELOCATION_RULES_REQUIRED");
    }
    private static void bounded(byte[] bytes) {
        require(bytes != null && bytes.length <= MAX_ENTRY_BYTES, "ENTRY_BYTE_BOUND");
    }
    public static String sha256(byte[] bytes) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
        catch (NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
    }
    private static byte[] utf8(String text) {
        try {
            ByteBuffer bytes = StandardCharsets.UTF_8.newEncoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).encode(java.nio.CharBuffer.wrap(text));
            byte[] result = new byte[bytes.remaining()]; bytes.get(result); return result;
        } catch (CharacterCodingException error) { throw new Refusal("INVALID_UTF8_NAME"); }
    }
    public static void validateEntryName(String name) {
        require(name != null && !name.isEmpty() && utf8(name).length <= 4096, "ENTRY_NAME_BOUND");
        require(!name.startsWith("/") && !name.startsWith("\\") && !name.matches("^[A-Za-z]:.*")
                && name.indexOf('\\') < 0 && name.indexOf('\0') < 0
                && name.indexOf('\n') < 0 && name.indexOf('\r') < 0, "ENTRY_NAME_SCOPE");
        String path = name.endsWith("/") ? name.substring(0, name.length() - 1) : name;
        for (String segment : path.split("/", -1))
            require(!segment.isEmpty() && !segment.equals(".") && !segment.equals(".."), "ENTRY_PATH_SEGMENT");
    }

    /* Faithful restricted SimpleRelocator: no includes/excludes, rawString=false,
     * skipStringConstants=false. Its prefix behavior is deliberately retained.
     */
    private static boolean canPath(String name, String dottedPattern) {
        String pathPattern = dottedPattern.replace('.', '/');
        if (name.length() < pathPattern.length()) return false;
        String adjusted = name.endsWith(".class") ? name.substring(0, name.length() - 6) : name;
        if (adjusted.isEmpty()) return false;
        if (adjusted.startsWith("/")) adjusted = adjusted.substring(1);
        return adjusted.startsWith(pathPattern);
    }
    private static boolean canClass(String name, String pattern) {
        return name.indexOf('/') < 0 && canPath(name.replace('.', '/'), pattern);
    }
    private static String replaceFirst(String name, String pattern, String replacement) {
        return Pattern.compile(pattern).matcher(name).replaceFirst(Matcher.quoteReplacement(replacement));
    }
    private static String mapNamePart(String name, Map<String, String> rules) {
        String adjusted = name;
        String prefix = "";
        Matcher matcher = CLASS_PATTERN.matcher(adjusted);
        if (matcher.matches()) {
            prefix = matcher.group(1) + "L";
            adjusted = matcher.group(2);
        }
        for (Map.Entry<String, String> rule : rules.entrySet()) {
            if (canClass(adjusted, rule.getKey()))
                return prefix + replaceFirst(adjusted, rule.getKey(), rule.getValue());
            if (canPath(adjusted, rule.getKey()))
                return prefix + replaceFirst(adjusted, rule.getKey().replace('.', '/'), rule.getValue().replace('.', '/'));
        }
        return name;
    }
    public static String mapName(String name, Map<String, String> rules) {
        // Shadow maps Java String values without a Unicode encoding round trip.
        // A class-file CONSTANT_Utf8 uses modified UTF-8 and may legally carry
        // unpaired UTF-16 surrogates. Archive/resource names remain strict UTF-8.
        validateRules(rules); require(name != null && name.length() <= MAX_ENTRY_BYTES / Character.BYTES, "MAPPED_NAME_BOUND");
        String[] parts = name.split(";", -1);
        for (int i = 0; i < parts.length; i++) parts[i] = mapNamePart(parts[i], rules);
        return String.join(";", parts);
    }
    public static String relocateResourceName(String name, Map<String, String> rules) {
        validateRules(rules); validateEntryName(name);
        String result = name;
        for (Map.Entry<String, String> rule : rules.entrySet()) {
            if (canPath(name, rule.getKey())) {
                result = replaceFirst(name, rule.getKey().replace('.', '/'), rule.getValue().replace('.', '/'));
                break;
            }
        }
        validateEntryName(result); return result;
    }
    private static String classEntryName(String name, Map<String, String> rules) {
        Matcher prefix = MULTI_RELEASE.matcher(name);
        String multiRelease = prefix.find() ? prefix.group() : "";
        return multiRelease + relocateResourceName(name.substring(multiRelease.length()), rules);
    }
    private static String internalNameForEntry(String name) {
        validateEntryName(name); require(name.endsWith(".class"), "CLASS_ENTRY_REQUIRED");
        Matcher prefix = MULTI_RELEASE.matcher(name);
        int start = prefix.find() ? prefix.end() : 0;
        return name.substring(start, name.length() - 6);
    }
    private static String relocateDottedClass(String name, Map<String, String> rules) {
        for (Map.Entry<String, String> rule : rules.entrySet())
            if (canClass(name, rule.getKey())) return replaceFirst(name, rule.getKey(), rule.getValue());
        return name;
    }

    /** Check complete class-file extent; ASM must not silently ignore trailing bytes. */
    private static void completeClassExtent(byte[] bytes) {
        bounded(bytes);
        final class Cursor {
            int at;
            long number(int count) {
                require(count >= 0 && at <= bytes.length - count, "TRUNCATED_CLASS_STRUCTURE");
                long value = 0;
                for (int i = 0; i < count; i++) value = (value << 8) | (bytes[at++] & 255L);
                return value;
            }
            void skip(long count) {
                require(count >= 0 && count <= bytes.length - at, "CLASS_STRUCTURE_EXTENT"); at += (int) count;
            }
            void attributes() {
                int count = (int) number(2);
                for (int i = 0; i < count; i++) { number(2); skip(number(4)); }
            }
            void members() {
                int count = (int) number(2);
                for (int i = 0; i < count; i++) { skip(6); attributes(); }
            }
        }
        Cursor cursor = new Cursor();
        require(cursor.number(4) == 0xcafebabeL, "CLASS_MAGIC"); cursor.skip(4);
        int count = (int) cursor.number(2); require(count > 0, "CLASS_CONSTANT_POOL_COUNT");
        for (int i = 1; i < count; i++) {
            int tag = (int) cursor.number(1);
            switch (tag) {
                case 1 -> cursor.skip(cursor.number(2));
                case 3, 4, 9, 10, 11, 12, 17, 18 -> cursor.skip(4);
                case 5, 6 -> { cursor.skip(8); require(++i < count, "CLASS_WIDE_CONSTANT_SLOT"); }
                case 7, 8, 16, 19, 20 -> cursor.skip(2);
                case 15 -> cursor.skip(3);
                default -> throw new Refusal("UNKNOWN_CLASS_CONSTANT_TAG:" + tag);
            }
        }
        cursor.skip(6); cursor.skip(2L * cursor.number(2));
        cursor.members(); cursor.members(); cursor.attributes();
        require(cursor.at == bytes.length, "UNCONSUMED_CLASS_BYTES");
    }

    private static final class Mapping extends Remapper {
        private final Map<String, String> rules;
        private final ReferenceProfile profile;
        int changes;
        Mapping(Map<String, String> rules) { super(Opcodes.ASM9); this.rules = rules; this.profile = null; }
        Mapping(ReferenceProfile profile) { super(Opcodes.ASM9); this.profile = profile; this.rules = null; }
        private String mapped(String value) {
            String result = profile == null ? mapName(value, rules) : mapName(value, profile);
            if (!result.equals(value)) changes++; return result;
        }
        @Override public String map(String name) { return mapped(name); }
        @Override public Object mapValue(Object value) {
            return value instanceof String ? mapped((String) value) : super.mapValue(value);
        }
    }

    /* Unknown attributes may contain constant-pool indexes. Refusing them is
     * necessary before rebuilding a pool; silently copying opaque bytes is unsafe.
     * All standard ASM attributes, annotations, debug data, methods, fields and
     * record components continue through the unfiltered visitor delegation.
     */
    private static ClassVisitor completeVisitor(ClassVisitor delegate) {
        return new ClassVisitor(Opcodes.ASM9, delegate) {
            @Override public void visitAttribute(Attribute attribute) { throw new Refusal("OPAQUE_CLASS_ATTRIBUTE:" + attribute.type); }
            @Override public FieldVisitor visitField(int access, String name, String descriptor, String signature, Object value) {
                FieldVisitor visitor = super.visitField(access, name, descriptor, signature, value);
                return visitor == null ? null : new FieldVisitor(Opcodes.ASM9, visitor) {
                    @Override public void visitAttribute(Attribute attribute) { throw new Refusal("OPAQUE_FIELD_ATTRIBUTE:" + attribute.type); }
                };
            }
            @Override public MethodVisitor visitMethod(int access, String name, String descriptor, String signature, String[] exceptions) {
                MethodVisitor visitor = super.visitMethod(access, name, descriptor, signature, exceptions);
                return visitor == null ? null : new MethodVisitor(Opcodes.ASM9, visitor) {
                    @Override public void visitAttribute(Attribute attribute) { throw new Refusal("OPAQUE_METHOD_ATTRIBUTE:" + attribute.type); }
                };
            }
            @Override public RecordComponentVisitor visitRecordComponent(String name, String descriptor, String signature) {
                RecordComponentVisitor visitor = super.visitRecordComponent(name, descriptor, signature);
                return visitor == null ? null : new RecordComponentVisitor(Opcodes.ASM9, visitor) {
                    @Override public void visitAttribute(Attribute attribute) { throw new Refusal("OPAQUE_RECORD_ATTRIBUTE:" + attribute.type); }
                };
            }
        };
    }

    public static final class ProjectedEntry {
        private final String inputName;
        private final String outputName;
        private final byte[] bytes;
        private final boolean changed;
        private final int mappedNames;
        private ProjectedEntry(String input, String output, byte[] bytes, boolean changed, int mappedNames) {
            this.inputName = input; this.outputName = output; this.bytes = bytes.clone();
            this.changed = changed; this.mappedNames = mappedNames;
        }
        public String inputName() { return inputName; }
        public String outputName() { return outputName; }
        public byte[] bytes() { return bytes.clone(); }
        public boolean changed() { return changed; }
        public int mappedNames() { return mappedNames; }
        public EntrySummary summary(int unixMode) { return new EntrySummary(outputName, sha256(bytes), bytes.length, unixMode); }
    }

    /** Complete independent already-shaded2.4.21 supplier, followed only by Gradle MIN stages. */
    public static ProjectedEntry projectExpectedQualifiedMin21(String entry, byte[] originalQualified, String authority) {
        require(ExpectedQualifiedMin21.POLICY_SHA256.equals(authority), "QUALIFIED_MIN21_FACTORY_POLICY");
        validateEntryName(entry);
        require(originalQualified != null && originalQualified.length > 0 && originalQualified.length <= 2097152, "QUALIFIED_MIN21_FACTORY_BOUND");
        completeClassExtent(originalQualified);
        String before = new ClassReader(originalQualified).getClassName();
        require(entry.equals(before + ".class"), "QUALIFIED_MIN21_FACTORY_SOURCE_IDENTITY");
        byte[] projected = ExpectedQualifiedMin21.project(entry, originalQualified, authority);
        require(projected.length > 0 && projected.length <= 2097152, "QUALIFIED_MIN21_FACTORY_RESULT_BOUND");
        completeClassExtent(projected);
        require(new ClassReader(projected).getClassName().equals(before), "QUALIFIED_MIN21_FACTORY_RESULT_IDENTITY");
        return new ProjectedEntry(entry, entry, projected, !Arrays.equals(originalQualified, projected), 0);
    }
    public static ProjectedEntry relocateClass(String entryName, byte[] bytes, Map<String, String> rules) {
        validateRules(rules);
        return relocateClass(entryName, bytes, new Mapping(rules), classEntryName(entryName, rules));
    }
    public static ProjectedEntry relocateClass(String entryName, byte[] bytes, ReferenceProfile profile) {
        require(profile != null, "EXACT_REFERENCE_PROFILE_REQUIRED");
        validateEntryName(entryName);
        Matcher prefix = MULTI_RELEASE.matcher(entryName);
        String mr = prefix.find() ? prefix.group() : "";
        String path = entryName.substring(mr.length());
        String output = path;
        for (ReferenceRule rule : vendorReferenceRules(profile)) {
            if (!excludedVendorPath(path, rule) && canPath(path, rule.pattern())) {
                output = replaceFirst(path, rule.pattern().replace('.', '/'), rule.shaded().replace('.', '/')); break;
            }
        }
        validateEntryName(mr + output);
        return relocateClass(entryName, bytes, new Mapping(profile), mr + output);
    }
    private static ProjectedEntry relocateClass(String entryName, byte[] bytes, Mapping mapping, String name) {
        completeClassExtent(bytes);
        ClassReader reader = new ClassReader(bytes);
        require(reader.getClassName().equals(internalNameForEntry(entryName)), "CLASS_PATH_IDENTITY_MISMATCH");
        ClassWriter writer = new ClassWriter(0);
        reader.accept(completeVisitor(new ClassRemapper(writer, mapping)), ClassReader.EXPAND_FRAMES);
        byte[] result = mapping.changes == 0 ? bytes : writer.toByteArray();
        bounded(result);
        require(new ClassReader(result).getClassName().equals(internalNameForEntry(name)), "RELOCATED_CLASS_PATH_MISMATCH");
        return new ProjectedEntry(entryName, name, result, mapping.changes != 0 || !name.equals(entryName), mapping.changes);
    }
    public static byte[] canonicalClass(byte[] bytes) {
        completeClassExtent(bytes); ClassWriter writer = new ClassWriter(0);
        new ClassReader(bytes).accept(completeVisitor(writer), ClassReader.EXPAND_FRAMES);
        byte[] result = writer.toByteArray(); bounded(result); return result;
    }
    public static ProjectedEntry relocateResource(String name, byte[] bytes, Map<String, String> rules) {
        bounded(bytes); require(!name.endsWith(".class") && !name.startsWith(SERVICES), "USE_EXPLICIT_CLASS_OR_SERVICE_API");
        String output = relocateResourceName(name, rules);
        return new ProjectedEntry(name, output, bytes, !name.equals(output), 0);
    }
    /** Explicitly requested service merge only. Unowned base services must bypass it. */
    public static ProjectedEntry mergeServices(String name, List<byte[]> inputs, Map<String, String> rules) {
        validateRules(rules); validateEntryName(name);
        require(name.startsWith(SERVICES) && !name.equals("META-INF/services/org.codehaus.groovy.runtime.ExtensionModule")
                && !inputs.isEmpty() && inputs.size() <= 64, "SERVICE_SCOPE");
        String output = SERVICES + relocateDottedClass(name.substring(SERVICES.length()), rules);
        validateEntryName(output); LinkedHashSet<String> lines = new LinkedHashSet<>(); int total = 0;
        for (byte[] input : inputs) {
            bounded(input); total = Math.addExact(total, input.length); require(total <= MAX_ENTRY_BYTES, "SERVICE_BYTE_BOUND");
            final String decoded;
            try { decoded = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(input)).toString(); }
            catch (CharacterCodingException error) { throw new Refusal("INVALID_SERVICE_UTF8"); }
            try (BufferedReader reader = new BufferedReader(new StringReader(decoded))) {
                for (String line; (line = reader.readLine()) != null;) lines.add(relocateDottedClass(line, rules));
            } catch (IOException impossible) { throw new AssertionError(impossible); }
        }
        byte[] result = utf8(String.join("\n", lines)); bounded(result);
        return new ProjectedEntry(name, output, result, true, 0);
    }


    /** Review-bound EXPECTED old-source projection. Never filters actual classes. */
    public enum ExpectedRole { KGP_20, COMPILER_20, GRADLE_COMPILER_MIN_21 }
    public static final String PROGRAM_TABLE_SHA256 = "8110fcd2beae5b6ef9e49f558ae1b2771b262648e4a5354c7fe5db96cf34e3d6";
    public static final String PROGRAM_MR_REVIEW_SHA256 = "402c9138f5d8ce2d68f11d7ba115ac2e4081adffb9f32ad12c41853d6566aedc";
    public static final String PROGRAM_PEER_REVIEW_SHA256 = "93edb8084bf5eb59cc113511c461ea14b77d4aa551dc9f692e18799cf04067ae";
    public static Map<String, String> reviewedProgramDefinitionHashes() {
        LinkedHashMap<String, String> result = new LinkedHashMap<>();
        result.put("Lcom/google/common/annotations/Beta;", "c1135ae2f4f8d9751a442f620459b508844b5b7d0933b0979f0493f240de78a1");
        result.put("Lcom/google/common/annotations/GwtCompatible;", "2d0c31e2cf061edf782743fe2d98f59429e60b331deafab5d6e98aeff701194c");
        result.put("Lcom/google/common/annotations/GwtIncompatible;", "930ecc749b53e296b6483f96ebc5cd5c577efab45828ab72f92b6b195b6b09d8");
        result.put("Lcom/google/common/annotations/J2ktIncompatible;", "e479eb5eca7117c6be0c27fd5e8fbb39e51844ddb8802125d67020c54c0b5fe5");
        result.put("Lcom/google/common/annotations/VisibleForTesting;", "e44a7d3266343817c97ec19cc43ba7941c674e0d489ab2f87e3dfbd9c1ca6a3f");
        result.put("Lcom/google/common/base/ElementTypesAreNonnullByDefault;", "db6fc1c4943af226748f22490318d6ac4876038b2fefbc30da2fed149535575f");
        result.put("Lcom/google/common/base/IgnoreJRERequirement;", "e082960e1f6410cf0d0ee8cb2f5f2a6d90248d1343eb9d7720b3095584115869");
        result.put("Lcom/google/common/base/ParametricNullness;", "5ee11016eb5cf6db218ed636216dc8b8564a13258fcc8822f472f7f00e4221c6");
        result.put("Lcom/google/common/cache/ElementTypesAreNonnullByDefault;", "59f3353c2377ee9448cd75f774516ade885ff62c22969bf627f1ca1ee9183fb8");
        result.put("Lcom/google/common/cache/IgnoreJRERequirement;", "ae72de9f07fc75493d5a916d8cef9863b15e559b95938d5e4c78f6dccf3f1abd");
        result.put("Lcom/google/common/cache/ParametricNullness;", "91d4a191208a07907610ebeee6238a41fe0b1f561bcf2834a84bd9f08f61b9fe");
        result.put("Lcom/google/common/collect/ElementTypesAreNonnullByDefault;", "50366a71bb84222a00e1d0c630273911089f76a9544d1df0e86f0679af4de436");
        result.put("Lcom/google/common/collect/GwtTransient;", "74ed18c209178e0dd7a2abeb07a85425904cf0c23cc36addfb6904d4d5be232a");
        result.put("Lcom/google/common/collect/IgnoreJRERequirement;", "09b739dfeaad8d6dc1b15ace555f6e215660fa72afda89dbed156edae615a301");
        result.put("Lcom/google/common/collect/ParametricNullness;", "c7ece9ea49aebb8bfc01a3cf56d28e308021788aa9d8265cf76c72887ff02ff7");
        result.put("Lcom/google/common/escape/ElementTypesAreNonnullByDefault;", "542df6df7229a999e93d344b4c9fe977ed0ec90f5ada8ca1aa53b9efa1c5852b");
        result.put("Lcom/google/common/escape/ParametricNullness;", "4e35f1c192b1feef65e2d87f8207c28be9d3e52b68c8a1cf07b37e89a6a22b7d");
        result.put("Lcom/google/common/eventbus/AllowConcurrentEvents;", "89dc99684056a96bd2860e611e33c764aa5de40027881917775e3eaafedfcaa8");
        result.put("Lcom/google/common/eventbus/ElementTypesAreNonnullByDefault;", "78f9a3dcb0850e3d11b16ac56abba2e783da5dd0d3909a84e71103bfa32388df");
        result.put("Lcom/google/common/eventbus/ParametricNullness;", "c9761dda11082f57d8a3d0536e502c7004c1ea9292dde70436ff38c6fae5a9bb");
        result.put("Lcom/google/common/eventbus/Subscribe;", "dd059a0d9d95ccee493d07180d2b60188f518825db223f2fc9e8fc111f7a4167");
        result.put("Lcom/google/common/graph/ElementTypesAreNonnullByDefault;", "fdd33b3cbbdc5ad1cc74bdfe996510f857ed855b8ee9ad4a87b2ef2e14af5cbb");
        result.put("Lcom/google/common/graph/ParametricNullness;", "b12fff5331ab61d36fa57068a4f946a5d2826cbcf3538c1f9f8eb90eef69c81a");
        result.put("Lcom/google/common/hash/ElementTypesAreNonnullByDefault;", "d7ef706f040842bcde8df89e45c0c5dbcc3e8df0129d5102ac4bd17f149bfb55");
        result.put("Lcom/google/common/hash/IgnoreJRERequirement;", "1f65470155a6db45c3c178c6d808a90622f25ed628d2adb07d52f68bead67a53");
        result.put("Lcom/google/common/hash/ParametricNullness;", "04ba8a496b96e4a770525b6b0fa94b1efd13dbf6b5c4abec734204c2feaaaa04");
        result.put("Lcom/google/common/html/ElementTypesAreNonnullByDefault;", "03fa7db12546625193ba30760de1b5137ca5d15b73474913846fbebc37e8e94c");
        result.put("Lcom/google/common/html/ParametricNullness;", "fa79ee7ed15a73ada777baa527db0fbaa79271be62f849b6ffd76e8e1bc7fb65");
        result.put("Lcom/google/common/io/ElementTypesAreNonnullByDefault;", "b803131156245bb7e516c942d1347ffc3b7ba24bb0e96fffb4cd1755a89af9cd");
        result.put("Lcom/google/common/io/IgnoreJRERequirement;", "0671b4f06984cead96cde85335815f0efea039d8888c89aa02c124635c973e71");
        result.put("Lcom/google/common/io/ParametricNullness;", "5f44298d508e15e2913d90f7f72f69287fbd48d84bba88a271251eaf5e324541");
        result.put("Lcom/google/common/math/ElementTypesAreNonnullByDefault;", "ff377d0d58889b768827a1b9cc0ff9527cb6949f82807f62a1c962ca7f6513ef");
        result.put("Lcom/google/common/math/ParametricNullness;", "457eb8817c25c9b77a5014e4d2a3a5484068bb97cc6be4c65de563bc091aacfb");
        result.put("Lcom/google/common/net/ElementTypesAreNonnullByDefault;", "7159c93490e94cfe00c9a0a9f71b2dc97c4fa21c02fd598f2c1e7c2c56fe31cb");
        result.put("Lcom/google/common/net/ParametricNullness;", "70af13f9840a9079532ad41da16167d06b5b3350daf2431cc9be030ff98b569b");
        result.put("Lcom/google/common/primitives/ElementTypesAreNonnullByDefault;", "76931d5b1062306a238e419b0160ab1b3c0ef549d08d29f094ce33588ff7c9fb");
        result.put("Lcom/google/common/primitives/ParametricNullness;", "5d8c3b6ce7228c67ab81a6596e8e08410d4b0a0bcc364b16da4c4831921ee643");
        result.put("Lcom/google/common/reflect/ElementTypesAreNonnullByDefault;", "a7ca65a91541b8a7e22a9d0d27f2d52058e7dcc73d7329519fb653d98c18cc92");
        result.put("Lcom/google/common/reflect/IgnoreJRERequirement;", "77623acc197a1d62107e17ea00927f67652ed51fc3f7e81886df4d344ceafc37");
        result.put("Lcom/google/common/reflect/ParametricNullness;", "93e43cebb256fcef4b3bc00e73674b4625122ddc006426af141fabcd42ebcc93");
        result.put("Lcom/google/common/util/concurrent/ElementTypesAreNonnullByDefault;", "d130868157b4cd922dc588caf03b153e8252160e2a9ac7e9a92c38f93c6a1300");
        result.put("Lcom/google/common/util/concurrent/ParametricNullness;", "dcc7310407e8f25e935b1f068bc38740a502c5247d6ffaf8a2b0f6a8c48b63cb");
        result.put("Lcom/google/common/util/concurrent/Partially$GwtIncompatible;", "d1056336ec7ca15aeb8111264ad26fd7883e4f23f00e5d411857e846e2e3a374");
        result.put("Lcom/google/common/xml/ElementTypesAreNonnullByDefault;", "05bc15191333fef4ff97cce2c5c348eacb2eb5ac2dc72e3a10aaabd25474d452");
        result.put("Lcom/google/common/xml/ParametricNullness;", "2d7726804ab438438f60b44870be62a84fbc8b99be441402334955aa432167c2");
        result.put("Ljavax/annotation/CheckForNull;", "5fa59b59f215cba12a540ca090fcb3f962e513c12cf01c868d1927916ca63af4");
        result.put("Ljavax/annotation/CheckForSigned;", "d8a347f815d20158998dd5be8280459fd0babf792ada6656ad5872b82da1802b");
        result.put("Ljavax/annotation/CheckReturnValue;", "2b6d2054baadaf5db7fcc6df157b83abb0e16fa9a2067a97aeb8018d142e9bb6");
        result.put("Ljavax/annotation/Detainted;", "dbff06a53974a4aab588e70c00eccf5ba8ad633942ab23cfeb8faca9a1f6c8ac");
        result.put("Ljavax/annotation/MatchesPattern;", "80a8ca877069ed4b96c332dcf72d23125e026a7fb7d1fd4aceea963cf85e110f");
        result.put("Ljavax/annotation/Nonnegative;", "50b23189867f2129fa7f6e68e0285106dd1a98a611a4974b668ca5329a3f8b89");
        result.put("Ljavax/annotation/Nonnull;", "c0572d5c061ece17c11160bfeaed18ed7845d738fb76e0262ff19d4192f60178");
        result.put("Ljavax/annotation/Nullable;", "ec67e16bda9e00f06bbb6dca85e39ee88239db8c6ea410bc322839af67373ded");
        result.put("Ljavax/annotation/OverridingMethodsMustInvokeSuper;", "acb4b3e96eb9045ae3ae8c43be71870cdac6b5b958bc2df1510a166cf422cdc8");
        result.put("Ljavax/annotation/ParametersAreNonnullByDefault;", "730fe9f413e529cc10e98f624c5552834ca07343f1b9451903c4027f964be4d0");
        result.put("Ljavax/annotation/ParametersAreNullableByDefault;", "e986fcd305a1b512ddca018d194e2c3709e12a374c5399e0e4ee7b6ef7b77de4");
        result.put("Ljavax/annotation/PropertyKey;", "e4e5548e071a2f0b5e6e191bdfaa98e80b7053b3bd3566913973b9684badf31d");
        result.put("Ljavax/annotation/RegEx;", "dd4449a4d6cb80594d1a1d0523daed49fd2008c2e54a5aa4f7507d0de7d4dfa6");
        result.put("Ljavax/annotation/Signed;", "3235c957f0d766a7f72955875c663f078fb33eb3e2ba6c0f3ff494cb63c48c6a");
        result.put("Ljavax/annotation/Syntax;", "628d56ca5c81ceb682ed9667c25acaabf3e967a51f73059acd87f16eda73145d");
        result.put("Ljavax/annotation/Tainted;", "2aaf8d9de64111525186d8019835ec19e6c25a2735e2e2c34be80a2ca5370ec7");
        result.put("Ljavax/annotation/Untainted;", "b1d1e05dffd012fc3541002955db5acb653c7d5497b12d3866d7b67769730209");
        result.put("Ljavax/annotation/WillClose;", "599ca8acb5ed1bec57ab6d2b2eb4674327de774cc37d68f5b1cfb20a2a15f3ca");
        result.put("Ljavax/annotation/WillCloseWhenClosed;", "7eb5c0b358f08f56c927a9676630852e438c5474eb044a6d85b51d6de7a87017");
        result.put("Ljavax/annotation/WillNotClose;", "dc518608313b1d11a78cd378bc9a40cc1e9b977e5136d1ee7e412009ef9e8793");
        result.put("Ljavax/annotation/concurrent/GuardedBy;", "c60ab8afab8f6597f3b48807c5d7b17090067ba9d8d77b1c1ae44c7931527fdf");
        result.put("Ljavax/annotation/concurrent/Immutable;", "35ac11c7bbc605bc81763310ae2646ebdd61e97f0e841f022f4707ee5552482f");
        result.put("Ljavax/annotation/concurrent/NotThreadSafe;", "8da8a5626599f3357c117fc105c8f693e6cb50de88ad92200850374916ae677b");
        result.put("Ljavax/annotation/concurrent/ThreadSafe;", "5473ba9cba72d2560e7f311026cbcf0bf8d971b8e705bc2cf6c3a201a94f1e95");
        result.put("Ljavax/annotation/meta/Exclusive;", "582f4687e28058857069d15aab567c56db8c8b21e4533f05cee7a77c0366290c");
        result.put("Ljavax/annotation/meta/Exhaustive;", "52fa2ba25b5c13c98b334bf913003870979c45961b57c33d55142eb7d97ae76c");
        result.put("Ljavax/annotation/meta/TypeQualifier;", "65c01688d5002219c9dcb8a0defc5871e9587a1fdc23f9fe4ca3d0d129effb34");
        result.put("Ljavax/annotation/meta/TypeQualifierDefault;", "246eef37fc67c2b37cbb9d97944e897fec1100e5aad3e3c240ee87e6c09e7d81");
        result.put("Ljavax/annotation/meta/TypeQualifierNickname;", "60756aa9e427037f5d14c6b88716c62383acf6bb73b2f4579118b73391a087c3");
        return Collections.unmodifiableMap(result);
    }
    public static final class ExpectedAnnotationPolicy {
        private final ExpectedRole role;
        private final Set<String> descriptors;
        private ExpectedAnnotationPolicy(ExpectedRole role, Set<String> descriptors) {
            this.role = role; this.descriptors = Collections.unmodifiableSet(new LinkedHashSet<>(descriptors));
        }
        public ExpectedRole role() { return role; }
        public int definitionCount() { return descriptors.size(); }
        public boolean removes(String descriptor) { return descriptors.contains(descriptor); }
    }
    public static ExpectedAnnotationPolicy expectedAnnotationPolicy(ExpectedRole role, String tableSha, String mrSha, String peerSha) {
        require(role != null && PROGRAM_TABLE_SHA256.equals(tableSha) && PROGRAM_MR_REVIEW_SHA256.equals(mrSha)
                && PROGRAM_PEER_REVIEW_SHA256.equals(peerSha), "EXACT_PROGRAM_ANNOTATION_REVIEW_BINDING_REQUIRED");
        return new ExpectedAnnotationPolicy(role, role == ExpectedRole.KGP_20 ? Set.of() : reviewedProgramDefinitionHashes().keySet());
    }
    public record RemovedExpectedAnnotation(String site, String member, String descriptor, int parameter, boolean visible) {}
    public static final class ExpectedAnnotationProjection {
        private final byte[] bytes;
        private final List<RemovedExpectedAnnotation> removed;
        private ExpectedAnnotationProjection(byte[] bytes, List<RemovedExpectedAnnotation> removed) {
            this.bytes = bytes.clone(); this.removed = List.copyOf(removed);
        }
        public byte[] bytes() { return bytes.clone(); }
        public List<RemovedExpectedAnnotation> removed() { return removed; }
        public boolean changed() { return !removed.isEmpty(); }
    }
    public static ExpectedAnnotationProjection projectExpectedOldProgramAnnotations(
            String entryName, byte[] oldSource, ExpectedAnnotationPolicy policy) {
        require(policy != null, "REVIEWED_EXPECTED_ANNOTATION_POLICY_REQUIRED");
        completeClassExtent(oldSource);
        ClassReader reader = new ClassReader(oldSource);
        String name = reader.getClassName();
        require(name.equals(internalNameForEntry(entryName))
                && (name.startsWith("com/google/common/") || name.startsWith("com/google/thirdparty/")),
                "EXPECTED_QUALIFIED_OLD_GUAVA_OR_FAILUREACCESS_SOURCE_ONLY");
        if (policy.role == ExpectedRole.KGP_20) return new ExpectedAnnotationProjection(oldSource, List.of());
        List<RemovedExpectedAnnotation> removed = new ArrayList<>();
        ClassWriter writer = new ClassWriter(0);
        ClassVisitor visitor = new ClassVisitor(Opcodes.ASM9, completeVisitor(writer)) {
            private boolean remove(String site, String member, String descriptor, int parameter, boolean visible) {
                if (!policy.removes(descriptor)) return false;
                require(removed.size() < 4096, "EXPECTED_ANNOTATION_INSTANCE_BOUND");
                removed.add(new RemovedExpectedAnnotation(site, member, descriptor, parameter, visible));
                return true;
            }
            private void typeAnnotation(String descriptor) {
                require(!policy.removes(descriptor), "EXPECTED_PROGRAM_TYPE_ANNOTATION_NOT_ADMITTED");
            }
            @Override public org.objectweb.asm.AnnotationVisitor visitAnnotation(String descriptor, boolean visible) {
                return remove("class", name, descriptor, -1, visible) ? null : super.visitAnnotation(descriptor, visible);
            }
            @Override public org.objectweb.asm.AnnotationVisitor visitTypeAnnotation(int ref, org.objectweb.asm.TypePath path, String descriptor, boolean visible) {
                typeAnnotation(descriptor); return super.visitTypeAnnotation(ref, path, descriptor, visible);
            }
            @Override public FieldVisitor visitField(int access, String field, String desc, String signature, Object value) {
                String fieldId = field + desc;
                FieldVisitor delegated = super.visitField(access, field, desc, signature, value);
                if (delegated == null) return null;
                return new FieldVisitor(Opcodes.ASM9, delegated) {
                    @Override public org.objectweb.asm.AnnotationVisitor visitAnnotation(String descriptor, boolean visible) {
                        return remove("field", fieldId, descriptor, -1, visible) ? null : super.visitAnnotation(descriptor, visible);
                    }
                    @Override public org.objectweb.asm.AnnotationVisitor visitTypeAnnotation(int ref, org.objectweb.asm.TypePath path, String descriptor, boolean visible) {
                        typeAnnotation(descriptor); return super.visitTypeAnnotation(ref, path, descriptor, visible);
                    }
                };
            }
            @Override public MethodVisitor visitMethod(int access, String method, String desc, String signature, String[] exceptions) {
                String methodId = method + desc;
                MethodVisitor delegated = super.visitMethod(access, method, desc, signature, exceptions);
                if (delegated == null) return null;
                return new MethodVisitor(Opcodes.ASM9, delegated) {
                    @Override public org.objectweb.asm.AnnotationVisitor visitAnnotation(String descriptor, boolean visible) {
                        return remove("method", methodId, descriptor, -1, visible) ? null : super.visitAnnotation(descriptor, visible);
                    }
                    @Override public org.objectweb.asm.AnnotationVisitor visitParameterAnnotation(int parameter, String descriptor, boolean visible) {
                        return remove("parameter", methodId, descriptor, parameter, visible) ? null : super.visitParameterAnnotation(parameter, descriptor, visible);
                    }
                    @Override public org.objectweb.asm.AnnotationVisitor visitTypeAnnotation(int ref, org.objectweb.asm.TypePath path, String descriptor, boolean visible) {
                        typeAnnotation(descriptor); return super.visitTypeAnnotation(ref, path, descriptor, visible);
                    }
                    @Override public org.objectweb.asm.AnnotationVisitor visitInsnAnnotation(int ref, org.objectweb.asm.TypePath path, String descriptor, boolean visible) {
                        typeAnnotation(descriptor); return super.visitInsnAnnotation(ref, path, descriptor, visible);
                    }
                    @Override public org.objectweb.asm.AnnotationVisitor visitTryCatchAnnotation(int ref, org.objectweb.asm.TypePath path, String descriptor, boolean visible) {
                        typeAnnotation(descriptor); return super.visitTryCatchAnnotation(ref, path, descriptor, visible);
                    }
                    @Override public org.objectweb.asm.AnnotationVisitor visitLocalVariableAnnotation(int ref, org.objectweb.asm.TypePath path,
                            org.objectweb.asm.Label[] start, org.objectweb.asm.Label[] end, int[] index, String descriptor, boolean visible) {
                        typeAnnotation(descriptor); return super.visitLocalVariableAnnotation(ref, path, start, end, index, descriptor, visible);
                    }
                };
            }
            @Override public RecordComponentVisitor visitRecordComponent(String component, String desc, String signature) {
                RecordComponentVisitor delegated = super.visitRecordComponent(component, desc, signature);
                if (delegated == null) return null;
                return new RecordComponentVisitor(Opcodes.ASM9, delegated) {
                    @Override public org.objectweb.asm.AnnotationVisitor visitAnnotation(String descriptor, boolean visible) {
                        require(!policy.removes(descriptor), "EXPECTED_PROGRAM_RECORD_ANNOTATION_NOT_ADMITTED");
                        return super.visitAnnotation(descriptor, visible);
                    }
                    @Override public org.objectweb.asm.AnnotationVisitor visitTypeAnnotation(int ref, org.objectweb.asm.TypePath path, String descriptor, boolean visible) {
                        typeAnnotation(descriptor); return super.visitTypeAnnotation(ref, path, descriptor, visible);
                    }
                };
            }
        };
        reader.accept(visitor, ClassReader.EXPAND_FRAMES);
        byte[] result = removed.isEmpty() ? oldSource : writer.toByteArray();
        bounded(result);
        return new ExpectedAnnotationProjection(result, removed);
    }

    public static final class OriginProof {
        private final String name;
        private final String embeddedSha256;
        private final String projectedSha256;
        private final String canonicalSha256;
        private final boolean exactRawBytes;
        private OriginProof(String name, byte[] actual, byte[] projected, String canonical, boolean exact) {
            this.name = name; this.embeddedSha256 = sha256(actual); this.projectedSha256 = sha256(projected);
            this.canonicalSha256 = canonical; this.exactRawBytes = exact;
        }
        public String name() { return name; }
        public String embeddedSha256() { return embeddedSha256; }
        public String projectedSha256() { return projectedSha256; }
        public String canonicalSha256() { return canonicalSha256; }
        public boolean exactRawBytes() { return exactRawBytes; }
    }
    /** Caller must bind expected's source bytes to the qualified OLD dependency archive. */
    public static OriginProof verifyOldOrigin(String embeddedName, byte[] embedded, ProjectedEntry expected) {
        validateEntryName(embeddedName); bounded(embedded);
        require(embeddedName.equals(expected.outputName), "OLD_ORIGIN_PATH_MISMATCH");
        byte[] projected = expected.bytes;
        boolean exact = Arrays.equals(embedded, projected); String canonical = null;
        if (embeddedName.endsWith(".class")) {
            require(new ClassReader(embedded).getClassName().equals(internalNameForEntry(embeddedName)), "OLD_CLASS_PATH_MISMATCH");
            byte[] actualCanonical = canonicalClass(embedded), expectedCanonical = canonicalClass(projected);
            require(Arrays.equals(actualCanonical, expectedCanonical), "OLD_WHOLE_CLASS_ORIGIN_MISMATCH");
            canonical = sha256(actualCanonical);
        } else require(exact, "OLD_RESOURCE_OR_SERVICE_ORIGIN_MISMATCH");
        return new OriginProof(embeddedName, embedded, projected, canonical, exact);
    }

    public record EntrySummary(String name, String sha256, long size, int unixMode) {
        public EntrySummary {
            validateEntryName(name); require(sha256 != null && sha256.matches("[0-9a-f]{64}") && size >= 0, "ENTRY_SUMMARY");
            int kind = unixMode & 0170000;
            require(kind == 0 || kind == 0100000 || kind == 0040000, "NONREGULAR_ARCHIVE_MEMBER");
            require(!name.endsWith("/") || size == 0, "DIRECTORY_EXTENT");
        }
    }
    public record Replacement(EntrySummary entry, String sourceKey) {
        public Replacement { require(entry != null && sourceKey != null && !sourceKey.isEmpty() && sourceKey.length() <= 4096, "REPLACEMENT_SOURCE"); }
    }
    public record MetadataChange(String name, String expectedOldSha256, Replacement replacement) {
        public MetadataChange {
            validateEntryName(name); require(metadataName(name), "NONRUNTIME_FINITE_METADATA_ONLY");
            require(expectedOldSha256 != null && (ABSENT.equals(expectedOldSha256) || expectedOldSha256.matches("[0-9a-f]{64}")), "EXPECTED_OLD_METADATA_HASH");
            require(replacement == null || replacement.entry.name.equals(name), "METADATA_REPLACEMENT_NAME");
        }
    }
    public enum Action { KEEP_EXACT, REPLACE_OWNED, REMOVE_OWNED, ADD_PATCHED, CHANGE_EXPLICIT_METADATA, REMOVE_EXPLICIT_METADATA }
    public record PlanEntry(String name, Action action, EntrySummary expectedOutput, String sourceKey) {}
    public enum Mode { FULL_KOTLIN_ARTIFACT, MINIMAL_GRADLE_COMPILER }
    public static final Comparator<String> UTF8_ORDER = (a, b) -> Arrays.compareUnsigned(utf8(a), utf8(b));

    private record GuavaProguardRule(String oldSha256, long oldSize, int oldMode, String newSha256, long newSize, int newMode) {}
    private static final Map<String, GuavaProguardRule> GUAVA_PROGUARD_RULES = Map.ofEntries(
        Map.entry("META-INF/proguard/base.pro", new GuavaProguardRule("ce97c9ab37d0beb7d84119dfd89742e4f58a572edd03edd7d65677d87fef7fb1", 1248L, 0, "924108ff1bb9564fbe1ff02384c6f3bf708b9cb7683417a4e5ef44bb472c8e88", 1388L, 0)),
        Map.entry("META-INF/proguard/cache.pro", new GuavaProguardRule("a08fc3b420ca91003745bc63a454e6ede2db969264e29cf8e9eeaa44d0e43095", 341L, 0, "a08fc3b420ca91003745bc63a454e6ede2db969264e29cf8e9eeaa44d0e43095", 341L, 0)),
        Map.entry("META-INF/proguard/collect.pro", new GuavaProguardRule("a8f89b3614aa64ba84cd5d66c1afe1b947461cf5e8319e2bb93928278e38798b", 1090L, 0, "8c814117d05d41d6dcd6fa938dd080b31065caf28112b2e5abc6b394166fc8f6", 1057L, 0)),
        Map.entry("META-INF/proguard/concurrent.pro", new GuavaProguardRule("93a9e183c10e3c31118423d069dc8280376a039910c38862ec723cbe419e8118", 1305L, 0, "0e35edaaf4870506b580c98a9cfec6adb20aeb5ada56c44e6aaa0b5e66209134", 1693L, 0)),
        Map.entry("META-INF/proguard/hash.pro", new GuavaProguardRule("a082bb188a9d048a06d49da0c38a06fa06cfc1a3498ef629c793f47f95507fcc", 351L, 0, "a082bb188a9d048a06d49da0c38a06fa06cfc1a3498ef629c793f47f95507fcc", 351L, 0)),
        Map.entry("META-INF/proguard/io.pro", new GuavaProguardRule("0089cb31ad07649cf3ec2e7eb1a99a1b240a433625701943ddd5c2ac9a4574ba", 62L, 0, null, 0L, 0)),
        Map.entry("META-INF/proguard/primitives.pro", new GuavaProguardRule("ac5b4a03fd46715a52a92213edff9f1b9402ec4cd770ee2726a6fb9004d7e618", 52L, 0, "ac5b4a03fd46715a52a92213edff9f1b9402ec4cd770ee2726a6fb9004d7e618", 52L, 0))
    );
    private static boolean guavaProguardName(String name) { return GUAVA_PROGUARD_RULES.containsKey(name); }
    private static void validateGuavaProguardChange(MetadataChange change) {
        GuavaProguardRule rule = GUAVA_PROGUARD_RULES.get(change.name);
        if (rule == null) return;
        require(change.expectedOldSha256.equals(rule.oldSha256), "EXACT_GUAVA_PROGUARD_OLD_HASH");
        if (rule.newSha256 == null) require(change.replacement == null, "EXACT_REMOVED_GUAVA_IO_RULE");
        else require(change.replacement != null
                && change.replacement.entry.name.equals(change.name)
                && change.replacement.entry.sha256.equals(rule.newSha256)
                && change.replacement.entry.size == rule.newSize
                && change.replacement.entry.unixMode == rule.newMode,
                "EXACT_PATCHED_GUAVA_PROGUARD_IDENTITY");
    }
    private static void validateGuavaProguardBaseEntry(EntrySummary entry) {
        GuavaProguardRule rule = GUAVA_PROGUARD_RULES.get(entry.name);
        if (rule != null) require(entry.size == rule.oldSize && entry.unixMode == rule.oldMode,
                "EXACT_GUAVA_PROGUARD_BASE_SIZE_MODE");
    }

    private static boolean metadataName(String name) {
        if (guavaProguardName(name)) return true;
        if (name.endsWith(".class") || name.endsWith(".kotlin_module") || name.endsWith("/project.properties")) return false;
        return name.equals("META-INF/MANIFEST.MF") || name.startsWith("META-INF/caseops/")
                || name.matches("META-INF/maven/com\\.google\\.guava/(guava|failureaccess)/pom\\.(xml|properties)")
                || name.matches("META-INF/maven/org\\.jetbrains\\.kotlin/(kotlin-gradle-plugin|kotlin-compiler-embeddable)/pom\\.(xml|properties)");
    }
    private static boolean relocatedDependencyClass(String name) {
        if (!name.endsWith(".class")) return false;
        String internal = internalNameForEntry(name);
        return internal.startsWith("org/jetbrains/kotlin/com/google/common")
                || internal.startsWith("org/jetbrains/kotlin/com/google/thirdparty");
    }
    private static boolean newDependencyEntry(String name) {
        return relocatedDependencyClass(name) || name.startsWith("org/jetbrains/kotlin/com/google/common")
                || name.startsWith("org/jetbrains/kotlin/com/google/thirdparty")
                || name.startsWith(SERVICES + "org.jetbrains.kotlin.com.google.common")
                || name.startsWith(SERVICES + "org.jetbrains.kotlin.com.google.thirdparty") || metadataName(name);
    }
    /**
     * Metadata-only sorted plan. No archive output is produced here. The owner MUST
     * finish every old-origin oracle for ALL approved inputs before executing plans.
     * Python owns complete archive/CRC/namespace/budget/FD checks and output ZIP I/O.
     */
    public static List<PlanEntry> deterministicEntryPlan(
            Collection<EntrySummary> base, Collection<OriginProof> origins,
            Collection<Replacement> patched, Collection<MetadataChange> finiteChanges,
            Mode mode, Set<String> permittedNewMinimalDependencyClasses) {
        require(base.size() <= 100000 && patched.size() <= 100000 && origins.size() <= 100000
                && finiteChanges.size() <= 1024, "PLAN_ENTRY_BOUND");
        require(mode != null && permittedNewMinimalDependencyClasses != null, "EXPLICIT_PLAN_MODE_REQUIRED");
        Map<String, EntrySummary> original = new HashMap<>();
        for (EntrySummary entry : base) require(original.put(entry.name, entry) == null, "DUPLICATE_BASE_ENTRY");
        Map<String, OriginProof> owned = new HashMap<>();
        for (OriginProof proof : origins) {
            require(owned.put(proof.name, proof) == null && original.containsKey(proof.name), "UNKNOWN_OR_DUPLICATE_ORIGIN");
            require(original.get(proof.name).sha256.equals(proof.embeddedSha256), "ORIGIN_BASE_HASH_MISMATCH");
        }
        Map<String, Replacement> replacements = new HashMap<>();
        for (Replacement replacement : patched) {
            require(!guavaProguardName(replacement.entry.name), "GUAVA_PROGUARD_REQUIRES_FINITE_CHANGE");
            require(replacements.put(replacement.entry.name, replacement) == null, "DUPLICATE_PATCHED_ENTRY");
        }
        Map<String, MetadataChange> changes = new HashMap<>();
        for (MetadataChange change : finiteChanges) {
            validateGuavaProguardChange(change);
            require(changes.put(change.name, change) == null, "DUPLICATE_METADATA_DELTA");
        }
        TreeMap<String, PlanEntry> result = new TreeMap<>(UTF8_ORDER);
        Set<String> actualNewMinimalDependencyClasses = new HashSet<>();
        for (EntrySummary entry : base) {
            MetadataChange change = changes.remove(entry.name);
            if (change != null) {
                require(entry.sha256.equals(change.expectedOldSha256), "OLD_METADATA_HASH_MISMATCH");
                validateGuavaProguardBaseEntry(entry);
                require(!replacements.containsKey(entry.name), "METADATA_PATCH_COLLISION");
                result.put(entry.name, new PlanEntry(entry.name, change.replacement == null ? Action.REMOVE_EXPLICIT_METADATA : Action.CHANGE_EXPLICIT_METADATA,
                        change.replacement == null ? null : change.replacement.entry, change.replacement == null ? null : change.replacement.sourceKey));
            } else if (owned.containsKey(entry.name)) {
                Replacement replacement = replacements.remove(entry.name);
                require(replacement != null || !entry.name.startsWith(SERVICES), "OWNED_SERVICE_LOSS");
                result.put(entry.name, new PlanEntry(entry.name, replacement == null ? Action.REMOVE_OWNED : Action.REPLACE_OWNED,
                        replacement == null ? null : replacement.entry, replacement == null ? null : replacement.sourceKey));
            } else {
                require(!replacements.containsKey(entry.name), "UNOWNED_COLLISION");
                require(!relocatedDependencyClass(entry.name), "UNEXPLAINED_OLD_DEPENDENCY_CLASS");
                result.put(entry.name, new PlanEntry(entry.name, Action.KEEP_EXACT, entry, "base:" + entry.name));
            }
        }
        for (Replacement replacement : replacements.values()) {
            EntrySummary entry = replacement.entry; require(newDependencyEntry(entry.name), "UNSCOPED_NEW_DEPENDENCY_ENTRY");
            if (mode == Mode.MINIMAL_GRADLE_COMPILER && entry.name.endsWith(".class"))
                require(permittedNewMinimalDependencyClasses.contains(entry.name) && actualNewMinimalDependencyClasses.add(entry.name), "MINIMAL_NEW_CLASS_CLOSURE_NOT_DECLARED");
            require(result.put(entry.name, new PlanEntry(entry.name, Action.ADD_PATCHED, entry, replacement.sourceKey)) == null, "OUTPUT_COLLISION");
        }
        for (MetadataChange change : changes.values()) {
            require(change.expectedOldSha256.equals(ABSENT) && change.replacement != null, "UNKNOWN_METADATA_REMOVAL");
            require(result.put(change.name, new PlanEntry(change.name, Action.CHANGE_EXPLICIT_METADATA, change.replacement.entry, change.replacement.sourceKey)) == null, "OUTPUT_COLLISION");
        }
        if (mode == Mode.MINIMAL_GRADLE_COMPILER)
            require(actualNewMinimalDependencyClasses.equals(permittedNewMinimalDependencyClasses), "MINIMAL_NEW_CLASS_CLOSURE_NOT_EXACT");
        return List.copyOf(result.values());
    }
    /** Final expected-only MIN metadata pass after the unchanged relocation. */
    public static ProjectedEntry finalizeExpectedMinInnerNames(String entry, byte[] originalOldSource, ProjectedEntry projected, ExpectedRole role, String authority) {
        require(projected != null && projected.inputName.equals(entry), "EXPECTED_MIN_INNER_ENTRY_BINDING");
        ExpectedMinInnerNames.Projection result = ExpectedMinInnerNames.project(entry, originalOldSource, projected.bytes, role, authority);
        if (result.changedInnerNames() == 0) return projected;
        require(role == ExpectedRole.GRADLE_COMPILER_MIN_21, "EXPECTED_MIN_INNER_ROLE");
        return new ProjectedEntry(projected.inputName, projected.outputName, result.bytes(), true, projected.mappedNames);
    }
    /** Expected-only second producer pass after compiler package relocation. */
    public static ProjectedEntry finalizeExpectedMinInterfaceSorting(String entry, byte[] originalOldSource, ProjectedEntry projected, ExpectedRole role, String authority) {
        require(projected != null && projected.inputName.equals(entry), "EXPECTED_MIN_INTERFACE_ENTRY_BINDING");
        ExpectedMinInterfaceSorting.Projection result = ExpectedMinInterfaceSorting.project(entry, originalOldSource, projected.bytes, role, authority);
        if (result.reorderedInterfaces() == 0) return projected;
        require(role == ExpectedRole.GRADLE_COMPILER_MIN_21, "EXPECTED_MIN_INTERFACE_ROLE");
        return new ProjectedEntry(projected.inputName, projected.outputName, result.bytes(), true, projected.mappedNames);
    }
}
