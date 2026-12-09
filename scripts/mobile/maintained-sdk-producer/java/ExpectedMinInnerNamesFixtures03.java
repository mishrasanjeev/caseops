package ai.caseops.compat;
import java.util.*;
import org.objectweb.asm.*;

/** Synthetic metadata only, never loaded by the VM. */
public final class ExpectedMinInnerNamesFixtures {
 static int count;static final Set<String> names=new HashSet<>();static final String NAME="com/google/common/InnerNameFixture",ENTRY=NAME+".class";
 static void test(String n,boolean b){if(!names.add(n)||!b)throw new AssertionError(n);count++;}
 static void refused(String n,Runnable r,String reason){boolean yes=false;try{r.run();}catch(IllegalArgumentException e){yes=reason.equals(e.getMessage());}test(n,yes);}
 static byte[] fixture(boolean existing){ClassWriter w=new ClassWriter(0);w.visit(Opcodes.V1_8,Opcodes.ACC_PUBLIC,NAME,"Ljava/lang/Object;","java/lang/Object",null);w.visitSource("InnerNameFixture.java","RETAIN_SOURCE_DEBUG");w.visitField(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC|Opcodes.ACC_FINAL,"alias","Ljava/lang/String;",null,"Local").visitEnd();if(existing)for(String s:List.of("1Local","$Bar","99Dup"))w.visitField(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC|Opcodes.ACC_FINAL,"existing"+s.replace('$','_'),"Ljava/lang/String;",null,s).visitEnd();w.visitInnerClass(NAME+"$1Local",null,"Local",0);w.visitInnerClass(NAME+"$Other",NAME,"Other",Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC);w.visitInnerClass(NAME+"$1",null,null,0);w.visitInnerClass(NAME+"$$Bar",NAME,"Bar",Opcodes.ACC_STATIC);w.visitInnerClass("fixture/NoSeparator",null,"Legacy",0);w.visitInnerClass(NAME+"$99Dup",null,"Dup",0);w.visitInnerClass(NAME+"$99Dup",null,"Dup",0);MethodVisitor m=w.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"constant","()Ljava/lang/String;",null,null);m.visitCode();Label a=new Label();m.visitLabel(a);m.visitLineNumber(31,a);m.visitLdcInsn("Local");m.visitInsn(Opcodes.ARETURN);m.visitMaxs(1,0);m.visitEnd();w.visitEnd();return w.toByteArray();}
 static byte[] independent(byte[] b){ClassReader r=new ClassReader(b);ClassWriter w=new ClassWriter(r,0);r.accept(new ClassVisitor(Opcodes.ASM9,w){public void visitInnerClass(String n,String o,String i,int a){String v=i;if(n.equals("org/jetbrains/kotlin/"+NAME+"$1Local"))v="1Local";else if(n.equals("org/jetbrains/kotlin/"+NAME+"$$Bar"))v="$Bar";else if(n.equals("org/jetbrains/kotlin/"+NAME+"$99Dup"))v="99Dup";super.visitInnerClass(n,o,v,a);}},0);return w.toByteArray();}
 static List<String> rows(byte[] b){List<String> out=new ArrayList<>();new ClassReader(b).accept(new ClassVisitor(Opcodes.ASM9){public void visitInnerClass(String n,String o,String i,int a){out.add(n+":"+o+":"+i+":"+a);}},0);return out;}
 static ExpectedMinInnerNames.Projection run(byte[] source,byte[] b){return ExpectedMinInnerNames.project(ENTRY,source,b,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedMinInnerNames.POLICY_SHA256);}
 static int[] innerAttribute(byte[] b){var w=new ExpectedInterfaceSorting.Work();var r=new ExpectedInterfaceSorting.Raw(b,w);r.pool();r.word();r.word();r.word();int n=r.word();r.skip(2*n);r.members();r.members();for(int count=r.word(),i=0;i<count;i++){int at=r.p;String name=r.text(r.word());int len=r.length();if(name.equals("InnerClasses"))return new int[]{at,r.p,len};r.skip(len);}throw new AssertionError("INNER_REQUIRED");}
 public static void main(String[] args){if(args.length!=0)throw new AssertionError("NO_MIN_INNER_ARGUMENTS");byte[] source=fixture(false),sourceCopy=source.clone();var base=ShadowCompatCore.relocateClass(ENTRY,source,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);byte[] raw=base.bytes(),copy=raw.clone();var p=run(source,raw);byte[] out=p.bytes(),gold=independent(raw);var r=new ExpectedInterfaceSorting.Raw(raw,new ExpectedInterfaceSorting.Work()).parse();var a=new ExpectedInterfaceSorting.Raw(out,new ExpectedInterfaceSorting.Work()).parse();List<String> originalRows=rows(raw),afterRows=rows(out);
 test("input immutable",Arrays.equals(copy,raw)&&Arrays.equals(sourceCopy,source));
 test("exact changed names and unique CP strings",p.changedInnerNames()==3&&p.newUtfEntries()==3);
 test("complete row count preserved",afterRows.size()==originalRows.size()&&afterRows.size()==6);
 test("full independent publisher metadata equality",ExpectedInterfaceSortingFixtures.view(out).equals(ExpectedInterfaceSortingFixtures.view(gold)));
 test("local ordinal preserved in producer suffix",afterRows.contains("org/jetbrains/kotlin/"+NAME+"$1Local:null:1Local:0"));
 test("member unchanged",afterRows.contains("org/jetbrains/kotlin/"+NAME+"$Other:org/jetbrains/kotlin/"+NAME+":Other:9"));
 test("anonymous null unchanged",afterRows.contains("org/jetbrains/kotlin/"+NAME+"$1:null:null:0"));
 test("double dollar handled as producer",afterRows.contains("org/jetbrains/kotlin/"+NAME+"$$Bar:org/jetbrains/kotlin/"+NAME+":$Bar:8"));
 test("without separator old name retained",afterRows.contains("fixture/NoSeparator:null:Legacy:0"));
 test("all old CP bytes exact",Arrays.equals(Arrays.copyOfRange(raw,10,r.cpEnd),Arrays.copyOfRange(out,10,r.cpEnd)));
 test("only UTF constants appended",a.tags.length==r.tags.length+3&&a.tags[r.tags.length]==1&&a.tags[r.tags.length+1]==1&&a.tags[r.tags.length+2]==1);
 test("shared field Local remains unchanged",ExpectedInterfaceSortingFixtures.view(out).contains("FIELD:25:alias:Ljava/lang/String;:null:Local"));
 test("shared LDC Local remains unchanged",ExpectedInterfaceSortingFixtures.view(out).contains("LDC:Local"));
 test("source retained",ExpectedInterfaceSortingFixtures.view(out).contains("SOURCE:InnerNameFixture.java:RETAIN_SOURCE_DEBUG"));
 test("line and instructions retained",ExpectedInterfaceSortingFixtures.view(out).contains("LINE:31")&&ExpectedInterfaceSortingFixtures.view(out).contains("INSN:176"));
 byte[] existingSource=fixture(true),existing=ShadowCompatCore.relocateClass(ENTRY,existingSource,ShadowCompatCore.ReferenceProfile.FULL_COMPILER).bytes();var e=run(existingSource,existing);test("existing UTF reused with no growth",e.newUtfEntries()==0&&e.changedInnerNames()==3&&e.bytes().length==existing.length);
 test("idempotence exact same array",ExpectedMinInnerNames.project(ENTRY,source,out,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedMinInnerNames.POLICY_SHA256).bytes()==out);
 for(var role:List.of(ShadowCompatCore.ExpectedRole.KGP_20,ShadowCompatCore.ExpectedRole.COMPILER_20))test(role+" exact same array",ExpectedMinInnerNames.project(ENTRY,source,raw,role,ExpectedMinInnerNames.POLICY_SHA256).bytes()==raw);
 refused("wrong policy",()->ExpectedMinInnerNames.project(ENTRY,source,raw,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,"bad"),"MIN_INNER_NAME_POLICY");
 refused("null role",()->ExpectedMinInnerNames.project(ENTRY,source,raw,null,ExpectedMinInnerNames.POLICY_SHA256),"MIN_INNER_NAME_POLICY");
 refused("null source",()->ExpectedMinInnerNames.project(ENTRY,null,raw,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedMinInnerNames.POLICY_SHA256),"MIN_INNER_NAME_INPUT_BOUND");
 refused("oversized expected",()->ExpectedMinInnerNames.project(ENTRY,source,new byte[2097153],ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedMinInnerNames.POLICY_SHA256),"MIN_INNER_NAME_INPUT_BOUND");
 refused("wrong class entry",()->ExpectedMinInnerNames.project("com/google/common/Other.class",raw,raw,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedMinInnerNames.POLICY_SHA256),"MIN_INNER_NAME_EXPECTED_SCOPE");
 int[] attr=innerAttribute(raw);byte[] corrupt=raw.clone();ExpectedInterfaceSorting.put2(corrupt,attr[1],100);refused("wrong row extent",()->run(source,corrupt),"MIN_INNER_NAME_TABLE_EXTENT");
 byte[] badName=raw.clone();ExpectedInterfaceSorting.put2(badName,attr[1]+2+4,65535);refused("bad inner name CP",()->run(source,badName),"INTERFACE_UTF8_CP");
 test("whole stage original work budget respected",p.workUnits()>0&&p.workUnits()<=4000000);
 var oldRel=base;var actual=ShadowCompatCore.relocateClass(base.outputName(),gold,ShadowCompatCore.ReferenceProfile.FULL_COMPILER);boolean red=false;try{ShadowCompatCore.verifyOldOrigin(actual.outputName(),actual.bytes(),oldRel);}catch(ShadowCompatCore.Refusal failure){red=failure.getMessage().equals("OLD_WHOLE_CLASS_ORIGIN_MISMATCH");}test("prior projection genuine origin RED",red);var fixed=ShadowCompatCore.finalizeExpectedMinInnerNames(ENTRY,source,base,ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,ExpectedMinInnerNames.POLICY_SHA256);test("narrow finalizer preserves entry identity and exact fixed bytes",fixed.inputName().equals(ENTRY)&&fixed.outputName().equals(base.outputName())&&Arrays.equals(fixed.bytes(),out));test("independent full canonical origin equality",ShadowCompatCore.verifyOldOrigin(actual.outputName(),actual.bytes(),fixed).name().equals(actual.outputName()));
 if(count!=30)throw new AssertionError("EXACT_MIN_INNER_NAME_FIXTURE_COUNT:"+count);System.out.println("CASEOPS_EXPECTED_MIN_INNER_NAME_FIXTURES_PASSED assertions="+count);
 }
}
