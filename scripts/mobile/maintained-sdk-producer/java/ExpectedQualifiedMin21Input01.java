/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.*;
import java.security.*;
import java.util.*;

/** Independent already-shaded2.4.21 input before Gradle MIN; never a runtime classpath. */
public final class ExpectedQualifiedMin21Input {
    public static final String SOURCE_SHA256="ef19419c765e7ac8404465fa026ca8fc4dbb8a822de0fc79aa53c8dce29f1d02";
    public static final String PROJECTION_SHA256="733c1396c56479e97e337c6206a19f4041a71d8690bc216887e21d1c325c2e75";
    public static final int PROJECTION_BYTES=3250771, ENTRY_COUNT=806;
    @FunctionalInterface public interface Budget extends ExpectedPublishedCompilerInput.Budget {}
    public static final class Entry {
        private final String name; private final byte[] bytes;
        private Entry(String name,byte[] bytes){this.name=name;this.bytes=bytes.clone();}
        public String name(){return name;} public byte[] bytes(){return bytes.clone();}
    }
    private ExpectedQualifiedMin21Input(){}
    private static void require(boolean ok,String code){if(!ok)throw new IllegalArgumentException(code);}
    static String sha(byte[] data){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));}catch(NoSuchAlgorithmException e){throw new AssertionError(e);}}
    public static List<Entry> parsePinned(byte[] raw,Budget budget)throws IOException{
        require(raw!=null&&raw.length==PROJECTION_BYTES,"QUALIFIED_MIN21_PROJECTION_EXACT_BYTES");
        return parse(raw,SOURCE_SHA256,ENTRY_COUNT,budget,PROJECTION_SHA256);
    }
    /** Package-only explicit synthetic grammar entry; it cannot satisfy parsePinned's source digest. */
    static List<Entry> fixture(byte[] raw,String sourceSha,int count,Budget budget)throws IOException{
        return parse(raw,sourceSha,count,budget,null);
    }
    static boolean owned(String name){return name.startsWith("org/jetbrains/kotlin/com/google/common/")||name.startsWith("org/jetbrains/kotlin/com/google/thirdparty/");}
    static void name(String name){
        ShadowCompatCore.validateEntryName(name);
        require(name.length()<=4096&&owned(name)&&name.endsWith(".class")&&!name.startsWith("META-INF/"),"QUALIFIED_MIN21_OWNED_CLASS_PATH");
    }
    private static List<Entry> parse(byte[] raw,String sourceSha,int count,Budget budget,String projectionSha)throws IOException{
        require(raw!=null&&raw.length>=44&&raw.length<=8388608,"QUALIFIED_MIN21_PROJECTION_BOUND");
        require(sourceSha!=null&&sourceSha.matches("[0-9a-f]{64}")&&count>0&&count<=500000&&budget!=null,"QUALIFIED_MIN21_INPUT_POLICY");
        budget.charge(raw.length,0);if(projectionSha!=null)require(sha(raw).equals(projectionSha),"QUALIFIED_MIN21_PROJECTION_SHA");DataInputStream in=new DataInputStream(new ByteArrayInputStream(raw));
        require(in.readInt()==0x43495531&&in.readInt()==1,"QUALIFIED_MIN21_PROJECTION_MAGIC_VERSION");
        byte[] source=new byte[32];in.readFully(source);require(HexFormat.of().formatHex(source).equals(sourceSha),"QUALIFIED_MIN21_INDEPENDENT_SOURCE_SHA");
        require(in.readInt()==count,"QUALIFIED_MIN21_INDEPENDENT_COMPLETE_COUNT");
        List<Entry> result=new ArrayList<>();String prior=null;
        for(int i=0;i<count;i++){
            budget.charge(0,1);int length=in.readUnsignedShort();require(length>0&&length<=4096&&length<=in.available(),"QUALIFIED_MIN21_NAME_EXTENT");byte[] encoded=new byte[length];in.readFully(encoded);
            String entry=StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(encoded)).toString();
            require(Arrays.equals(encoded,entry.getBytes(StandardCharsets.UTF_8)),"QUALIFIED_MIN21_NAME_UTF8_ROUNDTRIP");name(entry);
            require(prior==null||prior.compareTo(entry)<0,"QUALIFIED_MIN21_SORTED_UNIQUE_COMPLETE_NAMES");prior=entry;
            int size=in.readInt();require(size>0&&size<=2097152&&size<=in.available()-32,"QUALIFIED_MIN21_CLASS_EXTENT");byte[] digest=new byte[32];in.readFully(digest);byte[] body=new byte[size];in.readFully(body);
            require(sha(body).equals(HexFormat.of().formatHex(digest)),"QUALIFIED_MIN21_CLASS_SHA");result.add(new Entry(entry,body));
        }
        require(in.read()==-1&&result.size()==count,"QUALIFIED_MIN21_COMPLETE_PROJECTION_EOF");budget.charge(0,0);return List.copyOf(result);
    }
    static SortedMap<String,ShadowCompatCore.ProjectedEntry> expected(List<Entry> all,Budget budget){
        require(all!=null&&!all.isEmpty()&&budget!=null,"QUALIFIED_MIN21_EXPECTED_INPUT");SortedMap<String,ShadowCompatCore.ProjectedEntry> result=new TreeMap<>();String previous=null;
        for(Entry entry:all){budget.charge(0,0);name(entry.name());require(previous==null||previous.compareTo(entry.name())<0,"QUALIFIED_MIN21_EXPECTED_COMPLETE_ORDER");previous=entry.name();
            var projected=ShadowCompatCore.projectExpectedQualifiedMin21(entry.name(),entry.bytes(),ExpectedQualifiedMin21.POLICY_SHA256);
            require(projected.outputName().equals(entry.name())&&projected.mappedNames()==0&&result.putIfAbsent(projected.outputName(),projected)==null,"QUALIFIED_MIN21_EXPECTED_BIJECTION");
        }
        require(result.size()==all.size(),"QUALIFIED_MIN21_EXPECTED_COMPLETE_INVENTORY");return Collections.unmodifiableSortedMap(result);
    }
}
