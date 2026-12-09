package ai.caseops.compat;
import java.io.*;
import java.util.*;
import org.objectweb.asm.ClassReader;

/** Expected-only projection of the two pinned ProGuard interface-sort producers. */
public final class ExpectedMinInterfaceSorting {
 private ExpectedMinInterfaceSorting() {}
 public static final String POLICY_SHA256="e30f54dfda2cb194130e26102ddad76585d98ab649d67b5f8a4b5931b5dd959d";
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
  need(role!=null&&POLICY_SHA256.equals(authority),"INTERFACE_POLICY");need(originalOldSource!=null&&expected!=null&&originalOldSource.length>0&&originalOldSource.length<=MAX_CLASS&&expected.length>0&&expected.length<=MAX_CLASS,"INTERFACE_INPUT_BOUND");ShadowCompatCore.validateEntryName(entry);Work w=new Work();w.add(originalOldSource.length);w.add(expected.length);String originalName=new ClassReader(originalOldSource).getClassName();need(entry.equals(originalName+".class")&&(originalName.startsWith("com/google/common/")||originalName.startsWith("com/google/thirdparty/"))&&ShadowCompatCore.mapName(originalName,ShadowCompatCore.ReferenceProfile.FULL_COMPILER).equals(new ClassReader(expected).getClassName()),"INTERFACE_QUALIFIED_EXPECTED_SCOPE");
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
