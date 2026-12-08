/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.*;
import org.objectweb.asm.*;
/** Synthetic byte arrays only. No supplier archive, file, process, network or program-class loading. */
public final class ExpectedSourceReferenceHierarchyFixtures {
 private static int n;
 private static final String P="com/google/common/fixture/";
 private interface Action {void run()throws Exception;}
 private static void check(boolean ok,String label){if(!ok)throw new AssertionError(label);n++;}
 private static void refused(Action action,String reason,String label)throws Exception{try{action.run();}catch(ShadowCompatCore.Refusal expected){check(reason.equals(expected.getMessage()),label+"_EXACT_GUARD_"+expected.getMessage());return;}throw new AssertionError(label+"_NOT_REFUSED");}
 private static void ioFailed(Action action,String label)throws Exception{try{action.run();}catch(IOException expected){check(true,label);return;}throw new AssertionError(label+"_NO_IO_FAILURE");}
 private static byte[] head(String name,String parent,int flags,String...interfaces){ClassWriter w=new ClassWriter(0);w.visit(Opcodes.V1_8,flags,name,null,parent,interfaces);w.visitEnd();return w.toByteArray();}
 private static byte[] clazz(String name,String parent,String...interfaces){return head(name,parent,Opcodes.ACC_PUBLIC|Opcodes.ACC_SUPER,interfaces);}
 private static LinkedHashMap<String,byte[]> inputs(){LinkedHashMap<String,byte[]> m=new LinkedHashMap<>();m.put(P+"Base.class",clazz(P+"Base","java/lang/Object"));m.put(P+"Left.class",clazz(P+"Left",P+"Base"));m.put(P+"Right.class",clazz(P+"Right",P+"Base"));return m;}
 private static byte[] zip(Map<String,byte[]> entries,boolean stored)throws IOException{ByteArrayOutputStream out=new ByteArrayOutputStream();try(ZipOutputStream z=new ZipOutputStream(out)){for(var row:entries.entrySet()){ZipEntry e=new ZipEntry(row.getKey());e.setTime(0);if(stored){CRC32 crc=new CRC32();crc.update(row.getValue());e.setMethod(ZipEntry.STORED);e.setSize(row.getValue().length);e.setCompressedSize(row.getValue().length);e.setCrc(crc.getValue());}z.putNextEntry(e);z.write(row.getValue());z.closeEntry();}}return out.toByteArray();}
 private static final class Meter implements ExpectedSourceReferenceHierarchy.Accounting {
  long remaining;final int maximum;int members,requests,deliveries,decoded;int pending;final List<String> events=new ArrayList<>();
  Meter(long remaining,int maximum){this.remaining=remaining;this.maximum=maximum;}
  public void member(){members++;events.add("M");}
  public int readRequest(int proposed){if(proposed!=65536)throw new AssertionError("ACTUAL_DECODER_BLOCK_BOUND");requests++;int grant=(int)Math.min(Math.min(remaining,maximum),proposed);pending=grant;events.add("R:"+grant);return grant;}
  public void decoded(int bytes){if(pending<=0||bytes<=0||bytes>pending||bytes>remaining)throw new AssertionError("DECODE_WITHOUT_PRIOR_SHARED_ADMISSION");events.add("D:"+bytes);remaining-=bytes;decoded+=bytes;deliveries++;pending=0;}
 }
 private static ExpectedSourceReferenceHierarchy.Registry registry(Map<String,byte[]> m)throws Exception{return ExpectedSourceReferenceHierarchy.fixtureArchive(zip(m,false),new Meter(1000000,65536));}
 private static byte[] replaceAscii(byte[] input,String old,String replacement){if(old.length()!=replacement.length())throw new AssertionError("SAME_LENGTH_ONLY");byte[] out=input.clone(),a=old.getBytes(StandardCharsets.UTF_8),b=replacement.getBytes(StandardCharsets.UTF_8);int count=0;for(int i=0;i<=out.length-a.length;i++){boolean match=true;for(int k=0;k<a.length;k++)if(out[i+k]!=a[k]){match=false;break;}if(match){System.arraycopy(b,0,out,i,b.length);count++;i+=a.length-1;}}if(count!=2)throw new AssertionError("EXACT_LOCAL_AND_CENTRAL_NAME");return out;}
 private static byte[] corruptStoredPayload(byte[] input,byte[] payload){byte[] out=input.clone();int at=-1;for(int i=0;i<=out.length-payload.length;i++){boolean match=true;for(int j=0;j<payload.length;j++)if(out[i+j]!=payload[j]){match=false;break;}if(match){if(at!=-1)throw new AssertionError("UNIQUE_PAYLOAD");at=i;}}if(at<0)throw new AssertionError("PAYLOAD_PRESENT");out[at]^=1;return out;}
 private static ExpectedSourceReferenceHierarchy.Budget budget(){return units->{if(units<0)throw new AssertionError("NEGATIVE_GRAPH_WORK");};}
 public static void main(String[] args)throws Exception{
  check(args.length==0,"NO_ARGUMENTS");var classes=inputs();byte[] archive=zip(classes,false);byte[] original=archive.clone();Meter meter=new Meter(1000000,7);var r=ExpectedSourceReferenceHierarchy.fixtureArchive(archive,meter);
  check(!r.productionPinned(),"ARCHIVE_FIXTURE_CANNOT_ADMIT_PRODUCTION");
  check(meter.members==3,"ACTUAL_ZIP_MEMBER_CALLBACKS");
  check(meter.decoded==classes.values().stream().mapToInt(v->v.length).sum(),"ALL_CLASS_PAYLOAD_BYTES_CHARGED");
  check(meter.requests==meter.deliveries+meter.members,"SHARED_ADMISSION_INCLUDES_EACH_MEMBER_EOF_READ");
  check(meter.events.stream().filter(x->x.startsWith("D:")).allMatch(x->Integer.parseInt(x.substring(2))<=7),"ACTUAL_READ_EXTENT_FOLLOWS_SMALL_PRE_READ_GRANT");
  for(int i=0;i<meter.events.size();i++)if(meter.events.get(i).startsWith("D:"))if(i==0||!meter.events.get(i-1).startsWith("R:"))throw new AssertionError("READ_REQUEST_BEFORE_EVERY_DELIVERY");check(true,"READ_REQUEST_PRECEDES_EVERY_ACTUAL_DECODE_DELIVERY");
  check(Arrays.equals(original,archive),"SYNTHETIC_SOURCE_NOT_MUTATED");
  check(r.known(P+"Left")&&r.known("java/util/List")&&!r.known(P+"Missing"),"PROGRAM_AND_BOOTSTRAP_HEADER_CLOSURE");
  check(r.assignable(P+"Left",P+"Base",budget()),"PROGRAM_DIRECT_ANCESTOR");
  check(r.assignable(P+"Left","java/lang/Object",budget()),"PROGRAM_TRANSITIVE_BOOTSTRAP_ANCESTOR");
  check(!r.assignable(P+"Base",P+"Left",budget()),"NO_REVERSE_ANCESTOR");
  check((P+"Base").equals(r.common(P+"Left",P+"Right",budget())),"UNIQUE_NONOBJECT_COMMON_SUPERCLASS");
  check((P+"Base").equals(r.common(P+"Left",P+"Base",budget())),"ANCESTOR_PRECEDES_OTHER_JOIN_RULES");
  check((P+"Left").equals(r.common(null,P+"Left",budget())),"NULL_AND_KNOWN_REFERENCE");
  check(r.common(null,P+"Missing",budget())==null&&r.common(P+"Missing",P+"Left",budget())==null,"UNKNOWN_REFERENCE_IS_NOT_GUESSED");
  check(r.assignable("[L"+P+"Left;","[L"+P+"Base;",budget()),"REFERENCE_ARRAY_COVARIANCE");
  check(("[[L"+P+"Base;").equals(r.common("[[L"+P+"Left;","[[L"+P+"Right;",budget())),"SAME_DIMENSION_ARRAY_COMMON_REFERENCE");
  check(r.assignable("[L"+P+"Left;","java/lang/Cloneable",budget())&&r.assignable("[L"+P+"Left;","java/io/Serializable",budget()),"REFERENCE_ARRAY_BOOTSTRAP_MARKERS");
  check(r.common("[L"+P+"Left;","[[L"+P+"Right;",budget())==null,"UNSUPPORTED_ARRAY_DIMENSION_JOIN_SKIPPED");
  check(!r.known("[I")&&r.common("[I","[J",budget())==null,"PRIMITIVE_ARRAY_JOIN_SKIPPED");
  var ambiguous=inputs();ambiguous.put(P+"Iface.class",head(P+"Iface","java/lang/Object",Opcodes.ACC_PUBLIC|Opcodes.ACC_INTERFACE|Opcodes.ACC_ABSTRACT));ambiguous.put(P+"One.class",clazz(P+"One","java/lang/Object",P+"Iface"));ambiguous.put(P+"Two.class",clazz(P+"Two","java/lang/Object",P+"Iface"));var ar=registry(ambiguous);
  check(ar.common(P+"One",P+"Two",budget())==null,"COMMON_INTERFACE_AFTER_OBJECT_NOT_GUESSED");
  check(ar.assignable(P+"One",P+"Iface",budget()),"EXPLICIT_INTERFACE_ANCESTOR_IS_PROVED");
  check(ar.common(P+"One",P+"Left",budget())==null,"OBJECT_ONLY_SIBLING_JOIN_SKIPPED");
  long[] work={0};try{r.common(P+"Left",P+"Right",units->{work[0]+=units;if(work[0]>2)throw new IllegalStateException("GRAPH_BUDGET");});throw new AssertionError("GRAPH_BUDGET_NOT_PROPAGATED");}catch(IllegalStateException expected){check("GRAPH_BUDGET".equals(expected.getMessage()),"CALLER_GRAPH_BUDGET_PROPAGATED");}
  var cycle=inputs();cycle.put(P+"CycleA.class",clazz(P+"CycleA",P+"CycleB"));cycle.put(P+"CycleB.class",clazz(P+"CycleB",P+"CycleA"));var cr=registry(cycle);refused(()->cr.common(P+"CycleA",P+"Left",budget()),"SOURCE_REFERENCE_SUPER_CHAIN_BOUND","CYCLE_NOT_PROMOTED_TO_COMMON_REFERENCE");
  check(r.proof().contains("\"synthetic\":true")&&r.proof().contains("\"bootstrapOnly\":true")&&r.proof().contains("\"programClassesLoaded\":false"),"EXPLICIT_INERT_SYNTHETIC_PROVENANCE");
  refused(()->ExpectedSourceReferenceHierarchy.pinnedGuava(archive,new Meter(1000000,65536),ExpectedSourceReferenceHierarchy.POLICY_SHA256),"SOURCE_REFERENCE_PINNED_ARCHIVE_AND_POLICY","PRODUCTION_REJECTS_SYNTHETIC_SHA_AND_SIZE");
  refused(()->ExpectedSourceReferenceHierarchy.pinnedGuava(new byte[3079289],new Meter(1000000,65536),ExpectedSourceReferenceHierarchy.POLICY_SHA256),"SOURCE_REFERENCE_PINNED_ARCHIVE_AND_POLICY","PRODUCTION_REJECTS_EXACT_SIZE_WRONG_SHA");
  refused(()->ExpectedSourceReferenceHierarchy.pinnedGuava(archive,new Meter(1000000,65536),"PENDING"),"SOURCE_REFERENCE_PINNED_ARCHIVE_AND_POLICY","UNEXECUTABLE_PLACEHOLDER_POLICY_REJECTED");
  refused(()->ExpectedSourceReferenceHierarchy.pinnedGuava(archive,new Meter(1000000,65536),"0".repeat(64)),"SOURCE_REFERENCE_PINNED_ARCHIVE_AND_POLICY","WRONG_FINITE_POLICY_REJECTED");
  refused(()->ExpectedSourceReferenceHierarchy.fixtureArchive(null,new Meter(1,1)),"SOURCE_REFERENCE_SYNTHETIC_ARCHIVE_BOUND","NULL_SYNTHETIC_ARCHIVE_REJECTED");
  refused(()->ExpectedSourceReferenceHierarchy.fixtureArchive(new byte[0],new Meter(1,1)),"SOURCE_REFERENCE_SYNTHETIC_ARCHIVE_BOUND","EMPTY_SYNTHETIC_ARCHIVE_REJECTED");
  refused(()->ExpectedSourceReferenceHierarchy.fixtureArchive(new byte[1048577],new Meter(1,1)),"SOURCE_REFERENCE_SYNTHETIC_ARCHIVE_BOUND","SYNTHETIC_ENCODED_ARCHIVE_BOUND");
  refused(()->ExpectedSourceReferenceHierarchy.fixtureArchive(archive,null),"SOURCE_REFERENCE_SYNTHETIC_ARCHIVE_BOUND","ACCOUNTING_REQUIRED");
  Meter noAllowance=new Meter(0,65536);refused(()->ExpectedSourceReferenceHierarchy.fixtureArchive(archive,noAllowance),"SOURCE_REFERENCE_SHARED_PREREAD_ALLOWANCE","ZERO_SHARED_PRE_READ_ALLOWANCE_REJECTED");check(noAllowance.members==1&&noAllowance.requests==1&&noAllowance.decoded==0,"ZERO_ALLOWANCE_FAILS_BEFORE_PAYLOAD_DELIVERY");
  Meter partial=new Meter(10,7);refused(()->ExpectedSourceReferenceHierarchy.fixtureArchive(archive,partial),"SOURCE_REFERENCE_SHARED_PREREAD_ALLOWANCE","EXHAUSTED_DECODE_BUDGET_REJECTED");check(partial.decoded==10&&partial.remaining==0&&partial.requests==3,"REMAINING_SHARED_BYTES_ADMITTED_EXACTLY_BEFORE_REFUSAL");
  for(int bad:new int[]{-1,0,65537}){ExpectedSourceReferenceHierarchy.Accounting wrong=new ExpectedSourceReferenceHierarchy.Accounting(){public void member(){}public int readRequest(int maximum){return bad;}public void decoded(int bytes){throw new AssertionError("INVALID_ALLOWANCE_DELIVERED_BYTES");}};refused(()->ExpectedSourceReferenceHierarchy.fixtureArchive(archive,wrong),"SOURCE_REFERENCE_SHARED_PREREAD_ALLOWANCE","INVALID_ALLOWANCE_"+bad);}
  final int[] callbackBytes={0};ExpectedSourceReferenceHierarchy.Accounting failCharge=new ExpectedSourceReferenceHierarchy.Accounting(){public void member(){}public int readRequest(int maximum){return 7;}public void decoded(int bytes){callbackBytes[0]+=bytes;throw new IllegalStateException("DECODE_CHARGE_FAILURE");}};try{ExpectedSourceReferenceHierarchy.fixtureArchive(archive,failCharge);throw new AssertionError("FAILED_CHARGE_IGNORED");}catch(IllegalStateException expected){check("DECODE_CHARGE_FAILURE".equals(expected.getMessage())&&callbackBytes[0]==7,"DECODE_CHARGE_ERROR_PROPAGATED_BEFORE_RETENTION");}
  var withResource=inputs();byte[] resource="UNRELATED_EXACT_RESOURCE_BYTES".getBytes(StandardCharsets.UTF_8);withResource.put("META-INF/fixture-resource.txt",resource);Meter resources=new Meter(1000000,11);ExpectedSourceReferenceHierarchy.fixtureArchive(zip(withResource,false),resources);check(resources.members==4&&resources.decoded==meter.decoded+resource.length,"NONCLASS_PAYLOAD_READS_SHARE_THE_SAME_ACCOUNTING");
  var duplicate=inputs();duplicate.put("resourceA",new byte[]{1,2});duplicate.put("resourceB",new byte[]{3,4});byte[] duplicateZip=replaceAscii(zip(duplicate,false),"resourceB","resourceA");refused(()->ExpectedSourceReferenceHierarchy.fixtureArchive(duplicateZip,new Meter(1000000,65536)),"SOURCE_REFERENCE_UNIQUE_ARCHIVE_MEMBER","DUPLICATE_REAL_ZIP_MEMBER_REJECTED");
  var mr=inputs();mr.put("META-INF/versions/9/com/google/common/fixture/X.class",clazz(P+"X","java/lang/Object"));refused(()->registry(mr),"SOURCE_REFERENCE_MR_CLASS_NOT_IN_REVIEWED_ARCHIVE","MULTIRELEASE_CLASS_REJECTED");
  var mismatch=inputs();mismatch.put(P+"Bad.class",clazz(P+"Other","java/lang/Object"));refused(()->registry(mismatch),"SOURCE_REFERENCE_CLASS_PATH_IDENTITY","INERT_CLASS_INTERNAL_NAME_MUST_MATCH_PATH");
  var emptyClass=inputs();emptyClass.put(P+"Empty.class",new byte[0]);refused(()->registry(emptyClass),"SOURCE_REFERENCE_CLASS_BOUND","EMPTY_OWNED_CLASS_REJECTED");
  var oversized=inputs();oversized.put(P+"Huge.class",new byte[2097153]);refused(()->ExpectedSourceReferenceHierarchy.fixtureArchive(zip(oversized,false),new Meter(3000000,65536)),"SOURCE_REFERENCE_CLASS_PREWRITE_BOUND","CLASS_BUFFER_BOUND_BEFORE_OVERSIZED_WRITE");
  refused(()->ExpectedSourceReferenceHierarchy.fixtureArchive(zip(Map.of("resource",new byte[]{1}),false),new Meter(1000000,65536)),"SOURCE_REFERENCE_SYNTHETIC_HEADER_BOUND","NO_OWNED_HEADER_REJECTED");
  LinkedHashMap<String,byte[]> many=new LinkedHashMap<>();for(int i=0;i<129;i++)many.put(P+"N"+i+".class",clazz(P+"N"+i,"java/lang/Object"));refused(()->registry(many),"SOURCE_REFERENCE_SYNTHETIC_HEADER_BOUND","SYNTHETIC_HEADER_INVENTORY_BOUND");
  byte[] payload="UNIQUE_STORED_CRC_PAYLOAD_123456789".getBytes(StandardCharsets.UTF_8);var crcEntries=inputs();crcEntries.put("crc-resource",payload);byte[] stored=zip(crcEntries,true);ioFailed(()->ExpectedSourceReferenceHierarchy.fixtureArchive(corruptStoredPayload(stored,payload),new Meter(1000000,65536)),"REAL_ZIP_CRC_FAILURE_PROPAGATED");
  int firstNameLength=((stored[26]&255)|((stored[27]&255)<<8)),extra=((stored[28]&255)|((stored[29]&255)<<8));int insideFirstPayload=30+firstNameLength+extra+classes.values().iterator().next().length-1;byte[] truncated=Arrays.copyOf(stored,insideFirstPayload);ioFailed(()->ExpectedSourceReferenceHierarchy.fixtureArchive(truncated,new Meter(1000000,65536)),"TRUNCATED_REAL_MEMBER_READ_REJECTED");
  check(!ExpectedSourceReferenceHierarchy.fixtureArchive(zip(classes,true),new Meter(1000000,65536)).productionPinned(),"STORED_AND_DEFLATED_DECODERS_RETAIN_SYNTHETIC_MODE");
  if(n!=54)throw new AssertionError("EXACT_SOURCE_REFERENCE_HIERARCHY_FIXTURE_COUNT_"+n);System.out.println("CASEOPS_EXPECTED_SOURCE_REFERENCE_HIERARCHY_FIXTURES_PASSED assertions="+n);
 }
}
