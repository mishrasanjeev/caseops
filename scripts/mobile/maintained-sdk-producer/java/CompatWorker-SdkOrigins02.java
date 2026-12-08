/* SPDX-License-Identifier: Apache-2.0
 * Ordinary bounded dependency-packaging transport. No application classes are loaded.
 * Python owns descriptor/source authority, archive I/O, budgets and process cleanup.
 */
package ai.caseops.compat;
import java.io.*;
import java.nio.*;
import java.nio.charset.*;
import java.util.*;

public final class CompatWorker {
  private static final int REQUEST=0x434b4351, RESPONSE=0x434b4352, VERSION=2;
  private static final int MAX_WIRE=32*1024*1024, MAX_BLOB=2*1024*1024, MAX_ENTRIES=100000;
  private static final Set<String> ROLES=Set.of("kgp","projectCompiler","gradleCompilerMin");
  private static final class Context {
    final int expected; final String sourceSha,oldAuthoritySha;
    final LinkedHashMap<String,ShadowCompatCore.OriginProof> origins=new LinkedHashMap<>();
    boolean sealed; Set<String> expectedNames;
    Context(int expected,String sourceSha,String oldAuthoritySha){this.expected=expected;this.sourceSha=sourceSha;this.oldAuthoritySha=oldAuthoritySha;}
  }
  private final Map<String,Context> contexts=new HashMap<>();
  private final Map<String,ExpectedSdkPublishedOrigins.Catalog> catalogs=new HashMap<>();
  private final boolean fixtureMode;
  private long qualifiedDecoded;private int qualifiedMembers;
  private CompatWorker(boolean fixtureMode){this.fixtureMode=fixtureMode;}
  private static String targetSha(String role){return switch(role){case "kgp"->"6f49688f2c6715d60f5dc52d4c1ada992ce4bed6053d1bd6e579c9392d7ba0ed";case "projectCompiler"->"cf97161430683fb9af96dc6a7017ffae1fe8737b80d12eee11f2fe3e76f8ded8";case "gradleCompilerMin"->"a1ec6f59c95c319d6a0e531c6d67afcd4b782c5108e8b8d0b21cc871e834bcca";default->throw new IllegalArgumentException("EXACT_ROLE_REQUIRED");};}
  private static int originCount(String role){return role.equals("kgp")?2023:806;}
  private void qualifiedCharge(long bytes,int members){check();require(bytes>=0&&bytes<=2147483648L-qualifiedDecoded&&members>=0&&members<=500000-qualifiedMembers,"SDK_SHARED_CATALOG_BUDGET");qualifiedDecoded+=bytes;qualifiedMembers+=members;}
  private void admitCatalog(String role,ExpectedSdkPublishedOrigins.Catalog catalog,boolean synthetic){
    check();require(ExpectedSdkPublishedOrigins.qualifiedRole(role),"SDK_QUALIFIED_ROLE_REQUIRED");require(catalog!=null,"SDK_PRODUCTION_CATALOG_REQUIRED");require(role.equals(catalog.role()),"SDK_QUALIFIED_CATALOG_ROLE_MISMATCH");
    if(synthetic)require(fixtureMode&&!catalog.productionPinned(),"SDK_FIXTURE_CATALOG_REQUIRED");else require(catalog.productionPinned(),"SDK_PRODUCTION_CATALOG_REQUIRED");
    require(!catalogs.containsKey(role)&&!contexts.containsKey(role),"SDK_QUALIFIED_CATALOG_ALREADY_LOADED");catalogs.put(role,catalog);
  }
  static final class FixtureHarness {
    private final CompatWorker worker=new CompatWorker(true);private boolean terminal;
    byte[] request(int op,byte[] payload)throws IOException{require(!terminal,"SDK_FIXTURE_WORKER_TERMINAL");try{return worker.operation(op,payload);}catch(IOException|RuntimeException|Error failure){terminal=true;throw failure;}}
    void loadSynthetic(String role,ExpectedSdkPublishedOrigins.Catalog catalog){require(!terminal,"SDK_FIXTURE_WORKER_TERMINAL");try{worker.admitCatalog(role,catalog,true);}catch(RuntimeException|Error failure){terminal=true;throw failure;}}
    boolean catalogReleased(String role){Context c=worker.context(role);return c.sealed&&!worker.catalogs.containsKey(role);}
  }
  static FixtureHarness fixtures(){return new FixtureHarness();}
  private static final long MAX_TOTAL_WIRE=128L*1024*1024;
  private long deliveredInputBytes,requestedOutputBytes;
  private long remainingWire(){check();long used=deliveredInputBytes+requestedOutputBytes;require(used>=0&&used<=MAX_TOTAL_WIRE,"WIRE_TOTAL_BOUND");return MAX_TOTAL_WIRE-used;}
  private final class WireInput extends InputStream {
    private final InputStream delegate;
    WireInput(InputStream delegate){this.delegate=delegate;}
    @Override public int read()throws IOException {require(remainingWire()>=1,"WIRE_TOTAL_BEFORE_READ");int n=delegate.read();if(n>=0)deliveredInputBytes++;return n;}
    @Override public int read(byte[] b,int offset,int length)throws IOException {
      Objects.checkFromIndexSize(offset,length,b.length);if(length==0)return 0;
      int request=(int)Math.min(length,remainingWire());require(request>0,"WIRE_TOTAL_BEFORE_READ");
      int n=delegate.read(b,offset,request);if(n>0)deliveredInputBytes+=n;return n;
    }
  }
  private final class WireOutput extends OutputStream {
    private final OutputStream delegate;
    WireOutput(OutputStream delegate){this.delegate=delegate;}
    @Override public void write(int b)throws IOException {require(remainingWire()>=1,"WIRE_TOTAL_BEFORE_WRITE");delegate.write(b);requestedOutputBytes++;}
    @Override public void write(byte[] b,int offset,int length)throws IOException {Objects.checkFromIndexSize(offset,length,b.length);require(length<=remainingWire(),"WIRE_TOTAL_BEFORE_WRITE");delegate.write(b,offset,length);requestedOutputBytes+=length;}
    @Override public void flush()throws IOException {delegate.flush();}
  }
  private static ShadowCompatCore.ReferenceProfile referenceProfile(String role){require(ROLES.contains(role),"EXACT_ROLE_REQUIRED");return role.equals("kgp")?ShadowCompatCore.ReferenceProfile.KGP:ShadowCompatCore.ReferenceProfile.FULL_COMPILER;}
  private static ShadowCompatCore.ExpectedRole expectedRole(String role){require(ROLES.contains(role),"EXACT_ROLE_REQUIRED");return role.equals("kgp")?ShadowCompatCore.ExpectedRole.KGP_20:role.equals("projectCompiler")?ShadowCompatCore.ExpectedRole.COMPILER_20:ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21;}
  private static boolean ownedSourceClass(String name){String plain=name.replaceFirst("^META-INF/versions/[0-9]+/","");return plain.endsWith(".class")&&(plain.startsWith("com/google/common/")||plain.startsWith("com/google/thirdparty/"));}
  private static boolean dependencyMaven(String name){return name.startsWith("META-INF/maven/com.google.guava/guava/")||name.startsWith("META-INF/maven/com.google.guava/failureaccess/");}
  private static ShadowCompatCore.ProjectedEntry expectedOld(String role,String name,byte[] source){
    require(role.equals("kgp"),"SDK_KGP_ONLY_LEGACY_ORIGIN");return ExpectedKgpOrigin.project(name,source);
  }
  static void requireProguardRole(String role,String name){require(!name.startsWith("META-INF/proguard/") || (role.equals("kgp") && Set.of("META-INF/proguard/base.pro","META-INF/proguard/cache.pro","META-INF/proguard/collect.pro","META-INF/proguard/concurrent.pro","META-INF/proguard/hash.pro","META-INF/proguard/io.pro","META-INF/proguard/primitives.pro").contains(name)), "KGP_ONLY_FINITE_GUAVA_PROGUARD_CHANGE");}
  static void requirePatchedProguardVector(String role,String name){require(!Set.of("META-INF/proguard/base.pro","META-INF/proguard/cache.pro","META-INF/proguard/collect.pro","META-INF/proguard/concurrent.pro","META-INF/proguard/hash.pro","META-INF/proguard/io.pro","META-INF/proguard/primitives.pro").contains(name),"GUAVA_PROGUARD_REQUIRES_FINITE_CHANGE");}
  private long deadline=System.nanoTime()+90_000_000_000L;
  private int sequence=1;
  private static void require(boolean ok,String label){if(!ok)throw new IllegalArgumentException(label);}
  private void check(){require(System.nanoTime()<deadline,"ORIGINAL_90_SECOND_BOUND");}
  private static String text(DataInputStream in)throws IOException {
    int n=in.readInt();require(n>=0&&n<=4096,"WIRE_TEXT_BOUND");byte[] b=in.readNBytes(n);require(b.length==n,"WIRE_TRUNCATED_TEXT");
    try{return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(b)).toString();}
    catch(CharacterCodingException e){throw new IllegalArgumentException("WIRE_UTF8");}
  }
  private static void text(DataOutputStream out,String value)throws IOException {byte[] b=value.getBytes(StandardCharsets.UTF_8);require(b.length<=4096,"WIRE_TEXT_BOUND");out.writeInt(b.length);out.write(b);}
  private static String sha(DataInputStream in)throws IOException {String s=text(in);require(s.matches("[0-9a-f]{64}"),"WIRE_SHA256");return s;}
  private static byte[] blob(DataInputStream in)throws IOException {int n=in.readInt();require(n>=0&&n<=MAX_BLOB,"WIRE_BLOB_BOUND");byte[] b=in.readNBytes(n);require(b.length==n,"WIRE_TRUNCATED_BLOB");return b;}
  private static byte[] projectionBlob(DataInputStream in)throws IOException {int n=in.readInt();require(n>0&&n<=8388608,"SDK_PROJECTION_FIELD_BOUND");byte[] b=in.readNBytes(n);require(b.length==n,"WIRE_TRUNCATED_BLOB");return b;}
  private static void blob(DataOutputStream out,byte[] b)throws IOException {require(b.length<=MAX_BLOB,"WIRE_BLOB_BOUND");out.writeInt(b.length);out.write(b);}
  private static int count(DataInputStream in,int maximum)throws IOException {int n=in.readInt();require(n>=0&&n<=maximum,"WIRE_COUNT_BOUND");return n;}
  private static ShadowCompatCore.EntrySummary summary(DataInputStream in)throws IOException{return new ShadowCompatCore.EntrySummary(text(in),sha(in),in.readLong(),in.readInt());}
  private static ShadowCompatCore.Replacement replacement(DataInputStream in)throws IOException{return new ShadowCompatCore.Replacement(summary(in),text(in));}
  private static void summary(DataOutputStream out,ShadowCompatCore.EntrySummary s)throws IOException{text(out,s.name());text(out,s.sha256());out.writeLong(s.size());out.writeInt(s.unixMode());}
  private Context context(String role){require(ROLES.contains(role)&&contexts.containsKey(role),"UNSTARTED_COMPONENT");return contexts.get(role);}
  private void allSealed(){require(contexts.keySet().equals(ROLES)&&contexts.values().stream().allMatch(c->c.sealed),"ALL_THREE_OLD_ORIGINS_REQUIRED_BEFORE_REPLACEMENT");}
  private static void projected(DataOutputStream out,ShadowCompatCore.ProjectedEntry p)throws IOException{text(out,p.inputName());text(out,p.outputName());out.writeBoolean(p.changed());out.writeInt(p.mappedNames());blob(out,p.bytes());}
  private byte[] operation(int op,byte[] payload)throws IOException {
    check();DataInputStream in=new DataInputStream(new ByteArrayInputStream(payload));ByteArrayOutputStream bytes=new ByteArrayOutputStream();DataOutputStream out=new DataOutputStream(bytes);
    switch(op){
      case 0 -> {require(payload.length==0,"EXIT_PAYLOAD");}
      case 1 -> {allSealed();String role=text(in);context(role);String name=text(in);require(ownedSourceClass(name),"EXACT_PATCHED_DEPENDENCY_CLASS_OWNERSHIP");byte[] raw=blob(in);projected(out,ShadowCompatCore.relocateClass(name,raw,referenceProfile(role)));}
      case 2 -> {
        String role=text(in);require(role.equals("kgp"),"SDK_KGP_ONLY_LEGACY_ORIGIN");Context c=context(role);require(!c.sealed,"ORIGIN_ALREADY_SEALED");String embeddedName=text(in),sourceName=text(in);byte[] actual=blob(in),oldSource=blob(in);
        ShadowCompatCore.ProjectedEntry expected=expectedOld(role,sourceName,oldSource);
        ShadowCompatCore.OriginProof p=ShadowCompatCore.verifyOldOrigin(embeddedName,actual,expected);require(c.origins.putIfAbsent(p.name(),p)==null&&c.origins.size()<=c.expected,"DUPLICATE_OR_EXCESS_ORIGIN");
        text(out,p.name());text(out,p.embeddedSha256());text(out,p.projectedSha256());text(out,p.canonicalSha256()==null?"":p.canonicalSha256());out.writeBoolean(p.exactRawBytes());
      }
      case 3 -> {allSealed();String name=text(in);projected(out,ShadowCompatCore.relocateResource(name,blob(in),ShadowCompatCore.relocationRules()));}
      case 4 -> {allSealed();String name=text(in);int n=count(in,64);List<byte[]> inputs=new ArrayList<>();for(int i=0;i<n;i++)inputs.add(blob(in));projected(out,ShadowCompatCore.mergeServices(name,inputs,ShadowCompatCore.relocationRules()));}
      case 6 -> {
        String role=text(in);require(ROLES.contains(role)&&!contexts.containsKey(role),"COMPONENT_ROLE_OR_DUPLICATE");int n=count(in,MAX_ENTRIES);require(n>0,"EMPTY_OLD_ORIGIN_SCOPE");String sourceSha=sha(in),oldSha=sha(in);
        if(!fixtureMode)require(n==originCount(role)&&sourceSha.equals(targetSha(role)),"SDK_EXACT_COMPONENT_SCOPE");
        Context c=new Context(n,sourceSha,oldSha);
        if(ExpectedSdkPublishedOrigins.qualifiedRole(role)){require(catalogs.containsKey(role),"SDK_QUALIFIED_CONTEXT_REQUIRED");var catalog=catalogs.get(role);require(n==catalog.expectedCount()&&oldSha.equals(catalog.projectionSha256()),"SDK_QUALIFIED_AUTHORITY_MISMATCH");c.expectedNames=Set.copyOf(catalog.names());}
        contexts.put(role,c);text(out,role);out.writeInt(n);
      }
      case 7 -> {String role=text(in);Context c=context(role);require(!c.sealed&&c.origins.size()==c.expected,"INCOMPLETE_OLD_ORIGIN_SCOPE");if(ExpectedSdkPublishedOrigins.qualifiedRole(role)){require(c.expectedNames!=null&&c.origins.keySet().equals(c.expectedNames),"SDK_QUALIFIED_EXPECTED_NAME_SET");catalogs.remove(role);}c.sealed=true;text(out,role);out.writeInt(c.origins.size());text(out,c.sourceSha);text(out,c.oldAuthoritySha);}
      case 8 -> {
        allSealed();String role=text(in);Context c=context(role);int mode=in.readUnsignedByte();require(mode==(role.equals("gradleCompilerMin")?1:0),"EXACT_ROLE_PLAN_MODE");List<ShadowCompatCore.EntrySummary> base=new ArrayList<>();for(int n=count(in,MAX_ENTRIES),i=0;i<n;i++){check();base.add(summary(in));}
        List<ShadowCompatCore.Replacement> patched=new ArrayList<>();for(int n=count(in,MAX_ENTRIES),i=0;i<n;i++){check();var replacement=replacement(in);requirePatchedProguardVector(role,replacement.entry().name());patched.add(replacement);}
        List<ShadowCompatCore.MetadataChange> changes=new ArrayList<>();for(int n=count(in,1024),i=0;i<n;i++){String name=text(in),old=text(in);require(old.equals("ABSENT")||old.matches("[0-9a-f]{64}"),"OLD_METADATA_SHA");requireProguardRole(role,name);changes.add(new ShadowCompatCore.MetadataChange(name,old,in.readBoolean()?replacement(in):null));}
        Set<String> permitted=new HashSet<>();for(int n=count(in,MAX_ENTRIES),i=0;i<n;i++)require(permitted.add(text(in)),"DUPLICATE_MINIMAL_CLOSURE");
        List<ShadowCompatCore.PlanEntry> plan=ShadowCompatCore.deterministicEntryPlan(base,c.origins.values(),patched,changes,mode==0?ShadowCompatCore.Mode.FULL_KOTLIN_ARTIFACT:ShadowCompatCore.Mode.MINIMAL_GRADLE_COMPILER,permitted);
        out.writeInt(plan.size());for(ShadowCompatCore.PlanEntry p:plan){check();text(out,p.name());text(out,p.action().name());out.writeBoolean(p.expectedOutput()!=null);if(p.expectedOutput()!=null)summary(out,p.expectedOutput());text(out,p.sourceKey()==null?"":p.sourceKey());require(bytes.size()<=MAX_WIRE,"WIRE_PLAN_OUTPUT_BOUND");}
      }
      case 9 -> {
        String role=text(in);require(ExpectedSdkPublishedOrigins.qualifiedRole(role),"SDK_QUALIFIED_ROLE_REQUIRED");require(!catalogs.containsKey(role)&&!contexts.containsKey(role),"SDK_QUALIFIED_CATALOG_ALREADY_LOADED");byte[] projection=projectionBlob(in);
        var catalog=ExpectedSdkPublishedOrigins.load(role,projection,this::qualifiedCharge);admitCatalog(role,catalog,false);text(out,role);text(out,catalog.sourceSha256());text(out,catalog.projectionSha256());out.writeInt(catalog.expectedCount());out.writeLong(catalog.chargedBytes());out.writeInt(catalog.chargedMembers());
      }
      case 10 -> {
        String role=text(in);require(ExpectedSdkPublishedOrigins.qualifiedRole(role),"SDK_QUALIFIED_ROLE_REQUIRED");Context c=context(role);require(!c.sealed,"ORIGIN_ALREADY_SEALED");require(catalogs.containsKey(role),"SDK_QUALIFIED_CONTEXT_REQUIRED");String name=text(in);byte[] actual=blob(in);var expected=catalogs.get(role).expected(name);
        var proof=ShadowCompatCore.verifyOldOrigin(name,actual,expected);require(c.origins.putIfAbsent(proof.name(),proof)==null&&c.origins.size()<=c.expected,"DUPLICATE_OR_EXCESS_ORIGIN");text(out,proof.name());text(out,proof.embeddedSha256());text(out,proof.projectedSha256());text(out,proof.canonicalSha256()==null?"":proof.canonicalSha256());out.writeBoolean(proof.exactRawBytes());
      }
      default -> throw new IllegalArgumentException("UNKNOWN_OPERATION");
    }
    require(in.available()==0,"WIRE_EXTRA_FIELDS");out.flush();require(bytes.size()<=MAX_WIRE,"WIRE_RESPONSE_BOUND");return bytes.toByteArray();
  }
  private void run()throws IOException {
    require(Runtime.version().feature()==21&&System.getProperty("java.runtime.version","").startsWith(ShadowCompatCore.REQUIRED_JDK),"PINNED_JDK21_REQUIRED");require(Runtime.getRuntime().maxMemory()<=192L*1024*1024,"ORIGINAL_192_MIB_HEAP_BOUND");
    DataInputStream in=new DataInputStream(new WireInput(System.in));DataOutputStream out=new DataOutputStream(new BufferedOutputStream(new WireOutput(System.out),65536));
    while(true){check();int magic;
      try{magic=in.readInt();}catch(EOFException e){throw new IOException("WIRE_UNACKNOWLEDGED_EOF");}
      require(magic==REQUEST&&in.readUnsignedByte()==VERSION,"WIRE_HEADER");int op=in.readUnsignedByte(),seq=in.readInt(),n=in.readInt();require(seq==sequence&&n>=0&&n<=MAX_WIRE,"WIRE_SEQUENCE_OR_BOUND");require(n<=remainingWire(),"DECLARED_PAYLOAD_BEFORE_IO");byte[] payload=in.readNBytes(n);require(payload.length==n,"WIRE_TRUNCATED_FRAME");
      try{byte[] result=operation(op,payload);require(15L+result.length<=remainingWire(),"DECLARED_RESPONSE_BEFORE_IO");out.writeInt(RESPONSE);out.writeByte(VERSION);out.writeByte(op);out.writeInt(seq);out.writeByte(0);out.writeInt(result.length);out.write(result);out.flush();sequence++;if(op==0)return;}
      catch(IllegalArgumentException e){String label=e.getMessage();if(label==null||!label.matches("[A-Z0-9_]{1,128}"))label="BOUNDED_CORE_REFUSAL";byte[] result=label.getBytes(StandardCharsets.US_ASCII);require(15L+result.length<=remainingWire(),"REFUSAL_RESPONSE_BEFORE_IO");out.writeInt(RESPONSE);out.writeByte(VERSION);out.writeByte(op);out.writeInt(seq);out.writeByte(1);out.writeInt(result.length);out.write(result);out.flush();throw new IOException(label);}
    }
  }
  public static void main(String[] args)throws IOException {require(args.length==1&&args[0].equals("--caseops-bounded-wire-v2"),"EXACT_WORKER_ARGUMENT");new CompatWorker(false).run();}
}
