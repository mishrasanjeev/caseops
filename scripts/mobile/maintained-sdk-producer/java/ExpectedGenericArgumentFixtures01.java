/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.util.*;
import org.objectweb.asm.*;
import org.objectweb.asm.tree.*;
/** Inert source-bound generic-signature profiles; no supplier class is loaded. */
public final class ExpectedGenericArgumentFixtures {
 private static final String NAME="com/google/common/OrdinaryGenericAnonymous",ENTRY=NAME+".class",SUPER="com/google/common/Outer$Inner";
 private static final String MAP="Lcom/google/common/Outer<TK;TV;>.Inner<Ljava/util/Map$Entry<TK;TV;>;>;";
 private static int assertions;
 private static void check(boolean value,String code){assertions++;if(!value)throw new AssertionError(code);}
 private static void refuse(Runnable body,String code){assertions++;try{body.run();}catch(ShadowCompatCore.Refusal expected){return;}throw new AssertionError("EXPECTED_REFUSAL:"+code);}
 private static byte[] fixture(String signature,String parent,String[] interfaces,boolean duplicate){
  ClassWriter w=new ClassWriter(0);w.visit(Opcodes.V1_8,Opcodes.ACC_PUBLIC,NAME,signature,parent,interfaces);w.visitSource("OrdinaryGenericAnonymous.java",null);w.visitOuterClass("com/google/common/Outer","ordinary","()V");
  w.visitField(Opcodes.ACC_PUBLIC,"items","Ljava/util/List;","Ljava/util/List<Ljava/lang/String;>;",null).visitEnd();
  MethodVisitor m=w.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"identity","(Ljava/lang/Object;)Ljava/lang/Object;","<X:Ljava/lang/Object;>(TX;)TX;",null);m.visitCode();Label start=new Label(),end=new Label();m.visitLabel(start);m.visitLineNumber(29,start);m.visitVarInsn(Opcodes.ALOAD,0);m.visitInsn(Opcodes.ARETURN);m.visitLabel(end);m.visitLocalVariable("input","Ljava/lang/Object;","TX;",start,end,0);m.visitMaxs(1,1);m.visitEnd();
  if(duplicate)w.visitAttribute(new Attribute("Signature"){@Override protected ByteVector write(ClassWriter cw,byte[] code,int length,int stack,int locals){return new ByteVector().putShort(cw.newUTF8(MAP));}});
  w.visitEnd();return w.toByteArray();
 }
 private static ExpectedClassSignatureValidation.Projection project(byte[] bytes,ShadowCompatCore.ExpectedRole role,boolean updated){return ExpectedClassSignatureValidation.project(ENTRY,bytes,role,updated?ExpectedClassSignatureValidation.GENERIC_ARGUMENT_POLICY_SHA256:ExpectedClassSignatureValidation.POLICY_SHA256);}
 private static void whole(byte[] expected,byte[] actual){var e=ShadowCompatCore.relocateClass(ENTRY,expected,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);var a=ShadowCompatCore.relocateClass(ENTRY,actual,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);ShadowCompatCore.verifyOldOrigin(e.outputName(),a.bytes(),e);}
 private static ClassNode tree(byte[] bytes){ClassNode n=new ClassNode(Opcodes.ASM9);new ClassReader(bytes).accept(n,0);return n;}
 static void regression(boolean beforeFix){byte[] original=fixture(MAP,SUPER,null,false);whole(project(original,ShadowCompatCore.ExpectedRole.COMPILER_20,!beforeFix).bytes(),fixture(null,SUPER,null,false));}
 private static void changed(String signature){byte[] original=fixture(signature,SUPER,null,false),saved=original.clone();var p=project(original,ShadowCompatCore.ExpectedRole.COMPILER_20,true);check(p.removedClassSignatures()==1,"one class signature omitted");whole(p.bytes(),fixture(null,SUPER,null,false));check(true,"full canonical equality with literal missing signature");check(Arrays.equals(project(original,ShadowCompatCore.ExpectedRole.COMPILER_20,false).bytes(),original),"legacy policy remains unchanged");ClassNode n=tree(p.bytes());check(Arrays.equals(original,saved)&&n.fields.get(0).signature.equals("Ljava/util/List<Ljava/lang/String;>;")&&n.methods.get(0).signature.equals("<X:Ljava/lang/Object;>(TX;)TX;")&&n.outerMethod.equals("ordinary")&&n.sourceFile.equals("OrdinaryGenericAnonymous.java"),"all other metadata and source bytes retained");}
 private static void unchanged(String signature,String parent,String[] interfaces){byte[] b=fixture(signature,parent,interfaces,false);check(Arrays.equals(project(b,ShadowCompatCore.ExpectedRole.COMPILER_20,true).bytes(),b),"outside generic-inner profile unchanged");}
 public static void main(String[] args){
  check(args.length==0,"no external fixture arguments");regression(false);check(true,"measured Map.Entry argument regression repaired");
  for(String s:new String[]{MAP,"Lcom/google/common/Outer<Ljava/lang/String;>.Inner<TV;>;","Lcom/google/common/Outer<*>.Inner<TV;>;","Lcom/google/common/Outer<+TK;>.Inner<TV;>;","Lcom/google/common/Outer<-Ljava/lang/Number;>.Inner<TV;>;","Lcom/google/common/Outer<[TK;>.Inner<TV;>;","Lcom/google/common/Outer<[[I>.Inner<TV;>;","Lcom/google/common/Outer<Ljava/util/List<+Ljava/lang/String;>;>.Inner<Ljava/util/Map$Entry<TK;TV;>;>;"})changed(s);
  byte[] original=fixture(MAP,SUPER,null,false);check(project(original,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,true).removedClassSignatures()==1,"min uses explicit generic policy");check(Arrays.equals(project(original,ShadowCompatCore.ExpectedRole.KGP_20,true).bytes(),original),"KGP remains raw");
  unchanged("<K:Ljava/lang/Object;>"+MAP,SUPER,null);unchanged(MAP+"Ljava/io/Serializable;",SUPER,new String[]{"java/io/Serializable"});unchanged(MAP,SUPER,new String[]{"java/io/Serializable"});unchanged("Lcom/google/common/Outer<Ljava/lang/String;>;","com/google/common/Outer",null);unchanged(MAP,"com/google/common/Other$Inner",null);unchanged("Lcom/google/common/Outer.Inner<Ljava/lang/String;>;",SUPER,null);unchanged("Lcom/google/common/Outer;","com/google/common/Outer",null);unchanged(null,SUPER,null);
  for(String bad:new String[]{MAP+"x","Lcom/google/common/Outer<>.Inner<TV;>;","Lcom/google/common/Outer<Ljava/lang/String;>.Inner<+>;","Lcom/google/common/Outer<TK;>.Inner<TV;>","Lcom//Outer<TK;>.Inner<TV;>;","[Ljava/lang/Object;","Lcom/google/common/Outer<"+"[".repeat(64)+"TK;>.Inner<TV;>;"})refuse(()->project(fixture(bad,SUPER,null,false),ShadowCompatCore.ExpectedRole.COMPILER_20,true),"malformed or depth-bound signature");
  refuse(()->ExpectedClassSignatureValidation.project(ENTRY,original,ShadowCompatCore.ExpectedRole.COMPILER_20,"0".repeat(64)),"unknown policy");refuse(()->ExpectedClassSignatureValidation.project("com/google/common/Other.class",original,ShadowCompatCore.ExpectedRole.COMPILER_20,ExpectedClassSignatureValidation.GENERIC_ARGUMENT_POLICY_SHA256),"wrong header");refuse(()->project(fixture(MAP,SUPER,null,true),ShadowCompatCore.ExpectedRole.COMPILER_20,true),"duplicate signature");
  if(assertions!=54)throw new AssertionError("EXACT_GENERIC_FIXTURE_INVENTORY:"+assertions);
  System.out.println("CASEOPS_EXPECTED_GENERIC_ARGUMENT_FIXTURES_PASSED assertions="+assertions);
 }
}
final class ExpectedGenericArgumentBeforeFixRegression {public static void main(String[] args){if(args.length!=0)throw new AssertionError("NO_RED_ARGUMENTS");System.out.println("CASEOPS_EXPECTED_GENERIC_ARGUMENT_PREFIX_REGRESSION_ENTERED");ExpectedGenericArgumentFixtures.regression(true);throw new AssertionError("PRE_FIX_GENERIC_ARGUMENT_REGRESSION_DID_NOT_FAIL");}}
