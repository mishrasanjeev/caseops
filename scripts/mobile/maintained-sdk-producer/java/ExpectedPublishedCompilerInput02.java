/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.*;
import java.security.*;
import java.util.*;

/** Independently acquired post-ProGuard publisher input; never a runtime classpath. */
public final class ExpectedPublishedCompilerInput {
    public static final String SOURCE_SHA256="038d406cc51d5fe3f6b5a16366a3f083b783bceb9e576e3103e695c3ce04e0fa";
    public static final String PROJECTION_SHA256="267817b8205a41c8b6d4a2cacfdec498b6749d5c659085d2b4d34ff61193b6ce";
    public static final int PROJECTION_BYTES=2940154, ENTRY_COUNT=806;
    @FunctionalInterface public interface Budget { void charge(long decodedBytes,int members); }
    public static final class Entry {
        private final String name; private final byte[] bytes;
        private Entry(String name,byte[] bytes){this.name=name;this.bytes=bytes.clone();}
        public String name(){return name;} public byte[] bytes(){return bytes.clone();}
    }
    private ExpectedPublishedCompilerInput(){}
    private static void require(boolean ok,String code){if(!ok)throw new IllegalArgumentException(code);}
    static String sha(byte[] data){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));}catch(NoSuchAlgorithmException e){throw new AssertionError(e);}}
    public static List<Entry> parsePinned(byte[] raw,Budget budget)throws IOException{
        require(raw!=null&&raw.length==PROJECTION_BYTES,"PUBLISHED_PROJECTION_EXACT_BYTES");
        return parse(raw,SOURCE_SHA256,ENTRY_COUNT,budget,PROJECTION_SHA256);
    }
    /** Package-only explicit synthetic grammar entry; it cannot satisfy parsePinned's source digest. */
    static List<Entry> fixture(byte[] raw,String sourceSha,int count,Budget budget)throws IOException{
        return parse(raw,sourceSha,count,budget,null);
    }
    static boolean owned(String name){return name.startsWith("com/google/common/")||name.startsWith("com/google/thirdparty/");}
    static void name(String name){
        ShadowCompatCore.validateEntryName(name);
        require(name.length()<=4096&&owned(name)&&name.endsWith(".class")&&!name.startsWith("META-INF/"),"PUBLISHED_OWNED_CLASS_PATH");
    }
    private static List<Entry> parse(byte[] raw,String sourceSha,int count,Budget budget,String projectionSha)throws IOException{
        require(raw!=null&&raw.length>=44&&raw.length<=8388608,"PUBLISHED_PROJECTION_BOUND");
        require(sourceSha!=null&&sourceSha.matches("[0-9a-f]{64}")&&count>0&&count<=500000&&budget!=null,"PUBLISHED_INPUT_POLICY");
        budget.charge(raw.length,0);if(projectionSha!=null)require(sha(raw).equals(projectionSha),"PUBLISHED_PROJECTION_SHA");DataInputStream in=new DataInputStream(new ByteArrayInputStream(raw));
        require(in.readInt()==0x43495531&&in.readInt()==1,"PUBLISHED_PROJECTION_MAGIC_VERSION");
        byte[] source=new byte[32];in.readFully(source);require(HexFormat.of().formatHex(source).equals(sourceSha),"PUBLISHED_INDEPENDENT_SOURCE_SHA");
        require(in.readInt()==count,"PUBLISHED_INDEPENDENT_COMPLETE_COUNT");
        List<Entry> result=new ArrayList<>();String prior=null;
        for(int i=0;i<count;i++){
            budget.charge(0,1);int length=in.readUnsignedShort();require(length>0&&length<=4096&&length<=in.available(),"PUBLISHED_NAME_EXTENT");byte[] encoded=new byte[length];in.readFully(encoded);
            String entry=StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(encoded)).toString();
            require(Arrays.equals(encoded,entry.getBytes(StandardCharsets.UTF_8)),"PUBLISHED_NAME_UTF8_ROUNDTRIP");name(entry);
            require(prior==null||prior.compareTo(entry)<0,"PUBLISHED_SORTED_UNIQUE_COMPLETE_NAMES");prior=entry;
            int size=in.readInt();require(size>0&&size<=2097152&&size<=in.available()-32,"PUBLISHED_CLASS_EXTENT");byte[] digest=new byte[32];in.readFully(digest);byte[] body=new byte[size];in.readFully(body);
            require(sha(body).equals(HexFormat.of().formatHex(digest)),"PUBLISHED_CLASS_SHA");result.add(new Entry(entry,body));
        }
        require(in.read()==-1&&result.size()==count,"PUBLISHED_COMPLETE_PROJECTION_EOF");budget.charge(0,0);return List.copyOf(result);
    }
    static SortedMap<String,ShadowCompatCore.ProjectedEntry> expected(List<Entry> all,Budget budget){
        require(all!=null&&!all.isEmpty()&&budget!=null,"PUBLISHED_EXPECTED_INPUT");SortedMap<String,ShadowCompatCore.ProjectedEntry> result=new TreeMap<>();String previous=null;
        for(Entry entry:all){budget.charge(0,0);name(entry.name());require(previous==null||previous.compareTo(entry.name())<0,"PUBLISHED_EXPECTED_COMPLETE_ORDER");previous=entry.name();
            var projected=ShadowCompatCore.relocateClass(entry.name(),entry.bytes(),ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
            require(projected.outputName().equals("org/jetbrains/kotlin/"+entry.name())&&result.putIfAbsent(projected.outputName(),projected)==null,"PUBLISHED_EXPECTED_BIJECTION");
        }
        require(result.size()==all.size(),"PUBLISHED_EXPECTED_COMPLETE_INVENTORY");return Collections.unmodifiableSortedMap(result);
    }
}
