/* SPDX-License-Identifier: Apache-2.0
 * Inert class-origin probe. No dependency classes are loaded or SDK outputs made.
 */
package ai.caseops.compat;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.zip.*;

public final class OldOriginProbe {
    private static final int MAX_ARCHIVE = 192 * 1024 * 1024;
    private static final int MAX_CLASS = 2 * 1024 * 1024;
    private static final long MAX_READ = 1024L * 1024 * 1024;
    private static final long MAX_DECODED = 2L * 1024 * 1024 * 1024;
    private static final List<String> ORDER = List.of("oldGuava", "oldFailure", "kgp", "projectCompiler", "gradleCompilerMin");
    private static long readBytes, decodedBytes, started = System.nanoTime();
    private static int entries;
    private static ExpectedSourceReferenceHierarchy.Registry sourceRegistry;
    private static ExpectedSourceReferenceHierarchy.Registry sourceRegistry(String role,byte[] raw)throws IOException {
        if(role.endsWith(":kgp"))return null;
        if(role.equals("oldGuava:projectCompiler")) {
            require(sourceRegistry==null,"SOURCE_REFERENCE_REGISTRY_ONCE");
            sourceRegistry=ExpectedSourceReferenceHierarchy.pinnedGuava(raw,new ExpectedSourceReferenceHierarchy.Accounting(){
                public void member(){deadline();require(entries++<500000,"SHARED_ARCHIVE_ENTRY_BOUND");}
                public int readRequest(int maximum){deadline();long remaining=MAX_DECODED-decodedBytes;require(maximum>0&&remaining>0,"ACTUAL_DECODED_BOUND");return (int)Math.min((long)maximum,remaining);}
                public void decoded(int n){deadline();require(n>0&&n<=MAX_DECODED-decodedBytes,"ACTUAL_DECODED_BOUND");decodedBytes+=n;}
            },ExpectedSourceReferenceHierarchy.POLICY_SHA256);
            System.out.println(sourceRegistry.proof());
        }
        require(sourceRegistry!=null&&sourceRegistry.productionPinned(),"SOURCE_REFERENCE_PRIOR_PRODUCTION_REGISTRY");return sourceRegistry;
    }
    private static void require(boolean ok, String reason) { if (!ok) throw new IllegalArgumentException(reason); }
    private static void deadline() { require(System.nanoTime() - started < 45_000_000_000L, "ORIGINAL_45_SECOND_BOUND"); }
    private static String sha(byte[] bytes) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
        catch (java.security.NoSuchAlgorithmException e) { throw new AssertionError(e); }
    }
    private static byte[] archive(DataInputStream in, String role) throws IOException {
        deadline(); int length = in.readInt(); require(length > 0 && length <= 64, "INPUT_ROLE_BOUND");
        byte[] label = new byte[length]; in.readFully(label); readBytes += 4L + length;
        require(Arrays.equals(label, role.getBytes(StandardCharsets.US_ASCII)), "EXACT_INPUT_ROLE_ORDER");
        byte[] digest = new byte[32]; in.readFully(digest); long n = in.readLong(); readBytes += 40;
        require(n > 0 && n <= MAX_ARCHIVE && n <= MAX_READ - readBytes, "INPUT_ARCHIVE_BOUND");
        byte[] raw = new byte[(int)n]; in.readFully(raw); readBytes += n;
        require(sha(raw).equals(HexFormat.of().formatHex(digest)), "WHOLE_INPUT_SHA_BEFORE_PARSE");
        return raw;
    }
    private static boolean ownedClass(String name, boolean embedded) {
        if (!name.endsWith(".class")) return false;
        String prefix = embedded ? "org/jetbrains/kotlin/" : "";
        String plain = name.replaceFirst("^META-INF/versions/[0-9]+/", "");
        return plain.startsWith(prefix + "com/google/common") || plain.startsWith(prefix + "com/google/thirdparty");
    }
    private static boolean maven(String name) {
        return name.startsWith("META-INF/maven/com.google.guava/guava/")
                || name.startsWith("META-INF/maven/com.google.guava/failureaccess/");
    }
    private static byte[] consume(ZipInputStream zip, boolean retain) throws IOException {
        ByteArrayOutputStream out = retain ? new ByteArrayOutputStream() : null;
        byte[] block = new byte[65536]; int n;
        while ((n = zip.read(block)) != -1) {
            deadline(); require(n <= MAX_DECODED - decodedBytes, "ACTUAL_DECODED_BOUND"); decodedBytes += n;
            if (retain) { require(n <= MAX_CLASS - out.size(), "SINGLE_TARGET_ENTRY_BOUND"); out.write(block, 0, n); }
        }
        return retain ? out.toByteArray() : null;
    }
    private static String json(String value) {
        StringBuilder s = new StringBuilder("\"");
        for (int i=0;i<value.length();i++) {
            char c=value.charAt(i);
            if(c=='"' || c=='\\') s.append('\\').append(c);
            else if(c<32) s.append(String.format("\\u%04x", (int)c)); else s.append(c);
        }
        return s.append('"').toString();
    }
    private static void diagnostic(String role, String name, byte[] actual, String reason) {
        System.out.println("{\"kind\":\"inert-class-origin-refusal\",\"role\":" + json(role)
                + ",\"entry\":" + json(name) + ",\"inputClassSha256\":" + json(sha(actual))
                + ",\"code\":" + json(reason) + "}");
    }
    private static ExpectedReferenceTightening.ProgramHeaders programHeaders(String role,byte[] raw)throws IOException {
        if(!role.equals("oldGuava:projectCompiler"))return null;
        Set<String> wanted=ExpectedReferenceTightening.requiredProgramHeaderEntries(),seen=new HashSet<>();Map<String,byte[]> headers=new HashMap<>();
        try(ZipInputStream zip=new ZipInputStream(new ByteArrayInputStream(raw))){
            for(ZipEntry e;(e=zip.getNextEntry())!=null;){deadline();require(entries++<500000,"SHARED_ARCHIVE_ENTRY_BOUND");String name=e.getName();ShadowCompatCore.validateEntryName(name);require(seen.add(name),"DUPLICATE_PROGRAM_HEADER_SOURCE_ENTRY");boolean keep=!e.isDirectory()&&wanted.contains(name);byte[] data=consume(zip,keep);if(keep)require(headers.putIfAbsent(name,data)==null,"DUPLICATE_PROGRAM_HEADER_MEMBER");zip.closeEntry();}
        }
        require(headers.keySet().equals(wanted),"EXACT_THREE_PROGRAM_HEADER_INPUTS");return ExpectedReferenceTightening.pinnedProgramHeaders(headers,ExpectedReferenceTightening.PROGRAM_STACK_JOIN_POLICY_SHA256);
    }
    private static void originals(String role, byte[] raw, ShadowCompatCore.ReferenceProfile profile,
                                  Map<String, ShadowCompatCore.ProjectedEntry> expected) throws IOException {
        var programHeaders=programHeaders(role,raw);var sourceHeaders=sourceRegistry(role,raw);
        Set<String> seen = new HashSet<>();
        ShadowCompatCore.ExpectedRole expectedRole = role.endsWith(":kgp") ? ShadowCompatCore.ExpectedRole.KGP_20
                : role.endsWith(":projectCompiler") ? ShadowCompatCore.ExpectedRole.COMPILER_20 : ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21;
        var policy = ShadowCompatCore.expectedAnnotationPolicy(expectedRole, ShadowCompatCore.PROGRAM_TABLE_SHA256,
                ShadowCompatCore.PROGRAM_MR_REVIEW_SHA256, ShadowCompatCore.PROGRAM_PEER_REVIEW_SHA256);
        int changedSources=0, removedInstances=0, changedFrames=0, removedFrameSlots=0, changedDebugTables=0, movedDebugRows=0, changedReferenceFrames=0, changedReferenceTypes=0, patchedReferenceEntries=0, removedClassSignatures=0, programStackFrames=0, programStackTypes=0, minRemovedAttributes=0, minRemovedRows=0, minChangedCodeAttributes=0, sourceFrames=0, sourceTypes=0, sourceRawEntries=0, sourceAppendedConstants=0, interfaceChanges=0, interfaceSignatureChanges=0, minInnerNames=0, completedFrames=0, completedTypes=0, completedEntries=0, completedConstants=0, minInterfaceClasses=0; Map<String,Integer> removedTypes=new TreeMap<>();
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(raw))) {
            for (ZipEntry e; (e=zip.getNextEntry()) != null;) {
                deadline(); require(entries++ < 500000, "SHARED_ARCHIVE_ENTRY_BOUND");
                String name=e.getName(); ShadowCompatCore.validateEntryName(name); require(seen.add(name), "DUPLICATE_SOURCE_ENTRY");
                boolean wanted=!e.isDirectory() && (ownedClass(name,false) || (profile==ShadowCompatCore.ReferenceProfile.KGP && maven(name)));
                byte[] b=consume(zip,wanted);
                if(wanted) {
                    ShadowCompatCore.ProjectedEntry p;
                    try {
                        if (ownedClass(name,false)) {
                            ExpectedLocalVariableOrdering.validateOriginalLayout(name,b,expectedRole,ExpectedLocalVariableOrdering.PROFILE_SHA256);
                            ExpectedClassSignatureValidation.validateOriginalLayout(name,b,expectedRole,ExpectedClassSignatureValidation.COMPLETE_HEADER_POLICY_SHA256);
                            var expectedOld=ShadowCompatCore.projectExpectedOldProgramAnnotations(name,b,policy);
                            if (expectedOld.changed()) changedSources++;
                            removedInstances+=expectedOld.removed().size();
                            for (var removed:expectedOld.removed()) removedTypes.merge(removed.descriptor(),1,Integer::sum);
                            var expectedFrames=ExpectedFrameLiveness.project(name,expectedOld.bytes(),expectedRole,ExpectedFrameLiveness.SOURCE_AUTHORITY_SHA256);
                            changedFrames+=expectedFrames.changedFrames(); removedFrameSlots+=expectedFrames.removedSlots();
                            var expectedReferences=ExpectedReferenceTightening.project(name,expectedFrames.bytes(),expectedRole,ExpectedReferenceTightening.LIST_CAPACITY_POLICY_SHA256);
                            changedReferenceFrames+=expectedReferences.changedFrames(); changedReferenceTypes+=expectedReferences.changedTypes(); patchedReferenceEntries+=expectedReferences.patchedRawEntries();
                            var expectedProgramStack=ExpectedReferenceTightening.projectProgramStackJoin(name,expectedReferences.bytes(),expectedRole,programHeaders,ExpectedReferenceTightening.PROGRAM_STACK_JOIN_POLICY_SHA256);
                            programStackFrames+=expectedProgramStack.changedFrames();programStackTypes+=expectedProgramStack.changedTypes();
                            var expectedSources=ExpectedReferenceTightening.projectSourceReferences(name,expectedProgramStack.bytes(),expectedRole,sourceHeaders,ExpectedSourceReferenceHierarchy.POLICY_SHA256);
                            sourceFrames+=expectedSources.changedFrames();sourceTypes+=expectedSources.changedTypes();sourceRawEntries+=expectedSources.patchedRawEntries();sourceAppendedConstants+=expectedSources.appendedClassConstants();
                            var completed=ExpectedReferenceTightening.projectCompletedSourceReferences(name,expectedSources.bytes(),expectedRole,sourceHeaders,ExpectedReferenceTightening.COMPLETION_POLICY_SHA256);
                            completedFrames+=completed.changedFrames();completedTypes+=completed.changedTypes();completedEntries+=completed.patchedRawEntries();completedConstants+=completed.appendedClassConstants();
                            var expectedSignatures=ExpectedClassSignatureValidation.project(name,completed.bytes(),expectedRole,ExpectedClassSignatureValidation.COMPLETE_HEADER_POLICY_SHA256);
                            removedClassSignatures+=expectedSignatures.removedClassSignatures();
                            var expectedInterfaces=ExpectedInterfaceSorting.project(name,b,expectedSignatures.bytes(),expectedRole,ExpectedInterfaceSorting.POLICY_SHA256);
                            interfaceChanges+=expectedInterfaces.reorderedInterfaces();interfaceSignatureChanges+=expectedInterfaces.changedClassSignatures();
                            var expectedDebug=ExpectedLocalVariableOrdering.project(name,b,expectedInterfaces.bytes(),expectedRole,ExpectedLocalVariableOrdering.PROFILE_SHA256);
                            changedDebugTables+=expectedDebug.changedTables(); movedDebugRows+=expectedDebug.movedRows();
                            var expectedMinDebug=ExpectedMinLocalVariableRemoval.project(name,b,expectedDebug.bytes(),expectedRole,ExpectedMinLocalVariableRemoval.PROFILE_SHA256);
                            minRemovedAttributes+=expectedMinDebug.removedAttributes();minRemovedRows+=expectedMinDebug.removedRows();minChangedCodeAttributes+=expectedMinDebug.changedCodeAttributes();
                            p=ShadowCompatCore.relocateClass(name,expectedMinDebug.bytes(),profile);
                            var sortedMin=ShadowCompatCore.finalizeExpectedMinInterfaceSorting(name,b,p,expectedRole,ExpectedMinInterfaceSorting.POLICY_SHA256);if(sortedMin!=p)minInterfaceClasses++;p=sortedMin;
                            var finalInner=ShadowCompatCore.finalizeExpectedMinInnerNames(name,b,p,expectedRole,ExpectedMinInnerNames.POLICY_SHA256);
                            if(finalInner!=p)minInnerNames++;p=finalInner;
                        } else p=ShadowCompatCore.relocateResource(name,b,ShadowCompatCore.relocationRules());
                    }
                    catch(ShadowCompatCore.Refusal failure) { diagnostic(role,name,b,failure.getMessage()); throw failure; }
                    require(expected.putIfAbsent(p.outputName(),p)==null,"DUPLICATE_OLD_OWNER");
                }
                zip.closeEntry();
            }
        }
        System.out.println("{\"kind\":\"expected-completed-reference-and-min-interface-projection-only\",\"inputRole\":"+json(role)+",\"completedFrames\":"+completedFrames+",\"completedTypes\":"+completedTypes+",\"completedRawEntries\":"+completedEntries+",\"completedAppendedConstants\":"+completedConstants+",\"minInterfaceClassesChanged\":"+minInterfaceClasses+",\"actualPublisherBytesModified\":false}");
        System.out.println("{\"kind\":\"expected-finite-source-and-metadata-projection-only\",\"inputRole\":"+json(role)+",\"sourceFrames\":"+sourceFrames+",\"sourceTypes\":"+sourceTypes+",\"sourceRawEntries\":"+sourceRawEntries+",\"sourceAppendedConstants\":"+sourceAppendedConstants+",\"changedInterfaces\":"+interfaceChanges+",\"changedInterfaceSignatures\":"+interfaceSignatureChanges+",\"minInnerClassesChanged\":"+minInnerNames+",\"actualPublisherBytesModified\":false}");
        System.out.println("{\"kind\":\"expected-old-program-annotation-projection-only\",\"inputRole\":"+json(role)
                +",\"changedSourceClasses\":"+changedSources+",\"removedInstances\":"+removedInstances
                +",\"changedExistingExpectedFrames\":"+changedFrames+",\"removedExpectedFrameSlots\":"+removedFrameSlots
                +",\"tightenedExpectedReferenceFrames\":"+changedReferenceFrames+",\"tightenedExpectedReferenceTypes\":"+changedReferenceTypes+",\"patchedExpectedReferenceEntries\":"+patchedReferenceEntries
                +",\"programStackFrames\":"+programStackFrames+",\"programStackTypes\":"+programStackTypes+",\"minRemovedAttributes\":"+minRemovedAttributes+",\"minRemovedRows\":"+minRemovedRows+",\"minChangedCodeAttributes\":"+minChangedCodeAttributes
                +",\"removedExpectedClassSignatures\":"+removedClassSignatures
                +",\"permutedExpectedDebugTables\":"+changedDebugTables+",\"movedExpectedDebugRows\":"+movedDebugRows
                +",\"debugOriginProfile\":"+json(ExpectedLocalVariableOrdering.PROFILE_ID)
                +",\"descriptorCounts\":"+json(removedTypes.toString())+",\"actualPublisherBytesModified\":false}");
    }

    private static final Set<String> firstRefusalPairRolesAttempted=new HashSet<>();
    private static boolean firstRolePair(String role){
        require(List.of("kgp","projectCompiler","gradleCompilerMin").contains(role),"FIRST_ROLE_PAIR_EXACT_ROLE");
        return firstRefusalPairRolesAttempted.add(role);
    }
    private static void firstRefusalPair(String role,String name,byte[] actual,ShadowCompatCore.ProjectedEntry expected) {
        if(!firstRolePair(role))return;boolean overallFirst=mismatchInventory.first();
        byte[] projected=expected.bytes();
        long actualEncoded=4L*((actual.length+2L)/3L),expectedEncoded=4L*((projected.length+2L)/3L);
        // Keep 64KiB of the existing one-MiB log extent for ordinary receipts.
        long pairOverhead=768L+6L*(role.length()+name.length());
        require(actualEncoded<=1048576-65536&&expectedEncoded<=1048576-65536-actualEncoded&&pairOverhead+actualEncoded+expectedEncoded+1+mismatchInventory.reservedReportBytes()<=outputLedger.remaining(),"FIRST_REFUSAL_DIAGNOSTIC_EXTENT");
        String actualData=Base64.getEncoder().encodeToString(actual),expectedData=Base64.getEncoder().encodeToString(projected);
        require(actualData.length()==actualEncoded&&expectedData.length()==expectedEncoded,"FIRST_REFUSAL_EXACT_ENCODED_EXTENT");
        System.out.println("{\"kind\":\"actual-expected-projected-vs-publisher-class-data\",\"role\":"+json(role)+",\"entry\":"+json(name)
            +",\"actualBase64\":"+json(actualData)+",\"expectedProjectedBase64\":"+json(expectedData)
            +",\"actualSha256\":"+json(sha(actual))+",\"expectedProjectedSha256\":"+json(sha(projected))
            +",\"oldOriginPassed\":false,\"actualPublisherBytesModified\":false,\"firstRefusalOnly\":"+overallFirst+",\"firstRoleRefusalOnly\":true}");
    }
    private static void recordDiagnosticFailure(String role,String name,Throwable secondary) {
        try {
            System.out.println("{\"kind\":\"first-refusal-data-diagnostic-failure\",\"role\":"+json(role)+",\"entry\":"+json(name)
                +",\"diagnosticFailureType\":"+json(secondary.getClass().getName())+",\"originalRefusalPreserved\":true}");
        } catch(Throwable reportingFailure) {
            try { System.err.println("{\"kind\":\"first-refusal-data-diagnostic-recording-failure\",\"diagnosticFailureType\":"+json(secondary.getClass().getName())+",\"recordingFailureType\":"+json(reportingFailure.getClass().getName())+"}"); }
            catch(Throwable ignored) { /* diagnostic channel failed; primary stays untouched */ }
        }
    }
    /** One admitted-output ledger inside the original one-MiB log; 64KiB remains for stderr/trailer. */
    static final class OutputLedger extends OutputStream {
        static final int ORIGINAL_LOG_LIMIT=1048576,TRAILER_RESERVE=65536;
        private final PrintStream destination;private long admitted;private boolean failed;
        OutputLedger(PrintStream out){require(out!=null,"OUTPUT_DESTINATION_REQUIRED");destination=out;}
        synchronized int remaining(){require(!failed,"OUTPUT_CHANNEL_FAILED");return (int)(ORIGINAL_LOG_LIMIT-TRAILER_RESERVE-admitted);}
        synchronized long admitted(){return admitted;}
        @Override public synchronized void write(int value){byte[] one={(byte)value};write(one,0,1);}
        @Override public synchronized void write(byte[] b,int off,int len){
            require(b!=null&&off>=0&&len>=0&&off<=b.length-len,"OUTPUT_WRITE_EXTENT");
            if(failed||len>ORIGINAL_LOG_LIMIT-TRAILER_RESERVE-admitted){failed=true;throw new IllegalStateException("OUTPUT_PREWRITE_BOUND");}
            admitted+=len; // Reserve before transfer: an uncertain partial write is never free capacity.
            destination.write(b,off,len);
            if(destination.checkError()){failed=true;throw new IllegalStateException("OUTPUT_DESTINATION_FAILED");}
        }
        @Override public synchronized void flush(){destination.flush();if(destination.checkError()){failed=true;throw new IllegalStateException("OUTPUT_DESTINATION_FAILED");}}
    }
    private static OutputLedger outputLedger;
    /** Bounded diagnostic only: never changes the canonical oracle or its first refusal. */
    static final class MismatchInventory {
        private static final List<String> ROLES=List.of("kgp","projectCompiler","gradleCompilerMin");
        private static final int MAX_METADATA=1048576,REPORT_RESERVE=4096;
        private static final class State { boolean started,complete;int owned,classes,verified,exact,failures; }
        private final Map<String,State> states=new LinkedHashMap<>();
        private final List<String> records=new ArrayList<>();
        private final int limit;private final OutputLedger ledger;private int bytes,refusals;private boolean metadataComplete=true,inputComplete;
        private ShadowCompatCore.Refusal first;private String scanFailureClass,scanFailureCode;
        MismatchInventory(int maximum){this(maximum,null);}
        MismatchInventory(OutputLedger output){this(MAX_METADATA,output);}
        private MismatchInventory(int maximum,OutputLedger output){require(maximum>=0&&maximum<=MAX_METADATA,"MISMATCH_METADATA_LIMIT");limit=maximum;ledger=output;for(String role:ROLES)states.put(role,new State());}
        private int allowance(){return ledger==null?limit:Math.min(limit,ledger.remaining());}
        private State state(String role){State s=states.get(role);require(s!=null,"MISMATCH_EXACT_ROLE");return s;}
        void begin(String role){State s=state(role);require(!s.started,"MISMATCH_ROLE_ONCE");s.started=true;}
        void visit(String role,boolean clazz){State s=state(role);require(s.started&&!s.complete&&s.owned<500000,"MISMATCH_ROLE_VISIT");s.owned++;if(clazz)s.classes++;}
        void verified(String role,boolean exact){State s=state(role);s.verified++;if(exact)s.exact++;}
        long reservedReportBytes(){return REPORT_RESERVE+(long)bytes+records.size();}
        boolean first(){return first==null;}
        ShadowCompatCore.Refusal firstRefusal(){return first;}
        void refuse(String role,String name,ShadowCompatCore.Refusal failure){
            State s=state(role);require(s.started&&!s.complete&&failure!=null,"MISMATCH_REFUSAL_CONTEXT");
            if(first==null)first=failure;s.failures++;refusals++;
            try {
                String code=failure.getMessage();
                require(name!=null&&name.length()<=4096&&code!=null&&code.matches("[A-Z0-9_]{1,128}"),"MISMATCH_RECORD_FIELDS");
                long maximum=256L+6L*(role.length()+name.length()+code.length());
                require(maximum<=allowance()-REPORT_RESERVE-bytes-records.size(),"MISMATCH_METADATA_PREENCODE_BOUND");
                String record="{\"role\":"+json(role)+",\"entry\":"+json(name)+",\"stage\":\"canonical-origin\",\"code\":"+json(code)+"}";
                int n=record.getBytes(StandardCharsets.UTF_8).length;
                require(n<=maximum&&n<=allowance()-REPORT_RESERVE-bytes-records.size(),"MISMATCH_METADATA_ACTUAL_BOUND");
                records.add(record);bytes+=n;
            } catch(RuntimeException error){metadataComplete=false;throw error;}
        }
        void finish(String role){State s=state(role);require(s.started&&!s.complete&&s.classes>0&&s.verified+s.failures==s.owned,"MISMATCH_ROLE_COMPLETE");s.complete=true;}
        void inputComplete(){inputComplete=true;}
        void scanFailed(Throwable failure){require(failure!=null,"MISMATCH_SECONDARY_FAILURE_REQUIRED");String name=failure.getClass().getName();require(name.length()<=256,"MISMATCH_SECONDARY_CLASS_BOUND");scanFailureClass=name;String code=failure.getMessage();scanFailureCode=code!=null&&code.matches("[A-Z0-9_]{1,128}")?code:"UNCLASSIFIED_SCAN_FAILURE";}
        boolean complete(){return scanFailureClass==null&&metadataComplete&&inputComplete&&states.values().stream().allMatch(s->s.complete);}
        String report(){
            StringBuilder roleRows=new StringBuilder();
            for(var e:states.entrySet()){State s=e.getValue();if(roleRows.length()>0)roleRows.append(',');roleRows.append("{\"role\":").append(json(e.getKey())).append(",\"started\":").append(s.started).append(",\"complete\":").append(s.complete).append(",\"examinedOwnedEntries\":").append(s.owned).append(",\"classEntries\":").append(s.classes).append(",\"verifiedEntries\":").append(s.verified).append(",\"exactRawEntries\":").append(s.exact).append(",\"refusals\":").append(s.failures).append('}');}
            String report="{\"kind\":\"bounded-three-role-canonical-mismatch-inventory\",\"complete\":"+complete()+",\"metadataComplete\":"+metadataComplete+",\"inputEofVerified\":"+inputComplete+",\"allOriginsPassed\":"+(complete()&&first==null)+",\"refusalCount\":"+refusals+",\"retainedMismatchCount\":"+records.size()+",\"scanFailureClass\":"+(scanFailureClass==null?"null":json(scanFailureClass))+",\"scanFailureCode\":"+(scanFailureCode==null?"null":json(scanFailureCode))+",\"firstRefusalObjectPreserved\":true,\"metadataRecordBytes\":"+bytes+",\"metadataLimitBytes\":"+allowance()+",\"roles\":["+roleRows+"],\"mismatches\":["+String.join(",",records)+"],\"sdkOutputs\":0}";
            try{require(report.getBytes(StandardCharsets.UTF_8).length+1<=allowance(),"MISMATCH_COMPLETE_REPORT_BOUND");}catch(RuntimeException failure){metadataComplete=false;throw failure;}return report;
        }
    }
    private static MismatchInventory mismatchInventory;
    static int inventoryFixtureChecks(){
        int n=0;MismatchInventory i=new MismatchInventory(32768);i.begin("kgp");
        var a=new ShadowCompatCore.Refusal("OLD_WHOLE_CLASS_ORIGIN_MISMATCH");var b=new ShadowCompatCore.Refusal("OTHER_CANONICAL_REFUSAL");String message=a.getMessage();Throwable cause=a.getCause();int suppressed=a.getSuppressed().length;
        i.visit("kgp",true);i.refuse("kgp","org/jetbrains/kotlin/com/google/common/A.class",a);i.visit("kgp",true);i.refuse("kgp","org/jetbrains/kotlin/com/google/common/B.class",b);
        require(i.firstRefusal()==a,"FIXTURE_FIRST_REFUSAL_IDENTITY");n++;
        require(i.records.size()==2&&i.refusals==2,"FIXTURE_ALL_REFUSALS_RETAINED");n++;
        require(a.getMessage().equals(message)&&a.getCause()==cause&&a.getSuppressed().length==suppressed,"FIXTURE_REFUSAL_UNMUTATED");n++;
        require(!i.complete(),"FIXTURE_PARTIAL_ROLES_NOT_COMPLETE");n++;
        i.finish("kgp");for(String role:List.of("projectCompiler","gradleCompilerMin")){i.begin(role);i.visit(role,true);i.verified(role,false);i.finish(role);}i.inputComplete();require(i.complete()&&i.firstRefusal()==a,"FIXTURE_COMPLETE_DIAGNOSTIC_STILL_REFUSES");n++;
        MismatchInventory small=new MismatchInventory(4096);small.begin("kgp");small.visit("kgp",true);boolean refused=false;try{small.refuse("kgp","org/jetbrains/kotlin/com/google/common/A.class",a);}catch(RuntimeException expected){refused=true;}require(refused&&!small.metadataComplete&&small.firstRefusal()==a&&!small.complete(),"FIXTURE_PREBOUND_PARTIAL_FIRST_PRESERVED");n++;
        boolean duplicate=false;try{i.begin("kgp");}catch(IllegalArgumentException expected){duplicate=true;}require(duplicate,"FIXTURE_ROLE_NOT_REPLAYED");n++;
        require(i.report().getBytes(StandardCharsets.UTF_8).length<=32768&&small.report().contains("\"complete\":false"),"FIXTURE_FINITE_COMPLETE_AND_PARTIAL_REPORTS");n++;
        i.scanFailed(new IllegalArgumentException("LATE_SCAN_FAILURE"));require(!i.complete()&&i.firstRefusal()==a&&i.report().contains("java.lang.IllegalArgumentException")&&i.report().contains("LATE_SCAN_FAILURE")&&a.getMessage().equals(message)&&a.getCause()==cause&&a.getSuppressed().length==suppressed,"FIXTURE_LATE_FATAL_RETAINED_FIRST_UNMUTATED");n++;
        return n;
    }

    static int diagnosticBudgetFixtureChecks(){
        int n=0;ByteArrayOutputStream bytes=new ByteArrayOutputStream();OutputLedger ledger=new OutputLedger(new PrintStream(bytes,true,StandardCharsets.UTF_8));
        require(ledger.remaining()==983040,"FIXTURE_ORIGINAL_LOG_RESERVE");n++;
        byte[] utf="λx".getBytes(StandardCharsets.UTF_8);ledger.write(utf,0,utf.length);require(ledger.admitted()==utf.length&&ledger.remaining()==983040-utf.length&&Arrays.equals(bytes.toByteArray(),utf),"FIXTURE_ACTUAL_UTF8_ADMITTED_BYTES");n++;
        long before=ledger.admitted();boolean overflow=false;try{ledger.write(new byte[983040],0,983040);}catch(IllegalStateException expected){overflow=true;}require(overflow&&ledger.admitted()==before&&bytes.size()==before,"FIXTURE_PREWRITE_NO_TRANSFER_ON_OVERFLOW");n++;
        boolean closed=false;try{ledger.remaining();}catch(IllegalArgumentException expected){closed=true;}require(closed,"FIXTURE_OVERFLOW_CHANNEL_FAILS_CLOSED");n++;
        OutputLedger bad=new OutputLedger(new PrintStream(new OutputStream(){@Override public void write(int b)throws IOException{throw new IOException("fixture");}}));boolean transport=false;try{bad.write(1);}catch(IllegalStateException expected){transport=true;}require(transport,"FIXTURE_PRINTSTREAM_FAILURE_NOT_SILENT");n++;
        OutputLedger shared=new OutputLedger(new PrintStream(new ByteArrayOutputStream()));shared.write(new byte[32768],0,32768);MismatchInventory inventory=new MismatchInventory(shared);require(inventory.allowance()==950272,"FIXTURE_ORDINARY_OUTPUT_REDUCES_METADATA_ALLOWANCE");n++;
        inventory.begin("kgp");var first=new ShadowCompatCore.Refusal("OLD_WHOLE_CLASS_ORIGIN_MISMATCH");String message=first.getMessage();Throwable cause=first.getCause();int suppressed=first.getSuppressed().length;
        for(int j=0;j<400;j++){inventory.visit("kgp",true);inventory.refuse("kgp","org/jetbrains/kotlin/com/google/common/Fixture"+j+".class",j==0?first:new ShadowCompatCore.Refusal("OLD_WHOLE_CLASS_ORIGIN_MISMATCH"));}
        require(inventory.bytes>32768&&inventory.records.size()==400&&inventory.metadataComplete&&inventory.report().getBytes(StandardCharsets.UTF_8).length+1<=shared.remaining(),"FIXTURE_ORIGINAL_BUDGET_SUPPORTS_COMPLETE_METADATA_OVER_OLD_SUBCAP");n++;
        int available=shared.remaining();shared.write(new byte[available-2048],0,available-2048);boolean reportBound=false;try{inventory.report();}catch(IllegalArgumentException expected){reportBound=true;}require(reportBound&&!inventory.metadataComplete&&!inventory.complete(),"FIXTURE_LATE_OUTPUT_RECLAIMS_PENDING_ALLOWANCE_FAIL_CLOSED");n++;
        require(inventory.firstRefusal()==first&&message.equals(first.getMessage())&&first.getCause()==cause&&first.getSuppressed().length==suppressed,"FIXTURE_DYNAMIC_OVERFLOW_FIRST_UNMUTATED");n++;
        inventory.scanFailed(new IllegalArgumentException("MISMATCH_COMPLETE_REPORT_BOUND"));require(inventory.scanFailureCode.equals("MISMATCH_COMPLETE_REPORT_BOUND")&&inventory.firstRefusal()==first,"FIXTURE_SECONDARY_BUDGET_REASON_PRESERVED");n++;
        return n;
    }

    static int firstRolePairFixtureChecks(){
        int n=0;PrintStream previous=System.out;OutputLedger previousLedger=outputLedger;MismatchInventory previousInventory=mismatchInventory;Set<String> previousRoles=new HashSet<>(firstRefusalPairRolesAttempted);
        try {
            ByteArrayOutputStream bytes=new ByteArrayOutputStream();outputLedger=new OutputLedger(new PrintStream(bytes,true,StandardCharsets.UTF_8));System.setOut(new PrintStream(outputLedger,true,StandardCharsets.UTF_8));mismatchInventory=new MismatchInventory(outputLedger);firstRefusalPairRolesAttempted.clear();
            byte[] actual={1,2,3},projected={4,5,6};var expected=ShadowCompatCore.relocateResource("fixture.bin",projected,ShadowCompatCore.relocationRules());var original=new ShadowCompatCore.Refusal("OLD_WHOLE_CLASS_ORIGIN_MISMATCH");String message=original.getMessage();Throwable cause=original.getCause();int suppressed=original.getSuppressed().length;
            mismatchInventory.begin("projectCompiler");mismatchInventory.visit("projectCompiler",true);firstRefusalPair("projectCompiler","fixture.bin",actual,expected);String first=bytes.toString(StandardCharsets.UTF_8);
            require(first.contains("\"role\":\"projectCompiler\"")&&first.contains("\"firstRefusalOnly\":true")&&first.contains("\"firstRoleRefusalOnly\":true")&&first.contains("\"actualBase64\":\"AQID\"")&&first.contains("\"expectedProjectedBase64\":\"BAUG\""),"FIXTURE_FIRST_GLOBAL_RAW_PAIR_PRESERVED");n++;
            mismatchInventory.refuse("projectCompiler","fixture.bin",original);firstRefusalPair("projectCompiler","second.bin",new byte[]{7},expected);require(bytes.toString(StandardCharsets.UTF_8).equals(first),"FIXTURE_COMPILER_PAIR_ONCE");n++;
            mismatchInventory.begin("gradleCompilerMin");mismatchInventory.visit("gradleCompilerMin",true);firstRefusalPair("gradleCompilerMin","fixture.bin",actual,expected);String both=bytes.toString(StandardCharsets.UTF_8);String second=both.substring(first.length());require(second.contains("\"role\":\"gradleCompilerMin\"")&&second.contains("\"firstRefusalOnly\":false")&&second.contains("\"firstRoleRefusalOnly\":true")&&both.lines().count()==2,"FIXTURE_MIN_INDEPENDENT_RAW_PAIR");n++;
            firstRefusalPair("gradleCompilerMin","again.bin",new byte[]{7},expected);require(bytes.toString(StandardCharsets.UTF_8).equals(both),"FIXTURE_MIN_PAIR_ONCE");n++;
            mismatchInventory.refuse("gradleCompilerMin","fixture.bin",new ShadowCompatCore.Refusal("SECOND_REFUSAL"));require(mismatchInventory.firstRefusal()==original&&message.equals(original.getMessage())&&cause==original.getCause()&&suppressed==original.getSuppressed().length,"FIXTURE_PER_ROLE_PRIMARY_REFUSAL_UNMUTATED");n++;
            boolean unknown=false;try{firstRefusalPair("unknown","fixture.bin",actual,expected);}catch(IllegalArgumentException refused){unknown=true;}require(unknown&&firstRefusalPairRolesAttempted.size()==2&&bytes.toString(StandardCharsets.UTF_8).equals(both),"FIXTURE_PAIR_ROLE_FIXED_FINITE_BEFORE_ENCODING");n++;
            require(mismatchInventory.reservedReportBytes()==4096L+mismatchInventory.bytes+mismatchInventory.records.size()&&mismatchInventory.reservedReportBytes()>4096,"FIXTURE_PENDING_METADATA_RESERVED_BEFORE_PAIR");n++;
            require(outputLedger.admitted()==bytes.size()&&outputLedger.admitted()<983040&&mismatchInventory.report().getBytes(StandardCharsets.UTF_8).length+1<=outputLedger.remaining(),"FIXTURE_PAIRS_AND_METADATA_ONE_ORIGINAL_LEDGER");n++;
            int fill=(int)(outputLedger.remaining()-mismatchInventory.reservedReportBytes());outputLedger.write(new byte[fill],0,fill);int before=bytes.size();boolean bound=false;try{firstRefusalPair("kgp","fixture.bin",actual,expected);}catch(IllegalArgumentException refused){bound=refused.getMessage().equals("FIRST_REFUSAL_DIAGNOSTIC_EXTENT");}require(bound&&bytes.size()==before,"FIXTURE_PAIR_BOUND_REFUSES_BEFORE_TRANSFER");n++;
            require(mismatchInventory.firstRefusal()==original&&message.equals(original.getMessage())&&cause==original.getCause()&&suppressed==original.getSuppressed().length&&outputLedger.admitted()==bytes.size(),"FIXTURE_BOUND_FAILURE_PRIMARY_AND_LEDGER_UNCHANGED");n++;
        } finally {System.setOut(previous);outputLedger=previousLedger;mismatchInventory=previousInventory;firstRefusalPairRolesAttempted.clear();firstRefusalPairRolesAttempted.addAll(previousRoles);}
        return n;
    }

    private static final Map<String,Integer> semanticRequested=new TreeMap<>(Map.of("projectCompiler",0,"gradleCompilerMin",0)),semanticCompleted=new TreeMap<>(Map.of("projectCompiler",0,"gradleCompilerMin",0));
    private static void semanticDiagnostic(String role,String name,byte[] actual,ShadowCompatCore.ProjectedEntry expected,ShadowCompatCore.Refusal original){
        if(!semanticRequested.containsKey(role))return;
        semanticRequested.put(role,semanticRequested.get(role)+1);
        try {
            String reason=original.getMessage();require(reason!=null&&reason.matches("[A-Z0-9_]{1,128}"),"SEMANTIC_ORIGINAL_REFUSAL_CODE");
            long currentRecord=257L+6L*(role.length()+name.length()+reason.length());long allowance=outputLedger.remaining()-mismatchInventory.reservedReportBytes()-currentRecord-1;
            require(allowance>=0&&allowance<=983040,"SEMANTIC_SAME_LEDGER_REMAINING_BOUND");String report=CompilerSemanticDifferences.report(role,name,expected.bytes(),actual,(int)allowance);
            require(report.length()+1L+mismatchInventory.reservedReportBytes()+currentRecord<=outputLedger.remaining(),"SEMANTIC_SAME_LEDGER_PRETRANSFER_BOUND");System.out.println(report);semanticCompleted.put(role,semanticCompleted.get(role)+1);
        }catch(Throwable diagnosticFailure){recordDiagnosticFailure(role,name,diagnosticFailure);}
    }
    private static void semanticSummary(){
        boolean complete=semanticRequested.equals(semanticCompleted);String report=CompilerSemanticDifferences.json(CompilerSemanticDifferences.map("kind","two-role-full-semantic-diagnostic-summary","complete",complete,"requested",semanticRequested,"completed",semanticCompleted,"canonicalOracleChanged",false,"sdkOutputs",0));
        require(report.length()+1<=outputLedger.remaining(),"SEMANTIC_SUMMARY_SAME_LEDGER_BOUND");System.out.println(report);
    }
    private static void verify(String role, byte[] raw, Map<String, ShadowCompatCore.ProjectedEntry> expected) throws IOException {
        Set<String> seen=new HashSet<>(); int owned=0,classes=0,exact=0; mismatchInventory.begin(role);
        try (ZipInputStream zip=new ZipInputStream(new ByteArrayInputStream(raw))) {
            for(ZipEntry e;(e=zip.getNextEntry())!=null;) {
                deadline();require(entries++<500000,"SHARED_ARCHIVE_ENTRY_BOUND");
                String name=e.getName();ShadowCompatCore.validateEntryName(name);require(seen.add(name),"DUPLICATE_BASE_ENTRY");
                boolean wanted=!e.isDirectory()&&(ownedClass(name,true)||maven(name));byte[] b=consume(zip,wanted);
                if(wanted&&maven(name)&&!role.equals("kgp")){diagnostic(role,name,b,"SOURCE_FILTERED_DEPENDENCY_MAVEN_MEMBER");require(false,"SOURCE_FILTERED_DEPENDENCY_MAVEN_MEMBER");}
                if(wanted) {
                    var p=expected.get(name);require(p!=null,"UNEXPLAINED_OLD_DEPENDENCY_MEMBER");
                    mismatchInventory.visit(role,name.endsWith(".class"));owned++;if(name.endsWith(".class"))classes++;
                    ShadowCompatCore.OriginProof proof;
                    try { proof=ShadowCompatCore.verifyOldOrigin(name,b,p); }
                    catch(ShadowCompatCore.Refusal failure) {
                        try { if(mismatchInventory.first())diagnostic(role,name,b,failure.getMessage());firstRefusalPair(role,name,b,p); }
                        catch(Throwable diagnosticFailure) { recordDiagnosticFailure(role,name,diagnosticFailure); }
                        semanticDiagnostic(role,name,b,p,failure);
                        mismatchInventory.refuse(role,name,failure);
                        zip.closeEntry();continue;
                    }
                    mismatchInventory.verified(role,proof.exactRawBytes());if(proof.exactRawBytes())exact++;
                }
                zip.closeEntry();
            }
        }
        require(classes>0,"EMPTY_COMPONENT_CLASS_ORACLE"); mismatchInventory.finish(role);
        System.out.println("{\"kind\":\"inert-class-origin-component\",\"role\":"+json(role)
                +",\"passed\":"+(mismatchInventory.state(role).failures==0)+",\"wholeInputSha256\":"+json(sha(raw))+",\"ownedEntries\":"+owned
                +",\"classEntries\":"+classes+",\"exactRawEntries\":"+exact+"}");
    }
    public static void main(String[] args) throws Exception {
        outputLedger=new OutputLedger(System.out);System.setOut(new PrintStream(outputLedger,true,StandardCharsets.UTF_8));mismatchInventory=new MismatchInventory(outputLedger);
        require(args.length==0,"NO_EXTERNAL_ARGUMENTS");
        require(Runtime.version().feature()==21&&System.getProperty("java.runtime.version","").startsWith(ShadowCompatCore.REQUIRED_JDK),"PINNED_JDK21");
        require(Runtime.getRuntime().maxMemory()<=192L*1024*1024,"ORIGINAL_192_MIB_HEAP_BOUND");
        ShadowCompatCoreFixtures.main(new String[0]);
        ExpectedReferenceTighteningFixtures.main(new String[0]);
        ExpectedListCapacityFixtures.main(new String[0]);
        ExpectedClassSignatureFixtures.main(new String[0]);
        ExpectedGenericArgumentFixtures.main(new String[0]);
        ExpectedMismatchInventoryFixtures.main(new String[0]);
        ExpectedCompleteHeaderFixtures.main(new String[0]);
        ExpectedDiagnosticBudgetFixtures.main(new String[0]);
        ExpectedFirstRolePairFixtures.main(new String[0]);
        ExpectedProgramStackJoinFixtures.main(new String[0]);
        ExpectedMinDebugFixtures.main(new String[0]);
        CompilerSemanticDifferencesFixtures.main(new String[0]);
        ExpectedSourceReferenceHierarchyFixtures.main(new String[0]);
        ExpectedSourceReferenceFixtures.main(new String[0]);
        ExpectedInterfaceSortingFixtures.main(new String[0]);
        ExpectedMinInnerNamesFixtures.main(new String[0]);
        ExpectedFrameZeroFixtures.main(new String[0]);
        ExpectedSourceReachingDefinitionsFixtures.main(new String[0]);
        ExpectedCompletedSourceFixtures.main(new String[0]);
        ExpectedCompletedLocalFixtures.main(new String[0]);
        ExpectedMinInterfaceSortingFixtures.main(new String[0]);
        Throwable scanFailure=null;
        try {
        DataInputStream in=new DataInputStream(new BufferedInputStream(System.in,65536));
        require(in.readInt()==0x434b4f31&&in.readInt()==1&&in.readInt()==5,"EXACT_PRIMITIVE_HEADER");readBytes=12;
        byte[] guava=archive(in,ORDER.get(0)),failure=archive(in,ORDER.get(1));
        for(int i=2;i<ORDER.size();i++) {
            String role=ORDER.get(i);
            var profile=i==2?ShadowCompatCore.ReferenceProfile.KGP:ShadowCompatCore.ReferenceProfile.FULL_COMPILER;
            Map<String,ShadowCompatCore.ProjectedEntry> expected=new HashMap<>();
            originals("oldGuava:"+role,guava,profile,expected);originals("oldFailure:"+role,failure,profile,expected);
            require(!expected.isEmpty(),"EMPTY_OFFICIAL_OLD_MAP");verify(role,archive(in,role),expected);expected.clear();
        }
        require(in.read()==-1,"EXTRA_PRIMITIVE_BYTES");deadline();mismatchInventory.inputComplete();
        } catch(Exception|Error failure) { scanFailure=failure;mismatchInventory.scanFailed(failure); }
        try { deadline();System.out.println(mismatchInventory.report()); }
        catch(Exception|Error reportingFailure) { recordDiagnosticFailure("inventory","canonical-mismatch-report",reportingFailure);if(scanFailure==null)scanFailure=reportingFailure; }
        try{semanticSummary();}catch(Throwable diagnosticFailure){recordDiagnosticFailure("inventory","semantic-summary",diagnosticFailure);}
        if(mismatchInventory.firstRefusal()!=null)throw mismatchInventory.firstRefusal();
        if(scanFailure instanceof Exception failure)throw failure;
        if(scanFailure instanceof Error failure)throw failure;
        require(mismatchInventory.complete(),"INCOMPLETE_THREE_ROLE_COMPARISON");
        System.out.println("{\"kind\":\"all-three-inert-class-origin-oracles\",\"passed\":true,\"entries\":"+entries
                +",\"physicalInputBytes\":"+readBytes+",\"actualDecodedBytes\":"+decodedBytes
                +",\"sdkOutputs\":0,\"resourcesServicesComplete\":false,\"kgpOrApplicationClassesLoaded\":false}");
    }
}

final class ExpectedMismatchInventoryFixtures {public static void main(String[] args){if(args.length!=0)throw new AssertionError("NO_MISMATCH_FIXTURE_ARGUMENTS");int n=OldOriginProbe.inventoryFixtureChecks();if(n!=9)throw new AssertionError("EXACT_MISMATCH_FIXTURE_COUNT");System.out.println("CASEOPS_MISMATCH_INVENTORY_FIXTURES_PASSED assertions="+n);}}

final class ExpectedDiagnosticBudgetFixtures {public static void main(String[] args){if(args.length!=0)throw new AssertionError("NO_BUDGET_FIXTURE_ARGUMENTS");int n=OldOriginProbe.diagnosticBudgetFixtureChecks();if(n!=10)throw new AssertionError("EXACT_BUDGET_FIXTURE_COUNT");System.out.println("CASEOPS_DIAGNOSTIC_BUDGET_FIXTURES_PASSED assertions="+n);}}

final class ExpectedFirstRolePairFixtures {public static void main(String[] args){if(args.length!=0)throw new AssertionError("NO_ROLE_PAIR_FIXTURE_ARGUMENTS");int n=OldOriginProbe.firstRolePairFixtureChecks();if(n!=10)throw new AssertionError("EXACT_ROLE_PAIR_FIXTURE_COUNT");System.out.println("CASEOPS_FIRST_ROLE_PAIR_FIXTURES_PASSED assertions="+n);}}
