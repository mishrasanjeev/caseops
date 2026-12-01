package ai.caseops.compat;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.objectweb.asm.ClassReader;

/** Independent publisher input is already shaded. Only the named Gradle MIN stages run. */
public final class ExpectedQualifiedMin21 {
 private ExpectedQualifiedMin21() {}
 public static final String POLICY_SHA256="ecadc506083716f08cceaa92cf3a5126c0f1bc45fac68f8e1c8d65fb9df522ec";
 private static void need(boolean b,String s){if(!b)throw new IllegalArgumentException(s);}
 public static byte[] project(String entry,byte[] independentlyQualifiedAlreadyShaded,String authority){
  need(POLICY_SHA256.equals(authority),"QUALIFIED_MIN21_POLICY_REQUIRED");
  need(independentlyQualifiedAlreadyShaded!=null&&independentlyQualifiedAlreadyShaded.length>0&&independentlyQualifiedAlreadyShaded.length<=2097152,"QUALIFIED_MIN21_CLASS_BOUND");
  ShadowCompatCore.validateEntryName(entry);
  String original=new ClassReader(independentlyQualifiedAlreadyShaded).getClassName();
  need(entry.equals(original+".class")&&(original.startsWith("org/jetbrains/kotlin/com/google/common/")||original.startsWith("org/jetbrains/kotlin/com/google/thirdparty/")),"QUALIFIED_MIN21_ALREADY_SHADED_IDENTITY");
  var role=ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21;
  byte[] bytes=QualifiedMin21LocalTables.project(entry,independentlyQualifiedAlreadyShaded,independentlyQualifiedAlreadyShaded,role,authority).bytes();
  bytes=QualifiedMin21InterfaceOrder.project(entry,independentlyQualifiedAlreadyShaded,bytes,role,authority).bytes();
  bytes=QualifiedMin21InnerNames.project(entry,independentlyQualifiedAlreadyShaded,bytes,role,authority).bytes();
  need(bytes.length>0&&bytes.length<=2097152&&new ClassReader(bytes).getClassName().equals(original),"QUALIFIED_MIN21_NO_NEW_RELOCATION");
  return bytes;
 }
}


/** Producer-specific EXPECTED projection. Never removes metadata from publisher bytes. */
final class QualifiedMin21LocalTables {
 private QualifiedMin21LocalTables() {}
 public static final String PROFILE_SHA256="ecadc506083716f08cceaa92cf3a5126c0f1bc45fac68f8e1c8d65fb9df522ec";
 private static final int MAX_CLASS=2097152,MAX_WORK=4000000;
 public record Projection(byte[] bytes,int removedAttributes,int removedRows,int changedCodeAttributes,int workUnits) {}
 static void require(boolean ok,String code){if(!ok)throw new IllegalArgumentException(code);}
 static final class Work {int used;void add(int n){require(n>=0&&n<=MAX_WORK-used,"MIN_DEBUG_STAGE_WORK_BOUND");used+=n;}}
 static final class Cursor {
  final byte[] b;final Work w;int p;final int end;
  Cursor(byte[] b,int start,int end,Work w){require(start>=0&&start<=end&&end<=b.length,"MIN_DEBUG_CURSOR_EXTENT");this.b=b;this.p=start;this.end=end;this.w=w;}
  void extent(int n){require(n>=0&&n<=end-p,"MIN_DEBUG_TRUNCATED");}
  int u2(){extent(2);w.add(2);int n=((b[p]&255)<<8)|(b[p+1]&255);p+=2;return n;}
  int u4(){extent(4);w.add(4);long n=((long)(b[p]&255)<<24)|((long)(b[p+1]&255)<<16)|((b[p+2]&255)<<8)|(b[p+3]&255);p+=4;require(n<=MAX_CLASS,"MIN_DEBUG_U4_BOUND");return(int)n;}
  int u1(){extent(1);w.add(1);return b[p++]&255;}
  void skip(int n){extent(n);w.add(n);p+=n;}
  void finish(){require(p==end,"MIN_DEBUG_UNREAD_BYTES");}
 }
 record Span(int start,int end) {}
 record Edit(int lengthOffset,int oldLength,int countOffset,int oldCount,List<Span> removals) {}
 static final class Parser {
  final byte[] b;final Work w;final Cursor c;final byte[][] utf;final int[] tags;final List<Edit> edits=new ArrayList<>();int attrs,rows;
  Parser(byte[] b,Work w){this.b=b;this.w=w;c=new Cursor(b,0,b.length,w);require(c.u2()==0xcafe&&c.u2()==0xbabe,"MIN_DEBUG_CLASS_MAGIC");c.u2();c.u2();int count=c.u2();require(count>0,"MIN_DEBUG_CP_COUNT");utf=new byte[count][];tags=new int[count];
   for(int i=1;i<count;i++){int tag=c.u1();tags[i]=tag;switch(tag){
    case 1->{int n=c.u2();c.extent(n);utf[i]=Arrays.copyOfRange(b,c.p,c.p+n);c.skip(n);}
    case 3,4->c.skip(4);case 5,6->{require(i+1<count,"MIN_DEBUG_WIDE_CP_SLOT");c.skip(8);i++;}
    case 7,8,16,19,20->c.skip(2);case 9,10,11,12,17,18->c.skip(4);case 15->c.skip(3);
    default->throw new IllegalArgumentException("MIN_DEBUG_CP_TAG");
   }}
  }
  boolean named(int index,String value){require(index>0&&index<utf.length&&tags[index]==1,"MIN_DEBUG_ATTRIBUTE_NAME_CP");return Arrays.equals(utf[index],value.getBytes(StandardCharsets.US_ASCII));}
  void utfIndex(int index){require(index>0&&index<utf.length&&tags[index]==1,"MIN_DEBUG_UTF8_CP");}
  void body(){c.skip(6);int interfaces=c.u2();c.skip(2*interfaces);members(false);members(true);attributes(c,false);c.finish();}
  void members(boolean method){for(int n=c.u2(),i=0;i<n;i++){c.u2();utfIndex(c.u2());utfIndex(c.u2());attributes(c,method);}}
  void attributes(Cursor in,boolean method){int count=in.u2();boolean seenCode=false;for(int i=0;i<count;i++){int name=in.u2(),lengthOffset=in.p,length=in.u4(),start=in.p;in.extent(length);if(named(name,"Code")){require(method&&!seenCode,"MIN_DEBUG_CODE_CONTEXT_COUNT");seenCode=true;code(new Cursor(b,start,start+length,w),lengthOffset,length);}in.skip(length);}}
  void code(Cursor code,int lengthOffset,int length){code.u2();int maxLocals=code.u2(),codeLength=code.u4();require(codeLength>0&&codeLength<65536,"MIN_DEBUG_CODE_LENGTH");code.skip(codeLength);int exceptions=code.u2();code.skip(8*exceptions);int countOffset=code.p,count=code.u2();List<Span> remove=new ArrayList<>();
   for(int i=0;i<count;i++){int start=code.p,name=code.u2(),size=code.u4(),body=code.p;code.extent(size);boolean lvt=named(name,"LocalVariableTable"),lvtt=named(name,"LocalVariableTypeTable");if(lvt||lvtt){Cursor table=new Cursor(b,body,body+size,w);int n=table.u2();require(size==2+10*n,"MIN_DEBUG_LOCAL_TABLE_EXTENT");for(int j=0;j<n;j++){int pc=table.u2(),extent=table.u2();require(pc<codeLength&&extent<=codeLength-pc,"MIN_DEBUG_LOCAL_RANGE");utfIndex(table.u2());utfIndex(table.u2());require(table.u2()<maxLocals,"MIN_DEBUG_LOCAL_SLOT");}table.finish();remove.add(new Span(start,body+size));attrs++;rows+=n;}code.skip(size);}
   code.finish();if(!remove.isEmpty())edits.add(new Edit(lengthOffset,length,countOffset,count,List.copyOf(remove)));
  }
 }
 static void put2(byte[] b,int at,int n){require(n>=0&&n<=65535&&at>=0&&at+2<=b.length,"MIN_DEBUG_PATCH_U2");b[at]=(byte)(n>>>8);b[at+1]=(byte)n;}
 static void put4(byte[] b,int at,int n){require(n>=0&&at>=0&&at+4<=b.length,"MIN_DEBUG_PATCH_U4");b[at]=(byte)(n>>>24);b[at+1]=(byte)(n>>>16);b[at+2]=(byte)(n>>>8);b[at+3]=(byte)n;}
 public static Projection project(String entry,byte[] originalOldSource,byte[] expectedAfterReviewedStages,ShadowCompatCore.ExpectedRole role,String authority){
  require(PROFILE_SHA256.equals(authority)&&role==ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21,"MIN_DEBUG_POLICY_REQUIRED");require(originalOldSource!=null&&expectedAfterReviewedStages!=null&&originalOldSource.length>0&&expectedAfterReviewedStages.length>0&&originalOldSource.length<=MAX_CLASS&&expectedAfterReviewedStages.length<=MAX_CLASS,"MIN_DEBUG_CLASS_BOUND");ShadowCompatCore.validateEntryName(entry);Work work=new Work();work.add(originalOldSource.length);work.add(expectedAfterReviewedStages.length);String originalName=new ClassReader(originalOldSource).getClassName(),expectedName=new ClassReader(expectedAfterReviewedStages).getClassName();require(originalName.equals(expectedName)&&entry.equals(originalName+".class")&&(originalName.startsWith("org/jetbrains/kotlin/com/google/common/")||originalName.startsWith("org/jetbrains/kotlin/com/google/thirdparty/")),"MIN_DEBUG_QUALIFIED_EXPECTED_SOURCE_SCOPE");
  if(role!=ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21)return new Projection(expectedAfterReviewedStages,0,0,0,work.used);
  Parser parsed=new Parser(expectedAfterReviewedStages,work);parsed.body();if(parsed.attrs==0)return new Projection(expectedAfterReviewedStages,0,0,0,work.used);
  byte[] patched=expectedAfterReviewedStages.clone();work.add(patched.length);List<Span> removals=new ArrayList<>();for(Edit edit:parsed.edits){int deleted=0;for(Span span:edit.removals){deleted=Math.addExact(deleted,span.end-span.start);removals.add(span);}require(deleted<=edit.oldLength&&edit.removals.size()<=edit.oldCount,"MIN_DEBUG_OWNING_EXTENT");put4(patched,edit.lengthOffset,edit.oldLength-deleted);put2(patched,edit.countOffset,edit.oldCount-edit.removals.size());}
  removals.sort(Comparator.comparingInt(Span::start));ByteArrayOutputStream out=new ByteArrayOutputStream(expectedAfterReviewedStages.length);int at=0;for(Span span:removals){require(span.start>=at&&span.end>=span.start&&span.end<=patched.length,"MIN_DEBUG_NONOVERLAPPING_REMOVALS");int n=span.start-at;work.add(n);out.write(patched,at,n);at=span.end;}work.add(patched.length-at);out.write(patched,at,patched.length-at);byte[] result=out.toByteArray();require(result.length>0&&result.length<expectedAfterReviewedStages.length,"MIN_DEBUG_EXACT_SIZE_REDUCTION");Parser after=new Parser(result,work);after.body();require(after.attrs==0,"MIN_DEBUG_ALL_AND_ONLY_LOCAL_TABLES_REMOVED");return new Projection(result,parsed.attrs,parsed.rows,parsed.edits.size(),work.used);
 }
}


/** Expected-only projection of the two pinned ProGuard interface-sort producers. */
final class QualifiedMin21InterfaceOrder {
 private QualifiedMin21InterfaceOrder() {}
 public static final String POLICY_SHA256="ecadc506083716f08cceaa92cf3a5126c0f1bc45fac68f8e1c8d65fb9df522ec";
 static final int MAX_CLASS=2097152,MAX_WORK=4000000;
 static void need(boolean b,String s){if(!b)throw new IllegalArgumentException(s);}
 static final class Work {int used;void add(int n){need(n>=0&&n<=MAX_WORK-used,"INTERFACE_WORK_BOUND");used+=n;}}
 public record Projection(byte[] bytes,int reorderedInterfaces,int changedClassSignatures,int workUnits) {}
 static final class Raw {
  final byte[] b;final Work w;int p=8,cpEnd,headerOffset,signatureOffset=-1;int[] tags,refs,indices;String[] utf;String name,parent,signature;List<String> names;
  Raw(byte[] b,Work w){this.b=b;this.w=w;need(b!=null&&b.length>=10&&b.length<=MAX_CLASS,"INTERFACE_CLASS_BOUND");need(u2(0)==0xcafe&&u2(2)==0xbabe,"INTERFACE_MAGIC");}
  void extent(int at,int n){need(at>=0&&n>=0&&at<=b.length-n,"INTERFACE_EXTENT");}
  int u2(int at){extent(at,2);return(b[at]&255)<<8|(b[at+1]&255);}
  int word(){int v=u2(p);p+=2;w.add(2);return v;}
  int length(){extent(p,4);long v=((long)(b[p]&255)<<24)|((long)(b[p+1]&255)<<16)|((b[p+2]&255)<<8)|(b[p+3]&255);p+=4;w.add(4);need(v<=MAX_CLASS,"INTERFACE_ATTRIBUTE_BOUND");return(int)v;}
  void skip(int n){extent(p,n);p+=n;w.add(n);}
  String text(int i){need(i>0&&i<tags.length&&tags[i]==1,"INTERFACE_UTF8_CP");return utf[i];}
  String clazz(int i){need(i>0&&i<tags.length&&tags[i]==7,"INTERFACE_CLASS_CP");return text(refs[i]);}
  void pool(){int count=word();need(count>0,"INTERFACE_CP_COUNT");tags=new int[count];refs=new int[count];utf=new String[count];for(int i=1;i<count;i++){extent(p,1);int tag=b[p++]&255;w.add(1);tags[i]=tag;switch(tag){
   case 1->{int n=u2(p);extent(p,2+n);try{utf[i]=new DataInputStream(new ByteArrayInputStream(b,p,2+n)).readUTF();}catch(IOException e){throw new IllegalArgumentException("INTERFACE_MUTF8");}skip(2+n);}
   case 3,4,9,10,11,12,17,18->skip(4);
   case 5,6->{need(i+1<count,"INTERFACE_WIDE_CP");skip(8);i++;}
   case 7,8,16,19,20->{refs[i]=u2(p);skip(2);}
   case 15->skip(3);default->throw new IllegalArgumentException("INTERFACE_CP_TAG");
  }}cpEnd=p;}
  void attributes(boolean owner){for(int n=word(),i=0;i<n;i++){String attr=text(word());int len=length();extent(p,len);if(owner&&attr.equals("Signature")){need(signatureOffset<0&&len==2,"INTERFACE_SIGNATURE_ATTRIBUTE");signatureOffset=p;signature=text(u2(p));}skip(len);}}
  void members(){for(int n=word(),i=0;i<n;i++){word();text(word());text(word());attributes(false);}}
  Raw parse(){pool();word();name=clazz(word());int superIndex=word();parent=superIndex==0?null:clazz(superIndex);int n=word();headerOffset=p;indices=new int[n];List<String> ns=new ArrayList<>();Set<String> seen=new HashSet<>();for(int i=0;i<n;i++){indices[i]=word();String s=clazz(indices[i]);w.add(s.length()+1);need(seen.add(s),"INTERFACE_DUPLICATE_NAME");ns.add(s);}names=List.copyOf(ns);members();members();attributes(true);need(p==b.length,"INTERFACE_CLASS_EOF");return this;}
 }
 /** Complete grammar; raw chunks are retained byte for byte, never reconstructed. */
 static final class Signature {
  final String s;final Work w;int p;String prefix,parent;final List<String> chunks=new ArrayList<>(),erasures=new ArrayList<>();
  Signature(String s,Work w){need(s!=null&&!s.isEmpty()&&s.length()<=65535,"INTERFACE_SIGNATURE_BOUND");this.s=s;this.w=w;}
  boolean at(char c){return p<s.length()&&s.charAt(p)==c;}
  void take(char c){need(at(c),"INTERFACE_SIGNATURE_GRAMMAR");p++;w.add(1);}
  String id(){int start=p;while(p<s.length()&&".;[/<>:".indexOf(s.charAt(p))<0){char c=s.charAt(p++);need(c>32&&c!=127,"INTERFACE_SIGNATURE_IDENTIFIER");w.add(1);}need(p>start,"INTERFACE_SIGNATURE_IDENTIFIER");return s.substring(start,p);}
  void args(int depth){if(!at('<'))return;take('<');int n=0;while(!at('>')){need(p<s.length(),"INTERFACE_SIGNATURE_ARGUMENT_EOF");n++;if(at('*'))take('*');else{if(at('+')||at('-')){p++;w.add(1);}reference(depth+1);}}need(n>0,"INTERFACE_SIGNATURE_ARGUMENT_EMPTY");take('>');}
  void reference(int depth){need(depth<64&&p<s.length(),"INTERFACE_SIGNATURE_DEPTH");w.add(1);if(at('T')){take('T');id();take(';');}else if(at('[')){take('[');if(p<s.length()&&"BCDFIJSZ".indexOf(s.charAt(p))>=0){p++;w.add(1);}else reference(depth+1);}else classType(depth+1);}
  String classType(int depth){need(depth<64,"INTERFACE_SIGNATURE_DEPTH");take('L');StringBuilder name=new StringBuilder(id());while(at('/')){take('/');name.append('/').append(id());}args(depth);while(at('.')){take('.');name.append('$').append(id());args(depth);}take(';');return name.toString();}
  boolean boundBegins(){if(at('['))return true;if(!at('L')&&!at('T'))return false;for(int i=p;i<s.length();i++){w.add(1);char c=s.charAt(i);if(c==':')return false;if(".;[/<>".indexOf(c)>=0)return true;}return true;}
  Signature parse(){if(at('<')){take('<');Set<String> names=new HashSet<>();while(!at('>')){need(p<s.length(),"INTERFACE_SIGNATURE_FORMAL_EOF");String name=id();w.add(name.length()+1);need(names.add(name),"INTERFACE_SIGNATURE_DUPLICATE_FORMAL");take(':');if(boundBegins())reference(1);while(at(':')){take(':');reference(1);}}need(!names.isEmpty(),"INTERFACE_SIGNATURE_FORMAL_EMPTY");take('>');}parent=classType(1);prefix=s.substring(0,p);while(p<s.length()){int start=p;erasures.add(classType(1));chunks.add(s.substring(start,p));w.add(p-start+1);}need(p==s.length(),"INTERFACE_SIGNATURE_EOF");return this;}
  String permuted(Raw r,Integer[] order){need(Objects.equals(parent,r.parent)&&erasures.equals(r.names),"INTERFACE_SIGNATURE_HEADER_PARITY");StringBuilder out=new StringBuilder(prefix);for(int i:order){String chunk=chunks.get(i);w.add(chunk.length());out.append(chunk);}return out.toString();}
 }
 static void put2(byte[] b,int at,int n){need(n>=0&&n<=65535&&at>=0&&at<=b.length-2,"INTERFACE_U2_PATCH");b[at]=(byte)(n>>>8);b[at+1]=(byte)n;}
 static byte[] utfEntry(String s){try{ByteArrayOutputStream out=new ByteArrayOutputStream();DataOutputStream d=new DataOutputStream(out);d.writeByte(1);d.writeUTF(s);return out.toByteArray();}catch(IOException e){throw new IllegalArgumentException("INTERFACE_UTF8_OUTPUT_BOUND");}}
 public static Projection project(String entry,byte[] originalOldSource,byte[] expected,ShadowCompatCore.ExpectedRole role,String authority){
  need(role==ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21&&POLICY_SHA256.equals(authority),"INTERFACE_POLICY");need(originalOldSource!=null&&expected!=null&&originalOldSource.length>0&&originalOldSource.length<=MAX_CLASS&&expected.length>0&&expected.length<=MAX_CLASS,"INTERFACE_INPUT_BOUND");ShadowCompatCore.validateEntryName(entry);Work w=new Work();w.add(originalOldSource.length);w.add(expected.length);String originalName=new ClassReader(originalOldSource).getClassName();need(entry.equals(originalName+".class")&&(originalName.startsWith("org/jetbrains/kotlin/com/google/common/")||originalName.startsWith("org/jetbrains/kotlin/com/google/thirdparty/"))&&originalName.equals(new ClassReader(expected).getClassName()),"INTERFACE_QUALIFIED_EXPECTED_SCOPE");
  if(role!=ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21)return new Projection(expected,0,0,w.used);
  Raw raw=new Raw(expected,w).parse();Integer[] order=new Integer[raw.names.size()];for(int i=0;i<order.length;i++)order[i]=i;Arrays.sort(order,(a,b)->{w.add(raw.names.get(a).length()+raw.names.get(b).length()+1);return raw.names.get(a).compareTo(raw.names.get(b));});
  String sig=raw.signature==null?null:new Signature(raw.signature,w).parse().permuted(raw,order);int changed=0;for(int i=0;i<order.length;i++)if(order[i]!=i)changed++;if(changed==0)return new Projection(expected,0,0,w.used);
  byte[] suffix=expected.clone();w.add(suffix.length);for(int i=0;i<order.length;i++)put2(suffix,raw.headerOffset+2*i,raw.indices[order[i]]);boolean sigChanged=!Objects.equals(sig,raw.signature);byte[] extra=sigChanged?utfEntry(sig):new byte[0];need(!sigChanged||raw.tags.length<65535,"INTERFACE_CP_APPEND_CAPACITY");need(expected.length<=MAX_CLASS-extra.length,"INTERFACE_OUTPUT_BOUND");if(sigChanged)put2(suffix,raw.signatureOffset,raw.tags.length);
  byte[] result;if(sigChanged){result=new byte[expected.length+extra.length];System.arraycopy(suffix,0,result,0,raw.cpEnd);System.arraycopy(extra,0,result,raw.cpEnd,extra.length);System.arraycopy(suffix,raw.cpEnd,result,raw.cpEnd+extra.length,suffix.length-raw.cpEnd);put2(result,8,raw.tags.length+1);}else result=suffix;w.add(result.length);
  Raw after=new Raw(result,w).parse();List<String> wanted=new ArrayList<>();for(int i:order)wanted.add(raw.names.get(i));need(after.names.equals(wanted)&&after.name.equals(raw.name)&&Objects.equals(after.parent,raw.parent)&&Objects.equals(after.signature,sig),"INTERFACE_POSTCONDITION");
  // Verify the entire output against precisely the appended CP entry and two declared patches.
  for(int i=0;i<result.length;i++){w.add(1);if(sigChanged&&i>=raw.cpEnd&&i<raw.cpEnd+extra.length){need(result[i]==extra[i-raw.cpEnd],"INTERFACE_UNRELATED_BYTE_CHANGE");continue;}int old=i-(sigChanged&&i>=raw.cpEnd+extra.length?extra.length:0);if(sigChanged&&(old==8||old==9))continue;if(old>=raw.headerOffset&&old<raw.headerOffset+2*order.length)continue;if(sigChanged&&(old==raw.signatureOffset||old==raw.signatureOffset+1))continue;need(result[i]==expected[old],"INTERFACE_UNRELATED_BYTE_CHANGE");}
  return new Projection(result,changed,sigChanged?1:0,w.used);
 }
}


/** EXPECTED-only ProGuardCORE9.4.0 ClassReferenceFixer inner-name projection. */
final class QualifiedMin21InnerNames {
 private QualifiedMin21InnerNames() {}
 public static final String POLICY_SHA256="ecadc506083716f08cceaa92cf3a5126c0f1bc45fac68f8e1c8d65fb9df522ec";
 static void need(boolean b,String s){if(!b)throw new IllegalArgumentException(s);}
 record Edit(int offset,int oldIndex,int newIndex,String name) {}
 public record Projection(byte[] bytes,int changedInnerNames,int newUtfEntries,int workUnits) {}
 static String producerName(String className){int at=className.lastIndexOf('$');while(at>0&&className.charAt(at-1)=='$')at--;return at>=0?className.substring(at+1):null;}
 public static Projection project(String entry,byte[] oldSource,byte[] expected,ShadowCompatCore.ExpectedRole role,String authority){
  need(role==ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21&&POLICY_SHA256.equals(authority),"MIN_INNER_NAME_POLICY");need(oldSource!=null&&expected!=null&&oldSource.length>0&&expected.length>0&&oldSource.length<=2097152&&expected.length<=2097152,"MIN_INNER_NAME_INPUT_BOUND");ShadowCompatCore.validateEntryName(entry);var w=new ExpectedInterfaceSorting.Work();w.add(oldSource.length);w.add(expected.length);String original=new ClassReader(oldSource).getClassName();need(entry.equals(original+".class")&&(original.startsWith("org/jetbrains/kotlin/com/google/common/")||original.startsWith("org/jetbrains/kotlin/com/google/thirdparty/"))&&original.equals(new ClassReader(expected).getClassName()),"MIN_INNER_NAME_EXPECTED_SCOPE");
  if(role!=ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21)return new Projection(expected,0,0,w.used);
  var r=new ExpectedInterfaceSorting.Raw(expected,w);r.pool();r.word();r.clazz(r.word());int parent=r.word();if(parent!=0)r.clazz(parent);int interfaceCount=r.word();for(int i=0;i<interfaceCount;i++)r.clazz(r.word());r.members();r.members();List<Edit> edits=new ArrayList<>();Map<String,Integer> strings=new HashMap<>();for(int i=1;i<r.tags.length;i++){w.add(1);if(r.tags[i]==1){w.add(r.utf[i].length()+1);strings.putIfAbsent(r.utf[i],i);}}List<byte[]> extra=new ArrayList<>();int extraLength=0;boolean seen=false;
  for(int n=r.word(),i=0;i<n;i++){String attr=r.text(r.word());int length=r.length(),start=r.p;r.extent(start,length);if(attr.equals("InnerClasses")){need(!seen,"MIN_INNER_NAME_DUPLICATE_ATTRIBUTE");seen=true;need(length>=2,"MIN_INNER_NAME_ATTRIBUTE_EXTENT");int count=r.word();need(length==2+8*count,"MIN_INNER_NAME_TABLE_EXTENT");for(int j=0;j<count;j++){int inner=r.word(),outer=r.word(),offset=r.p,name=r.word();r.word();if(inner!=0)r.clazz(inner);if(outer!=0)r.clazz(outer);if(name!=0)r.text(name);if(inner==0||name==0)continue;String className=r.clazz(inner);w.add(className.length()+1);String newName=producerName(className);if(newName==null||newName.equals(r.text(name)))continue;Integer index=strings.get(newName);if(index==null){index=r.tags.length+extra.size();need(index<65535,"MIN_INNER_NAME_CP_CAPACITY");byte[] utf=ExpectedInterfaceSorting.utfEntry(newName);need(utf.length<=2097152-expected.length-extraLength,"MIN_INNER_NAME_OUTPUT_BOUND");extraLength+=utf.length;extra.add(utf);strings.put(newName,index);}edits.add(new Edit(offset,name,index,newName));}need(r.p==start+length,"MIN_INNER_NAME_TABLE_EOF");}else r.skip(length);}
  need(r.p==expected.length,"MIN_INNER_NAME_CLASS_EOF");if(edits.isEmpty())return new Projection(expected,0,0,w.used);
  byte[] patched=expected.clone();w.add(patched.length);Set<Integer> offsets=new HashSet<>();for(Edit e:edits){need(offsets.add(e.offset),"MIN_INNER_NAME_UNIQUE_PATCH");ExpectedInterfaceSorting.put2(patched,e.offset,e.newIndex);}
  byte[] appended=new byte[extraLength];int at=0;for(byte[] b:extra){System.arraycopy(b,0,appended,at,b.length);at+=b.length;}byte[] out=new byte[expected.length+extraLength];System.arraycopy(patched,0,out,0,r.cpEnd);System.arraycopy(appended,0,out,r.cpEnd,extraLength);System.arraycopy(patched,r.cpEnd,out,r.cpEnd+extraLength,expected.length-r.cpEnd);if(!extra.isEmpty())ExpectedInterfaceSorting.put2(out,8,r.tags.length+extra.size());w.add(out.length);
  var post=new ExpectedInterfaceSorting.Raw(out,w).parse();need(post.tags.length==r.tags.length+extra.size(),"MIN_INNER_NAME_POST_CP_COUNT");for(int i=0;i<out.length;i++){w.add(1);if(i>=r.cpEnd&&i<r.cpEnd+extraLength){need(out[i]==appended[i-r.cpEnd],"MIN_INNER_NAME_UNRELATED_BYTE_CHANGE");continue;}int old=i-(i>=r.cpEnd+extraLength?extraLength:0);if(!extra.isEmpty()&&(old==8||old==9))continue;if(offsets.contains(old)||offsets.contains(old-1))continue;need(out[i]==expected[old],"MIN_INNER_NAME_UNRELATED_BYTE_CHANGE");}
  for(Edit e:edits){int shifted=e.offset+extraLength;need(post.u2(shifted)==e.newIndex,"MIN_INNER_NAME_POST_PATCH");need(post.text(e.newIndex).equals(e.name),"MIN_INNER_NAME_POST_UTF8");}
  return new Projection(out,edits.size(),extra.size(),w.used);
 }
}
