/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.*;
import org.objectweb.asm.*;
import org.objectweb.asm.tree.*;

/** Independent ASM inputs/GOLDs for the finite already-shaded MIN21 composition. */
public final class ExpectedQualifiedMin21ProjectionFixtures {
 private static final String POLICY="ecadc506083716f08cceaa92cf3a5126c0f1bc45fac68f8e1c8d65fb9df522ec";
 private static final String OWNER="org/jetbrains/kotlin/com/google/common/collect/ComposedMinFixture";
 private static final String THIRD="org/jetbrains/kotlin/com/google/thirdparty/publicsuffix/ComposedMinFixture";
 private static final String UNSHADED="com/google/common/collect/ComposedMinFixture";
 private static final String OLD_SIG="<T:Ljava/lang/Object;>Ljava/lang/Object;Ljava/lang/Cloneable;Ljava/io/Serializable;";
 private static final String GOLD_SIG="<T:Ljava/lang/Object;>Ljava/lang/Object;Ljava/io/Serializable;Ljava/lang/Cloneable;";
 private static int count;
 private static final Set<String> labels=new HashSet<>();
 @FunctionalInterface private interface Work {void run();}
 private static void check(String label,boolean ok){if(!labels.add(label)||!ok)throw new AssertionError(label);count++;}
 private static void reject(String label,String code,Work work){boolean refused=false;try{work.run();}catch(IllegalArgumentException e){refused=e.getMessage()!=null&&e.getMessage().contains(code);}check(label,refused);}
 private static String entry(String owner){return owner+".class";}
 private static boolean same(byte[] a,byte[] b){return Arrays.equals(a,b);}
 private static boolean canonical(byte[] a,byte[] b){return same(ShadowCompatCore.canonicalClass(a),ShadowCompatCore.canonicalClass(b));}
 private static ClassNode tree(byte[] b){ClassNode n=new ClassNode();new ClassReader(b).accept(n,0);return n;}

 /** All GOLD values are literal producer expectations, never read from a projection. */
 private static byte[] model(String owner,boolean gold,String mutation){
  ClassWriter w=new ClassWriter(0);
  String[] interfaces=gold?new String[]{"java/io/Serializable","java/lang/Cloneable"}:new String[]{"java/lang/Cloneable","java/io/Serializable"};
  if(mutation.equals("interface"))interfaces=new String[]{"java/lang/Cloneable","java/io/Serializable"};
  String sig=gold?GOLD_SIG:OLD_SIG;
  if(mutation.equals("signature"))sig="<U:Ljava/lang/Object;>Ljava/lang/Object;Ljava/io/Serializable;Ljava/lang/Cloneable;";
  if(mutation.equals("malformedSignature"))sig="Ljava/lang/Object;[Ljava/lang/String;";
  w.visit(Opcodes.V1_8,Opcodes.ACC_PUBLIC|Opcodes.ACC_SUPER,owner,sig,"java/lang/Object",interfaces);
  w.visitSource(mutation.equals("source")?"ChangedSource.java":"Splitr",mutation.equals("sourceDebug")?"SMAP changed":"SMAP original");
  w.visitInnerClass(owner+"$1Splitr",owner,mutation.equals("inner")?"Changed":gold?"1Splitr":"Splitr",Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC);
  w.visitInnerClass(owner+"$$Nested",owner,gold?"$Nested":"Nested",Opcodes.ACC_PRIVATE|Opcodes.ACC_STATIC);
  w.visitInnerClass(owner+"$Named",owner,"Named",Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC);
  w.visitInnerClass(owner+"$1",null,null,0);
  AnnotationVisitor a=w.visitAnnotation("L"+owner+"$Marker;",true);
  a.visit("value",mutation.equals("annotation")?"CHANGED":"ORIGINAL");a.visit("alias","Splitr");a.visit("type",Type.getObjectType(owner));a.visitEnd();
  AnnotationVisitor invisible=w.visitAnnotation("L"+owner+"$Hidden;",false);invisible.visit("value","unchanged");invisible.visitEnd();
  w.visitField(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC|Opcodes.ACC_FINAL,"ALIAS","Ljava/lang/String;",null,"Splitr").visitEnd();
  w.visitField(Opcodes.ACC_PRIVATE,"values","Ljava/util/List;","Ljava/util/List<TT;>;",null).visitEnd();
  // Neither strings nor descriptors are passed through Shadow a second time.
  w.visitField(Opcodes.ACC_PUBLIC,"alreadyShaded","L"+owner+";",null,null).visitEnd();
  w.visitField(Opcodes.ACC_PUBLIC,"unshadedReference","Lcom/google/common/SyntheticReference;",null,null).visitEnd();
  MethodVisitor m=w.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"identity","(Ljava/util/List;)Ljava/util/List;","(Ljava/util/List<TT;>;)Ljava/util/List<TT;>;",new String[]{"java/io/IOException"});
  m.visitParameter("values",Opcodes.ACC_FINAL);
  AnnotationVisitor ma=m.visitAnnotation("L"+owner+"$MethodMarker;",true);ma.visit("value","ORIGINAL");ma.visitEnd();
  m.visitCode();Label start=new Label(),nonnull=new Label(),end=new Label();m.visitLabel(start);
  m.visitLineNumber(mutation.equals("line")?43:42,start);m.visitVarInsn(Opcodes.ALOAD,0);m.visitJumpInsn(Opcodes.IFNONNULL,nonnull);m.visitInsn(Opcodes.ACONST_NULL);m.visitInsn(Opcodes.ARETURN);
  m.visitLabel(nonnull);m.visitFrame(Opcodes.F_SAME,0,null,0,null);m.visitVarInsn(Opcodes.ALOAD,0);m.visitInsn(Opcodes.ARETURN);m.visitLabel(end);
  if(!gold||mutation.equals("locals"))m.visitLocalVariable("Splitr","Ljava/util/List;","Ljava/util/List<TT;>;",start,end,0);
  m.visitMaxs(1,1);m.visitEnd();
  MethodVisitor value=w.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"value","()I",null,null);value.visitCode();value.visitInsn(mutation.equals("code")?Opcodes.ICONST_2:Opcodes.ICONST_1);value.visitInsn(Opcodes.IRETURN);value.visitMaxs(1,0);value.visitEnd();
  MethodVisitor alias=w.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"alias","()Ljava/lang/String;",null,null);alias.visitCode();alias.visitLdcInsn("Splitr");alias.visitInsn(Opcodes.ARETURN);alias.visitMaxs(1,0);alias.visitEnd();
  w.visitEnd();return w.toByteArray();
 }
 private static byte[] source(String owner){return model(owner,false,"");}
 private static byte[] gold(String owner){return model(owner,true,"");}
 private static ShadowCompatCore.ProjectedEntry project(String owner,byte[] b){return ShadowCompatCore.projectExpectedQualifiedMin21(entry(owner),b,POLICY);}
 private static MethodNode method(ClassNode n,String name){return n.methods.stream().filter(m->m.name.equals(name)).findFirst().orElseThrow();}
 private static List<Integer> opcodes(MethodNode m){List<Integer> out=new ArrayList<>();for(AbstractInsnNode i:m.instructions)if(i.getOpcode()>=0)out.add(i.getOpcode());return out;}
 private static List<Integer> lines(MethodNode m){List<Integer> out=new ArrayList<>();for(AbstractInsnNode i:m.instructions)if(i instanceof LineNumberNode l)out.add(l.line);return out;}
 private static int frames(MethodNode m){int n=0;for(AbstractInsnNode i:m.instructions)if(i instanceof FrameNode)n++;return n;}
 private static List<String> innerNames(ClassNode n){List<String> out=new ArrayList<>();for(InnerClassNode i:n.innerClasses)out.add(i.innerName);return out;}

 private static byte[] syntheticFrame()throws IOException{
  ByteArrayOutputStream raw=new ByteArrayOutputStream();DataOutputStream out=new DataOutputStream(raw);out.writeInt(0x43495531);out.writeInt(1);out.write(HexFormat.of().parseHex("1".repeat(64)));out.writeInt(2);
  for(String owner:List.of(OWNER,THIRD)){byte[] name=entry(owner).getBytes(StandardCharsets.UTF_8),body=source(owner);out.writeShort(name.length);out.write(name);out.writeInt(body.length);out.write(HexFormat.of().parseHex(ShadowCompatCore.sha256(body)));out.write(body);}out.flush();return raw.toByteArray();
 }
 private static List<ExpectedQualifiedMin21Input.Entry> syntheticInputs()throws IOException{return ExpectedQualifiedMin21Input.fixture(syntheticFrame(),"1".repeat(64),2,(bytes,members)->{});}
 private static SortedMap<String,byte[]> target(String mutation,boolean third,boolean extra){SortedMap<String,byte[]> all=new TreeMap<>();all.put(entry(OWNER),model(OWNER,true,mutation));if(third)all.put(entry(THIRD),gold(THIRD));if(extra){String added=OWNER+"Unexpected";all.put(entry(added),gold(added));}all.put("unowned-notice.txt","complete unowned bytes also read".getBytes(StandardCharsets.US_ASCII));return all;}
 private static byte[] zip(Map<String,byte[]> entries)throws IOException{
  ByteArrayOutputStream raw=new ByteArrayOutputStream();try(ZipOutputStream out=new ZipOutputStream(raw,StandardCharsets.UTF_8)){for(var row:entries.entrySet()){byte[] body=row.getValue();CRC32 crc=new CRC32();crc.update(body);ZipEntry entry=new ZipEntry(row.getKey());entry.setTime(315532800000L);entry.setMethod(ZipEntry.STORED);entry.setSize(body.length);entry.setCompressedSize(body.length);entry.setCrc(crc.getValue());out.putNextEntry(entry);out.write(body);out.closeEntry();}}return raw.toByteArray();
 }
 public static void main(String[] args)throws Exception{
  byte[] old=source(OWNER),saved=old.clone(),literalGold=gold(OWNER);
  var projected=project(OWNER,old);byte[] output=projected.bytes();
  ClassNode before=tree(old),after=tree(output);
  check("independentFullComposedAsmGold",canonical(output,literalGold));
  check("sourceArrayUnchangedAfterAllThreeStages",same(old,saved));
  check("identityInputNameNotRelocatedAgain",projected.inputName().equals(entry(OWNER)));
  check("identityOutputNameNotRelocatedAgain",projected.outputName().equals(entry(OWNER)));
  check("mappedNamesExactlyZero",projected.mappedNames()==0);
  check("compositionReportsActualMetadataChange",projected.changed()&&!same(old,output));
  check("classSignatureLiteralSortedChunks",after.signature.equals(GOLD_SIG));
  check("interfacesLiteralSortedNames",after.interfaces.equals(List.of("java/io/Serializable","java/lang/Cloneable")));
  check("numericConsecutiveNamedAndAnonymousInnerRows",innerNames(after).equals(Arrays.asList("1Splitr","$Nested","Named",null)));
  check("sourceFileAndSourceDebugPreserved",after.sourceFile.equals("Splitr")&&after.sourceDebug.equals("SMAP original"));
  check("genericLocalTablesActuallyPresentBefore",method(before,"identity").localVariables.size()==1&&method(before,"identity").localVariables.get(0).signature.equals("Ljava/util/List<TT;>;"));
  check("bothLocalTablesRemovedInComposition",method(after,"identity").localVariables.isEmpty());
  check("runtimeMethodOpcodesUnchanged",opcodes(method(before,"identity")).equals(opcodes(method(after,"identity")))&&opcodes(method(before,"value")).equals(opcodes(method(after,"value"))));
  check("lineTableAndStackFramePreserved",lines(method(after,"identity")).equals(List.of(42))&&frames(method(after,"identity"))==1);
  check("methodSignatureParametersExceptionsPreserved",method(after,"identity").signature.equals("(Ljava/util/List<TT;>;)Ljava/util/List<TT;>;")&&method(after,"identity").parameters.get(0).name.equals("values")&&method(after,"identity").exceptions.equals(List.of("java/io/IOException")));
  check("existingSharedUtfAliasConstantPreserved",after.fields.stream().anyMatch(f->f.name.equals("ALIAS")&&f.value.equals("Splitr"))&&method(after,"alias").instructions.getFirst() instanceof LdcInsnNode ldc&&ldc.cst.equals("Splitr"));
  check("alreadyShadedDescriptorAndUnshadedReferenceUntouched",after.fields.stream().anyMatch(f->f.name.equals("alreadyShaded")&&f.desc.equals("L"+OWNER+";"))&&after.fields.stream().anyMatch(f->f.name.equals("unshadedReference")&&f.desc.equals("Lcom/google/common/SyntheticReference;")));
  check("visibleAndInvisibleAnnotationsRetained",after.visibleAnnotations.size()==1&&after.invisibleAnnotations.size()==1&&method(after,"identity").visibleAnnotations.size()==1);
  var proof=ShadowCompatCore.verifyOldOrigin(entry(OWNER),literalGold,projected);
  check("unchangedWholeCanonicalOracleAcceptsGold",proof.name().equals(entry(OWNER))&&proof.canonicalSha256().equals(ShadowCompatCore.sha256(ShadowCompatCore.canonicalClass(literalGold))));
  reject("unchangedOracleRejectsOriginalUnminifiedMetadata","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(entry(OWNER),saved,projected));
  reject("sourceFileMutationRemainsRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(entry(OWNER),model(OWNER,true,"source"),projected));
  reject("sourceDebugMutationRemainsRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(entry(OWNER),model(OWNER,true,"sourceDebug"),projected));
  reject("annotationMutationRemainsRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(entry(OWNER),model(OWNER,true,"annotation"),projected));
  reject("innerNameMutationRemainsRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(entry(OWNER),model(OWNER,true,"inner"),projected));
  reject("interfaceOrderMutationRemainsRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(entry(OWNER),model(OWNER,true,"interface"),projected));
  reject("genericSignatureMutationRemainsRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(entry(OWNER),model(OWNER,true,"signature"),projected));
  reject("localTableReintroductionRemainsRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(entry(OWNER),model(OWNER,true,"locals"),projected));
  reject("lineTableMutationRemainsRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(entry(OWNER),model(OWNER,true,"line"),projected));
  reject("runtimeCodeMutationRemainsRed","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->ShadowCompatCore.verifyOldOrigin(entry(OWNER),model(OWNER,true,"code"),projected));
  byte[] copy=projected.bytes();copy[0]^=1;check("outputAccessorIsDefensive",same(projected.bytes(),output));
  old[old.length-1]^=1;check("postProjectionInputMutationCannotChangeOutput",same(projected.bytes(),output));old=saved.clone();
  var twice=project(OWNER,output);check("completePipelineIdempotentAfterProducerStages",same(twice.bytes(),output)&&!twice.changed()&&twice.mappedNames()==0);
  var third=project(THIRD,source(THIRD));check("independentThirdpartyComposedGold",canonical(third.bytes(),gold(THIRD))&&third.outputName().equals(entry(THIRD))&&third.mappedNames()==0);
  byte[] noChanges=gold(OWNER);var noop=project(OWNER,noChanges);check("alreadyMinifiedSourceIsByteExactNoop",same(noop.bytes(),noChanges)&&!noop.changed());
  noChanges[0]^=1;check("noopResultStillOwnsDefensiveCopy",same(noop.bytes(),literalGold));
  reject("wrongFactoryAuthority","QUALIFIED_MIN21_FACTORY_POLICY",()->ShadowCompatCore.projectExpectedQualifiedMin21(entry(OWNER),saved,"0".repeat(64)));
  reject("nullFactoryAuthority","QUALIFIED_MIN21_FACTORY_POLICY",()->ShadowCompatCore.projectExpectedQualifiedMin21(entry(OWNER),saved,null));
  reject("wrongDirectHelperAuthority","QUALIFIED_MIN21_POLICY_REQUIRED",()->ExpectedQualifiedMin21.project(entry(OWNER),saved,"0".repeat(64)));
  reject("oldUnshadedCompilerInputCannotBeMin21Source","QUALIFIED_MIN21_ALREADY_SHADED_IDENTITY",()->project(UNSHADED,source(UNSHADED)));
  String foreign="org/jetbrains/kotlin/com/google/gson/ComposedMinFixture";
  reject("alreadyShadedForeignPackageNotOwned","QUALIFIED_MIN21_ALREADY_SHADED_IDENTITY",()->project(foreign,source(foreign)));
  reject("classPathAndInternalNameMismatch","QUALIFIED_MIN21_FACTORY_SOURCE_IDENTITY",()->ShadowCompatCore.projectExpectedQualifiedMin21(entry(THIRD),saved,POLICY));
  reject("multiReleaseCannotBecomePlainAuthority","QUALIFIED_MIN21_FACTORY_SOURCE_IDENTITY",()->ShadowCompatCore.projectExpectedQualifiedMin21("META-INF/versions/9/"+entry(OWNER),saved,POLICY));
  reject("escapingPathRejectedBeforeProjection","ENTRY_PATH_SEGMENT",()->ShadowCompatCore.projectExpectedQualifiedMin21("org/jetbrains/kotlin/com/google/common/../Escape.class",saved,POLICY));
  reject("backslashPathRejectedBeforeProjection","ENTRY_NAME_SCOPE",()->ShadowCompatCore.projectExpectedQualifiedMin21("org\\jetbrains\\kotlin\\Escape.class",saved,POLICY));
  reject("nullInputRefusedByFactory","QUALIFIED_MIN21_FACTORY_BOUND",()->project(OWNER,null));
  reject("emptyInputRefusedByFactory","QUALIFIED_MIN21_FACTORY_BOUND",()->project(OWNER,new byte[0]));
  reject("originalTwoMiBClassBoundRetained","QUALIFIED_MIN21_FACTORY_BOUND",()->project(OWNER,new byte[2097153]));
  reject("truncatedHeaderNotAcceptedByAsm","TRUNCATED_CLASS_STRUCTURE",()->project(OWNER,Arrays.copyOf(saved,9)));
  reject("truncatedAttributeNotAcceptedByAsm","CLASS_STRUCTURE_EXTENT",()->project(OWNER,Arrays.copyOf(saved,saved.length-1)));
  reject("trailingClassBytesNotSilentlyIgnored","UNCONSUMED_CLASS_BYTES",()->project(OWNER,Arrays.copyOf(saved,saved.length+1)));
  byte[] badMagic=saved.clone();badMagic[0]=0;reject("wrongClassMagic","CLASS_MAGIC",()->project(OWNER,badMagic));
  reject("malformedClassSignatureCannotBeDropped","INTERFACE_SIGNATURE_GRAMMAR",()->project(OWNER,model(OWNER,false,"malformedSignature")));
  check("failedProjectionDidNotAlterQualifiedSource",same(saved,source(OWNER)));
  reject("localsStageCannotRunAsKgp","MIN_DEBUG_POLICY_REQUIRED",()->QualifiedMin21LocalTables.project(entry(OWNER),saved,saved,ShadowCompatCore.ExpectedRole.KGP_20,POLICY));
  reject("interfaceStageCannotRunAsCompiler20","INTERFACE_POLICY",()->QualifiedMin21InterfaceOrder.project(entry(OWNER),saved,saved,ShadowCompatCore.ExpectedRole.COMPILER_20,POLICY));
  reject("innerStageCannotRunAsKgp","MIN_INNER_NAME_POLICY",()->QualifiedMin21InnerNames.project(entry(OWNER),saved,saved,ShadowCompatCore.ExpectedRole.KGP_20,POLICY));
  var independent=syntheticInputs();var expectedMap=ExpectedQualifiedMin21Input.expected(independent,(bytes,members)->{});
  check("actualInputExpectedMapIdentityBijection",expectedMap.keySet().equals(new TreeSet<>(List.of(entry(OWNER),entry(THIRD))))&&expectedMap.values().stream().allMatch(p->p.mappedNames()==0&&p.inputName().equals(p.outputName())));
  var archiveGold=QualifiedMin21OriginProbe.fixtureCompare(zip(target("",true,false)),independent);
  check("actualMinFactoryToWholeZipGold",archiveGold.scanFailure==null&&archiveGold.first==null&&archiveGold.examined==2&&archiveGold.verified==2&&archiveGold.refusals==0&&archiveGold.missing==0&&archiveGold.unexplained==0);
  var archiveMetadata=QualifiedMin21OriginProbe.fixtureCompare(zip(target("annotation",true,false)),independent);
  check("actualMinWholeZipTargetMetadataRed",archiveMetadata.scanFailure==null&&archiveMetadata.first!=null&&archiveMetadata.first.getMessage().equals("OLD_WHOLE_CLASS_ORIGIN_MISMATCH")&&archiveMetadata.refusals==1&&archiveMetadata.verified==1);
  var archiveCode=QualifiedMin21OriginProbe.fixtureCompare(zip(target("code",true,false)),independent);
  check("actualMinWholeZipRuntimeCodeRed",archiveCode.scanFailure==null&&archiveCode.first!=null&&archiveCode.first.getMessage().equals("OLD_WHOLE_CLASS_ORIGIN_MISMATCH")&&archiveCode.refusals==1&&archiveCode.verified==1);
  var archiveMissing=QualifiedMin21OriginProbe.fixtureCompare(zip(target("",false,false)),independent);
  check("actualMinWholeZipMissingSourceMemberRed",archiveMissing.scanFailure==null&&archiveMissing.first!=null&&archiveMissing.first.getMessage().equals("QUALIFIED_MIN21_EXPECTED_OWNED_CLASS_MISSING")&&archiveMissing.missing==1&&archiveMissing.verified==1);
  var archiveExtra=QualifiedMin21OriginProbe.fixtureCompare(zip(target("",true,true)),independent);
  check("actualMinWholeZipExtraTargetMemberRed",archiveExtra.scanFailure==null&&archiveExtra.first!=null&&archiveExtra.first.getMessage().equals("QUALIFIED_MIN21_UNEXPLAINED_TARGET_OWNED_CLASS")&&archiveExtra.unexplained==1&&archiveExtra.verified==2);
  check("wholeZipFixtureCannotMutateQualifiedEntries",same(independent.get(0).bytes(),source(OWNER))&&same(independent.get(1).bytes(),source(THIRD)));
  if(count!=63)throw new AssertionError("EXACT_QUALIFIED_MIN21_COMPOSED_FIXTURE_COUNT:"+count);
  System.out.println("CASEOPS_EXPECTED_QUALIFIED_MIN21_PROJECTION_FIXTURES_PASSED assertions="+count);
 }
}
