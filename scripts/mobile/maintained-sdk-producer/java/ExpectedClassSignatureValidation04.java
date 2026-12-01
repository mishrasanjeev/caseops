/* SPDX-License-Identifier: Apache-2.0
 * Expected-only ProGuardCORE9.1.1 class-signature validation compatibility.
 * Immutable source authority is pinned; no publisher input or hierarchy loading.
 */
package ai.caseops.compat;
import java.io.*;
import java.util.*;
public final class ExpectedClassSignatureValidation {
 private ExpectedClassSignatureValidation(){}
 public static final String POLICY_SHA256="4de575509e789d7cb19a664488f73c77521a2fd5c1dea23760ce54b79ca2e6cb";
 public static final String GENERIC_ARGUMENT_POLICY_SHA256="3f2bb401487b82d7f0f4385b6f6897f1c06abcae55e805d79b2cee6f3b1b4ce0";
 public static final String COMPLETE_HEADER_POLICY_SHA256="0a16d82d3cf278e0e119c58f2e3fe35cc33b63ecfbdea0a1644b5cfb4d806b35";
 private static void need(boolean value,String code){if(!value)throw new ShadowCompatCore.Refusal(code);}
 private static final class Work{long n;void add(long v){need(v>=0&&n<=4_000_000L-v,"EXPECTED_SIGNATURE_WORK_BOUND");n+=v;}}
 private static int u2(byte[] b,int p){extent(b,p,2);return(b[p]&255)<<8|(b[p+1]&255);}
 private static int i4(byte[] b,int p){extent(b,p,4);return(b[p]&255)<<24|(b[p+1]&255)<<16|(b[p+2]&255)<<8|(b[p+3]&255);}
 private static void extent(byte[] b,int p,int n){need(p>=0&&n>=0&&p<=b.length-n,"EXPECTED_SIGNATURE_EXTENT");}
 private record Layout(String className,String superName,List<String> interfaceNames,int interfaces,int countOffset,int count,int signatureStart,int signatureEnd,String signature){}
 private static final class Raw{
  final byte[] b;final Work work;int p=8;int[] tags,refs;String[] utf;
  Raw(byte[] value,Work w){b=value;work=w;need(b!=null&&b.length>=10&&b.length<=2097152&&i4(b,0)==0xcafebabe,"EXPECTED_SIGNATURE_CLASS_BOUND");}
  int word(){int x=u2(b,p);p+=2;return x;}
  String text(int i){need(i>0&&i<tags.length&&tags[i]==1,"EXPECTED_SIGNATURE_UTF8_CP");return utf[i];}
  String clazz(int i){need(i>0&&i<tags.length&&tags[i]==7,"EXPECTED_SIGNATURE_CLASS_CP");return text(refs[i]);}
  void pool(){int n=word();need(n>0,"EXPECTED_SIGNATURE_CP_COUNT");tags=new int[n];refs=new int[n];utf=new String[n];
   for(int i=1;i<n;i++){work.add(1);extent(b,p,1);int tag=b[p++]&255;tags[i]=tag;int size;
    switch(tag){case 1:{int len=u2(b,p);extent(b,p,2+len);try{utf[i]=new DataInputStream(new ByteArrayInputStream(b,p,2+len)).readUTF();}catch(IOException e){throw new ShadowCompatCore.Refusal("EXPECTED_SIGNATURE_UTF8_ENCODING");}p+=2+len;continue;}
     case 3:case 4:case 9:case 10:case 11:case 12:case 17:case 18:size=4;break;
     case 5:case 6:size=8;need(i+1<n,"EXPECTED_SIGNATURE_CP_WIDE");i++;break;
     case 7:case 8:case 16:case 19:case 20:size=2;extent(b,p,2);refs[i]=u2(b,p);break;
     case 15:size=3;break;default:throw new ShadowCompatCore.Refusal("EXPECTED_SIGNATURE_CP_TAG");}
    extent(b,p,size);p+=size;
   }
  }
  void attributes(){int n=word();for(int i=0;i<n;i++){work.add(1);text(word());int len=i4(b,p);p+=4;extent(b,p,len);p+=len;}}
  void members(){int n=word();for(int i=0;i<n;i++){work.add(1);word();text(word());text(word());attributes();}}
  Layout layout(){pool();word();String className=clazz(word());int s=word();String parent=s==0?null:clazz(s);int interfaces=word();List<String> interfaceNames=new ArrayList<>();for(int i=0;i<interfaces;i++){work.add(1);String name=clazz(word());work.add(name.length()+1L);interfaceNames.add(name);}members();members();int countOffset=p,n=word(),begin=-1,end=-1;String sig=null;
   for(int i=0;i<n;i++){work.add(1);int at=p;String name=text(word());int len=i4(b,p);p+=4;extent(b,p,len);
    if(name.equals("Signature")){need(begin<0&&len==2,"EXPECTED_SIGNATURE_CLASS_ATTRIBUTE");sig=text(u2(b,p));begin=at;end=p+len;}
    p+=len;
   }need(p==b.length,"EXPECTED_SIGNATURE_CLASS_EOF");return new Layout(className,parent,chargedNames(interfaceNames,work),interfaces,countOffset,n,begin,end,sig);
  }
 }
 private static List<String> chargedNames(List<String> names,Work work){work.add(names.size()+1L);return List.copyOf(names);}
 private static boolean sameNames(List<String> a,List<String> b,Work work){work.add(1);if(a.size()!=b.size())return false;for(int i=0;i<a.size();i++){work.add(a.get(i).length()+b.get(i).length()+1L);if(!a.get(i).equals(b.get(i)))return false;}return true;}
 private record ClassType(String erased,boolean genericOuter,boolean inner,boolean simpleArguments,boolean anyArguments){}
 private record FullSignature(ClassType parent,String rawParent,List<ClassType> interfaces,List<String> rawInterfaces){}
 private static final class Sig{
  final String s;final Work work;final boolean completeGrammar;int p;boolean allSimple=true;
  Sig(String v,Work w,boolean complete){s=v;work=w;completeGrammar=complete;need(v!=null&&!v.isEmpty()&&v.length()<=65535,"EXPECTED_SIGNATURE_GRAMMAR_BOUND");}
  boolean at(char c){return p<s.length()&&s.charAt(p)==c;}
  void take(char c){need(at(c),"EXPECTED_SIGNATURE_GRAMMAR");p++;work.add(1);}
  String id(){int start=p;while(p<s.length()&&".;[/<>:".indexOf(s.charAt(p))<0){char c=s.charAt(p++);work.add(1);need(c>32&&c!=127,"EXPECTED_SIGNATURE_IDENTIFIER");}need(p>start,"EXPECTED_SIGNATURE_IDENTIFIER");return s.substring(start,p);}
  boolean args(int depth){if(!at('<'))return false;take('<');int n=0;while(!at('>')){need(p<s.length(),"EXPECTED_SIGNATURE_ARGUMENT_EOF");n++;if(at('*')){take('*');allSimple=false;}else{boolean variable=at('T');if(at('+')||at('-')){p++;work.add(1);variable=false;}reference(depth+1);if(!variable)allSimple=false;}}need(n>0,"EXPECTED_SIGNATURE_EMPTY_ARGUMENTS");take('>');return true;}
  void reference(int depth){need(depth<64&&p<s.length(),"EXPECTED_SIGNATURE_DEPTH");work.add(1);if(at('T')){take('T');id();take(';');}else if(at('[')){allSimple=false;take('[');if(p<s.length()&&"BCDFIJSZ".indexOf(s.charAt(p))>=0){p++;work.add(1);}else reference(depth+1);}else classType(depth+1);}
  ClassType classType(int depth){need(depth<64,"EXPECTED_SIGNATURE_DEPTH");take('L');StringBuilder erased=new StringBuilder(id());while(at('/')){take('/');erased.append('/').append(id());}boolean outer=args(depth),anyArguments=outer,inner=false;while(at('.')){take('.');inner=true;erased.append('$').append(id());anyArguments|=args(depth);}take(';');return new ClassType(erased.toString(),outer,inner,allSimple,anyArguments);}
  boolean boundBegins(){if(at('['))return true;if(!at('L')&&!at('T'))return false;for(int i=p;i<s.length();i++){work.add(1);char c=s.charAt(i);if(c==':')return false;if(".;[/<>".indexOf(c)>=0)return true;}return true;}
  FullSignature full;
  ClassType complete(){boolean formal=false;Set<String> formalNames=completeGrammar?new HashSet<>():null;if(at('<')){formal=true;take('<');int count=0;while(!at('>')){need(p<s.length(),"EXPECTED_SIGNATURE_FORMAL_EOF");count++;String formalName=id();if(completeGrammar){work.add(formalName.length()+1L);need(formalNames.add(formalName),"EXPECTED_SIGNATURE_DUPLICATE_FORMAL");}take(':');if(completeGrammar){if(boundBegins())reference(1);}else if(!at(':'))reference(1);while(at(':')){take(':');reference(1);}}need(count>0,"EXPECTED_SIGNATURE_FORMAL_EMPTY");take('>');}int parentStart=p;ClassType parent=classType(1);work.add(p-parentStart+1L);String rawParent=s.substring(parentStart+1,p-1);List<ClassType> types=new ArrayList<>();List<String> rawTypes=new ArrayList<>();int interfaces=0;while(p<s.length()){int start=p;ClassType type=classType(1);work.add(p-start+3L);types.add(type);rawTypes.add(s.substring(start+1,p-1));interfaces++;}need(p==s.length(),"EXPECTED_SIGNATURE_GRAMMAR_EOF");work.add(types.size()+rawTypes.size()+1L);full=new FullSignature(parent,rawParent,List.copyOf(types),List.copyOf(rawTypes));return new ClassType(parent.erased(),!formal&&parent.genericOuter(),parent.inner()&&interfaces==0,allSimple,parent.anyArguments());}
 }
 public static final class Projection{
  private final byte[] b;private final int removed;
  private Projection(byte[] value,int count){b=value.clone();removed=count;}
  public byte[] bytes(){return b.clone();}public int removedClassSignatures(){return removed;}
 }
 private static void scope(String name,byte[] b,ShadowCompatCore.ExpectedRole role,String policy){need((POLICY_SHA256.equals(policy)||GENERIC_ARGUMENT_POLICY_SHA256.equals(policy)||COMPLETE_HEADER_POLICY_SHA256.equals(policy))&&role!=null,"EXPECTED_SIGNATURE_POLICY");ShadowCompatCore.validateEntryName(name);need(name.endsWith(".class")&&b!=null&&b.length<=2097152,"EXPECTED_SIGNATURE_INPUT");}
 public static void validateOriginalLayout(String name,byte[] b,ShadowCompatCore.ExpectedRole role,String policy){scope(name,b,role,policy);Layout l=new Raw(b,new Work()).layout();need(name.equals(l.className()+".class"),"EXPECTED_SIGNATURE_ENTRY_HEADER");}
 public static Projection project(String name,byte[] b,ShadowCompatCore.ExpectedRole role,String policy){scope(name,b,role,policy);Work work=new Work();Layout l=new Raw(b,work).layout();need(name.equals(l.className()+".class"),"EXPECTED_SIGNATURE_ENTRY_HEADER");if(l.signature()==null)return new Projection(b,0);Sig parser=new Sig(l.signature(),work,COMPLETE_HEADER_POLICY_SHA256.equals(policy));ClassType type=parser.complete();
  boolean completeProfile=COMPLETE_HEADER_POLICY_SHA256.equals(policy);
  if(completeProfile){
   FullSignature full=parser.full;
   if(role==ShadowCompatCore.ExpectedRole.KGP_20||l.superName()==null)return new Projection(b,0);
   work.add(full.parent().erased().length()+l.superName().length()+1L);
   if(!full.parent().erased().equals(l.superName())||full.interfaces().size()!=l.interfaceNames().size())return new Projection(b,0);
   work.add(full.rawParent().length()+l.superName().length()+1L);
   boolean rawValid=full.rawParent().startsWith(l.superName());
   boolean genericInnerMismatch=!rawValid&&full.parent().anyArguments()&&full.parent().inner();
   if(!rawValid&&!genericInnerMismatch)return new Projection(b,0);
   for(int i=0;i<full.interfaces().size();i++){ClassType item=full.interfaces().get(i);String header=l.interfaceNames().get(i),raw=full.rawInterfaces().get(i);work.add(item.erased().length()+header.length()+raw.length()+header.length()+2L);if(!item.erased().equals(header))return new Projection(b,0);boolean prefix=raw.startsWith(header);if(!prefix&&!(item.anyArguments()&&item.inner()))return new Projection(b,0);rawValid&=prefix;genericInnerMismatch|=!prefix;}
   if(rawValid||!genericInnerMismatch)return new Projection(b,0);
  }else if(role==ShadowCompatCore.ExpectedRole.KGP_20||l.interfaces()!=0||!type.genericOuter()||!type.inner()||(POLICY_SHA256.equals(policy)&&!type.simpleArguments())||l.superName()==null||!type.erased().equals(l.superName())||l.signature().substring(1,l.signature().length()-1).startsWith(l.superName()))return new Projection(b,0);
  int omitted=l.signatureEnd()-l.signatureStart();need(omitted==8&&l.count()>0,"EXPECTED_SIGNATURE_ONLY_ATTRIBUTE_EXTENT");byte[] result=new byte[b.length-omitted];System.arraycopy(b,0,result,0,l.signatureStart());System.arraycopy(b,l.signatureEnd(),result,l.signatureStart(),b.length-l.signatureEnd());result[l.countOffset()]=(byte)((l.count()-1)>>>8);result[l.countOffset()+1]=(byte)(l.count()-1);
  for(int i=0;i<result.length;i++){work.add(1);if(i==l.countOffset()||i==l.countOffset()+1)continue;need(result[i]==b[i<l.signatureStart()?i:i+omitted],"EXPECTED_SIGNATURE_UNRELATED_BYTE_CHANGE");}Layout post=new Raw(result,work).layout();need(post.signature()==null&&post.className().equals(l.className())&&post.count()==l.count()-1&&Objects.equals(post.superName(),l.superName())&&post.interfaces()==l.interfaces()&&sameNames(post.interfaceNames(),l.interfaceNames(),work),"EXPECTED_SIGNATURE_POST_FRAME");return new Projection(result,1);
 }
}
