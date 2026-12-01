package ai.caseops.compat;
import java.util.*;
import org.objectweb.asm.*;

/** Inert synthetic controls. ASM never defines the generated program classes. */
public final class ExpectedInterfaceSortingFixtures {
 static int count;static final Set<String> tests=new HashSet<>();
 static final String NAME="com/google/common/InterfaceFixture",ENTRY=NAME+".class";
 static final String PREFIX="<T:Ljava/lang/Object;>Ljava/lang/Object;",SIG=PREFIX+"Ljava/util/List<TT;>;Ljava/io/Serializable;",SORTED=PREFIX+"Ljava/io/Serializable;Ljava/util/List<TT;>;";
 static final String POLICY=ExpectedInterfaceSorting.POLICY_SHA256;
 static void test(String name,boolean ok){if(!tests.add(name)||!ok)throw new AssertionError(name);count++;}
 static void refused(String name,Runnable run,String reason){boolean yes=false;try{run.run();}catch(IllegalArgumentException e){yes=reason.equals(e.getMessage());}test(name,yes);}
 static byte[] fixture(String name,String signature,String[] interfaces){ClassWriter w=new ClassWriter(0);w.visit(Opcodes.V1_8,Opcodes.ACC_PUBLIC|Opcodes.ACC_ABSTRACT,name,signature,"java/lang/Object",interfaces);w.visitSource("InterfaceFixture.java","KEEP_SOURCE_DEBUG");w.visitInnerClass(name+"$Nested",name,"Nested",Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC);w.visitAnnotation("Lfixture/ClassAnnotation;",true).visit("value",SIG);w.visitField(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC|Opcodes.ACC_FINAL,"shared","Ljava/lang/String;",null,SIG).visitEnd();w.visitField(Opcodes.ACC_PUBLIC,"field","Ljava/util/List;","Ljava/util/List<TT;>;",null).visitEnd();MethodVisitor m=w.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"constant","(Ljava/lang/String;)Ljava/lang/String;",null,new String[]{"java/lang/Exception"});m.visitParameter("retained",0);m.visitAnnotation("Lfixture/MethodAnnotation;",true).visitEnd();m.visitCode();Label start=new Label(),end=new Label();m.visitLabel(start);m.visitLineNumber(71,start);m.visitLdcInsn(SIG);m.visitInsn(Opcodes.ARETURN);m.visitLabel(end);m.visitLocalVariable("retained","Ljava/lang/String;",null,start,end,0);m.visitMaxs(1,1);m.visitEnd();w.visitEnd();return w.toByteArray();}
 static byte[] fixture(){return fixture(NAME,SIG,new String[]{"java/util/List","java/io/Serializable"});}
 static ExpectedInterfaceSorting.Projection run(byte[] old,byte[] expected,ShadowCompatCore.ExpectedRole role){return ExpectedInterfaceSorting.project(ENTRY,old,expected,role,POLICY);}
 static ExpectedInterfaceSorting.Projection run(byte[] raw){return run(raw,raw,ShadowCompatCore.ExpectedRole.COMPILER_20);}
 static byte[] independent(byte[] b){ClassReader r=new ClassReader(b);ClassWriter w=new ClassWriter(r,0);r.accept(new ClassVisitor(Opcodes.ASM9,w){public void visit(int v,int a,String n,String s,String p,String[] i){super.visit(v,a,n,SORTED,p,new String[]{"java/io/Serializable","java/util/List"});}},0);return w.toByteArray();}
 static List<String> view(byte[] b){List<String> out=new ArrayList<>();new ClassReader(b).accept(new ClassVisitor(Opcodes.ASM9){public void visit(int v,int a,String n,String s,String p,String[] i){out.add("CLASS:"+v+":"+a+":"+n+":"+s+":"+p+":"+Arrays.toString(i));}public void visitSource(String s,String d){out.add("SOURCE:"+s+":"+d);}public void visitInnerClass(String n,String o,String i,int a){out.add("INNER:"+n+":"+o+":"+i+":"+a);}public FieldVisitor visitField(int a,String n,String d,String s,Object v){out.add("FIELD:"+a+":"+n+":"+d+":"+s+":"+v);return null;}public AnnotationVisitor visitAnnotation(String d,boolean v){out.add("ANN:"+d+":"+v);return new AnnotationVisitor(Opcodes.ASM9){public void visit(String n,Object val){out.add("ANNVALUE:"+n+":"+val);}};}public MethodVisitor visitMethod(int a,String n,String d,String s,String[] e){out.add("METHOD:"+a+":"+n+":"+d+":"+s+":"+Arrays.toString(e));return new MethodVisitor(Opcodes.ASM9){public void visitParameter(String n,int a){out.add("PARAM:"+n+":"+a);}public AnnotationVisitor visitAnnotation(String d,boolean v){out.add("MANN:"+d+":"+v);return null;}public void visitLdcInsn(Object v){out.add("LDC:"+v);}public void visitInsn(int op){out.add("INSN:"+op);}public void visitLineNumber(int n,Label l){out.add("LINE:"+n);}public void visitLocalVariable(String n,String d,String s,Label a,Label z,int slot){out.add("LOCAL:"+n+":"+d+":"+s+":"+slot);}public void visitMaxs(int s,int l){out.add("MAX:"+s+":"+l);}};}},0);return out;}
 public static void main(String[] args){if(args.length!=0)throw new AssertionError("NO_INTERFACE_ARGUMENTS");byte[] raw=fixture(),copy=raw.clone();var projected=run(raw);byte[] out=projected.bytes(),gold=independent(raw);var before=new ExpectedInterfaceSorting.Raw(raw,new ExpectedInterfaceSorting.Work()).parse();var after=new ExpectedInterfaceSorting.Raw(out,new ExpectedInterfaceSorting.Work()).parse();
 test("input immutable",Arrays.equals(copy,raw));
 test("two interface positions reordered",projected.reorderedInterfaces()==2&&projected.changedClassSignatures()==1);
 test("header Java content order",after.names.equals(List.of("java/io/Serializable","java/util/List")));
 test("formal superclass and intact interface chunks",SORTED.equals(after.signature));
 test("one independent UTF8 appended",after.tags.length==before.tags.length+1&&after.cpEnd>before.cpEnd);
 test("every old CP entry unchanged",Arrays.equals(Arrays.copyOfRange(raw,10,before.cpEnd),Arrays.copyOfRange(out,10,before.cpEnd)));
 test("independent ASM publisher whole view",view(out).equals(view(gold)));
 test("shared constant field untouched",view(out).contains("FIELD:25:shared:Ljava/lang/String;:null:"+SIG));
 test("shared LDC string untouched",view(out).contains("LDC:"+SIG));
 test("shared annotation string untouched",view(out).contains("ANNVALUE:value:"+SIG));
 test("source metadata untouched",view(out).contains("SOURCE:InterfaceFixture.java:KEEP_SOURCE_DEBUG"));
 test("inner metadata untouched",view(out).stream().anyMatch(x->x.startsWith("INNER:")));
 test("local debug untouched",view(out).contains("LOCAL:retained:Ljava/lang/String;:null:0"));
 test("instruction stream untouched",view(out).contains("INSN:176")&&view(out).contains("LINE:71"));
 test("method descriptor and throws untouched",view(out).contains("METHOD:9:constant:(Ljava/lang/String;)Ljava/lang/String;:null:[java/lang/Exception]"));
 test("min producer same projection",Arrays.equals(run(raw,raw,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21).bytes(),out));
 test("KGP exact array identity",run(raw,raw,ShadowCompatCore.ExpectedRole.KGP_20).bytes()==raw);
 test("idempotent exact array identity",run(raw,out,ShadowCompatCore.ExpectedRole.COMPILER_20).bytes()==out);
 byte[] noSig=fixture(NAME,null,new String[]{"java/util/List","java/io/Serializable"});var ns=run(noSig);test("no signature sorts header only",ns.reorderedInterfaces()==2&&ns.changedClassSignatures()==0&&ns.bytes().length==noSig.length);
 byte[] sorted=fixture(NAME,SORTED,new String[]{"java/io/Serializable","java/util/List"});test("already sorted returns same array",run(sorted).bytes()==sorted);
 byte[] single=fixture(NAME,"Ljava/lang/Object;Ljava/io/Serializable;",new String[]{"java/io/Serializable"});test("single unchanged",run(single).bytes()==single);
 byte[] none=fixture(NAME,"Ljava/lang/Object;",null);test("zero unchanged",run(none).bytes()==none);
 refused("bad policy",()->ExpectedInterfaceSorting.project(ENTRY,raw,raw,ShadowCompatCore.ExpectedRole.COMPILER_20,"bad"),"INTERFACE_POLICY");
 refused("null role",()->run(raw,raw,null),"INTERFACE_POLICY");
 refused("wrong entry",()->ExpectedInterfaceSorting.project("com/google/common/Other.class",raw,raw,ShadowCompatCore.ExpectedRole.COMPILER_20,POLICY),"INTERFACE_QUALIFIED_EXPECTED_SCOPE");
 byte[] foreign=fixture("fixture/Other",SIG,new String[]{"java/util/List","java/io/Serializable"});refused("different class",()->run(raw,foreign,ShadowCompatCore.ExpectedRole.COMPILER_20),"INTERFACE_QUALIFIED_EXPECTED_SCOPE");
 refused("null old",()->run(null,raw,ShadowCompatCore.ExpectedRole.COMPILER_20),"INTERFACE_INPUT_BOUND");
 refused("empty expected",()->run(raw,new byte[0],ShadowCompatCore.ExpectedRole.COMPILER_20),"INTERFACE_INPUT_BOUND");
 refused("oversized expected",()->run(raw,new byte[2097153],ShadowCompatCore.ExpectedRole.COMPILER_20),"INTERFACE_INPUT_BOUND");
 byte[] duplicate=raw.clone();ExpectedInterfaceSorting.put2(duplicate,before.headerOffset+2,before.indices[0]);refused("duplicate header refuses",()->run(raw,duplicate,ShadowCompatCore.ExpectedRole.COMPILER_20),"INTERFACE_DUPLICATE_NAME");
 byte[] wrongOrder=fixture(NAME,SORTED,new String[]{"java/util/List","java/io/Serializable"});refused("signature wrong header order refuses",()->run(wrongOrder),"INTERFACE_SIGNATURE_HEADER_PARITY");
 byte[] wrongParent=fixture(NAME,"Ljava/lang/Number;Ljava/util/List<TT;>;Ljava/io/Serializable;",new String[]{"java/util/List","java/io/Serializable"});refused("signature wrong parent refuses",()->run(wrongParent),"INTERFACE_SIGNATURE_HEADER_PARITY");
 byte[] missing=fixture(NAME,PREFIX+"Ljava/util/List<TT;>;",new String[]{"java/util/List","java/io/Serializable"});refused("signature absent interface refuses",()->run(missing),"INTERFACE_SIGNATURE_HEADER_PARITY");
 byte[] extra=fixture(NAME,SIG+"Ljava/lang/Runnable;",new String[]{"java/util/List","java/io/Serializable"});refused("signature orphan refuses",()->run(extra),"INTERFACE_SIGNATURE_HEADER_PARITY");
 ExpectedInterfaceSorting.Work work=new ExpectedInterfaceSorting.Work();work.add(4000000);test("exact original work bound",work.used==4000000);refused("one extra work unit",()->work.add(1),"INTERFACE_WORK_BOUND");
 var oldRel=ShadowCompatCore.relocateClass(ENTRY,raw,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);var publisher=ShadowCompatCore.relocateClass(ENTRY,gold,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);boolean red=false;try{ShadowCompatCore.verifyOldOrigin(publisher.outputName(),publisher.bytes(),oldRel);}catch(ShadowCompatCore.Refusal e){red=e.getMessage().equals("OLD_WHOLE_CLASS_ORIGIN_MISMATCH");}test("unchanged old projection genuine RED",red);var fixed=ShadowCompatCore.relocateClass(ENTRY,out,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);test("independent publisher whole canonical equality",ShadowCompatCore.verifyOldOrigin(publisher.outputName(),publisher.bytes(),fixed).name().equals(publisher.outputName()));
 if(count!=38)throw new AssertionError("EXACT_INTERFACE_FIXTURE_COUNT:"+count);System.out.println("CASEOPS_EXPECTED_INTERFACE_SORT_FIXTURES_PASSED assertions="+count);
 }
}
