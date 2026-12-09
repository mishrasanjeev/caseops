/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.util.*;
import org.objectweb.asm.*;
import org.objectweb.asm.tree.*;
/** Data-only explicit-loop-frame0 regression; no generated class is defined. */
public final class ExpectedFrameZeroFixtures {
 static final String NAME="com/google/common/FrameZeroFixture",ENTRY=NAME+".class",QUEUE="java/lang/ref/ReferenceQueue";
 static int count;static final Set<String> names=new HashSet<>();
 static void check(String n,boolean b){if(!names.add(n)||!b)throw new AssertionError(n);count++;}
 static byte[] fixture(boolean receiverRead,boolean constructor,boolean explicit,boolean gold){ClassWriter w=new ClassWriter(0);w.visit(Opcodes.V1_8,Opcodes.ACC_PUBLIC|Opcodes.ACC_SUPER,NAME,null,"java/lang/Object",null);w.visitSource("FrameZeroFixture.java","RETAIN_DEBUG");w.visitField(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC|Opcodes.ACC_FINAL,"marker","Ljava/lang/String;",null,"RETAIN_MARKER").visitEnd();MethodVisitor m=w.visitMethod(Opcodes.ACC_PUBLIC,constructor?"<init>":"poll","(Ljava/lang/ref/ReferenceQueue;)V",null,null);m.visitCode();Label start=new Label(),done=new Label(),end=new Label();m.visitLabel(start);m.visitLineNumber(7,start);if(explicit)m.visitFrame(Opcodes.F_FULL,2,new Object[]{constructor?Opcodes.UNINITIALIZED_THIS:gold&&!receiverRead?Opcodes.TOP:NAME,QUEUE},0,new Object[]{});if(receiverRead){m.visitVarInsn(Opcodes.ALOAD,0);m.visitInsn(Opcodes.POP);}m.visitVarInsn(Opcodes.ALOAD,1);m.visitMethodInsn(Opcodes.INVOKEVIRTUAL,QUEUE,"poll","()Ljava/lang/ref/Reference;",false);if(explicit){m.visitJumpInsn(Opcodes.IFNULL,done);m.visitJumpInsn(Opcodes.GOTO,start);m.visitLabel(done);if(gold)m.visitFrame(Opcodes.F_FULL,constructor?1:0,constructor?new Object[]{Opcodes.UNINITIALIZED_THIS}:new Object[]{},0,new Object[]{});else m.visitFrame(Opcodes.F_FULL,2,new Object[]{constructor?Opcodes.UNINITIALIZED_THIS:NAME,QUEUE},0,new Object[]{});}else m.visitInsn(Opcodes.POP);if(constructor){m.visitVarInsn(Opcodes.ALOAD,0);m.visitMethodInsn(Opcodes.INVOKESPECIAL,"java/lang/Object","<init>","()V",false);}m.visitInsn(Opcodes.RETURN);m.visitLabel(end);m.visitLocalVariable("queue","Ljava/lang/ref/ReferenceQueue;",null,start,end,1);m.visitMaxs(1,2);m.visitEnd();w.visitEnd();return w.toByteArray();}
 static ClassNode tree(byte[] b){ClassNode c=new ClassNode(Opcodes.ASM9);new ClassReader(b).accept(c,ClassReader.EXPAND_FRAMES);return c;}
 static List<FrameNode> frames(byte[] b){List<FrameNode> out=new ArrayList<>();for(AbstractInsnNode n:tree(b).methods.get(0).instructions)if(n instanceof FrameNode f)out.add(f);return out;}
 static List<Integer> ops(byte[] b){List<Integer> out=new ArrayList<>();for(AbstractInsnNode n:tree(b).methods.get(0).instructions)if(n.getOpcode()>=0)out.add(n.getOpcode());return out;}
 static byte[] priorExpected(byte[] raw){ClassReader reader=new ClassReader(raw);ClassNode c=tree(raw);List<FrameNode> fs=new ArrayList<>();for(AbstractInsnNode n:c.methods.get(0).instructions)if(n instanceof FrameNode f)fs.add(f);if(fs.size()!=2)throw new AssertionError("EXACT_TWO_ACTUAL_FRAMES");fs.get(1).local=new ArrayList<>();ClassWriter w=new ClassWriter(reader,0);c.accept(w);return w.toByteArray();}
 static ExpectedFrameLiveness.Projection run(byte[] b){return ExpectedFrameLiveness.project(ENTRY,b,ShadowCompatCore.ExpectedRole.COMPILER_20,ExpectedFrameLiveness.SOURCE_AUTHORITY_SHA256);}
 public static void main(String[] args){check("no external arguments",args.length==0);byte[] raw=fixture(false,false,true,false),copy=raw.clone(),gold=fixture(false,false,true,true);var p=run(raw);var rows=frames(p.bytes());
 check("explicit zero loop dead receiver becomes interior TOP",rows.get(0).local.equals(List.of(Opcodes.TOP,QUEUE)));
 check("loop exit preserves normal dead-local trimming",rows.get(1).local.isEmpty());
 check("both explicit frames retain measured liveness accounting",p.changedFrames()==2&&p.removedSlots()==3);
 check("instruction sequence and branch opcodes retained",ops(raw).equals(ops(p.bytes())));
 check("max stack and local count retained",tree(raw).methods.get(0).maxStack==tree(p.bytes()).methods.get(0).maxStack&&tree(raw).methods.get(0).maxLocals==tree(p.bytes()).methods.get(0).maxLocals);
 check("source field and local debug retained",tree(p.bytes()).sourceFile.equals("FrameZeroFixture.java")&&tree(p.bytes()).sourceDebug.equals("RETAIN_DEBUG")&&tree(p.bytes()).fields.get(0).value.equals("RETAIN_MARKER")&&tree(p.bytes()).methods.get(0).localVariables.get(0).name.equals("queue"));
 check("input bytes immutable",Arrays.equals(raw,copy));
 check("idempotence exact output bytes",Arrays.equals(p.bytes(),run(p.bytes()).bytes()));
 check("KGP unchanged byte content",Arrays.equals(raw,ExpectedFrameLiveness.project(ENTRY,raw,ShadowCompatCore.ExpectedRole.KGP_20,ExpectedFrameLiveness.SOURCE_AUTHORITY_SHA256).bytes()));
 check("MIN same explicit zero liveness",Arrays.equals(p.bytes(),ExpectedFrameLiveness.project(ENTRY,raw,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedFrameLiveness.SOURCE_AUTHORITY_SHA256).bytes()));
 check("receiver read through loop retains receiver",frames(run(fixture(true,false,true,false)).bytes()).get(0).local.get(0).equals(NAME));
 check("constructor uninitialized this retained at explicit zero",frames(run(fixture(false,true,true,false)).bytes()).get(0).local.get(0).equals(Opcodes.UNINITIALIZED_THIS));
 var implicit=run(fixture(false,false,false,false));check("implicit descriptor entry never materialized",implicit.changedFrames()==0&&frames(implicit.bytes()).isEmpty());
 byte[] prior=priorExpected(raw);check("prior expected output isolates only explicit zero difference",frames(prior).get(0).local.equals(List.of(NAME,QUEUE))&&frames(prior).get(1).local.isEmpty()&&ops(prior).equals(ops(gold)));
 var old=ShadowCompatCore.relocateClass(ENTRY,prior,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);var expected=ShadowCompatCore.relocateClass(ENTRY,p.bytes(),ShadowCompatCore.ReferenceProfile.FULL_COMPILER);var pub=ShadowCompatCore.relocateClass(ENTRY,gold,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);boolean red=false;try{ShadowCompatCore.verifyOldOrigin(pub.outputName(),pub.bytes(),old);}catch(ShadowCompatCore.Refusal e){red=e.getMessage().equals("OLD_WHOLE_CLASS_ORIGIN_MISMATCH");}check("original skipped zero frame genuinely fails full oracle",red);check("independent publisher frames pass unchanged full oracle",ShadowCompatCore.verifyOldOrigin(pub.outputName(),pub.bytes(),expected).name().equals(pub.outputName()));
 boolean denied=false;try{ExpectedFrameLiveness.project(ENTRY,raw,ShadowCompatCore.ExpectedRole.COMPILER_20,"0feead5740b1d0240b0fb95e07fe85e96f8efc3ff61c9fe1f847e6dca92434b8");}catch(ShadowCompatCore.Refusal e){denied=e.getMessage().equals("EXPECTED_FRAME_SOURCE_AUTHORITY_REQUIRED");}check("old authority cannot admit new projection",denied);
 if(count!=18)throw new AssertionError("EXACT_FRAME_ZERO_FIXTURE_COUNT:"+count);System.out.println("CASEOPS_EXPECTED_FRAME_ZERO_FIXTURES_PASSED assertions="+count);
 }
}
