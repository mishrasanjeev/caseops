package ai.caseops.compat;
import java.io.*;
import java.util.*;
import org.objectweb.asm.ClassReader;

/** EXPECTED-only ProGuardCORE9.4.0 ClassReferenceFixer inner-name projection. */
public final class ExpectedMinInnerNames {
 private ExpectedMinInnerNames() {}
 public static final String POLICY_SHA256="87992b0404b2b7859f885be2dce73b80cb2b83e8ac331e501651018f2cf44bf6";
 static void need(boolean b,String s){if(!b)throw new IllegalArgumentException(s);}
 record Edit(int offset,int oldIndex,int newIndex,String name) {}
 public record Projection(byte[] bytes,int changedInnerNames,int newUtfEntries,int workUnits) {}
 static String producerName(String className){int at=className.lastIndexOf('$');while(at>0&&className.charAt(at-1)=='$')at--;return at>=0?className.substring(at+1):null;}
 public static Projection project(String entry,byte[] oldSource,byte[] expected,ShadowCompatCore.ExpectedRole role,String authority){
  need(role!=null&&POLICY_SHA256.equals(authority),"MIN_INNER_NAME_POLICY");need(oldSource!=null&&expected!=null&&oldSource.length>0&&expected.length>0&&oldSource.length<=2097152&&expected.length<=2097152,"MIN_INNER_NAME_INPUT_BOUND");ShadowCompatCore.validateEntryName(entry);var w=new ExpectedInterfaceSorting.Work();w.add(oldSource.length);w.add(expected.length);String original=new ClassReader(oldSource).getClassName();need(entry.equals(original+".class")&&(original.startsWith("com/google/common/")||original.startsWith("com/google/thirdparty/"))&&ShadowCompatCore.mapName(original,ShadowCompatCore.ReferenceProfile.FULL_COMPILER).equals(new ClassReader(expected).getClassName()),"MIN_INNER_NAME_EXPECTED_SCOPE");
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
