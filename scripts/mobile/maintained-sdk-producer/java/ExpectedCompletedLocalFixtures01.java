/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.util.*;
import org.objectweb.asm.*;
import org.objectweb.asm.tree.*;
/** Composed reaching-definitions/typed-producer/raw-operand fixtures; no class loading. */
public final class ExpectedCompletedLocalFixtures {
 private static final String SELF=ExpectedSourceReferenceFixtures.SELF,SUB=ExpectedSourceReferenceFixtures.SUB,OTHER=ExpectedSourceReferenceFixtures.OTHER,PARENT=ExpectedSourceReferenceFixtures.PARENT,ENTRY=SELF+".class",MAP="java/util/Map",HASH="java/util/HashMap";
 private static int count;private static final Set<String> names=new HashSet<>();
 private static void check(String name,boolean ok){if(!names.add(name)||!ok)throw new AssertionError(name);count++;}
 private static void call(MethodVisitor m,boolean narrow){m.visitMethodInsn(Opcodes.INVOKESTATIC,SELF,narrow?"hashFactory":"mapFactory",narrow?"()Ljava/util/HashMap;":"()Ljava/util/Map;",false);}
 private static void allocation(MethodVisitor m,String type){m.visitTypeInsn(Opcodes.NEW,type);m.visitInsn(Opcodes.DUP);m.visitMethodInsn(Opcodes.INVOKESPECIAL,type,"<init>","()V",false);}
 private static void localFrame(MethodVisitor m,String type){m.visitFrame(Opcodes.F_FULL,3,new Object[]{SELF,Opcodes.INTEGER,type},0,new Object[]{});}
 private static byte[] fixture(String mode,boolean gold){
  ClassWriter w=new ClassWriter(0);w.visit(Opcodes.V1_8,Opcodes.ACC_PUBLIC|Opcodes.ACC_SUPER,SELF,null,"java/lang/Object",null);w.visitSource("CompletedLocalFixture.java","RETAIN_COMPOSED_DEBUG");w.visitField(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC|Opcodes.ACC_FINAL,"marker","Ljava/lang/String;",null,MAP).visitEnd();
  MethodVisitor m=w.visitMethod(Opcodes.ACC_PUBLIC,"make","(Z)Ljava/lang/Object;",null,null);m.visitCode();Label start=new Label(),first=new Label(),other=new Label(),done=new Label(),end=new Label();m.visitLabel(start);m.visitLineNumber(71,start);m.visitLdcInsn(MAP);m.visitInsn(Opcodes.POP);
  switch(mode){
   case "reuse","alias"->{
    call(m,true);m.visitVarInsn(Opcodes.ASTORE,2);m.visitVarInsn(Opcodes.ILOAD,1);m.visitJumpInsn(Opcodes.IFEQ,first);m.visitInsn(Opcodes.NOP);m.visitLabel(first);localFrame(m,gold?HASH:MAP);m.visitVarInsn(Opcodes.ALOAD,2);m.visitInsn(Opcodes.POP);call(m,false);m.visitVarInsn(Opcodes.ASTORE,2);
    if(mode.equals("alias")){m.visitVarInsn(Opcodes.ILOAD,1);m.visitJumpInsn(Opcodes.IFEQ,done);m.visitInsn(Opcodes.NOP);m.visitLabel(done);m.visitFrame(Opcodes.F_SAME,0,null,0,null);}m.visitVarInsn(Opcodes.ALOAD,2);m.visitInsn(Opcodes.ARETURN);
   }
   case "branches"->{
    m.visitVarInsn(Opcodes.ILOAD,1);m.visitJumpInsn(Opcodes.IFEQ,other);allocation(m,SUB);m.visitVarInsn(Opcodes.ASTORE,2);m.visitJumpInsn(Opcodes.GOTO,done);m.visitLabel(other);m.visitFrame(Opcodes.F_FULL,2,new Object[]{SELF,Opcodes.INTEGER},0,new Object[]{});allocation(m,OTHER);m.visitVarInsn(Opcodes.ASTORE,2);m.visitLabel(done);localFrame(m,gold?PARENT:"java/util/List");m.visitVarInsn(Opcodes.ALOAD,2);m.visitInsn(Opcodes.ARETURN);
   }
   case "loop"->{
    m.visitInsn(Opcodes.ACONST_NULL);m.visitVarInsn(Opcodes.ASTORE,2);m.visitLabel(first);localFrame(m,gold?HASH:MAP);m.visitVarInsn(Opcodes.ILOAD,1);m.visitJumpInsn(Opcodes.IFEQ,done);call(m,true);m.visitVarInsn(Opcodes.ASTORE,2);m.visitJumpInsn(Opcodes.GOTO,first);m.visitLabel(done);m.visitFrame(Opcodes.F_SAME,0,null,0,null);m.visitVarInsn(Opcodes.ALOAD,2);m.visitInsn(Opcodes.ARETURN);
   }
   case "unknown"->{
    // Deliberately counterfactual verifier input: the early arm has no local2.
    // Two other writers force the reaching-definition integration, not the
    // legacy unique-writer dominance shortcut.
    m.visitVarInsn(Opcodes.ILOAD,1);m.visitJumpInsn(Opcodes.IFEQ,done);m.visitVarInsn(Opcodes.ILOAD,1);m.visitJumpInsn(Opcodes.IFEQ,other);call(m,true);m.visitVarInsn(Opcodes.ASTORE,2);m.visitJumpInsn(Opcodes.GOTO,done);m.visitLabel(other);m.visitFrame(Opcodes.F_FULL,2,new Object[]{SELF,Opcodes.INTEGER},0,new Object[]{});call(m,true);m.visitVarInsn(Opcodes.ASTORE,2);m.visitLabel(done);localFrame(m,MAP);m.visitVarInsn(Opcodes.ALOAD,2);m.visitInsn(Opcodes.ARETURN);
   }
   case "nonreference"->{
    // Counterfactual int/reference merge must remain unavailable, never typed.
    m.visitVarInsn(Opcodes.ILOAD,1);m.visitJumpInsn(Opcodes.IFEQ,other);call(m,true);m.visitVarInsn(Opcodes.ASTORE,2);m.visitJumpInsn(Opcodes.GOTO,done);m.visitLabel(other);m.visitFrame(Opcodes.F_FULL,2,new Object[]{SELF,Opcodes.INTEGER},0,new Object[]{});m.visitInsn(Opcodes.ICONST_1);m.visitVarInsn(Opcodes.ISTORE,2);m.visitLabel(done);localFrame(m,MAP);m.visitVarInsn(Opcodes.ALOAD,2);m.visitInsn(Opcodes.ARETURN);
   }
   case "handlerGood","handlerBad"->{
    boolean initialNarrow=mode.equals("handlerGood");call(m,initialNarrow);m.visitVarInsn(Opcodes.ASTORE,2);Label protectedStart=new Label(),protectedEnd=new Label(),handler=new Label();m.visitTryCatchBlock(protectedStart,protectedEnd,handler,"java/lang/Exception");m.visitLabel(protectedStart);call(m,!initialNarrow);m.visitVarInsn(Opcodes.ASTORE,2);m.visitLabel(protectedEnd);m.visitJumpInsn(Opcodes.GOTO,done);m.visitLabel(handler);m.visitFrame(Opcodes.F_FULL,3,new Object[]{SELF,Opcodes.INTEGER,gold&&initialNarrow?HASH:MAP},1,new Object[]{"java/lang/Exception"});m.visitInsn(Opcodes.POP);m.visitVarInsn(Opcodes.ALOAD,2);m.visitInsn(Opcodes.POP);m.visitLabel(done);localFrame(m,MAP);m.visitVarInsn(Opcodes.ALOAD,2);m.visitInsn(Opcodes.ARETURN);
   }
   default->throw new AssertionError("UNKNOWN_FINITE_FIXTURE_MODE");
  }
  m.visitLabel(end);m.visitLocalVariable("retained","Ljava/lang/Object;",null,start,end,2);m.visitMaxs(3,3);m.visitEnd();
  for(boolean narrow:List.of(false,true)){MethodVisitor f=w.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,narrow?"hashFactory":"mapFactory",narrow?"()Ljava/util/HashMap;":"()Ljava/util/Map;",null,null);f.visitCode();f.visitInsn(Opcodes.ACONST_NULL);f.visitInsn(Opcodes.ARETURN);f.visitMaxs(1,0);f.visitEnd();}w.visitEnd();return w.toByteArray();
 }
 private static ExpectedReferenceTightening.SourceProjection run(byte[] raw){return ExpectedReferenceTightening.fixtureCompletedSourceReferences(ENTRY,raw,ShadowCompatCore.ExpectedRole.COMPILER_20,ExpectedSourceReferenceFixtures.registry(),ExpectedReferenceTightening.COMPLETION_POLICY_SHA256);}
 private static boolean legacyUnchanged(byte[] raw){return ExpectedReferenceTightening.fixtureSourceReferences(ENTRY,raw,ShadowCompatCore.ExpectedRole.COMPILER_20,ExpectedSourceReferenceFixtures.registry(),ExpectedSourceReferenceHierarchy.POLICY_SHA256).bytes()==raw;}
 private record Oracle(boolean originalRed,boolean independentGoldGreen){}
 private static Oracle oracle(byte[] input,byte[] projected,byte[] independentGold){var original=ShadowCompatCore.relocateClass(ENTRY,input,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);var fixed=ShadowCompatCore.relocateClass(ENTRY,projected,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);var gold=ShadowCompatCore.relocateClass(ENTRY,independentGold,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);boolean red=false;try{ShadowCompatCore.verifyOldOrigin(gold.outputName(),gold.bytes(),original);}catch(ShadowCompatCore.Refusal expected){red=expected.getMessage().equals("OLD_WHOLE_CLASS_ORIGIN_MISMATCH");}boolean green=ShadowCompatCore.verifyOldOrigin(gold.outputName(),gold.bytes(),fixed).name().equals(gold.outputName());return new Oracle(red,green);}
 public static void main(String[] args){
  check("no external arguments",args.length==0);
  byte[] reuse=fixture("reuse",false),reuseOriginal=reuse.clone();var rp=run(reuse);var ro=oracle(reuse,rp.bytes(),fixture("reuse",true));check("later dead slot reuse narrows earlier frame",rp.changedTypes()==1&&ExpectedSourceReferenceFixtures.finalLocal(rp.bytes()).equals(HASH));check("old API refuses the same reused slot",legacyUnchanged(reuse));check("reused slot has actual prior canonical RED",ro.originalRed());check("reused slot matches independent whole class GOLD",ro.independentGoldGreen());
  byte[] branches=fixture("branches",false),branchOriginal=branches.clone();var bp=run(branches);var bo=oracle(branches,bp.bytes(),fixture("branches",true));check("two branch writers select known nonObject common parent",bp.changedTypes()==1&&ExpectedSourceReferenceFixtures.finalLocal(bp.bytes()).equals(PARENT));check("old API keeps branch writers conservative",legacyUnchanged(branches));check("branch writer prior canonical RED retained",bo.originalRed());check("branch writers match independent whole class GOLD",bo.independentGoldGreen());
  byte[] loop=fixture("loop",false),loopOriginal=loop.clone();var lp=run(loop);var lo=oracle(loop,lp.bytes(),fixture("loop",true));check("null and higher rank loop writer infer HashMap",ExpectedSourceReferenceFixtures.frames(lp.bytes()).stream().allMatch(f->f.local.get(2).equals(HASH)));check("old API keeps loop writers conservative",legacyUnchanged(loop));check("loop carried reference prior canonical RED retained",lo.originalRed());check("loop carriage matches independent whole class GOLD",lo.independentGoldGreen());
  byte[] good=fixture("handlerGood",false);var gp=run(good);var go=oracle(good,gp.bytes(),fixture("handlerGood",true));check("handler receives exact reference before protected overwrite",gp.changedTypes()==1&&ExpectedSourceReferenceFixtures.frames(gp.bytes()).get(0).local.get(2).equals(HASH));check("old API keeps protected multiple writers conservative",legacyUnchanged(good));check("handler pre state prior canonical RED retained",go.originalRed());check("handler pre state matches independent whole class GOLD",go.independentGoldGreen());
  byte[] unknown=fixture("unknown",false);check("counterfactual entry unknown vetoes completed type",run(unknown).bytes()==unknown);
  byte[] nonreference=fixture("nonreference",false);check("counterfactual nonreference reaching writer vetoes type",run(nonreference).bytes()==nonreference);
  byte[] bad=fixture("handlerBad",false);check("exception pre state cannot borrow later narrow overwrite",run(bad).bytes()==bad);
  byte[] alias=fixture("alias",false);check("unproved inherited physical operand vetoes earlier proposal",run(alias).bytes()==alias);
  check("consistent inherited operands patch one physical occurrence",lp.patchedRawEntries()==1&&lp.changedTypes()==2&&lp.changedFrames()==2);
  check("all positive input buffers remain unchanged",Arrays.equals(reuse,reuseOriginal)&&Arrays.equals(branches,branchOriginal)&&Arrays.equals(loop,loopOriginal));
  check("MIN role composes the identical proved local projection",Arrays.equals(rp.bytes(),ExpectedReferenceTightening.fixtureCompletedSourceReferences(ENTRY,reuse,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedSourceReferenceFixtures.registry(),ExpectedReferenceTightening.COMPLETION_POLICY_SHA256).bytes()));
  check("KGP keeps exact original input identity",ExpectedReferenceTightening.fixtureCompletedSourceReferences(ENTRY,reuse,ShadowCompatCore.ExpectedRole.KGP_20,null,ExpectedReferenceTightening.COMPLETION_POLICY_SHA256).bytes()==reuse);
  if(count!=25)throw new AssertionError("EXACT_COMPLETED_LOCAL_FIXTURE_COUNT_"+count);System.out.println("CASEOPS_EXPECTED_COMPLETED_LOCAL_FIXTURES_PASSED assertions="+count);
 }
}
