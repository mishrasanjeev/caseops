/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import org.objectweb.asm.*;
/** Independent synthetic published-input grammar and whole-metadata oracle controls. */
public final class ExpectedPublishedCompilerInputFixtures {
 private static final String SOURCE="1".repeat(64),A="com/google/common/PublishedFixture.class",B="com/google/thirdparty/publicsuffix/PublishedFixture.class",GA="org/jetbrains/kotlin/com/google/common/PublishedFixture.class",GB="org/jetbrains/kotlin/com/google/thirdparty/publicsuffix/PublishedFixture.class";
 private static int count;private static final Set<String> labels=new HashSet<>();
 @FunctionalInterface private interface Work{void run()throws Exception;}
 private static void check(String label,boolean ok){if(!labels.add(label)||!ok)throw new AssertionError(label);count++;}
 private static void reject(String label,String code,Work work)throws Exception{
  boolean refused=false;try{work.run();}catch(IllegalArgumentException|UnsupportedOperationException|IOException e){refused=code==null||String.valueOf(e.getMessage()).contains(code);}check(label,refused);
 }
 private static byte[] digest(byte[] raw)throws Exception{return MessageDigest.getInstance("SHA-256").digest(raw);}
 private record Row(byte[] name,byte[] body,byte[] hash){}
 private static Row row(String name,byte[] body)throws Exception{return new Row(name.getBytes(StandardCharsets.UTF_8),body,digest(body));}
 private static byte[] frame(String source,int declared,Row...rows)throws Exception{
  ByteArrayOutputStream b=new ByteArrayOutputStream();DataOutputStream o=new DataOutputStream(b);o.writeInt(0x43495531);o.writeInt(1);o.write(HexFormat.of().parseHex(source));o.writeInt(declared);
  for(Row r:rows){o.writeShort(r.name.length);o.write(r.name);o.writeInt(r.body.length);o.write(r.hash);o.write(r.body);}o.flush();return b.toByteArray();
 }
 private static byte[] alter(byte[] raw,int at,int value){byte[] b=raw.clone();b[at]=(byte)value;return b;}
 private static final class Ledger implements ExpectedPublishedCompilerInput.Budget{
  long decoded;int members,calls;long remaining;int memberRemaining;final RuntimeException denied=new IllegalStateException("SYNTHETIC_SHARED_LEDGER_REFUSAL");
  Ledger(long remaining,int members){this.remaining=remaining;this.memberRemaining=members;}
  public void charge(long bytes,int n){if(bytes<0||n<0||bytes>remaining||n>memberRemaining)throw denied;remaining-=bytes;memberRemaining-=n;decoded+=bytes;members+=n;calls++;}
 }
 private static ExpectedPublishedCompilerInput.Budget unlimited(){return new Ledger(1L<<30,500000);}
 private static List<ExpectedPublishedCompilerInput.Entry> parse(byte[] raw,int count)throws Exception{return ExpectedPublishedCompilerInput.fixture(raw,SOURCE,count,unlimited());}
 private static byte[] model(String owner,String sourceFile,String innerName,String value,String typeVariable,boolean reverseInterfaces){
  ClassWriter w=new ClassWriter(0);String[] interfaces=reverseInterfaces?new String[]{"java/lang/Cloneable","java/io/Serializable"}:new String[]{"java/io/Serializable","java/lang/Cloneable"};
  String signature="<"+typeVariable+":Ljava/lang/Object;>Ljava/lang/Object;Ljava/io/Serializable;Ljava/lang/Cloneable;";
  w.visit(Opcodes.V1_8,Opcodes.ACC_PUBLIC|Opcodes.ACC_SUPER,owner,signature,"java/lang/Object",interfaces);w.visitSource(sourceFile,"SMAP-public-fixture");w.visitInnerClass(owner+"$Nested",owner,innerName,Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC);
  AnnotationVisitor a=w.visitAnnotation("L"+owner+"$Marker;",true);a.visit("value",value);a.visit("type",Type.getObjectType(owner));a.visitEnd();
  w.visitField(Opcodes.ACC_PUBLIC,"self","L"+owner+";",null,null).visitEnd();
  MethodVisitor m=w.visitMethod(Opcodes.ACC_PUBLIC,"identity","(Ljava/lang/Object;)Ljava/lang/Object;","(T"+typeVariable+";)T"+typeVariable+";",null);m.visitCode();m.visitVarInsn(Opcodes.ALOAD,1);m.visitInsn(Opcodes.ARETURN);m.visitMaxs(1,2);m.visitEnd();w.visitEnd();return w.toByteArray();
 }
 private static byte[] source(String entry){return model(entry.substring(0,entry.length()-6),"PublishedFixture.java","Nested","ORIGINAL","T",false);}
 private static byte[] gold(String entry){return model(entry.substring(0,entry.length()-6),"PublishedFixture.java","Nested","ORIGINAL","T",false);}
 private static boolean canonical(byte[] a,byte[] b){return Arrays.equals(ShadowCompatCore.canonicalClass(a),ShadowCompatCore.canonicalClass(b));}
 public static void main(String[] args)throws Exception{
  byte[] first=source(A),second=source(B),raw=frame(SOURCE,2,row(A,first),row(B,second)),saved=raw.clone();Ledger ledger=new Ledger(raw.length,2);var entries=ExpectedPublishedCompilerInput.fixture(raw,SOURCE,2,ledger);
  check("completeIndependentNamesAndBodies",entries.size()==2&&entries.get(0).name().equals(A)&&entries.get(1).name().equals(B)&&Arrays.equals(entries.get(0).bytes(),first)&&Arrays.equals(entries.get(1).bytes(),second));
  check("singleWholeFrameDecodedCharge",ledger.decoded==raw.length);
  check("completeMemberCharges",ledger.members==2);
  check("originalWireBufferUnchanged",Arrays.equals(raw,saved));
  reject("immutableEntryList",null,()->entries.add(entries.get(0)));
  byte[] copy=entries.get(0).bytes();copy[0]^=1;check("entryBodyAccessorDefensive",Arrays.equals(entries.get(0).bytes(),first));
  raw[raw.length-1]^=1;check("wireMutationAfterParseCannotChangeEntries",Arrays.equals(entries.get(1).bytes(),second));raw=saved.clone();
  byte[] valid=raw;
  reject("wrongMagic","PUBLISHED_PROJECTION_MAGIC_VERSION",()->parse(alter(valid,0,0),2));
  reject("wrongVersion","PUBLISHED_PROJECTION_MAGIC_VERSION",()->parse(alter(valid,7,2),2));
  reject("wrongSourceDigest","PUBLISHED_INDEPENDENT_SOURCE_SHA",()->ExpectedPublishedCompilerInput.fixture(valid,"2".repeat(64),2,unlimited()));
  reject("wrongDeclaredCompleteCount","PUBLISHED_INDEPENDENT_COMPLETE_COUNT",()->parse(valid,1));
  reject("missingWholeFrameEof","PUBLISHED_COMPLETE_PROJECTION_EOF",()->parse(Arrays.copyOf(valid,valid.length+1),2));
  reject("truncatedClassPayload","PUBLISHED_CLASS_EXTENT",()->parse(Arrays.copyOf(valid,valid.length-1),2));
  reject("changedBodyHash","PUBLISHED_CLASS_SHA",()->parse(alter(valid,valid.length-1,valid[valid.length-1]^1),2));
  reject("nullWire","PUBLISHED_PROJECTION_BOUND",()->parse(null,2));
  reject("shortWire","PUBLISHED_PROJECTION_BOUND",()->parse(new byte[43],2));
  reject("wireBeyondOriginal8MiB","PUBLISHED_PROJECTION_BOUND",()->parse(new byte[8388609],2));
  reject("zeroCountPolicy","PUBLISHED_INPUT_POLICY",()->ExpectedPublishedCompilerInput.fixture(valid,SOURCE,0,unlimited()));
  reject("countBeyondOriginal500k","PUBLISHED_INPUT_POLICY",()->ExpectedPublishedCompilerInput.fixture(valid,SOURCE,500001,unlimited()));
  reject("nullSourcePolicy","PUBLISHED_INPUT_POLICY",()->ExpectedPublishedCompilerInput.fixture(valid,null,2,unlimited()));
  reject("nonHexSourcePolicy","PUBLISHED_INPUT_POLICY",()->ExpectedPublishedCompilerInput.fixture(valid,"z".repeat(64),2,unlimited()));
  reject("nullBudgetPolicy","PUBLISHED_INPUT_POLICY",()->ExpectedPublishedCompilerInput.fixture(valid,SOURCE,2,null));
  reject("nonownedClassPath","PUBLISHED_OWNED_CLASS_PATH",()->parse(frame(SOURCE,1,row("org/example/Other.class",first)),1));
  reject("nonclassResourceCannotBecomeClassAuthority","PUBLISHED_OWNED_CLASS_PATH",()->parse(frame(SOURCE,1,row("com/google/common/owned.txt",first)),1));
  reject("ownedMultiReleaseCannotSlipIntoPlainInput","PUBLISHED_OWNED_CLASS_PATH",()->parse(frame(SOURCE,1,row("META-INF/versions/9/"+A,first)),1));
  reject("escapingPath","ENTRY_PATH_SEGMENT",()->parse(frame(SOURCE,1,row("com/google/common/../Escape.class",first)),1));
  reject("backslashPath","ENTRY_NAME_SCOPE",()->parse(frame(SOURCE,1,row("com\\google\\common\\X.class",first)),1));
  reject("emptyNameExtent","PUBLISHED_NAME_EXTENT",()->parse(frame(SOURCE,1,row("",first)),1));
  reject("oversizeEncodedNameExtent","PUBLISHED_NAME_EXTENT",()->parse(frame(SOURCE,1,row("com/google/common/"+"x".repeat(4096)+".class",first)),1));
  reject("invalidUtf8Name",null,()->parse(frame(SOURCE,1,new Row(new byte[]{(byte)0xc3,0x28},first,digest(first))),1));
  reject("duplicateName","PUBLISHED_SORTED_UNIQUE_COMPLETE_NAMES",()->parse(frame(SOURCE,2,row(A,first),row(A,first)),2));
  reject("unorderedNames","PUBLISHED_SORTED_UNIQUE_COMPLETE_NAMES",()->parse(frame(SOURCE,2,row(B,second),row(A,first)),2));
  reject("zeroClassPayload","PUBLISHED_CLASS_EXTENT",()->parse(frame(SOURCE,1,row(A,new byte[0])),1));
  reject("oversizeClassPayload","PUBLISHED_CLASS_EXTENT",()->parse(frame(SOURCE,1,row(A,new byte[2097153])),1));
  Ledger refused=new Ledger(0,2);boolean same=false;try{ExpectedPublishedCompilerInput.fixture(valid,SOURCE,2,refused);}catch(RuntimeException e){same=e==refused.denied;}check("decodedBudgetOriginalFailureIdentity",same&&refused.decoded==0);
  Ledger members=new Ledger(valid.length,1);same=false;try{ExpectedPublishedCompilerInput.fixture(valid,SOURCE,2,members);}catch(RuntimeException e){same=e==members.denied;}check("completeMemberBudgetOriginalFailureIdentity",same&&members.members==1);
  Ledger shared=new Ledger(valid.length,4);ExpectedPublishedCompilerInput.fixture(valid,SOURCE,2,shared);same=false;try{ExpectedPublishedCompilerInput.fixture(valid,SOURCE,2,shared);}catch(RuntimeException e){same=e==shared.denied;}check("secondParseCannotResetSharedLedger",same&&shared.decoded==valid.length);
  RuntimeException end=new IllegalStateException("SYNTHETIC_FINAL_DEADLINE");same=false;try{ExpectedPublishedCompilerInput.fixture(valid,SOURCE,2,(bytes,n)->{if(bytes==0&&n==0)throw end;});}catch(RuntimeException e){same=e==end;}check("deadlineCheckedAfterLastEntry",same);
  reject("syntheticFrameCannotSatisfyPinnedSize","PUBLISHED_PROJECTION_EXACT_BYTES",()->ExpectedPublishedCompilerInput.parsePinned(valid,unlimited()));
  byte[] fakePinned=new byte[ExpectedPublishedCompilerInput.PROJECTION_BYTES];Ledger pinLedger=new Ledger(fakePinned.length,0);reject("wrongPinnedWholeHash","PUBLISHED_PROJECTION_SHA",()->ExpectedPublishedCompilerInput.parsePinned(fakePinned,pinLedger));
  check("pinnedBudgetBeforeWholeHashOnce",pinLedger.decoded==fakePinned.length&&pinLedger.calls==1);
  Ledger pinDenied=new Ledger(0,0);same=false;try{ExpectedPublishedCompilerInput.parsePinned(fakePinned,pinDenied);}catch(RuntimeException e){same=e==pinDenied.denied;}check("pinnedBudgetFailurePreemptsHashDiagnostic",same);
  var expected=ExpectedPublishedCompilerInput.expected(entries,unlimited());check("completeRelocationBijection",expected.keySet().equals(new TreeSet<>(List.of(GA,GB))));
  check("independentFirstFullMetadataGold",canonical(expected.get(GA).bytes(),gold(GA)));
  check("independentThirdpartyFullMetadataGold",canonical(expected.get(GB).bytes(),gold(GB)));
  ShadowCompatCore.verifyOldOrigin(GA,gold(GA),expected.get(GA));check("fullOriginalOracleAcceptsIndependentGold",true);
  reject("sourceFileMutationRemainsWholeClassRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(GA,model(GA.substring(0,GA.length()-6),"Changed.java","Nested","ORIGINAL","T",false),expected.get(GA)));
  reject("innerNameMutationRemainsWholeClassRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(GA,model(GA.substring(0,GA.length()-6),"PublishedFixture.java","Changed","ORIGINAL","T",false),expected.get(GA)));
  reject("annotationMutationRemainsWholeClassRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(GA,model(GA.substring(0,GA.length()-6),"PublishedFixture.java","Nested","CHANGED","T",false),expected.get(GA)));
  reject("signatureMutationRemainsWholeClassRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(GA,model(GA.substring(0,GA.length()-6),"PublishedFixture.java","Nested","ORIGINAL","U",false),expected.get(GA)));
  reject("interfaceOrderMutationRemainsWholeClassRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(GA,model(GA.substring(0,GA.length()-6),"PublishedFixture.java","Nested","ORIGINAL","T",true),expected.get(GA)));
  reject("mappedInventoryImmutable",null,()->expected.clear());
  reject("expectedEmptyInventory","PUBLISHED_EXPECTED_INPUT",()->ExpectedPublishedCompilerInput.expected(List.of(),unlimited()));
  reject("expectedUnsortedInventory","PUBLISHED_EXPECTED_COMPLETE_ORDER",()->ExpectedPublishedCompilerInput.expected(List.of(entries.get(1),entries.get(0)),unlimited()));
  reject("expectedDuplicateInventory","PUBLISHED_EXPECTED_COMPLETE_ORDER",()->ExpectedPublishedCompilerInput.expected(List.of(entries.get(0),entries.get(0)),unlimited()));
  RuntimeException mappingEnd=new IllegalStateException("SYNTHETIC_MAPPING_DEADLINE");same=false;try{ExpectedPublishedCompilerInput.expected(entries,(bytes,n)->{throw mappingEnd;});}catch(RuntimeException e){same=e==mappingEnd;}check("mappingDeadlineOriginalFailureIdentity",same);
  check("sourceAccessorStillUnchangedAfterMapping",Arrays.equals(entries.get(0).bytes(),first)&&Arrays.equals(entries.get(1).bytes(),second));
  if(count!=57)throw new AssertionError("EXACT_FIXTURE_COUNT "+count);
  System.out.println("CASEOPS_EXPECTED_PUBLISHED_COMPILER_INPUT_FIXTURES_PASSED assertions="+count);
 }
}
