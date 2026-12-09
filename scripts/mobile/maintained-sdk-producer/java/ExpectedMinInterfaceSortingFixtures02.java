package ai.caseops.compat;
import java.util.*;
import org.objectweb.asm.*;

/** Inert two-producer order controls; never define or initialize program classes. */
public final class ExpectedMinInterfaceSortingFixtures {
 static final String NAME="com/google/common/PostInterfaceFixture",ENTRY=NAME+".class",VENDOR="com/google/common/base/Predicate",MAPPED="org/jetbrains/kotlin/"+VENDOR;
 static final String PREFIX="<T:Ljava/lang/Object;>Ljava/lang/Object;",SOURCE=PREFIX+"Ljava/io/Serializable;L"+VENDOR+"<TT;>;",BEFORE=PREFIX+"L"+MAPPED+"<TT;>;Ljava/io/Serializable;",AFTER=PREFIX+"Ljava/io/Serializable;L"+MAPPED+"<TT;>;";
 static int count;static final Set<String> names=new HashSet<>();
 static void test(String n,boolean b){if(!names.add(n)||!b)throw new AssertionError(n);count++;}
 static void refused(String n,Runnable r,String reason){boolean ok=false;try{r.run();}catch(IllegalArgumentException e){ok=reason.equals(e.getMessage());}test(n,ok);}
 static byte[] source(){ClassReader r=new ClassReader(ExpectedInterfaceSortingFixtures.fixture(NAME,SOURCE,new String[]{"java/io/Serializable",VENDOR}));ClassWriter w=new ClassWriter(r,0);r.accept(new ClassVisitor(Opcodes.ASM9,w){public void visitEnd(){super.visitField(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC|Opcodes.ACC_FINAL,"postAlias","Ljava/lang/String;",null,BEFORE).visitEnd();MethodVisitor m=super.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"postConstant","()Ljava/lang/String;",null,null);m.visitCode();m.visitLdcInsn(BEFORE);m.visitInsn(Opcodes.ARETURN);m.visitMaxs(1,0);m.visitEnd();super.visitEnd();}},0);return w.toByteArray();}
 static byte[] independent(byte[] b,String signature){ClassReader r=new ClassReader(b);ClassWriter w=new ClassWriter(r,0);r.accept(new ClassVisitor(Opcodes.ASM9,w){public void visit(int v,int a,String n,String s,String p,String[] i){super.visit(v,a,n,signature,p,new String[]{"java/io/Serializable",MAPPED});}},0);return w.toByteArray();}
 static ExpectedMinInterfaceSorting.Projection run(byte[] original,byte[] expected){return ExpectedMinInterfaceSorting.project(ENTRY,original,expected,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedMinInterfaceSorting.POLICY_SHA256);}
 public static void main(String[] args){if(args.length!=0)throw new AssertionError("NO_POST_INTERFACE_ARGUMENTS");byte[] original=source(),originalCopy=original.clone();var first=ExpectedInterfaceSorting.project(ENTRY,original,original,ShadowCompatCore.ExpectedRole.COMPILER_20,ExpectedInterfaceSorting.POLICY_SHA256);var intermediate=ShadowCompatCore.relocateClass(ENTRY,first.bytes(),ShadowCompatCore.ReferenceProfile.FULL_COMPILER);byte[] before=intermediate.bytes(),beforeCopy=before.clone();var fixed=run(original,before);byte[] after=fixed.bytes(),gold=independent(before,AFTER);var rb=new ExpectedMinInterfaceSorting.Raw(before,new ExpectedMinInterfaceSorting.Work()).parse();var ra=new ExpectedMinInterfaceSorting.Raw(after,new ExpectedMinInterfaceSorting.Work()).parse();
 test("both original supplier and intermediate bytes immutable",Arrays.equals(original,originalCopy)&&Arrays.equals(before,beforeCopy));
 test("first producer sorts old unrelocated interface names",first.reorderedInterfaces()==2&&first.changedClassSignatures()==1);
 test("first producer old header preserves namespace lexical order",new ExpectedInterfaceSorting.Raw(first.bytes(),new ExpectedInterfaceSorting.Work()).parse().names.equals(List.of(VENDOR,"java/io/Serializable")));
 test("relocated artifact first order crosses Java lexical order",rb.names.equals(List.of(MAPPED,"java/io/Serializable"))&&BEFORE.equals(rb.signature));
 test("second producer sorts exactly two interface positions",fixed.reorderedInterfaces()==2&&fixed.changedClassSignatures()==1);
 test("final mapped header uses Java before relocated vendor",ra.names.equals(List.of("java/io/Serializable",MAPPED)));
 test("formal superclass and generic chunks retained exactly",AFTER.equals(ra.signature));
 test("independent complete ASM metadata equality",ExpectedInterfaceSortingFixtures.view(after).equals(ExpectedInterfaceSortingFixtures.view(gold)));
 test("every prior CP entry remains byte exact",Arrays.equals(Arrays.copyOfRange(before,10,rb.cpEnd),Arrays.copyOfRange(after,10,rb.cpEnd)));
 test("one UTF constant added without modifying old class constants",ra.tags.length==rb.tags.length+1&&ra.tags[rb.tags.length]==1);
 test("shared signature string field stays unchanged",ExpectedInterfaceSortingFixtures.view(after).contains("FIELD:25:postAlias:Ljava/lang/String;:null:"+BEFORE));
 test("shared signature string instruction stays unchanged",ExpectedInterfaceSortingFixtures.view(after).contains("LDC:"+BEFORE));
 test("exact source file and debug data retained",ExpectedInterfaceSortingFixtures.view(after).contains("SOURCE:InterfaceFixture.java:KEEP_SOURCE_DEBUG"));
 test("already final artifact returns identical array",run(original,after).bytes()==after);
 for(var role:List.of(ShadowCompatCore.ExpectedRole.KGP_20,ShadowCompatCore.ExpectedRole.COMPILER_20))test(role+" second producer pass is disabled",ExpectedMinInterfaceSorting.project(ENTRY,original,before,role,ExpectedMinInterfaceSorting.POLICY_SHA256).bytes()==before);
 var wrapped=ShadowCompatCore.finalizeExpectedMinInterfaceSorting(ENTRY,original,intermediate,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedMinInterfaceSorting.POLICY_SHA256);
 test("narrow Core finalizer retains input output identities",wrapped.inputName().equals(ENTRY)&&wrapped.outputName().equals(intermediate.outputName())&&wrapped.mappedNames()==intermediate.mappedNames()&&Arrays.equals(wrapped.bytes(),after));
 var actual=ShadowCompatCore.relocateClass(intermediate.outputName(),gold,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);boolean red=false;try{ShadowCompatCore.verifyOldOrigin(actual.outputName(),actual.bytes(),intermediate);}catch(ShadowCompatCore.Refusal e){red=e.getMessage().equals("OLD_WHOLE_CLASS_ORIGIN_MISMATCH");}test("first producer alone has genuine final origin RED",red);
 test("two producer composition equals independent final publisher",ShadowCompatCore.verifyOldOrigin(actual.outputName(),actual.bytes(),wrapped).name().equals(actual.outputName()));
 refused("wrong post producer policy rejected",()->ExpectedMinInterfaceSorting.project(ENTRY,original,before,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,"wrong"),"INTERFACE_POLICY");
 refused("unrelocated stage input rejected",()->run(original,first.bytes()),"INTERFACE_QUALIFIED_EXPECTED_SCOPE");
 refused("wrong original entry rejected",()->ExpectedMinInterfaceSorting.project("com/google/common/Other.class",original,before,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedMinInterfaceSorting.POLICY_SHA256),"INTERFACE_QUALIFIED_EXPECTED_SCOPE");
 byte[] wrongSignature=independent(before,BEFORE);refused("header and signature parity stays strict",()->run(original,wrongSignature),"INTERFACE_SIGNATURE_HEADER_PARITY");
 byte[] duplicate=before.clone();ExpectedMinInterfaceSorting.put2(duplicate,rb.headerOffset+2,rb.indices[0]);refused("duplicate interface cannot be normalized away",()->run(original,duplicate),"INTERFACE_DUPLICATE_NAME");
 if(count!=24)throw new AssertionError("EXACT_POST_INTERFACE_FIXTURE_COUNT:"+count);System.out.println("CASEOPS_EXPECTED_MIN_INTERFACE_SORT_FIXTURES_PASSED assertions="+count);
 }
}
