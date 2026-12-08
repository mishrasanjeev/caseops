/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.util.*;
import org.objectweb.asm.*;
import org.objectweb.asm.tree.*;
public final class ExpectedProgramStackJoinFixtures {
    private static int n;
    private static void check(boolean ok,String label){if(!ok)throw new AssertionError(label);n++;}
    private static void refused(Runnable action,String label,String expectedReason){boolean refused=false;try{action.run();}catch(ShadowCompatCore.Refusal expected){if(!expectedReason.equals(expected.getMessage()))throw new AssertionError(label+" wrong guard "+expected.getMessage()+" expected "+expectedReason);refused=true;}check(refused,label);}
    private static String outer(){return ExpectedReferenceTightening.PROGRAM_OUTER;}
    private static String list(){return ExpectedReferenceTightening.PROGRAM_LIST;}
    private static String random(){return ExpectedReferenceTightening.PROGRAM_RANDOM;}
    private static String collection(){return ExpectedReferenceTightening.PROGRAM_COLLECTION;}
    private static byte[] head(String name,String parent,String...interfaces){ClassWriter w=new ClassWriter(0);w.visit(Opcodes.V1_8,Opcodes.ACC_SUPER,name,null,parent,interfaces);w.visitEnd();return w.toByteArray();}
    private static Map<String,byte[]> headers(){return new HashMap<>(Map.of(random()+".class",head(random(),list(),"java/util/RandomAccess"),list()+".class",head(list(),collection(),"java/util/List"),collection()+".class",head(collection(),"java/util/AbstractCollection")));}
    private static byte[] fixture(){
        ClassWriter w=new ClassWriter(0);w.visit(Opcodes.V1_8,Opcodes.ACC_SUPER,outer(),null,"java/lang/Object",null);w.visitSource("ProgramFixture.java",null);
        MethodVisitor m=w.visitMethod(Opcodes.ACC_FINAL,"wrapList",ExpectedReferenceTightening.PROGRAM_DESC,null,null);m.visitCode();Label start=new Label(),branch=new Label(),join=new Label(),end=new Label();m.visitLabel(start);m.visitLineNumber(100,start);
        m.visitVarInsn(Opcodes.ALOAD,2);m.visitTypeInsn(Opcodes.INSTANCEOF,"java/util/RandomAccess");m.visitJumpInsn(Opcodes.IFEQ,branch);
        String ctor="(L"+outer()+";Ljava/lang/Object;Ljava/util/List;L"+collection()+";)V";
        m.visitTypeInsn(Opcodes.NEW,random());m.visitInsn(Opcodes.DUP);for(int slot:new int[]{0,1,2,3})m.visitVarInsn(Opcodes.ALOAD,slot);m.visitMethodInsn(Opcodes.INVOKESPECIAL,random(),"<init>",ctor,false);m.visitJumpInsn(Opcodes.GOTO,join);
        m.visitLabel(branch);m.visitFrame(Opcodes.F_FULL,4,new Object[]{outer(),"java/lang/Object","java/util/List",collection()},0,new Object[]{});m.visitLineNumber(101,branch);
        m.visitTypeInsn(Opcodes.NEW,list());m.visitInsn(Opcodes.DUP);for(int slot:new int[]{0,1,2,3})m.visitVarInsn(Opcodes.ALOAD,slot);m.visitMethodInsn(Opcodes.INVOKESPECIAL,list(),"<init>",ctor,false);
        m.visitLabel(join);m.visitFrame(Opcodes.F_FULL,0,new Object[]{},1,new Object[]{"java/util/List"});m.visitInsn(Opcodes.ARETURN);m.visitLabel(end);m.visitLocalVariable("this","L"+outer()+";",null,start,end,0);m.visitMaxs(6,4);m.visitEnd();w.visitEnd();return w.toByteArray();
    }
    private static byte[] mutate(byte[] input,java.util.function.Consumer<MethodNode> change){ClassNode node=new ClassNode(Opcodes.ASM9);new ClassReader(input).accept(node,0);change.accept(node.methods.get(0));ClassWriter w=new ClassWriter(0);node.accept(w);return w.toByteArray();}
    private static List<AbstractInsnNode> real(MethodNode method){List<AbstractInsnNode> rows=new ArrayList<>();for(AbstractInsnNode node:method.instructions)if(node.getOpcode()>=0)rows.add(node);return rows;}
    private static ExpectedReferenceTightening.Projection project(byte[] raw,ExpectedReferenceTightening.ProgramHeaders h){return ExpectedReferenceTightening.fixtureProgramStackJoin(raw,h);}
    public static void main(String[] args){
        check(args.length==0,"NO_PROGRAM_STACK_FIXTURE_ARGUMENTS");byte[] raw=fixture();Map<String,byte[]> bodies=headers();var h=ExpectedReferenceTightening.fixtureProgramHeaders(bodies);check(h!=null,"STRUCTURAL_FIXTURE_HEADERS");
        var projected=project(raw,h);check(projected.changedFrames()==1&&projected.changedTypes()==1&&projected.patchedRawEntries()==1,"EXACT_ONE_PROGRAM_STACK_PATCH");byte[] changed=projected.bytes();int differences=0;for(int i=0;i<raw.length;i++)if(raw[i]!=changed[i])differences++;check(raw.length==changed.length&&differences>=1&&differences<=2,"ONE_EXISTING_CP_OPERAND_ONLY");
        check(new ClassReader(raw).getClassName().equals(new ClassReader(changed).getClassName()),"CLASS_IDENTITY_PRESERVED");
        for(var role:List.of(ShadowCompatCore.ExpectedRole.KGP_20,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21)){var same=ExpectedReferenceTightening.projectProgramStackJoin(outer()+".class",raw,role,null,ExpectedReferenceTightening.PROGRAM_STACK_JOIN_POLICY_SHA256);check(Arrays.equals(raw,same.bytes())&&same.changedFrames()==0,"OTHER_ROLE_BYTES_IDENTICAL_"+role);}
        refused(()->ExpectedReferenceTightening.projectProgramStackJoin(outer()+".class",raw,ShadowCompatCore.ExpectedRole.COMPILER_20,h,ExpectedReferenceTightening.PROGRAM_STACK_JOIN_POLICY_SHA256),"PRODUCTION_REFUSES_SYNTHETIC_HEADERS","EXPECTED_PROGRAM_PRODUCTION_PINNED_HEADERS_REQUIRED");
        refused(()->ExpectedReferenceTightening.pinnedProgramHeaders(bodies,ExpectedReferenceTightening.PROGRAM_STACK_JOIN_POLICY_SHA256),"PRODUCTION_REQUIRES_IMMUTABLE_HEADER_SHA","EXPECTED_PROGRAM_HEADER_IMMUTABLE_CLASS_SHA");
        refused(()->ExpectedReferenceTightening.projectProgramStackJoin(outer()+".class",raw,ShadowCompatCore.ExpectedRole.COMPILER_20,null,"0".repeat(64)),"EXACT_POLICY_REQUIRED","EXPECTED_PROGRAM_STACK_POLICY_REQUIRED");
        refused(()->ExpectedReferenceTightening.projectProgramStackJoin(outer()+".class",null,ShadowCompatCore.ExpectedRole.KGP_20,null,ExpectedReferenceTightening.PROGRAM_STACK_JOIN_POLICY_SHA256),"ALL_ROLE_INPUT_BOUND","EXPECTED_PROGRAM_STACK_CLASS_BOUND");
        Map<String,byte[]> missing=headers();missing.remove(collection()+".class");refused(()->ExpectedReferenceTightening.fixtureProgramHeaders(missing),"NO_MISSING_HIERARCHY_HEADER","EXPECTED_PROGRAM_HEADERS_COMPLETE_FIXED_INVENTORY");
        Map<String,byte[]> wrongParent=headers();wrongParent.put(random()+".class",head(random(),collection(),"java/util/RandomAccess"));refused(()->ExpectedReferenceTightening.fixtureProgramHeaders(wrongParent),"NO_UNPROVED_PRODUCER_INHERITANCE","EXPECTED_PROGRAM_HEADER_DIRECT_HIERARCHY");
        Map<String,byte[]> wrongInterface=headers();wrongInterface.put(list()+".class",head(list(),collection(),"java/util/Collection"));refused(()->ExpectedReferenceTightening.fixtureProgramHeaders(wrongInterface),"NO_UNPROVED_INTERFACE_ASSIGNABILITY","EXPECTED_PROGRAM_HEADER_DIRECT_HIERARCHY");
        refused(()->project(mutate(raw,m->m.access=Opcodes.ACC_PUBLIC|Opcodes.ACC_FINAL),h),"METHOD_ACCESS_FIXED","EXPECTED_PROGRAM_EXACT_TARGET_METHOD");
        refused(()->project(mutate(raw,m->m.maxStack=7),h),"MAX_STACK_FIXED","EXPECTED_PROGRAM_EXACT_TARGET_METHOD");
        refused(()->project(mutate(raw,m->m.maxLocals=5),h),"MAX_LOCALS_FIXED","EXPECTED_PROGRAM_EXACT_TARGET_METHOD");
        refused(()->project(mutate(raw,m->m.name="other"),h),"METHOD_IDENTITY_FIXED","EXPECTED_PROGRAM_EXACT_TARGET_METHOD");
        refused(()->project(mutate(raw,m->((TypeInsnNode)real(m).get(1)).desc="java/util/List"),h),"BRANCH_TEST_FIXED","EXPECTED_PROGRAM_EXACT_BRANCH_TEST");
        refused(()->project(mutate(raw,m->((TypeInsnNode)real(m).get(3)).desc=list()),h),"FIRST_NEW_PRODUCER_FIXED","EXPECTED_PROGRAM_EXACT_NEW_PRODUCER");
        refused(()->project(mutate(raw,m->((TypeInsnNode)real(m).get(11)).desc=random()),h),"SECOND_NEW_PRODUCER_FIXED","EXPECTED_PROGRAM_EXACT_NEW_PRODUCER");
        refused(()->project(mutate(raw,m->((MethodInsnNode)real(m).get(9)).owner=list()),h),"INITIALIZED_PRODUCER_OWNER_FIXED","EXPECTED_PROGRAM_EXACT_INITIALIZED_PRODUCER");
        refused(()->project(mutate(raw,m->((MethodInsnNode)real(m).get(17)).desc="()V"),h),"INITIALIZED_PRODUCER_ARGUMENTS_FIXED","EXPECTED_PROGRAM_EXACT_INITIALIZED_PRODUCER");
        refused(()->project(mutate(raw,m->((VarInsnNode)real(m).get(7)).var=1),h),"EXACT_INPUT_LOCAL_FIXED","EXPECTED_PROGRAM_EXACT_PRODUCER_LOCAL");
        refused(()->project(mutate(raw,m->m.instructions.insertBefore(real(m).get(18),new InsnNode(Opcodes.NOP))),h),"NO_EXTRA_PATH_OR_INSTRUCTION","EXPECTED_PROGRAM_EXACT_TWO_PRODUCER_SHAPE");
        refused(()->project(mutate(raw,m->{List<FrameNode> f=new ArrayList<>();for(AbstractInsnNode node:m.instructions)if(node instanceof FrameNode frame)f.add(frame);f.get(1).stack.set(0,"java/lang/Object");}),h),"NO_ARBITRARY_STACK_SUBTYPE_SUBSTITUTION","EXPECTED_PROGRAM_EXISTING_INTERFACE_STACK_SLOT");
        refused(()->project(mutate(raw,m->{List<FrameNode> f=new ArrayList<>();for(AbstractInsnNode node:m.instructions)if(node instanceof FrameNode frame)f.add(frame);f.get(1).local.add("java/lang/Object");}),h),"JOIN_LOCALS_MUST_STAY_EMPTY","EXPECTED_PROGRAM_EXACT_JOIN_FRAME_TOPOLOGY");
        refused(()->project(mutate(raw,m->{JumpInsnNode first=(JumpInsnNode)real(m).get(2),last=(JumpInsnNode)real(m).get(10);first.label=last.label;}),h),"BRANCH_MUST_REACH_FALSE_PRODUCER","EXPECTED_PROGRAM_EXACT_BRANCH_JOIN");
        check(project(mutate(raw,m->{}),h).changedFrames()==1,"NOOP_LITERAL_FRAME_ROUNDTRIP_REACHES_POSITIVE_PATCH");
        check(Arrays.equals(raw,fixture()),"ORIGINAL_INPUT_UNCHANGED");
        if(n!=30)throw new AssertionError("EXACT_PROGRAM_STACK_FIXTURE_COUNT_"+n);System.out.println("CASEOPS_EXPECTED_PROGRAM_STACK_JOIN_FIXTURES_PASSED assertions="+n);
    }
}
