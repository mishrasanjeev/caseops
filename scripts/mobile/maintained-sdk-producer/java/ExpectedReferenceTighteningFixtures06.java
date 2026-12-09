/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;

import java.util.*;
import org.objectweb.asm.*;
import org.objectweb.asm.tree.*;

/** Ordinary inert metadata fixtures, never defined as JVM target classes. */
public final class ExpectedReferenceTighteningFixtures {
    private static final String NAME="com/google/common/OrdinaryReference",ENTRY=NAME+".class";
    private static int assertions;
    private static void check(boolean ok,String label){assertions++;if(!ok)throw new AssertionError(label);}
    private static void refuse(Runnable body,String label){assertions++;try{body.run();}catch(ShadowCompatCore.Refusal expected){return;}throw new AssertionError("EXPECTED_REFUSAL:"+label);}
    private static ClassNode tree(byte[] bytes){ClassNode n=new ClassNode(Opcodes.ASM9);new ClassReader(bytes).accept(n,ClassReader.EXPAND_FRAMES);return n;}
    private static List<FrameNode> frames(byte[] bytes,int method){List<FrameNode> result=new ArrayList<>();for(AbstractInsnNode n:tree(bytes).methods.get(method).instructions)if(n instanceof FrameNode f)result.add(f);return result;}
    private static void producer(MethodVisitor m,boolean field,int mode,int slot){
        if(mode==6){m.visitInsn(Opcodes.ACONST_NULL);m.visitTypeInsn(Opcodes.CHECKCAST,"java/util/Map");m.visitVarInsn(Opcodes.ASTORE,slot);return;}
        String type=mode==5?"java/util/LinkedHashMap":mode==7||mode==9?"java/util/HashMap":field?"java/util/Map":"java/util/HashMap";
        if(field){m.visitFieldInsn(Opcodes.GETSTATIC,NAME,"lock","L"+type+";");m.visitInsn(Opcodes.DUP);m.visitVarInsn(Opcodes.ASTORE,slot);m.visitInsn(Opcodes.POP);}
        else{m.visitTypeInsn(Opcodes.NEW,type);m.visitInsn(Opcodes.DUP);m.visitMethodInsn(Opcodes.INVOKESPECIAL,type,"<init>","()V",false);m.visitVarInsn(Opcodes.ASTORE,slot);}
    }
    private static void method(ClassWriter w,boolean field,int mode,boolean tight){
        int slot=mode==3?2:1;String desc=mode==1?"(ILjava/lang/Object;)Ljava/lang/Object;":"(I)Ljava/lang/Object;";
        String broad=mode==7?"java/io/Serializable":field||mode==6?"java/lang/Object":"java/util/Map";
        String narrow=mode==5?"java/util/LinkedHashMap":mode==6?"java/util/Map":mode==7||mode==9?"java/util/HashMap":field?"java/util/Map":"java/util/HashMap";
        String frameType=tight?narrow:broad;MethodVisitor m=w.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,field?"lockReference":"newReference",desc,null,null);
        m.visitCode();Label start=new Label(),afterStore=new Label(),one=new Label(),two=new Label(),end=new Label();m.visitLabel(start);m.visitLineNumber(31,start);
        if(mode==3){m.visitInsn(Opcodes.LCONST_0);m.visitVarInsn(Opcodes.LSTORE,1);}
        if(mode==9){
            Label writer=new Label();m.visitFieldInsn(Opcodes.GETSTATIC,NAME,"lock","Ljava/util/HashMap;");if(field)m.visitInsn(Opcodes.DUP);
            m.visitVarInsn(Opcodes.ILOAD,0);m.visitJumpInsn(Opcodes.IFNE,writer);m.visitInsn(field?Opcodes.POP2:Opcodes.POP);
            if(field){m.visitFieldInsn(Opcodes.GETSTATIC,NAME,"lock","Ljava/util/HashMap;");m.visitInsn(Opcodes.DUP);}
            else{m.visitTypeInsn(Opcodes.NEW,"java/util/HashMap");m.visitInsn(Opcodes.DUP);m.visitMethodInsn(Opcodes.INVOKESPECIAL,"java/util/HashMap","<init>","()V",false);}
            m.visitLabel(writer);m.visitFrame(Opcodes.F_FULL,1,new Object[]{Opcodes.INTEGER},field?2:1,field?new Object[]{"java/util/HashMap","java/util/HashMap"}:new Object[]{"java/util/HashMap"});
            m.visitVarInsn(Opcodes.ASTORE,slot);if(field)m.visitInsn(Opcodes.POP);
        }else producer(m,field,mode,slot);
        if(mode==2)producer(m,field,0,slot);m.visitLabel(afterStore);
        m.visitVarInsn(Opcodes.ILOAD,0);m.visitJumpInsn(Opcodes.IFEQ,one);m.visitInsn(Opcodes.NOP);m.visitLabel(one);
        if(mode==1)m.visitFrame(Opcodes.F_FULL,2,new Object[]{Opcodes.INTEGER,frameType},0,null);
        else if(mode==3)m.visitFrame(Opcodes.F_FULL,3,new Object[]{Opcodes.INTEGER,Opcodes.TOP,frameType},0,null);
        else m.visitFrame(Opcodes.F_APPEND,1,new Object[]{frameType},0,null);
        if(mode==10){m.visitVarInsn(Opcodes.ALOAD,slot);m.visitInsn(Opcodes.ARETURN);}
        else{m.visitVarInsn(Opcodes.ILOAD,0);m.visitJumpInsn(Opcodes.IFEQ,two);m.visitInsn(Opcodes.NOP);}
        m.visitLabel(two);m.visitFrame(Opcodes.F_SAME,0,null,0,null);
        m.visitVarInsn(Opcodes.ALOAD,slot);m.visitInsn(Opcodes.ARETURN);m.visitLabel(end);
        m.visitLocalVariable("flag","I",null,start,end,0);m.visitLocalVariable("result","L"+broad+";",null,afterStore,end,slot);
        m.visitMaxs(mode==9&&field?3:2,slot+1);m.visitEnd();
    }
    private static byte[] fixture(int mode,boolean tight){
        ClassWriter w=new ClassWriter(0);w.visit(Opcodes.V1_8,Opcodes.ACC_PUBLIC,NAME,null,"java/lang/Object",null);w.visitSource("OrdinaryReference.java",null);
        String type=mode==5?"java/util/LinkedHashMap":mode==7||mode==9?"java/util/HashMap":"java/util/Map";
        w.visitField(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"lock","L"+type+";",null,null).visitEnd();method(w,false,mode,tight);method(w,true,mode,tight);w.visitEnd();return w.toByteArray();
    }
    private static ExpectedReferenceTightening.Projection project(byte[] bytes){return ExpectedReferenceTightening.project(ENTRY,bytes,ShadowCompatCore.ExpectedRole.COMPILER_20,ExpectedReferenceTightening.POLICY_SHA256);}
    private static byte[] prefix(byte[] original,boolean refine){
        var role=ShadowCompatCore.ExpectedRole.COMPILER_20;
        ExpectedLocalVariableOrdering.validateOriginalLayout(ENTRY,original,role,ExpectedLocalVariableOrdering.PROFILE_SHA256);
        var annotation=ShadowCompatCore.expectedAnnotationPolicy(role,ShadowCompatCore.PROGRAM_TABLE_SHA256,ShadowCompatCore.PROGRAM_MR_REVIEW_SHA256,ShadowCompatCore.PROGRAM_PEER_REVIEW_SHA256);
        byte[] b=ShadowCompatCore.projectExpectedOldProgramAnnotations(ENTRY,original,annotation).bytes();
        b=ExpectedFrameLiveness.project(ENTRY,b,role,ExpectedFrameLiveness.SOURCE_AUTHORITY_SHA256).bytes();if(refine)b=project(b).bytes();
        return ExpectedLocalVariableOrdering.project(ENTRY,original,b,role,ExpectedLocalVariableOrdering.PROFILE_SHA256).bytes();
    }
    static void regression(boolean beforeFix){
        var expected=ShadowCompatCore.relocateClass(ENTRY,prefix(fixture(0,false),!beforeFix),ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        var publisher=ShadowCompatCore.relocateClass(ENTRY,prefix(fixture(0,true),false),ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        ShadowCompatCore.verifyOldOrigin(expected.outputName(),publisher.bytes(),expected);
    }
    private static void unsupported(int mode,String label){
        byte[] b=fixture(mode,false);var p=project(b);check(Arrays.equals(b,p.bytes())&&p.changedFrames()==0,label+" leaves unsupported source unchanged");
        var expected=ShadowCompatCore.relocateClass(ENTRY,p.bytes(),ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        var actual=ShadowCompatCore.relocateClass(ENTRY,fixture(mode,true),ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        refuse(()->ShadowCompatCore.verifyOldOrigin(expected.outputName(),actual.bytes(),expected),label+" cannot gain whole-origin acceptance");
    }
    private static void oracleMutation(byte[] projected,int mode){
        ClassNode n=tree(projected);List<FrameNode> fs=new ArrayList<>();for(AbstractInsnNode i:n.methods.get(0).instructions)if(i instanceof FrameNode f)fs.add(f);
        if(mode==0)fs.get(0).local.set(1,"java/lang/Object");
        else if(mode==1)fs.get(0).stack=List.of("java/lang/Object");
        else if(mode==2)n.methods.get(0).maxStack++;
        else if(mode==3)n.methods.get(0).maxLocals++;
        else if(mode==4)n.sourceFile="Different.java";
        else if(mode==5)n.methods.get(0).localVariables.get(1).name="changedResult";
        else if(mode==6){for(AbstractInsnNode i:n.methods.get(0).instructions)if(i instanceof TypeInsnNode t&&t.getOpcode()==Opcodes.NEW){t.desc="java/util/LinkedHashMap";break;}}
        ClassWriter w=new ClassWriter(0);n.accept(w);
        var expected=ShadowCompatCore.relocateClass(ENTRY,projected,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        var actual=ShadowCompatCore.relocateClass(ENTRY,w.toByteArray(),ShadowCompatCore.ReferenceProfile.FULL_COMPILER);
        refuse(()->ShadowCompatCore.verifyOldOrigin(expected.outputName(),actual.bytes(),expected),"unchanged full oracle property mutation "+mode);
    }
    private static void dominance(){
        var work=new ExpectedReferenceTightening.Work();int[][] line={{1},{2},{3},{}};
        boolean[] full=ExpectedReferenceTightening.reachableWithout(line,List.of(),-1,work),blocked=ExpectedReferenceTightening.reachableWithout(line,List.of(),1,work);
        check(ExpectedReferenceTightening.dominatesExistingFrame(full,blocked,1,3),"literal forward writer dominates later frame");
        check(!ExpectedReferenceTightening.dominatesExistingFrame(full,blocked,1,1),"frame at writer is before its assignment");
        check(!ExpectedReferenceTightening.dominatesExistingFrame(full,blocked,1,0),"frame before writer is not dominated");
        int[][] bypass={{1,2},{3},{3},{}};full=ExpectedReferenceTightening.reachableWithout(bypass,List.of(),-1,new ExpectedReferenceTightening.Work());blocked=ExpectedReferenceTightening.reachableWithout(bypass,List.of(),1,new ExpectedReferenceTightening.Work());
        check(!ExpectedReferenceTightening.dominatesExistingFrame(full,blocked,1,3),"literal alternate branch bypasses unique writer");
        int[][] dead={{3},{2},{3},{}};full=ExpectedReferenceTightening.reachableWithout(dead,List.of(),-1,new ExpectedReferenceTightening.Work());blocked=ExpectedReferenceTightening.reachableWithout(dead,List.of(),1,new ExpectedReferenceTightening.Work());
        check(!ExpectedReferenceTightening.dominatesExistingFrame(full,blocked,1,2),"unreachable writer and frame cannot vacuously dominate");
        boolean[] oneDead={true,true,false,true},noBypass={true,false,false,false};
        check(!ExpectedReferenceTightening.dominatesExistingFrame(oneDead,noBypass,1,2),"unreachable frame independently rejected");
        boolean[] writerDead={true,false,true,true};
        check(!ExpectedReferenceTightening.dominatesExistingFrame(writerDead,noBypass,1,3),"unreachable writer independently rejected");
        full=ExpectedReferenceTightening.reachableWithout(line,List.of(new int[]{0,1,3}),-1,new ExpectedReferenceTightening.Work());blocked=ExpectedReferenceTightening.reachableWithout(line,List.of(new int[]{0,1,3}),1,new ExpectedReferenceTightening.Work());
        check(!ExpectedReferenceTightening.dominatesExistingFrame(full,blocked,1,3),"exception edge before writer bypasses assignment");
        full=ExpectedReferenceTightening.reachableWithout(line,List.of(new int[]{1,2,3}),-1,new ExpectedReferenceTightening.Work());blocked=ExpectedReferenceTightening.reachableWithout(line,List.of(new int[]{1,2,3}),1,new ExpectedReferenceTightening.Work());
        check(!ExpectedReferenceTightening.dominatesExistingFrame(full,blocked,1,3),"conservative exception edge from excluded store is retained");
        full=ExpectedReferenceTightening.reachableWithout(line,List.of(new int[]{2,3,3}),-1,new ExpectedReferenceTightening.Work());blocked=ExpectedReferenceTightening.reachableWithout(line,List.of(new int[]{2,3,3}),1,new ExpectedReferenceTightening.Work());
        check(ExpectedReferenceTightening.dominatesExistingFrame(full,blocked,1,3),"handler entered only after writer remains dominated");
    }
    public static void main(String[] arguments){
        check(arguments.length==0,"no external reference fixture arguments");ExpectedReferenceTightening.verifyPinnedJdkRegistry();check(true,"actual finite bootstrap JDK registry verified");
        System.out.println("{\"kind\":\"caseops-pinned-jdk-reference-registry-proof\",\"runtime\":\""+System.getProperty("java.runtime.version")+"\",\"module\":\""+Object.class.getModule().getName()+"\",\"object\":\""+Object.class.getName()+"\",\"map\":\""+java.util.Map.class.getName()+"\",\"hashMap\":\""+java.util.HashMap.class.getName()+"\",\"bootstrapOnly\":"+(Object.class.getClassLoader()==null&&java.util.Map.class.getClassLoader()==null&&java.util.HashMap.class.getClassLoader()==null)+",\"hashMapDirectMap\":"+Arrays.asList(java.util.HashMap.class.getInterfaces()).contains(java.util.Map.class)+",\"hashMapAssignableToMap\":"+java.util.Map.class.isAssignableFrom(java.util.HashMap.class)+",\"mapAssignableToObject\":"+Object.class.isAssignableFrom(java.util.Map.class)+"}");
        byte[] original=fixture(0,false),saved=original.clone();var p=project(original);regression(false);check(true,"new adapter closes literal pre-fix origin regression");
        check(p.changedFrames()==4&&p.changedTypes()==4&&p.patchedRawEntries()==2,"literal four inherited frame types and two raw entries");
        check(frames(p.bytes(),0).stream().map(f->f.local.get(1)).toList().equals(List.of("java/util/HashMap","java/util/HashMap")),"literal NEW reference types");
        check(frames(p.bytes(),1).stream().map(f->f.local.get(1)).toList().equals(List.of("java/util/Map","java/util/Map")),"literal GETSTATIC reference types");
        check(Arrays.equals(original,saved),"source bytes remain unchanged");byte[] exposed=p.bytes();exposed[0]=0;check(p.bytes()[0]==(byte)0xca,"result immutable snapshot");
        var again=project(p.bytes());check(Arrays.equals(p.bytes(),again.bytes())&&again.changedFrames()==0,"reference refinement idempotent");
        check(Arrays.equals(original,ExpectedReferenceTightening.project(ENTRY,original,ShadowCompatCore.ExpectedRole.KGP_20,ExpectedReferenceTightening.POLICY_SHA256).bytes()),"KGP unchanged");
        check(Arrays.equals(p.bytes(),ExpectedReferenceTightening.project(ENTRY,original,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedReferenceTightening.POLICY_SHA256).bytes()),"compiler min uses same source-only finite rules");
        refuse(()->ExpectedReferenceTightening.project(ENTRY,original,ShadowCompatCore.ExpectedRole.COMPILER_20,"0".repeat(64)),"wrong policy");
        refuse(()->ExpectedReferenceTightening.project("com/google/common/Other.class",original,ShadowCompatCore.ExpectedRole.COMPILER_20,ExpectedReferenceTightening.POLICY_SHA256),"wrong entry header");
        unsupported(1,"parameter local");unsupported(2,"multiple writes");unsupported(3,"category two overlapping-slot write");unsupported(5,"unregistered producer type");unsupported(6,"unsupported producer pattern");unsupported(7,"unregistered original hierarchy type");unsupported(9,"external branch into producer interior at writer");unsupported(10,"inherited reference used by unreachable later frame");
        for(int mode=0;mode<7;mode++)oracleMutation(p.bytes(),mode);dominance();
        var exactWork=new ExpectedReferenceTightening.Work();exactWork.add(4_000_000L);check(exactWork.n==4_000_000L,"original exact4M work limit retained");
        refuse(()->exactWork.add(1),"original work cap refuses next edge inspection");
        System.out.println("CASEOPS_EXPECTED_REFERENCE_FIXTURES_PASSED assertions="+assertions);
    }
}
final class ExpectedReferenceBeforeFixRegression {
    public static void main(String[] arguments){if(arguments.length!=0)throw new AssertionError("NO_RED_ARGUMENTS");System.out.println("CASEOPS_EXPECTED_REFERENCE_PREFIX_REGRESSION_ENTERED");ExpectedReferenceTighteningFixtures.regression(true);throw new AssertionError("PRE_FIX_REFERENCE_REGRESSION_DID_NOT_FAIL");}
}
