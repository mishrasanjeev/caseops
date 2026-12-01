/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;

import java.util.*;
import org.objectweb.asm.*;
import org.objectweb.asm.tree.*;

/** All target bytes are inert data, including explicit unsupported metadata. */
public final class ExpectedListCapacityFixtures {
    private static final String NAME="com/google/common/OrdinaryCapacity",ENTRY=NAME+".class";
    private static int assertions;
    private static void check(boolean ok,String why){assertions++;if(!ok)throw new AssertionError(why);}
    private static void refuse(Runnable body,String why){assertions++;try{body.run();}catch(ShadowCompatCore.Refusal expected){return;}throw new AssertionError("EXPECTED_REFUSAL:"+why);}
    private static ClassNode tree(byte[] b){ClassNode n=new ClassNode(Opcodes.ASM9);new ClassReader(b).accept(n,ClassReader.EXPAND_FRAMES);return n;}
    private static void literal(MethodVisitor m,int form){if(form==0)m.visitInsn(Opcodes.ICONST_4);else if(form==1)m.visitIntInsn(Opcodes.BIPUSH,8);else if(form==2)m.visitIntInsn(Opcodes.SIPUSH,300);else m.visitLdcInsn(Integer.valueOf(100000));}
    private static void construct(MethodVisitor m,String owner,boolean hash,int mode,int form,int slot){
        m.visitTypeInsn(Opcodes.NEW,owner);m.visitInsn(Opcodes.DUP);
        if(mode==1)m.visitVarInsn(Opcodes.ILOAD,0);else if(mode==3)m.visitInsn(Opcodes.ACONST_NULL);else if(mode==11)m.visitLdcInsn(Float.valueOf(4));else if(mode!=12)literal(m,form);
        if(mode==2)m.visitInsn(Opcodes.NOP);
        String descriptor=mode==3?hash?"(Ljava/util/Map;)V":"(Ljava/util/Collection;)V":mode==12?"()V":"(I)V";
        m.visitMethodInsn(Opcodes.INVOKESPECIAL,mode==4?"java/util/LinkedList":owner,"<init>",descriptor,false);m.visitVarInsn(Opcodes.ASTORE,slot);
    }
    private static byte[] fixture(boolean hash,int form,int mode,boolean tight){
        String owner=mode==5?"java/util/LinkedHashMap":hash?"java/util/HashMap":"java/util/ArrayList",broad=hash||mode==5?"java/util/Map":"java/util/List";
        String ft=tight?owner:broad;int slot=mode==8?2:1;String desc=mode==6?"(ILjava/lang/Object;)Ljava/lang/Object;":"(I)Ljava/lang/Object;";
        ClassWriter w=new ClassWriter(0);w.visit(Opcodes.V1_8,Opcodes.ACC_PUBLIC,NAME,null,"java/lang/Object",null);w.visitSource("OrdinaryCapacity.java",null);
        w.visitField(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"alternate","L"+owner+";",null,null).visitEnd();MethodVisitor m=w.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"answer",desc,null,null);m.visitCode();
        Label start=new Label(),assigned=new Label(),one=new Label(),two=new Label(),end=new Label();m.visitLabel(start);m.visitLineNumber(43,start);
        if(mode==8){m.visitInsn(Opcodes.LCONST_0);m.visitVarInsn(Opcodes.LSTORE,1);}
        // Mode13 deliberately has an unsupported external entry into the
        // new literal interior. These bytes are parsed only, never defined.
        if(mode==13){
            Label insideLiteral=new Label();m.visitFieldInsn(Opcodes.GETSTATIC,NAME,"alternate","L"+owner+";");m.visitInsn(Opcodes.DUP);m.visitVarInsn(Opcodes.ILOAD,0);m.visitJumpInsn(Opcodes.IFNE,insideLiteral);m.visitInsn(Opcodes.POP2);
            m.visitTypeInsn(Opcodes.NEW,owner);m.visitInsn(Opcodes.DUP);m.visitLabel(insideLiteral);m.visitFrame(Opcodes.F_FULL,1,new Object[]{Opcodes.INTEGER},2,new Object[]{owner,owner});
            literal(m,form);m.visitMethodInsn(Opcodes.INVOKESPECIAL,owner,"<init>","(I)V",false);m.visitVarInsn(Opcodes.ASTORE,slot);
        }else if(mode==9){
            Label writer=new Label();m.visitFieldInsn(Opcodes.GETSTATIC,NAME,"alternate","L"+owner+";");m.visitVarInsn(Opcodes.ILOAD,0);m.visitJumpInsn(Opcodes.IFNE,writer);m.visitInsn(Opcodes.POP);
            m.visitTypeInsn(Opcodes.NEW,owner);m.visitInsn(Opcodes.DUP);literal(m,form);m.visitMethodInsn(Opcodes.INVOKESPECIAL,owner,"<init>","(I)V",false);
            m.visitLabel(writer);m.visitFrame(Opcodes.F_FULL,1,new Object[]{Opcodes.INTEGER},1,new Object[]{owner});m.visitVarInsn(Opcodes.ASTORE,slot);
        }else construct(m,owner,hash,mode,form,slot);
        if(mode==7)construct(m,owner,hash,0,form,slot);m.visitLabel(assigned);
        m.visitVarInsn(Opcodes.ILOAD,0);m.visitJumpInsn(Opcodes.IFEQ,one);m.visitInsn(Opcodes.NOP);m.visitLabel(one);
        if(mode==6)m.visitFrame(Opcodes.F_FULL,2,new Object[]{Opcodes.INTEGER,ft},0,null);
        else if(mode==8)m.visitFrame(Opcodes.F_FULL,3,new Object[]{Opcodes.INTEGER,Opcodes.TOP,ft},0,null);
        else m.visitFrame(Opcodes.F_APPEND,1,new Object[]{ft},0,null);
        if(mode==10){m.visitVarInsn(Opcodes.ALOAD,slot);m.visitInsn(Opcodes.ARETURN);}
        else{m.visitVarInsn(Opcodes.ILOAD,0);m.visitJumpInsn(Opcodes.IFEQ,two);m.visitInsn(Opcodes.NOP);}
        m.visitLabel(two);m.visitFrame(Opcodes.F_SAME,0,null,0,null);m.visitVarInsn(Opcodes.ALOAD,slot);m.visitInsn(Opcodes.ARETURN);m.visitLabel(end);
        m.visitLocalVariable("flag","I",null,start,end,0);m.visitLocalVariable("result","L"+broad+";",null,assigned,end,slot);m.visitMaxs(3,slot+1);m.visitEnd();w.visitEnd();return w.toByteArray();
    }
    private static ExpectedReferenceTightening.Projection project(byte[] b,boolean updated){return ExpectedReferenceTightening.project(ENTRY,b,ShadowCompatCore.ExpectedRole.COMPILER_20,updated?ExpectedReferenceTightening.LIST_CAPACITY_POLICY_SHA256:ExpectedReferenceTightening.POLICY_SHA256);}
    private static void whole(byte[] expected,byte[] actual){var e=ShadowCompatCore.relocateClass(ENTRY,expected,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);var a=ShadowCompatCore.relocateClass(ENTRY,actual,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);ShadowCompatCore.verifyOldOrigin(e.outputName(),a.bytes(),e);}
    private static byte[] prefix(byte[] original,boolean updated){
        var role=ShadowCompatCore.ExpectedRole.COMPILER_20;ExpectedLocalVariableOrdering.validateOriginalLayout(ENTRY,original,role,ExpectedLocalVariableOrdering.PROFILE_SHA256);
        var policy=ShadowCompatCore.expectedAnnotationPolicy(role,ShadowCompatCore.PROGRAM_TABLE_SHA256,ShadowCompatCore.PROGRAM_MR_REVIEW_SHA256,ShadowCompatCore.PROGRAM_PEER_REVIEW_SHA256);
        byte[] b=ShadowCompatCore.projectExpectedOldProgramAnnotations(ENTRY,original,policy).bytes();b=ExpectedFrameLiveness.project(ENTRY,b,role,ExpectedFrameLiveness.SOURCE_AUTHORITY_SHA256).bytes();b=project(b,updated).bytes();return ExpectedLocalVariableOrdering.project(ENTRY,original,b,role,ExpectedLocalVariableOrdering.PROFILE_SHA256).bytes();
    }
    static void regression(boolean beforeFix){whole(prefix(fixture(false,0,0,false),!beforeFix),prefix(fixture(false,0,0,true),false));}
    private static void positive(boolean hash,int form){
        byte[] original=fixture(hash,form,0,false);var p=project(original,true);String expected=hash?"java/util/HashMap":"java/util/ArrayList";
        check(p.changedFrames()==2&&p.changedTypes()==2&&p.patchedRawEntries()==1,"literal two frames and one inherited operand "+hash+"/"+form);
        List<Object> types=new ArrayList<>();for(AbstractInsnNode n:tree(p.bytes()).methods.get(0).instructions)if(n instanceof FrameNode f)types.add(f.local.get(1));
        check(types.equals(hash?List.of("java/util/HashMap","java/util/HashMap"):List.of("java/util/ArrayList","java/util/ArrayList")),"literal expected reference types "+hash+"/"+form);
        whole(p.bytes(),fixture(hash,form,0,true));check(true,"unchanged whole oracle agrees literal class "+hash+"/"+form);
    }
    private static void unsupported(int mode){boolean hash=mode==5;byte[] original=fixture(hash,0,mode,false);var p=project(original,true);
        check(Arrays.equals(original,p.bytes())&&p.changedFrames()==0,"unsupported capacity form unchanged "+mode);
        refuse(()->whole(p.bytes(),fixture(hash,0,mode,true)),"unsupported capacity form remains origin failure "+mode);
    }
    public static void main(String[] arguments){
        check(arguments.length==0,"no external list capacity fixture arguments");ExpectedReferenceTightening.verifyListCapacityJdkRegistry();check(true,"actual finite five-type JDK registry guard");
        System.out.println("{\"kind\":\"caseops-pinned-jdk-list-capacity-registry-proof\",\"runtime\":\""+System.getProperty("java.runtime.version")+"\",\"module\":\""+java.util.ArrayList.class.getModule().getName()+"\",\"list\":\""+java.util.List.class.getName()+"\",\"arrayList\":\""+java.util.ArrayList.class.getName()+"\",\"bootstrapOnly\":"+(Object.class.getClassLoader()==null&&java.util.Map.class.getClassLoader()==null&&java.util.HashMap.class.getClassLoader()==null&&java.util.List.class.getClassLoader()==null&&java.util.ArrayList.class.getClassLoader()==null)+",\"arrayListDirectList\":"+Arrays.asList(java.util.ArrayList.class.getInterfaces()).contains(java.util.List.class)+",\"arrayListAssignableToList\":"+java.util.List.class.isAssignableFrom(java.util.ArrayList.class)+",\"listAssignableToObject\":"+Object.class.isAssignableFrom(java.util.List.class)+"}");
        for(boolean hash:new boolean[]{false,true})for(int form=0;form<4;form++)positive(hash,form);
        byte[] original=fixture(false,0,0,false),saved=original.clone();var p=project(original,true);regression(false);check(true,"new policy closes actual legacy-prefix regression");
        check(Arrays.equals(original,saved),"original capacity bytes unchanged");byte[] exposed=p.bytes();exposed[0]=0;check(p.bytes()[0]==(byte)0xca,"result immutable snapshot");
        var again=project(p.bytes(),true);check(Arrays.equals(p.bytes(),again.bytes())&&again.changedFrames()==0,"capacity policy idempotent");
        check(Arrays.equals(original,ExpectedReferenceTightening.project(ENTRY,original,ShadowCompatCore.ExpectedRole.KGP_20,ExpectedReferenceTightening.LIST_CAPACITY_POLICY_SHA256).bytes()),"KGP remains unchanged under capacity policy");
        check(Arrays.equals(p.bytes(),ExpectedReferenceTightening.project(ENTRY,original,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedReferenceTightening.LIST_CAPACITY_POLICY_SHA256).bytes()),"min uses same fixed capacity policy");
        check(project(fixture(false,0,12,false),true).changedFrames()==2,"new policy fixed List ArrayList registry supports existing no-arg pattern");
        for(boolean hash:new boolean[]{false,true})check(Arrays.equals(fixture(hash,0,0,false),project(fixture(hash,0,0,false),false).bytes()),"legacy policy capacity behavior remains unchanged "+hash);
        refuse(()->ExpectedReferenceTightening.project(ENTRY,original,ShadowCompatCore.ExpectedRole.COMPILER_20,"0".repeat(64)),"unlisted policy");
        refuse(()->ExpectedReferenceTightening.project("com/google/common/Other.class",original,ShadowCompatCore.ExpectedRole.COMPILER_20,ExpectedReferenceTightening.LIST_CAPACITY_POLICY_SHA256),"wrong header");
        for(int mode:new int[]{1,2,3,4,5,6,7,8,9,10,11,13})unsupported(mode);
        System.out.println("CASEOPS_EXPECTED_LIST_CAPACITY_FIXTURES_PASSED assertions="+assertions);
    }
}
final class ExpectedListCapacityBeforeFixRegression {
    public static void main(String[] arguments){if(arguments.length!=0)throw new AssertionError("NO_RED_ARGUMENTS");System.out.println("CASEOPS_EXPECTED_LIST_CAPACITY_PREFIX_REGRESSION_ENTERED");ExpectedListCapacityFixtures.regression(true);throw new AssertionError("PRE_FIX_LIST_CAPACITY_REGRESSION_DID_NOT_FAIL");}
}
