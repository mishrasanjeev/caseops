/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import java.util.zip.*;

/** Complete already-shaded supplier2.4.21 followed only by qualified Gradle MIN stages. */
public final class QualifiedMin21OriginProbe {
    private static final long MAX_READ=1073741824L,MAX_DECODED=2147483648L;
    private static final String TARGET_SHA="a1ec6f59c95c319d6a0e531c6d67afcd4b782c5108e8b8d0b21cc871e834bcca";
    private static long started=System.nanoTime(),readBytes,decodedBytes;private static int members;
    private static final ExpectedQualifiedMin21Input.Budget BUDGET=(bytes,entries)->{
        deadline();require(bytes>=0&&bytes<=MAX_DECODED-decodedBytes&&entries>=0&&entries<=500000-members,"QUALIFIED_MIN21_SHARED_DECODE_MEMBER_BOUNDS");decodedBytes+=bytes;members+=entries;
    };
    private static void require(boolean ok,String code){if(!ok)throw new IllegalArgumentException(code);}
    private static void deadline(){require(System.nanoTime()-started<45000000000L,"ORIGINAL_45_SECOND_BOUND");}
    private static String sha(byte[] raw){return ExpectedQualifiedMin21Input.sha(raw);}
    private static String json(String text){StringBuilder b=new StringBuilder("\"");for(int i=0;i<text.length();i++){char c=text.charAt(i);if(c=='"'||c=='\\')b.append('\\').append(c);else if(c<32)b.append(String.format("\\u%04x",(int)c));else b.append(c);}return b.append('"').toString();}
    private static final class Log extends OutputStream {
        private final PrintStream target;private long bytes;
        Log(PrintStream target){this.target=target;}
        @Override public void write(int value){byte[] one={(byte)value};write(one,0,1);}
        @Override public void write(byte[] raw,int offset,int count){require(count>=0&&count<=983040-bytes,"QUALIFIED_MIN21_SAME_ONE_MIB_LOG_BOUND");target.write(raw,offset,count);require(!target.checkError(),"QUALIFIED_MIN21_NATIVE_LOG_WRITE");bytes+=count;}
    }
    private static byte[] frame(DataInputStream in,String role,int expectedBytes,String expectedSha)throws IOException{
        deadline();require(expectedBytes>0&&expectedBytes<=192*1024*1024,"QUALIFIED_MIN21_INPUT_FRAME_POLICY");int length=in.readInt();readBytes+=4;require(length>0&&length<=64,"QUALIFIED_MIN21_INPUT_ROLE_BOUND");byte[] name=new byte[length];in.readFully(name);readBytes+=length;require(Arrays.equals(name,role.getBytes(StandardCharsets.US_ASCII)),"QUALIFIED_MIN21_EXACT_INPUT_ROLE");byte[] digest=new byte[32];in.readFully(digest);long size=in.readLong();readBytes+=40;
        require(size==expectedBytes&&expectedSha.equals(HexFormat.of().formatHex(digest))&&size<=MAX_READ-readBytes,"QUALIFIED_MIN21_EXACT_INPUT_FRAME");byte[] raw=new byte[(int)size];in.readFully(raw);readBytes+=size;require(sha(raw).equals(expectedSha),"QUALIFIED_MIN21_WHOLE_INPUT_SHA");deadline();return raw;
    }
    private static boolean owned(String name){return name.startsWith("org/jetbrains/kotlin/com/google/common/")||name.startsWith("org/jetbrains/kotlin/com/google/thirdparty/");}
    static final class Result {
        final PrintStream diagnostics;final SortedMap<String,ShadowCompatCore.ProjectedEntry> expected;final Set<String> seenOwned=new HashSet<>();int examined,verified,exact,refusals,unexplained,missing;RuntimeException first;Throwable scanFailure;long unknownDecodedReserved;
        Result(SortedMap<String,ShadowCompatCore.ProjectedEntry> expected,PrintStream diagnostics){this.expected=expected;this.diagnostics=diagnostics;}
        void refusal(String name,byte[] actual,ShadowCompatCore.ProjectedEntry wanted,RuntimeException original){
            if(first==null)first=original;refusals++;diagnostics.println("{\"kind\":\"direct-qualified-min21-origin-refusal\",\"entry\":"+json(name)+",\"code\":"+json(original.getMessage()==null?original.getClass().getName():original.getMessage())+",\"actualSha256\":"+(actual==null?"null":json(sha(actual)))+",\"independentExpectedSha256\":"+(wanted==null?"null":json(sha(wanted.bytes())))+",\"firstRefusalPreserved\":true}");
        }
    }
    private static void compare(byte[] raw,Result result)throws IOException{
        SortedMap<String,ShadowCompatCore.ProjectedEntry> expected=result.expected;List<ExpectedPublishedArchive.Member> complete=ExpectedPublishedArchive.inspect(raw,BUDGET);int rank=0;Set<String> allNames=new HashSet<>();
        try(ZipInputStream zip=new ZipInputStream(new ByteArrayInputStream(raw),StandardCharsets.UTF_8)){
            for(ZipEntry entry;(entry=zip.getNextEntry())!=null;){
                BUDGET.charge(0,1);require(rank<complete.size(),"QUALIFIED_MIN21_TARGET_EXTRA_LOCAL_MEMBER");var central=complete.get(rank++);String name=entry.getName();ShadowCompatCore.validateEntryName(name);require(allNames.add(name)&&name.equals(central.name())&&entry.getMethod()==central.method(),"QUALIFIED_MIN21_TARGET_COMPLETE_STREAM_IDENTITY");
                String mr=name.replaceFirst("^META-INF/versions/[1-9][0-9]*/","");require(!owned(mr)||mr.equals(name),"QUALIFIED_MIN21_TARGET_OWNED_MR_UNREVIEWED");boolean keep=owned(name)&&!entry.isDirectory();if(keep)require(name.endsWith(".class")&&central.size()>0&&central.size()<=2097152,"QUALIFIED_MIN21_TARGET_OWNED_CLASS_ONLY");
                ByteArrayOutputStream out=keep?new ByteArrayOutputStream():null;byte[] block=new byte[65536];long count=0;CRC32 crc=new CRC32();
                while(true){deadline();int request=(int)Math.min((long)block.length,MAX_DECODED-decodedBytes);require(request>0,"QUALIFIED_MIN21_SHARED_DECODE_MEMBER_BOUNDS");int n;try{n=zip.read(block,0,request);}catch(IOException|RuntimeException|Error readFailure){try{BUDGET.charge(request,0);result.unknownDecodedReserved+=request;}catch(RuntimeException|Error accountingFailure){if(accountingFailure!=readFailure)readFailure.addSuppressed(accountingFailure);}throw readFailure;}if(n==-1)break;require(n>0&&n<=central.size()-count,"QUALIFIED_MIN21_TARGET_ACTUAL_MEMBER_EXTENT");BUDGET.charge(n,0);count+=n;crc.update(block,0,n);if(keep)out.write(block,0,n);}
                require(count==central.size()&&crc.getValue()==central.crc()&&entry.getSize()==central.size()&&entry.getCrc()==central.crc()&&entry.getCompressedSize()==central.compressed(),"QUALIFIED_MIN21_TARGET_COMPLETE_CRC_EOF");zip.closeEntry();
                if(keep){byte[] body=out.toByteArray();result.examined++;require(result.seenOwned.add(name),"QUALIFIED_MIN21_TARGET_DUPLICATE_OWNED");var projected=expected.get(name);if(projected==null){result.unexplained++;result.refusal(name,body,null,new IllegalArgumentException("QUALIFIED_MIN21_UNEXPLAINED_TARGET_OWNED_CLASS"));continue;}
                    try{var proof=ShadowCompatCore.verifyOldOrigin(name,body,projected);result.verified++;if(proof.exactRawBytes())result.exact++;}
                    catch(ShadowCompatCore.Refusal refusal){result.refusal(name,body,projected,refusal);}
                }
            }
        }
        require(rank==complete.size()&&rank==allNames.size(),"QUALIFIED_MIN21_TARGET_COMPLETE_ZIP_INVENTORY");
        for(String expectedName:expected.keySet())if(!result.seenOwned.contains(expectedName)){result.missing++;result.refusal(expectedName,null,expected.get(expectedName),new IllegalArgumentException("QUALIFIED_MIN21_EXPECTED_OWNED_CLASS_MISSING"));}
        require(result.examined==result.seenOwned.size(),"QUALIFIED_MIN21_TARGET_COMPLETE_EXAMINED_COUNT");deadline();
    }
    /** Explicit synthetic full-archive composition; cannot bypass pinned production frames. */
    static Result fixtureCompare(byte[] raw,List<ExpectedQualifiedMin21Input.Entry> independent)throws IOException{
        Result result=new Result(ExpectedQualifiedMin21Input.expected(independent,BUDGET),new PrintStream(OutputStream.nullOutputStream()));
        try{compare(raw,result);}catch(Exception|Error failure){result.scanFailure=failure;if(result.first!=null&&result.first!=failure)result.first.addSuppressed(failure);}
        return result;
    }
    public static void main(String[] args)throws Exception{
        System.setOut(new PrintStream(new Log(System.out),true,StandardCharsets.UTF_8));require(args.length==0,"NO_EXTERNAL_ARGUMENTS");require(Runtime.version().feature()==21&&System.getProperty("java.runtime.version","").startsWith(ShadowCompatCore.REQUIRED_JDK),"PINNED_JDK21");require(Runtime.getRuntime().maxMemory()<=192L*1024*1024,"ORIGINAL_192_MIB_HEAP_BOUND");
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
        ExpectedPublishedCompilerInputFixtures.main(new String[0]);
        ExpectedPublishedArchiveFixtures.main(new String[0]);
        ExpectedQualifiedMin21InputFixtures.main(new String[0]);
        ExpectedQualifiedMin21ProjectionFixtures.main(new String[0]);
        Result result=null;Throwable problem=null;boolean inputEof=false;
        try{
            DataInputStream in=new DataInputStream(new BufferedInputStream(System.in,65536));require(in.readInt()==0x434b4f31&&in.readInt()==1&&in.readInt()==2,"QUALIFIED_MIN21_EXACT_PRIMITIVE_HEADER");readBytes=12;
            byte[] projection=frame(in,"qualifiedMin21Owned",ExpectedQualifiedMin21Input.PROJECTION_BYTES,ExpectedQualifiedMin21Input.PROJECTION_SHA256);
            var independent=ExpectedQualifiedMin21Input.parsePinned(projection,BUDGET);var expected=ExpectedQualifiedMin21Input.expected(independent,BUDGET);require(expected.size()==806,"QUALIFIED_MIN21_ALL_806_EXPECTED_CLASSES");projection=null;independent=null;
            byte[] target=frame(in,"gradleCompilerMin",46603358,TARGET_SHA);result=new Result(expected,System.out);compare(target,result);require(in.read()==-1,"QUALIFIED_MIN21_EXTRA_PRIMITIVE_BYTES");deadline();inputEof=true;
        }catch(Exception|Error error){problem=error;if(result!=null)result.scanFailure=error;}
        boolean complete=problem==null&&inputEof&&result!=null;boolean passed=complete&&result.first==null&&result.examined==806&&result.verified==806&&result.missing==0&&result.unexplained==0;
        try{System.out.println("{\"kind\":\"direct-qualified-min21-canonical-origin\",\"passed\":"+passed+",\"complete\":"+complete+",\"sourceSupplierSha256\":"+json(ExpectedQualifiedMin21Input.SOURCE_SHA256)+",\"projectionSha256\":"+json(ExpectedQualifiedMin21Input.PROJECTION_SHA256)+",\"targetSha256\":"+json(TARGET_SHA)+",\"expectedOwnedClasses\":806,\"examinedOwnedClasses\":"+(result==null?0:result.examined)+",\"verifiedWholeClasses\":"+(result==null?0:result.verified)+",\"exactRawClasses\":"+(result==null?0:result.exact)+",\"refusals\":"+(result==null?0:result.refusals)+",\"missingExpectedClasses\":"+(result==null?0:result.missing)+",\"unexplainedActualClasses\":"+(result==null?0:result.unexplained)+",\"fullTargetZipCrcAndEofVerified\":"+complete+",\"inputEofVerified\":"+inputEof+",\"physicalInputBytes\":"+readBytes+",\"sharedDecodedBytes\":"+decodedBytes+",\"sharedMemberObservations\":"+members+",\"scanFailureType\":"+(problem==null?"null":json(problem.getClass().getName()))+",\"scanFailureCode\":"+(problem==null?"null":json(String.valueOf(problem.getMessage())))+",\"firstRefusalPreserved\":"+(result!=null&&result.first!=null)+",\"laterScanFailureAfterRefusal\":"+(problem!=null&&result!=null&&result.first!=null&&problem!=result.first)+",\"min21Authority\":"+passed+",\"sdkOutputs\":0,\"nativeCasesQualified\":0,\"resourcesOriginQualified\":false,\"standaloneGuavaMetadataFailuresReclassified\":false}");}
        catch(Exception|Error outputFailure){if(problem!=null)problem.addSuppressed(outputFailure);else if(result!=null&&result.first!=null)result.first.addSuppressed(outputFailure);else problem=outputFailure;}
        if(result!=null&&result.first!=null){if(problem!=null&&problem!=result.first)result.first.addSuppressed(problem);throw result.first;}if(problem instanceof Exception error)throw error;if(problem instanceof Error error)throw error;require(passed,"QUALIFIED_MIN21_DIRECT_ORIGIN_INCOMPLETE_OR_REFUSED");
    }
}
