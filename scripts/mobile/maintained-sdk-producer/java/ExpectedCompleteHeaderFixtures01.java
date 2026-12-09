/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.util.*;
import org.objectweb.asm.*;
import org.objectweb.asm.tree.*;
/** Inert source-bound generic-signature profiles; no supplier class is loaded. */
public final class ExpectedCompleteHeaderFixtures {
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
 private static final String FULL=ExpectedClassSignatureValidation.COMPLETE_HEADER_POLICY_SHA256;
 private static ExpectedClassSignatureValidation.Projection project(byte[] b,ShadowCompatCore.ExpectedRole role,String policy){return ExpectedClassSignatureValidation.project(ENTRY,b,role,policy);}
 private static void whole(byte[] expected,byte[] actual){var e=ShadowCompatCore.relocateClass(ENTRY,expected,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);var a=ShadowCompatCore.relocateClass(ENTRY,actual,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);ShadowCompatCore.verifyOldOrigin(e.outputName(),a.bytes(),e);}
 private static ClassNode tree(byte[] b){ClassNode n=new ClassNode(Opcodes.ASM9);new ClassReader(b).accept(n,0);return n;}
 private static final String NAV="Lcom/google/common/Outer<TK;TV;>.Inner;Ljava/util/NavigableMap<TK;Ljava/util/Collection<TV;>;>;";
 static void regression(boolean before){byte[] b=fixture(NAV,SUPER,new String[]{"java/util/NavigableMap"},false);whole(project(b,ShadowCompatCore.ExpectedRole.COMPILER_20,before?ExpectedClassSignatureValidation.GENERIC_ARGUMENT_POLICY_SHA256:FULL).bytes(),fixture(null,SUPER,new String[]{"java/util/NavigableMap"},false));}
 private static void changed(String signature,String parent,String[] interfaces){byte[] b=fixture(signature,parent,interfaces,false),saved=b.clone();var p=project(b,ShadowCompatCore.ExpectedRole.COMPILER_20,FULL);check(p.removedClassSignatures()==1,"one complete-header signature omitted");whole(p.bytes(),fixture(null,parent,interfaces,false));check(true,"canonical exact header and remaining semantic equality");check(Arrays.equals(saved,b),"input bytes retained");ClassNode n=tree(p.bytes());check(n.fields.get(0).signature.equals("Ljava/util/List<Ljava/lang/String;>;")&&n.methods.get(0).signature.equals("<X:Ljava/lang/Object;>(TX;)TX;")&&n.outerMethod.equals("ordinary")&&n.sourceFile.equals("OrdinaryGenericAnonymous.java"),"non-class signature metadata retained");}
 private static void unchanged(String signature,String parent,String[] interfaces){byte[] b=fixture(signature,parent,interfaces,false);check(Arrays.equals(project(b,ShadowCompatCore.ExpectedRole.COMPILER_20,FULL).bytes(),b),"unqualified signature remains strict");}
 public static void main(String[] args){check(args.length==0,"no arguments");regression(false);check(true,"measured Navigable interface shape repaired");
  changed("<T:>"+NAV,SUPER,new String[]{"java/util/NavigableMap"});
  changed("<T:U:Ljava/lang/Object;>"+NAV,SUPER,new String[]{"java/util/NavigableMap"});
  changed("<T:TNext:Ljava/lang/Object;>"+NAV,SUPER,new String[]{"java/util/NavigableMap"});
  changed("<T:LNext:Ljava/lang/Object;>"+NAV,SUPER,new String[]{"java/util/NavigableMap"});
  changed(NAV,SUPER,new String[]{"java/util/NavigableMap"});
  changed("<K:Ljava/lang/Object;V::Ljava/io/Serializable;>"+NAV,SUPER,new String[]{"java/util/NavigableMap"});
  changed("<K:Ljava/lang/Number;:Ljava/io/Serializable;>"+MAP,SUPER,null);
  changed("Lcom/google/common/Outer.Inner<TK;>;",SUPER,null);
  changed("Ljava/lang/Object;Lcom/google/common/Outer<TK;>.Inner<TV;>;","java/lang/Object",new String[]{SUPER});
  changed("Ljava/lang/Object;Lcom/google/common/Outer.Inner<TK;>;Ljava/io/Serializable;","java/lang/Object",new String[]{SUPER,"java/io/Serializable"});
  changed("<T:Ljava/lang/Object;>Ljava/lang/Object;Lcom/google/common/Outer<TT;>.Inner<+TT;>;","java/lang/Object",new String[]{SUPER});
  changed("Lcom/google/common/Outer<*>.Inner<[TT;>;Ljava/io/Serializable;",SUPER,new String[]{"java/io/Serializable"});
  changed("Lcom/google/common/Outer<TK;>.Inner<TV;>;Ljava/io/Serializable;Ljava/lang/Cloneable;",SUPER,new String[]{"java/io/Serializable","java/lang/Cloneable"});
  changed("Lcom/google/common/Outer<Ljava/util/List<+Ljava/lang/String;>;>.Inner<[[I>;",SUPER,null);
  unchanged(NAV,SUPER,new String[]{"java/io/Serializable"});unchanged(NAV,SUPER,null);
  unchanged(NAV+"Ljava/io/Serializable;",SUPER,new String[]{"java/io/Serializable","java/util/NavigableMap"});
  unchanged(NAV,SUPER,new String[]{"java/util/NavigableMap","java/io/Serializable"});unchanged(NAV,"com/google/common/Wrong$Inner",new String[]{"java/util/NavigableMap"});
  unchanged("<T:Ljava/lang/Object;>Ljava/lang/Object;Ljava/io/Serializable;","java/lang/Object",new String[]{"java/io/Serializable"});
  unchanged("Lcom/google/common/Outer.Inner;Lcom/google/common/Outer<TK;>.Inner;",SUPER,new String[]{SUPER});
  unchanged("Lcom/google/common/Outer$Inner<TK;>;",SUPER,null);unchanged("Lcom/google/common/Outer.Inner;",SUPER,null);unchanged(null,SUPER,null);
  for(String bad:new String[]{NAV+"x","<T::>"+NAV,"<T:Ljava/lang/Object;T:Ljava/lang/Object;>"+NAV,NAV+"TT;","Lcom/google/common/Outer<>.Inner;","Lcom//Outer<TK;>.Inner;","Lcom/google/common/Outer<TK;>.Inner<+>;","Lcom/google/common/Outer<"+"[".repeat(64)+"TT;>.Inner;"})refuse(()->project(fixture(bad,SUPER,new String[]{"java/util/NavigableMap"},false),ShadowCompatCore.ExpectedRole.COMPILER_20,FULL),"malformed complete signature");
  byte[] b=fixture(NAV,SUPER,new String[]{"java/util/NavigableMap"},false);check(Arrays.equals(project(b,ShadowCompatCore.ExpectedRole.KGP_20,FULL).bytes(),b),"KGP raw");check(project(b,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,FULL).removedClassSignatures()==1,"min explicit profile");
  refuse(()->project(fixture(NAV,SUPER,new String[]{"java/util/NavigableMap"},true),ShadowCompatCore.ExpectedRole.COMPILER_20,FULL),"duplicate");
  refuse(()->ExpectedClassSignatureValidation.project("com/google/common/Wrong.class",b,ShadowCompatCore.ExpectedRole.COMPILER_20,FULL),"header identity");
  if(assertions!=80)throw new AssertionError("EXACT_COMPLETE_HEADER_FIXTURE_INVENTORY:"+assertions);System.out.println("CASEOPS_EXPECTED_COMPLETE_HEADER_FIXTURES_PASSED assertions="+assertions);
 }
}
final class ExpectedCompleteHeaderBeforeFixRegression {public static void main(String[] args){if(args.length!=0)throw new AssertionError("NO_COMPLETE_HEADER_RED_ARGUMENTS");System.out.println("CASEOPS_EXPECTED_COMPLETE_HEADER_PREFIX_REGRESSION_ENTERED");ExpectedCompleteHeaderFixtures.regression(true);throw new AssertionError("PRE_FIX_COMPLETE_HEADER_REGRESSION_DID_NOT_FAIL");}}
