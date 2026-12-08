/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.util.*;
import org.objectweb.asm.*;
import org.objectweb.asm.tree.*;
public final class CompilerSemanticDifferencesFixtures {
 static int count;static final String NAME="org/jetbrains/kotlin/com/google/common/FixtureDiagnostic",ENTRY=NAME+".class";
 static void check(boolean ok,String label){if(!ok)throw new AssertionError(label);count++;}
 static void refuses(Runnable body,String label,String reason){boolean bad=false;try{body.run();}catch(IllegalArgumentException expected){if(!reason.equals(expected.getMessage()))throw new AssertionError(label+" wrong guard "+expected.getMessage());bad=true;}check(bad,label);}
 static byte[] fixture(String signature,String text,String stack,int line,boolean padding,boolean unknown){ClassWriter w=new ClassWriter(0);if(padding)w.newUTF8("unreferenced-cp-padding");w.visit(Opcodes.V1_8,Opcodes.ACC_PUBLIC|Opcodes.ACC_SUPER,NAME,null,"java/lang/Object",null);w.visitSource("FixtureDiagnostic.java",null);MethodVisitor m=w.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"value","(Z)Ljava/lang/Object;",signature,null);if(unknown)m.visitAttribute(new Attribute("UnreviewedDiagnosticAttribute"){protected ByteVector write(ClassWriter writer,byte[] code,int len,int stack,int locals){return new ByteVector().putByte(0);}});AnnotationVisitor a=m.visitAnnotation("Lfixture/Mark;",false);a.visit("label",text);a.visitEnd();m.visitCode();Label start=new Label(),other=new Label(),join=new Label();m.visitLabel(start);m.visitLineNumber(line,start);m.visitVarInsn(Opcodes.ILOAD,0);m.visitJumpInsn(Opcodes.IFEQ,other);m.visitLdcInsn(text);m.visitJumpInsn(Opcodes.GOTO,join);m.visitLabel(other);m.visitFrame(Opcodes.F_SAME,0,null,0,null);m.visitInsn(Opcodes.ACONST_NULL);m.visitLabel(join);m.visitFrame(Opcodes.F_SAME1,0,null,1,new Object[]{stack});m.visitInsn(Opcodes.ARETURN);m.visitMaxs(1,1);m.visitEnd();w.visitEnd();return w.toByteArray();}
 static String report(byte[] a,byte[] b){return CompilerSemanticDifferences.report("projectCompiler",ENTRY,a,b);}
 public static void main(String[] args){check(args.length==0,"NO_DIAGNOSTIC_FIXTURE_ARGUMENTS");String sig="<T:Ljava/lang/Object;>(Z)TT;";byte[] base=fixture(sig,"fixture-value-one","java/lang/Object",42,false,false);String equal=report(base,base);check(equal.contains("\"modelsEqual\":true")&&equal.contains("\"differenceCount\":0"),"EXACT_COMPLETE_EQUAL_MODELS");
  String signature=report(base,fixture("<U:Ljava/lang/Object;>(Z)TU;","fixture-value-one","java/lang/Object",42,false,false));check(signature.contains("$.methods[0].signature")&&signature.contains("\"differenceCount\":1"),"METHOD_SIGNATURE_PATH_COMPLETE");
  String stack=report(base,fixture(sig,"fixture-value-one","java/lang/String",42,false,false));check(stack.contains("$.methods[0].frames[1].stack[0]")&&stack.contains("\"actualTypeMetadata\":\"java/lang/String\""),"STACK_TYPE_AND_ALLOWLISTED_METADATA");
  String line=report(base,fixture(sig,"fixture-value-one","java/lang/Object",43,false,false));check(line.contains("$.methods[0].lines[0].line")&&line.contains("\"differenceCount\":1"),"LINE_NUMBER_DIFF_PRESERVED");
  String strings=report(base,fixture(sig,"fixture-value-two","java/lang/Object",42,false,false));check(strings.contains("$.methods[0].invisibleAnnotations[0].values[0].value.value")&&strings.contains(".constant.value"),"ANNOTATION_AND_INSTRUCTION_CONSTANT_DIFFS");check(!strings.contains("fixture-value-one")&&!strings.contains("fixture-value-two")&&strings.contains("actualSha256"),"RAW_LITERAL_VALUES_NOT_LOGGED");
  check(report(base,fixture(sig,"fixture-value-one","java/lang/Object",42,true,false)).contains("\"modelsEqual\":true"),"UNUSED_CP_NUMBERING_NOT_A_SYMBOLIC_DIFFERENCE");
  refuses(()->report(base,fixture(sig,"fixture-value-one","java/lang/Object",42,false,true)),"UNKNOWN_ATTRIBUTE_FAILS_DIAGNOSTIC_EXPLICITLY","SEMANTIC_UNKNOWN_CUSTOM_ATTRIBUTE");
  refuses(()->CompilerSemanticDifferences.report("kgp",ENTRY,base,base),"DIAGNOSTIC_ROLE_FIXED","SEMANTIC_EXACT_COMPILER_ROLE_SCOPE");
  check(CompilerSemanticDifferences.report("gradleCompilerMin",ENTRY,base,base).contains("\"modelsEqual\":true"),"MIN_DIAGNOSTIC_ROLE_ADMITTED");
  CompilerSemanticDifferences.Work nodes=new CompilerSemanticDifferences.Work();nodes.nodes=65536;refuses(nodes::node,"MODEL_NODE_BOUND_FAILS_CLOSED","SEMANTIC_DIAGNOSTIC_NODE_BOUND");
  CompilerSemanticDifferences.Work budget=new CompilerSemanticDifferences.Work();budget.add(4000000);refuses(()->budget.add(1),"OWN_DIAGNOSTIC_WORK_BOUND","SEMANTIC_DIAGNOSTIC_WORK_BOUND");
  CompilerSemanticDifferences.Work hashes=new CompilerSemanticDifferences.Work();check(!CompilerSemanticDifferences.hash("1",hashes).equals(CompilerSemanticDifferences.hash(1,hashes)),"TYPED_SCALAR_HASHES");check(!CompilerSemanticDifferences.hash(CompilerSemanticDifferences.map("present",false,"value",null),hashes).equals(CompilerSemanticDifferences.hash(CompilerSemanticDifferences.map("present",true,"value",null),hashes)),"ABSENT_AND_NULL_HASH_DISTINCT");
  check(!CompilerSemanticDifferences.hash("\ud800",hashes).equals(CompilerSemanticDifferences.hash("\ufffd",hashes)),"UNPAIRED_UTF16_VALUE_HASH_PRESERVED");
  refuses(()->CompilerSemanticDifferences.map("duplicate",null,"duplicate",1),"DUPLICATE_MODEL_KEY_REFUSES","SEMANTIC_MAP_UNIQUE_KEY");
  refuses(()->CompilerSemanticDifferences.report("projectCompiler",ENTRY,base,base,1),"SHARED_LEDGER_ALLOWANCE_REFUSES_BEFORE_TRANSFER","SEMANTIC_OUTPUT_PREENCODE_BOUND");
  check(Arrays.equals(base,fixture(sig,"fixture-value-one","java/lang/Object",42,false,false)),"INPUT_BYTES_UNMODIFIED");
  if(count!=19)throw new AssertionError("EXACT_COMPILER_SEMANTIC_FIXTURE_COUNT_"+count);System.out.println("CASEOPS_COMPILER_SEMANTIC_DIAGNOSTIC_FIXTURES_PASSED assertions="+count);
 }
}
