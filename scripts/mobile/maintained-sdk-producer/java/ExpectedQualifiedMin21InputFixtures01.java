/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import org.objectweb.asm.*;
/** Independent synthetic published-input grammar and whole-metadata oracle controls. */
public final class ExpectedQualifiedMin21InputFixtures {
 private static final String SOURCE="1".repeat(64),A="org/jetbrains/kotlin/com/google/common/PublishedFixture.class",B="org/jetbrains/kotlin/com/google/thirdparty/publicsuffix/PublishedFixture.class",GA="org/jetbrains/kotlin/com/google/common/PublishedFixture.class",GB="org/jetbrains/kotlin/com/google/thirdparty/publicsuffix/PublishedFixture.class";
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
 private static final class Ledger implements ExpectedQualifiedMin21Input.Budget{
  long decoded;int members,calls;long remaining;int memberRemaining;final RuntimeException denied=new IllegalStateException("SYNTHETIC_SHARED_LEDGER_REFUSAL");
  Ledger(long remaining,int members){this.remaining=remaining;this.memberRemaining=members;}
  public void charge(long bytes,int n){if(bytes<0||n<0||bytes>remaining||n>memberRemaining)throw denied;remaining-=bytes;memberRemaining-=n;decoded+=bytes;members+=n;calls++;}
 }
 private static ExpectedQualifiedMin21Input.Budget unlimited(){return new Ledger(1L<<30,500000);}
 private static List<ExpectedQualifiedMin21Input.Entry> parse(byte[] raw,int count)throws Exception{return ExpectedQualifiedMin21Input.fixture(raw,SOURCE,count,unlimited());}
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
  byte[] first=source(A),second=source(B),raw=frame(SOURCE,2,row(A,first),row(B,second)),saved=raw.clone();Ledger ledger=new Ledger(raw.length,2);var entries=ExpectedQualifiedMin21Input.fixture(raw,SOURCE,2,ledger);
  check("completeIndependentNamesAndBodies",entries.size()==2&&entries.get(0).name().equals(A)&&entries.get(1).name().equals(B)&&Arrays.equals(entries.get(0).bytes(),first)&&Arrays.equals(entries.get(1).bytes(),second));
  check("singleWholeFrameDecodedCharge",ledger.decoded==raw.length);
  check("completeMemberCharges",ledger.members==2);
  check("originalWireBufferUnchanged",Arrays.equals(raw,saved));
  reject("immutableEntryList",null,()->entries.add(entries.get(0)));
  byte[] copy=entries.get(0).bytes();copy[0]^=1;check("entryBodyAccessorDefensive",Arrays.equals(entries.get(0).bytes(),first));
  raw[raw.length-1]^=1;check("wireMutationAfterParseCannotChangeEntries",Arrays.equals(entries.get(1).bytes(),second));raw=saved.clone();
  byte[] valid=raw;
  reject("wrongMagic","QUALIFIED_MIN21_PROJECTION_MAGIC_VERSION",()->parse(alter(valid,0,0),2));
  reject("wrongVersion","QUALIFIED_MIN21_PROJECTION_MAGIC_VERSION",()->parse(alter(valid,7,2),2));
  reject("wrongSourceDigest","QUALIFIED_MIN21_INDEPENDENT_SOURCE_SHA",()->ExpectedQualifiedMin21Input.fixture(valid,"2".repeat(64),2,unlimited()));
  reject("wrongDeclaredCompleteCount","QUALIFIED_MIN21_INDEPENDENT_COMPLETE_COUNT",()->parse(valid,1));
  reject("missingWholeFrameEof","QUALIFIED_MIN21_COMPLETE_PROJECTION_EOF",()->parse(Arrays.copyOf(valid,valid.length+1),2));
  reject("truncatedClassPayload","QUALIFIED_MIN21_CLASS_EXTENT",()->parse(Arrays.copyOf(valid,valid.length-1),2));
  reject("changedBodyHash","QUALIFIED_MIN21_CLASS_SHA",()->parse(alter(valid,valid.length-1,valid[valid.length-1]^1),2));
  reject("nullWire","QUALIFIED_MIN21_PROJECTION_BOUND",()->parse(null,2));
  reject("shortWire","QUALIFIED_MIN21_PROJECTION_BOUND",()->parse(new byte[43],2));
  reject("wireBeyondOriginal8MiB","QUALIFIED_MIN21_PROJECTION_BOUND",()->parse(new byte[8388609],2));
  reject("zeroCountPolicy","QUALIFIED_MIN21_INPUT_POLICY",()->ExpectedQualifiedMin21Input.fixture(valid,SOURCE,0,unlimited()));
  reject("countBeyondOriginal500k","QUALIFIED_MIN21_INPUT_POLICY",()->ExpectedQualifiedMin21Input.fixture(valid,SOURCE,500001,unlimited()));
  reject("nullSourcePolicy","QUALIFIED_MIN21_INPUT_POLICY",()->ExpectedQualifiedMin21Input.fixture(valid,null,2,unlimited()));
  reject("nonHexSourcePolicy","QUALIFIED_MIN21_INPUT_POLICY",()->ExpectedQualifiedMin21Input.fixture(valid,"z".repeat(64),2,unlimited()));
  reject("nullBudgetPolicy","QUALIFIED_MIN21_INPUT_POLICY",()->ExpectedQualifiedMin21Input.fixture(valid,SOURCE,2,null));
  reject("nonownedClassPath","QUALIFIED_MIN21_OWNED_CLASS_PATH",()->parse(frame(SOURCE,1,row("org/example/Other.class",first)),1));
  reject("nonclassResourceCannotBecomeClassAuthority","QUALIFIED_MIN21_OWNED_CLASS_PATH",()->parse(frame(SOURCE,1,row("com/google/common/owned.txt",first)),1));
  reject("ownedMultiReleaseCannotSlipIntoPlainInput","QUALIFIED_MIN21_OWNED_CLASS_PATH",()->parse(frame(SOURCE,1,row("META-INF/versions/9/"+A,first)),1));
  reject("escapingPath","ENTRY_PATH_SEGMENT",()->parse(frame(SOURCE,1,row("com/google/common/../Escape.class",first)),1));
  reject("backslashPath","ENTRY_NAME_SCOPE",()->parse(frame(SOURCE,1,row("com\\google\\common\\X.class",first)),1));
  reject("emptyNameExtent","QUALIFIED_MIN21_NAME_EXTENT",()->parse(frame(SOURCE,1,row("",first)),1));
  reject("oversizeEncodedNameExtent","QUALIFIED_MIN21_NAME_EXTENT",()->parse(frame(SOURCE,1,row("com/google/common/"+"x".repeat(4096)+".class",first)),1));
  reject("invalidUtf8Name",null,()->parse(frame(SOURCE,1,new Row(new byte[]{(byte)0xc3,0x28},first,digest(first))),1));
  reject("duplicateName","QUALIFIED_MIN21_SORTED_UNIQUE_COMPLETE_NAMES",()->parse(frame(SOURCE,2,row(A,first),row(A,first)),2));
  reject("unorderedNames","QUALIFIED_MIN21_SORTED_UNIQUE_COMPLETE_NAMES",()->parse(frame(SOURCE,2,row(B,second),row(A,first)),2));
  reject("zeroClassPayload","QUALIFIED_MIN21_CLASS_EXTENT",()->parse(frame(SOURCE,1,row(A,new byte[0])),1));
  reject("oversizeClassPayload","QUALIFIED_MIN21_CLASS_EXTENT",()->parse(frame(SOURCE,1,row(A,new byte[2097153])),1));
  Ledger refused=new Ledger(0,2);boolean same=false;try{ExpectedQualifiedMin21Input.fixture(valid,SOURCE,2,refused);}catch(RuntimeException e){same=e==refused.denied;}check("decodedBudgetOriginalFailureIdentity",same&&refused.decoded==0);
  Ledger members=new Ledger(valid.length,1);same=false;try{ExpectedQualifiedMin21Input.fixture(valid,SOURCE,2,members);}catch(RuntimeException e){same=e==members.denied;}check("completeMemberBudgetOriginalFailureIdentity",same&&members.members==1);
  Ledger shared=new Ledger(valid.length,4);ExpectedQualifiedMin21Input.fixture(valid,SOURCE,2,shared);same=false;try{ExpectedQualifiedMin21Input.fixture(valid,SOURCE,2,shared);}catch(RuntimeException e){same=e==shared.denied;}check("secondParseCannotResetSharedLedger",same&&shared.decoded==valid.length);
  RuntimeException end=new IllegalStateException("SYNTHETIC_FINAL_DEADLINE");same=false;try{ExpectedQualifiedMin21Input.fixture(valid,SOURCE,2,(bytes,n)->{if(bytes==0&&n==0)throw end;});}catch(RuntimeException e){same=e==end;}check("deadlineCheckedAfterLastEntry",same);
  reject("syntheticFrameCannotSatisfyPinnedSize","QUALIFIED_MIN21_PROJECTION_EXACT_BYTES",()->ExpectedQualifiedMin21Input.parsePinned(valid,unlimited()));
  byte[] fakePinned=new byte[ExpectedQualifiedMin21Input.PROJECTION_BYTES];Ledger pinLedger=new Ledger(fakePinned.length,0);reject("wrongPinnedWholeHash","QUALIFIED_MIN21_PROJECTION_SHA",()->ExpectedQualifiedMin21Input.parsePinned(fakePinned,pinLedger));
  check("pinnedBudgetBeforeWholeHashOnce",pinLedger.decoded==fakePinned.length&&pinLedger.calls==1);
  Ledger pinDenied=new Ledger(0,0);same=false;try{ExpectedQualifiedMin21Input.parsePinned(fakePinned,pinDenied);}catch(RuntimeException e){same=e==pinDenied.denied;}check("pinnedBudgetFailurePreemptsHashDiagnostic",same);
  var expected=ExpectedQualifiedMin21Input.expected(entries,unlimited());check("completeNoRelocationBijection",expected.keySet().equals(new TreeSet<>(List.of(GA,GB))));
  check("independentFirstFullMetadataGold",canonical(expected.get(GA).bytes(),gold(GA)));
  check("independentThirdpartyFullMetadataGold",canonical(expected.get(GB).bytes(),gold(GB)));
  ShadowCompatCore.verifyOldOrigin(GA,gold(GA),expected.get(GA));check("fullOriginalOracleAcceptsIndependentGold",true);
  reject("sourceFileMutationRemainsWholeClassRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(GA,model(GA.substring(0,GA.length()-6),"Changed.java","Nested","ORIGINAL","T",false),expected.get(GA)));
  reject("innerNameMutationRemainsWholeClassRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(GA,model(GA.substring(0,GA.length()-6),"PublishedFixture.java","Changed","ORIGINAL","T",false),expected.get(GA)));
  reject("annotationMutationRemainsWholeClassRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(GA,model(GA.substring(0,GA.length()-6),"PublishedFixture.java","Nested","CHANGED","T",false),expected.get(GA)));
  reject("signatureMutationRemainsWholeClassRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(GA,model(GA.substring(0,GA.length()-6),"PublishedFixture.java","Nested","ORIGINAL","U",false),expected.get(GA)));
  reject("interfaceOrderMutationRemainsWholeClassRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(GA,model(GA.substring(0,GA.length()-6),"PublishedFixture.java","Nested","ORIGINAL","T",true),expected.get(GA)));
  reject("mappedInventoryImmutable",null,()->expected.clear());
  reject("expectedEmptyInventory","QUALIFIED_MIN21_EXPECTED_INPUT",()->ExpectedQualifiedMin21Input.expected(List.of(),unlimited()));
  reject("expectedUnsortedInventory","QUALIFIED_MIN21_EXPECTED_COMPLETE_ORDER",()->ExpectedQualifiedMin21Input.expected(List.of(entries.get(1),entries.get(0)),unlimited()));
  reject("expectedDuplicateInventory","QUALIFIED_MIN21_EXPECTED_COMPLETE_ORDER",()->ExpectedQualifiedMin21Input.expected(List.of(entries.get(0),entries.get(0)),unlimited()));
  RuntimeException mappingEnd=new IllegalStateException("SYNTHETIC_MAPPING_DEADLINE");same=false;try{ExpectedQualifiedMin21Input.expected(entries,(bytes,n)->{throw mappingEnd;});}catch(RuntimeException e){same=e==mappingEnd;}check("mappingDeadlineOriginalFailureIdentity",same);
  check("sourceAccessorStillUnchangedAfterMapping",Arrays.equals(entries.get(0).bytes(),first)&&Arrays.equals(entries.get(1).bytes(),second));
  if(count!=57)throw new AssertionError("EXACT_FIXTURE_COUNT "+count);
  System.out.println("CASEOPS_EXPECTED_QUALIFIED_MIN21_INPUT_FIXTURES_PASSED assertions="+count);
 }
}
