/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.io.*;
import java.util.*;
import java.util.zip.*;
import org.objectweb.asm.*;
/** Descriptor/header data only; no original Guava or compiler class is defined or initialized. */
public final class ExpectedSourceReferenceHierarchy {
 private ExpectedSourceReferenceHierarchy(){}
 public static final String ARCHIVE_SHA256="4bf0e2c5af8e4525c96e8fde17a4f7307f97f8478f11c4c8e35a0e3298ae4e90";
 public static final String POLICY_SHA256="b57b73ed050c0f902a605c20ff8f10e7ebb5bcfb1f00a068a2133db2d76bdc7a";
 public interface Accounting {void member();int readRequest(int maximum);void decoded(int bytes);}
 public interface Budget {void add(long units);}
 static void need(boolean ok,String code){if(!ok)throw new ShadowCompatCore.Refusal(code);}
 record Header(String name,String parent,List<String> interfaces,int access,String sourceSha256){}
 public static final class Registry {
  private final Map<String,Header> headers;private final boolean synthetic;private final int programCount,jdkRoots,jdkCount;
  private Registry(Map<String,Header> headers,boolean synthetic,int programCount,int jdkRoots,int jdkCount){this.headers=Map.copyOf(headers);this.synthetic=synthetic;this.programCount=programCount;this.jdkRoots=jdkRoots;this.jdkCount=jdkCount;}
  public boolean productionPinned(){return !synthetic;}
  public boolean known(String type){if(type==null)return false;if(type.startsWith("[")){Type t=Type.getType(type);return t.getElementType().getSort()==Type.OBJECT&&headers.containsKey(t.getElementType().getInternalName());}return headers.containsKey(type);}
  public boolean assignable(String child,String parent,Budget budget){
   budget.add(1);if(child.equals(parent))return known(child);if(!known(child)||!known(parent))return false;
   if(parent.equals("java/lang/Object"))return true;
   if(child.startsWith("[")){
    if(parent.equals("java/lang/Cloneable")||parent.equals("java/io/Serializable"))return true;if(!parent.startsWith("["))return false;
    Type a=Type.getType(child),b=Type.getType(parent);if(a.getDimensions()!=b.getDimensions()||a.getElementType().getSort()!=Type.OBJECT||b.getElementType().getSort()!=Type.OBJECT)return false;
    return assignable(a.getElementType().getInternalName(),b.getElementType().getInternalName(),budget);
   }
   if(parent.startsWith("["))return false;
   Set<String> seen=new HashSet<>();ArrayDeque<String> pending=new ArrayDeque<>();pending.add(child);
   while(!pending.isEmpty()){budget.add(1);String name=pending.remove();if(!seen.add(name))continue;need(seen.size()<=4096,"SOURCE_REFERENCE_HIERARCHY_VISIT_BOUND");if(name.equals(parent))return true;Header h=headers.get(name);if(h==null)continue;if(h.parent!=null)pending.add(h.parent);pending.addAll(h.interfaces);}
   return false;
  }
  public String common(String left,String right,Budget budget){
   budget.add(1);if(left==null)return known(right)?right:null;if(right==null)return known(left)?left:null;if(!known(left)||!known(right))return null;
   if(assignable(left,right,budget))return right;if(assignable(right,left,budget))return left;
   if(left.startsWith("[")||right.startsWith("[")){
    if(!left.startsWith("[")||!right.startsWith("["))return null;Type a=Type.getType(left),b=Type.getType(right);if(a.getDimensions()!=b.getDimensions()||a.getElementType().getSort()!=Type.OBJECT||b.getElementType().getSort()!=Type.OBJECT)return null;
    String base=common(a.getElementType().getInternalName(),b.getElementType().getInternalName(),budget);return base==null?null:"[".repeat(a.getDimensions())+"L"+base+";";
   }
   List<String> a=superClasses(left,budget),b=superClasses(right,budget);if(a==null||b==null)return null;Set<String> bs=new HashSet<>(b);
   for(String name:a){budget.add(1);if(bs.contains(name)&&!name.equals("java/lang/Object"))return name;}
   // CORE may choose a common interface after Object; this profile does not guess it.
   return null;
  }
  private List<String> superClasses(String type,Budget budget){List<String> out=new ArrayList<>();Set<String> seen=new HashSet<>();String name=type;
   while(name!=null){budget.add(1);need(seen.add(name)&&seen.size()<=4096,"SOURCE_REFERENCE_SUPER_CHAIN_BOUND");Header h=headers.get(name);if(h==null)return null;if((h.access&Opcodes.ACC_INTERFACE)==0)out.add(name);name=h.parent;}return out;}
  public String proof(){List<String> jdk=new ArrayList<>();List<String> program=new ArrayList<>();for(Header h:headers.values()){if(h.name.startsWith("java/"))jdk.add(h.name);else program.add(h.name+":"+h.sourceSha256+":"+h.access+":"+h.parent+":"+String.join(",",h.interfaces));}Collections.sort(jdk);Collections.sort(program);String source=String.join("\n",program)+"\n";return CompilerSemanticDifferences.json(CompilerSemanticDifferences.map("kind","finite-inert-program-bootstrap-header-registry-proof","programArchiveSha256",ARCHIVE_SHA256,"programHeaders",programCount,"programHeaderDigest",ShadowCompatCore.sha256(source.getBytes(java.nio.charset.StandardCharsets.UTF_8)),"jdkRoots",jdkRoots,"jdkHeaders",jdkCount,"jdkNames",jdk,"bootstrapOnly",true,"javaBaseOnly",true,"synthetic",synthetic,"programClassesLoaded",false,"policySha256",POLICY_SHA256,"sdkOutputs",0));}
 }
 private static Header header(String name,byte[] raw){need(raw!=null&&raw.length>0&&raw.length<=2097152,"SOURCE_REFERENCE_CLASS_BOUND");ClassReader r=new ClassReader(raw);need(r.getClassName().equals(name),"SOURCE_REFERENCE_CLASS_PATH_IDENTITY");return new Header(name,r.getSuperName(),List.copyOf(Arrays.asList(r.getInterfaces())),r.getAccess(),ShadowCompatCore.sha256(raw));}
 private static List<Class<?>> jdkRoots(){return List.of(Object.class,java.io.Serializable.class,Cloneable.class,Iterable.class,Comparable.class,java.util.Collection.class,java.util.List.class,java.util.Set.class,java.util.SortedSet.class,java.util.NavigableSet.class,java.util.Queue.class,java.util.Deque.class,java.util.Map.class,java.util.Map.Entry.class,java.util.SortedMap.class,java.util.NavigableMap.class,java.util.Iterator.class,java.util.ListIterator.class,java.util.Spliterator.class,java.util.ArrayList.class,java.util.HashSet.class,java.util.HashMap.class,java.util.ArrayDeque.class,java.util.AbstractCollection.class,java.util.AbstractSet.class,java.util.AbstractList.class,java.util.AbstractSequentialList.class,java.util.AbstractMap.class);}
 private static int jdk(Map<String,Header> headers){
  ExpectedReferenceTightening.verifyListCapacityJdkRegistry();List<Class<?>> roots=jdkRoots();need(roots.size()==28,"SOURCE_REFERENCE_EXACT_JDK_ROOT_INVENTORY");ArrayDeque<Class<?>> pending=new ArrayDeque<>(roots);Set<Class<?>> seen=new HashSet<>();
  while(!pending.isEmpty()){Class<?> c=pending.remove();if(!seen.add(c))continue;need(seen.size()<=128&&c.getClassLoader()==null&&c.getModule()==Object.class.getModule()&&c.getModule().getName().equals("java.base")&&c.getName().startsWith("java."),"SOURCE_REFERENCE_BOOTSTRAP_JAVA_BASE_CLOSURE");String name=c.getName().replace('.','/');Class<?> parent=c.getSuperclass();List<String> interfaces=new ArrayList<>();for(Class<?> i:c.getInterfaces()){interfaces.add(i.getName().replace('.','/'));pending.add(i);}if(parent!=null)pending.add(parent);String superName=parent!=null?parent.getName().replace('.','/'):c.isInterface()?"java/lang/Object":null;need(headers.putIfAbsent(name,new Header(name,superName,List.copyOf(interfaces),c.getModifiers(),"PINNED_JDK_METADATA"))==null,"SOURCE_REFERENCE_UNIQUE_JDK_HEADER");}
  return seen.size();
 }
 public static Registry pinnedGuava(byte[] source,Accounting accounting,String policy)throws IOException{
  need(POLICY_SHA256.matches("[0-9a-f]{64}")&&POLICY_SHA256.equals(policy)&&source!=null&&source.length==3079289&&ShadowCompatCore.sha256(source).equals(ARCHIVE_SHA256)&&accounting!=null,"SOURCE_REFERENCE_PINNED_ARCHIVE_AND_POLICY");return archive(source,accounting,false);
 }
 /** Small inert archive fixtures exercise the identical decoder; they can never produce a pinned Registry. */
 static Registry fixtureArchive(byte[] source,Accounting accounting)throws IOException{
  need(source!=null&&source.length>0&&source.length<=1048576&&accounting!=null,"SOURCE_REFERENCE_SYNTHETIC_ARCHIVE_BOUND");return archive(source,accounting,true);
 }
 private static Registry archive(byte[] source,Accounting accounting,boolean synthetic)throws IOException{
  Map<String,Header> headers=new HashMap<>();Set<String> names=new HashSet<>();int owned=0;
  try(ZipInputStream zip=new ZipInputStream(new ByteArrayInputStream(source))){for(ZipEntry e;(e=zip.getNextEntry())!=null;){accounting.member();String entry=e.getName();ShadowCompatCore.validateEntryName(entry);need(names.add(entry),"SOURCE_REFERENCE_UNIQUE_ARCHIVE_MEMBER");boolean keep=!e.isDirectory()&&entry.endsWith(".class")&&(entry.startsWith("com/google/common/")||entry.startsWith("com/google/thirdparty/"));need(!(entry.startsWith("META-INF/versions/")&&entry.endsWith(".class")),"SOURCE_REFERENCE_MR_CLASS_NOT_IN_REVIEWED_ARCHIVE");ByteArrayOutputStream out=keep?new ByteArrayOutputStream():null;byte[] block=new byte[65536];int n,total=0;while(true){int request=accounting.readRequest(block.length);need(request>0&&request<=block.length,"SOURCE_REFERENCE_SHARED_PREREAD_ALLOWANCE");n=zip.read(block,0,request);if(n==-1)break;need(n>0&&n<=request,"SOURCE_REFERENCE_EXACT_DECODE_REQUEST_EXTENT");accounting.decoded(n);if(keep){need(total<=2097152-n,"SOURCE_REFERENCE_CLASS_PREWRITE_BOUND");out.write(block,0,n);total+=n;}}if(keep){String name=entry.substring(0,entry.length()-6);need(headers.putIfAbsent(name,header(name,out.toByteArray()))==null,"SOURCE_REFERENCE_UNIQUE_PROGRAM_HEADER");owned++;}zip.closeEntry();}}
  need(synthetic?owned>0&&owned<=128:owned==2017,synthetic?"SOURCE_REFERENCE_SYNTHETIC_HEADER_BOUND":"SOURCE_REFERENCE_COMPLETE_2017_PROGRAM_HEADER_INVENTORY");int jdk=jdk(headers);return new Registry(headers,synthetic,owned,28,jdk);
 }
 static Registry fixture(Map<String,byte[]> classes){need(classes!=null&&classes.size()>0&&classes.size()<=128,"SOURCE_REFERENCE_SYNTHETIC_HEADER_BOUND");Map<String,Header> headers=new HashMap<>();for(var entry:classes.entrySet()){need(entry.getKey().startsWith("com/google/common/")||entry.getKey().startsWith("com/google/thirdparty/"),"SOURCE_REFERENCE_SYNTHETIC_OWNED_SCOPE");need(headers.putIfAbsent(entry.getKey(),header(entry.getKey(),entry.getValue()))==null,"SOURCE_REFERENCE_UNIQUE_SYNTHETIC_HEADER");}int jdk=jdk(headers);return new Registry(headers,true,classes.size(),28,jdk);}
}
