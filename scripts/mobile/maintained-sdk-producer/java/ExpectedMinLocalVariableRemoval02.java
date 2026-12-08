package ai.caseops.compat;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.objectweb.asm.ClassReader;

/** Producer-specific EXPECTED projection. Never removes metadata from publisher bytes. */
public final class ExpectedMinLocalVariableRemoval {
 private ExpectedMinLocalVariableRemoval() {}
 public static final String PROFILE_SHA256="b78779fa78a3d2591b64e2dba107db1c69dd186ff0e7a21b45691a8ff5db328c";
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
  require(PROFILE_SHA256.equals(authority)&&role!=null,"MIN_DEBUG_POLICY_REQUIRED");require(originalOldSource!=null&&expectedAfterReviewedStages!=null&&originalOldSource.length>0&&expectedAfterReviewedStages.length>0&&originalOldSource.length<=MAX_CLASS&&expectedAfterReviewedStages.length<=MAX_CLASS,"MIN_DEBUG_CLASS_BOUND");ShadowCompatCore.validateEntryName(entry);Work work=new Work();work.add(originalOldSource.length);work.add(expectedAfterReviewedStages.length);String originalName=new ClassReader(originalOldSource).getClassName(),expectedName=new ClassReader(expectedAfterReviewedStages).getClassName();require(originalName.equals(expectedName)&&entry.equals(originalName+".class")&&(originalName.startsWith("com/google/common/")||originalName.startsWith("com/google/thirdparty/")),"MIN_DEBUG_QUALIFIED_EXPECTED_SOURCE_SCOPE");
  if(role!=ShadowCompatCore.ExpectedRole.GRADLE_COMPILER_MIN_21)return new Projection(expectedAfterReviewedStages,0,0,0,work.used);
  Parser parsed=new Parser(expectedAfterReviewedStages,work);parsed.body();if(parsed.attrs==0)return new Projection(expectedAfterReviewedStages,0,0,0,work.used);
  byte[] patched=expectedAfterReviewedStages.clone();work.add(patched.length);List<Span> removals=new ArrayList<>();for(Edit edit:parsed.edits){int deleted=0;for(Span span:edit.removals){deleted=Math.addExact(deleted,span.end-span.start);removals.add(span);}require(deleted<=edit.oldLength&&edit.removals.size()<=edit.oldCount,"MIN_DEBUG_OWNING_EXTENT");put4(patched,edit.lengthOffset,edit.oldLength-deleted);put2(patched,edit.countOffset,edit.oldCount-edit.removals.size());}
  removals.sort(Comparator.comparingInt(Span::start));ByteArrayOutputStream out=new ByteArrayOutputStream(expectedAfterReviewedStages.length);int at=0;for(Span span:removals){require(span.start>=at&&span.end>=span.start&&span.end<=patched.length,"MIN_DEBUG_NONOVERLAPPING_REMOVALS");int n=span.start-at;work.add(n);out.write(patched,at,n);at=span.end;}work.add(patched.length-at);out.write(patched,at,patched.length-at);byte[] result=out.toByteArray();require(result.length>0&&result.length<expectedAfterReviewedStages.length,"MIN_DEBUG_EXACT_SIZE_REDUCTION");Parser after=new Parser(result,work);after.body();require(after.attrs==0,"MIN_DEBUG_ALL_AND_ONLY_LOCAL_TABLES_REMOVED");return new Projection(result,parsed.attrs,parsed.rows,parsed.edits.size(),work.used);
 }
}
