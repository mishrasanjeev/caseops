/* SPDX-License-Identifier: Apache-2.0
 * CaseOps semantic provenance profile, not an upstream-build reproduction.
 * Ascending comparator prefix is informed by ProGuardCORE 9.1.1,
 * Copyright (c) 2002-2020 Guardsquare NV. Full Apache-2.0 license retained.
 * No vendor VariableCleaner invocation, trimming, or deletion is asserted.
 */
package ai.caseops.compat;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.objectweb.asm.ClassReader;

/** Only permutes existing EXPECTED debug rows; never receives publisher bytes. */
public final class ExpectedLocalVariableOrdering {
    private ExpectedLocalVariableOrdering() {}
    public static final String PROFILE_ID = "CASEOPS_DEBUG_ORDER_ORIGIN_PROFILE_V1";
    public static final String PROFILE_SHA256 = "7000503d0c4b02e732761440fe93b82bee9fe041b1a5ac423255de3300a6230b";
    private static final int CLASS_LIMIT = 2097152;
    private static final long WORK_LIMIT = 4_000_000L;
    private static void require(boolean ok, String why) {
        if (!ok) throw new ShadowCompatCore.Refusal(why);
    }
    static final class Work {
        long steps;
        void add(long n) { require(n >= 0 && steps <= WORK_LIMIT - n, "EXPECTED_DEBUG_WORK_BOUND"); steps += n; }
    }
    public static final class Projection {
        private final byte[] bytes;
        private final int changedTables, movedRows;
        private Projection(byte[] bytes, int changedTables, int movedRows) {
            this.bytes = bytes.clone(); this.changedTables = changedTables; this.movedRows = movedRows;
        }
        public byte[] bytes() { return bytes.clone(); }
        public int changedTables() { return changedTables; }
        public int movedRows() { return movedRows; }
    }
    private record Identity(int start, int end, String name, int slot) {}
    private record Tuple(int start, int end, String name, String descriptor, String signature, int slot) {}
    private static final class Row {
        final int offset, ordinal, start, end, slot;
        final String name, value;
        String descriptor, signature;
        Row(int offset, int ordinal, int start, int end, int slot, String name, String value) {
            this.offset=offset;this.ordinal=ordinal;this.start=start;this.end=end;this.slot=slot;this.name=name;this.value=value;
        }
        Identity identity() { return new Identity(start,end,name,slot); }
        Tuple tuple() { return new Tuple(start,end,name,descriptor,signature,slot); }
    }
    private static final class Table {
        final String name; final int rowsStart; final List<Row> rows;
        Table(String name,int rowsStart,List<Row> rows) { this.name=name;this.rowsStart=rowsStart;this.rows=rows; }
    }
    private record Code(int maxStack, int maxLocals, byte[] instructions,
                        List<Table> tables, List<Row> variables, boolean opaque) {}
    private record Snapshot(Map<String,Code> code, Map<String,Map<Tuple,Integer>> rows) {}
    private static void extent(byte[] b,int p,int n) { require(p>=0&&n>=0&&p<=b.length-n,"EXPECTED_DEBUG_RAW_EXTENT"); }
    private static int u2(byte[] b,int p) { extent(b,p,2);return (b[p]&255)<<8|(b[p+1]&255); }
    private static int i4(byte[] b,int p) { extent(b,p,4);return (b[p]&255)<<24|(b[p+1]&255)<<16|(b[p+2]&255)<<8|(b[p+3]&255); }
    static int[] ranks(byte[] code,Work work) {
        require(code.length>0&&code.length<=65535,"EXPECTED_DEBUG_CODE_LENGTH");
        int[] result=new int[code.length+1];Arrays.fill(result,-1);int p=0,rank=0;
        while(p<code.length) {
            work.add(1);int at=p;result[at]=rank++;int op=code[p++]&255;require(op<=201,"EXPECTED_DEBUG_OPCODE_SCOPE");
            int n=0;
            if(op==170||op==171) {
                while((p&3)!=0) { extent(code,p,1);require(code[p++]==0,"EXPECTED_DEBUG_SWITCH_PADDING"); }
                extent(code,p,8);p+=4;
                if(op==170) { int low=i4(code,p),high=i4(code,p+4);p+=8;long count=(long)high-low+1;require(count>0&&count<=65536,"EXPECTED_DEBUG_SWITCH_BOUND");n=Math.toIntExact(count*4); }
                else { int count=i4(code,p);p+=4;require(count>=0&&count<=65536,"EXPECTED_DEBUG_SWITCH_BOUND");n=Math.multiplyExact(count,8); }
            } else if(op==196) {
                extent(code,p,1);int sub=code[p++]&255;
                require(sub>=21&&sub<=25||sub>=54&&sub<=58||sub==132||sub==169,"EXPECTED_DEBUG_WIDE_OPCODE");n=sub==132?4:2;
            } else if(op==16||op==18||op>=21&&op<=25||op>=54&&op<=58||op==169||op==188) n=1;
            else if(op==17||op==19||op==20||op==132||op>=153&&op<=168||op>=178&&op<=184||op==187||op==189||op==192||op==193||op==198||op==199) n=2;
            else if(op==197) n=3;
            else if(op==185||op==186||op==200||op==201) n=4;
            extent(code,p,n);p+=n;
        }
        require(p==code.length,"EXPECTED_DEBUG_COMPLETE_CODE");result[p]=rank;return result;
    }
    private static boolean name(String s) {
        return s!=null&&!s.isEmpty()&&s.indexOf('.')<0&&s.indexOf(';')<0&&s.indexOf('[')<0&&s.indexOf('/')<0;
    }
    private static int width(String desc) {
        require(desc!=null&&!desc.isEmpty()&&desc.length()<=65535,"EXPECTED_DEBUG_FIELD_DESCRIPTOR");
        int p=0;while(p<desc.length()&&desc.charAt(p)=='[')p++;
        require(p<=255&&p<desc.length(),"EXPECTED_DEBUG_ARRAY_DESCRIPTOR");char t=desc.charAt(p);
        if("BCDFIJSZ".indexOf(t)>=0)require(p+1==desc.length(),"EXPECTED_DEBUG_PRIMITIVE_DESCRIPTOR");
        else {
            require(t=='L'&&desc.endsWith(";")&&p+2<desc.length(),"EXPECTED_DEBUG_REFERENCE_DESCRIPTOR");
            String body=desc.substring(p+1,desc.length()-1);String[] pieces=body.split("/",-1);
            for(String piece:pieces)require(name(piece),"EXPECTED_DEBUG_CLASS_DESCRIPTOR_NAME");
        }
        return p==0&&(t=='J'||t=='D')?2:1;
    }
    private static final class Sig {
        final String value;final Work work;int p;
        Sig(String value,Work work){this.value=value;this.work=work;}
        boolean identifierEnd(char c){return c=='.'||c==';'||c=='['||c=='/'||c=='<'||c=='>'||c==':';}
        void identifier(){int begin=p;while(p<value.length()&&!identifierEnd(value.charAt(p))){work.add(1);p++;}require(p>begin,"EXPECTED_DEBUG_SIGNATURE_IDENTIFIER");}
        void reference(int depth){
            require(depth<64&&p<value.length(),"EXPECTED_DEBUG_SIGNATURE_BOUND");work.add(1);char c=value.charAt(p++);
            if(c=='T'){identifier();require(p<value.length()&&value.charAt(p++)==';',"EXPECTED_DEBUG_TYPE_VARIABLE_SIGNATURE");}
            else if(c=='['){require(p<value.length(),"EXPECTED_DEBUG_ARRAY_SIGNATURE");if("BCDFIJSZ".indexOf(value.charAt(p))>=0)p++;else reference(depth+1);}
            else {
                require(c=='L',"EXPECTED_DEBUG_REFERENCE_SIGNATURE");boolean packages=true;
                while(true){
                    identifier();
                    if(p<value.length()&&value.charAt(p)=='<'){
                        packages=false;p++;int count=0;
                        while(p<value.length()&&value.charAt(p)!='>'){work.add(1);count++;char a=value.charAt(p);if(a=='*')p++;else{if(a=='+'||a=='-')p++;reference(depth+1);}}
                        require(count>0&&p<value.length()&&value.charAt(p++)=='>',"EXPECTED_DEBUG_SIGNATURE_ARGUMENTS");
                    }
                    require(p<value.length(),"EXPECTED_DEBUG_CLASS_SIGNATURE_END");char next=value.charAt(p++);
                    if(next==';')break;
                    if(next=='/')require(packages,"EXPECTED_DEBUG_SIGNATURE_PACKAGE_POSITION");
                    else{require(next=='.',"EXPECTED_DEBUG_CLASS_SIGNATURE_SEPARATOR");packages=false;}
                }
            }
        }
    }
    private static void signature(String value,Work work){
        require(value!=null&&!value.isEmpty()&&value.length()<=65535,"EXPECTED_DEBUG_SIGNATURE");Sig s=new Sig(value,work);s.reference(0);require(s.p==value.length(),"EXPECTED_DEBUG_COMPLETE_SIGNATURE");
    }
    private static String utf(ClassReader r,int p,char[] chars){String value=r.readUTF8(p,chars);require(value!=null,"EXPECTED_DEBUG_UTF8_REFERENCE");return value;}
    private static Table table(byte[] raw,ClassReader reader,char[] chars,String name,int begin,int length,int[] ranks,int maxLocals,Work work){
        require(length>=2,"EXPECTED_DEBUG_TABLE_HEADER");int count=u2(raw,begin);require(length==2+10*count,"EXPECTED_DEBUG_EXACT_TABLE_EXTENT");List<Row> rows=new ArrayList<>();
        for(int i=0;i<count;i++){
            work.add(1);int p=begin+2+10*i,start=u2(raw,p),end=start+u2(raw,p+2),slot=u2(raw,p+8);
            require(start<ranks.length-1&&end>=start&&end<ranks.length&&ranks[start]>=0&&ranks[end]>=0,"EXPECTED_DEBUG_EXACT_INSTRUCTION_RANGE");
            String variable=utf(reader,p+4,chars),value=utf(reader,p+6,chars);require(name(variable),"EXPECTED_DEBUG_UNQUALIFIED_NAME");
            require(slot<maxLocals,"EXPECTED_DEBUG_LOCAL_SLOT");rows.add(new Row(p,i,ranks[start],ranks[end],slot,variable,value));
        }
        return new Table(name,begin+2,rows);
    }
    private static Map<Tuple,Integer> counted(List<Row> rows){Map<Tuple,Integer> result=new HashMap<>();for(Row r:rows)result.merge(r.tuple(),1,Integer::sum);return result;}
    private static void associate(List<Row> variables,List<Row> types,int maxLocals,Work work){
        Map<Identity,List<Row>> byIdentity=new HashMap<>(),generic=new HashMap<>();
        for(Row row:variables){int w=width(row.value);require(row.slot<=maxLocals-w,"EXPECTED_DEBUG_WIDE_SLOT");row.descriptor=row.value;byIdentity.computeIfAbsent(row.identity(),k->new ArrayList<>()).add(row);}
        for(Row row:types){signature(row.value,work);generic.computeIfAbsent(row.identity(),k->new ArrayList<>()).add(row);}
        for(var entry:generic.entrySet()){
            List<Row> matches=byIdentity.get(entry.getKey()),values=entry.getValue();require(matches!=null&&!matches.isEmpty(),"EXPECTED_DEBUG_ORPHAN_TYPE_ROW");
            require(matches.size()==values.size(),"EXPECTED_DEBUG_GENERIC_MULTIPLICITY");String sig=values.get(0).value,desc=matches.get(0).descriptor;
            require(desc.startsWith("L")||desc.startsWith("["),"EXPECTED_DEBUG_GENERIC_REFERENCE_DESCRIPTOR");
            for(Row row:values){require(sig.equals(row.value),"EXPECTED_DEBUG_AMBIGUOUS_GENERIC_SIGNATURE");row.signature=sig;row.descriptor=desc;}
            for(Row row:matches){require(desc.equals(row.descriptor),"EXPECTED_DEBUG_AMBIGUOUS_GENERIC_DESCRIPTOR");row.signature=sig;}
        }
    }
    private static int primary(Row a,Row b){int v=Integer.compare(a.start,b.start);if(v==0)v=Integer.compare(a.slot,b.slot);if(v==0)v=Integer.compare(a.end-a.start,b.end-b.start);return v;}
    private static void unambiguous(List<Row> rows,Work work){
        List<Row> sorted=new ArrayList<>(rows);sorted.sort((a,b)->{work.add(1);return primary(a,b);});
        for(int i=1;i<sorted.size();i++)if(primary(sorted.get(i-1),sorted.get(i))==0)require(sorted.get(i-1).tuple().equals(sorted.get(i).tuple()),"EXPECTED_DEBUG_CP_TIE_NOT_ADMITTED");
        Map<Integer,List<Row>> slots=new HashMap<>();
        for(Row row:rows)if(row.start<row.end)for(int i=0;i<width(row.descriptor);i++)slots.computeIfAbsent(row.slot+i,k->new ArrayList<>()).add(row);
        for(List<Row> occupied:slots.values()){
            occupied.sort((a,b)->{work.add(1);int v=Integer.compare(a.start,b.start);return v==0?Integer.compare(a.end,b.end):v;});
            for(int i=1;i<occupied.size();i++){Row a=occupied.get(i-1),b=occupied.get(i);if(b.start<a.end&&a.start<b.end)require(a.tuple().equals(b.tuple()),"EXPECTED_DEBUG_OVERLAPPING_LIVE_SLOT");}
        }
    }
    private static Snapshot snapshot(byte[] raw,Work work){
        ClassReader reader=new ClassReader(raw);char[] chars=new char[reader.getMaxStringLength()];int p=reader.header+6;
        int interfaces=u2(raw,p);p+=2+2*interfaces;extent(raw,p,2);int fields=u2(raw,p);p+=2;
        for(int i=0;i<fields;i++){extent(raw,p,8);int count=u2(raw,p+6);p+=8;for(int a=0;a<count;a++){int n=i4(raw,p+2);require(n>=0,"EXPECTED_DEBUG_ATTRIBUTE_LENGTH");extent(raw,p,6+n);p+=6+n;}}
        int methods=u2(raw,p);p+=2;Map<String,Code> codes=new LinkedHashMap<>();Map<String,Map<Tuple,Integer>> rows=new LinkedHashMap<>();
        Set<String> standard=Set.of("StackMapTable","StackMap","LineNumberTable","LocalVariableTable","LocalVariableTypeTable","RuntimeVisibleTypeAnnotations","RuntimeInvisibleTypeAnnotations");
        for(int i=0;i<methods;i++){
            extent(raw,p,8);String key=utf(reader,p+2,chars)+utf(reader,p+4,chars);int count=u2(raw,p+6);p+=8;
            for(int a=0;a<count;a++){
                String attribute=utf(reader,p,chars);int n=i4(raw,p+2);require(n>=0,"EXPECTED_DEBUG_ATTRIBUTE_LENGTH");extent(raw,p,6+n);
                if(attribute.equals("Code")){
                    require(n>=12,"EXPECTED_DEBUG_CODE_HEADER");int start=p+6,len=i4(raw,start+4);require(len>0&&len<=65535&&len<=n-12,"EXPECTED_DEBUG_CODE_EXTENT");
                    int maxStack=u2(raw,start),maxLocals=u2(raw,start+2);byte[] instructions=Arrays.copyOfRange(raw,start+8,start+8+len);int[] offsets=ranks(instructions,work);
                    int at=start+8+len,exceptions=u2(raw,at);at+=2+8*exceptions;extent(raw,at,2);int attrs=u2(raw,at);at+=2;
                    List<Table> tables=new ArrayList<>();List<Row> variables=new ArrayList<>(),types=new ArrayList<>();Map<String,Integer> names=new HashMap<>();boolean opaque=false;
                    for(int x=0;x<attrs;x++){
                        String name=utf(reader,at,chars);int size=i4(raw,at+2);require(size>=0,"EXPECTED_DEBUG_ATTRIBUTE_LENGTH");extent(raw,at,6+size);require(at+6+size<=p+6+n,"EXPECTED_DEBUG_CODE_ATTRIBUTE_EXTENT");
                        require(names.merge(name,1,Integer::sum)==1,"EXPECTED_DEBUG_MULTIPLE_CODE_ATTRIBUTES");opaque|=!standard.contains(name);
                        if(name.equals("LocalVariableTable")||name.equals("LocalVariableTypeTable")){
                            Table table=table(raw,reader,chars,name,at+6,size,offsets,maxLocals,work);tables.add(table);if(name.equals("LocalVariableTable"))variables.addAll(table.rows);else types.addAll(table.rows);
                        }
                        at+=6+size;
                    }
                    require(at==p+6+n,"EXPECTED_DEBUG_COMPLETE_CODE_ATTRIBUTES");associate(variables,types,maxLocals,work);unambiguous(variables,work);unambiguous(types,work);
                    require(codes.putIfAbsent(key,new Code(maxStack,maxLocals,instructions,tables,variables,opaque))==null,"EXPECTED_DEBUG_DUPLICATE_METHOD_CODE");rows.put(key,counted(variables));
                }
                p+=6+n;
            }
        }
        int classAttributes=u2(raw,p);p+=2;
        for(int a=0;a<classAttributes;a++){utf(reader,p,chars);int n=i4(raw,p+2);require(n>=0,"EXPECTED_DEBUG_CLASS_ATTRIBUTE_LENGTH");extent(raw,p,6+n);p+=6+n;}
        require(p==raw.length,"EXPECTED_DEBUG_COMPLETE_CLASS_SUFFIX");
        return new Snapshot(codes,rows);
    }
    private static void identity(String entry,byte[] raw,ShadowCompatCore.ExpectedRole role,String authority){
        require(PROFILE_SHA256.equals(authority)&&role!=null,"EXPECTED_DEBUG_PROFILE_REQUIRED");require(raw!=null&&raw.length>0&&raw.length<=CLASS_LIMIT,"EXPECTED_DEBUG_CLASS_BOUND");
        ShadowCompatCore.validateEntryName(entry);String name=new ClassReader(raw).getClassName();require(entry.equals(name+".class")&&(name.startsWith("com/google/common/")||name.startsWith("com/google/thirdparty/")),"EXPECTED_DEBUG_QUALIFIED_OLD_SOURCE_SCOPE");
    }
    public static void validateOriginalLayout(String entry,byte[] originalOldSource,
                                              ShadowCompatCore.ExpectedRole role,String profileSha){
        identity(entry,originalOldSource,role,profileSha);
        if(role!=ShadowCompatCore.ExpectedRole.KGP_20)snapshot(originalOldSource,new Work());
    }
    public static Projection project(String entry,byte[] originalOldSource,byte[] expectedAfterFrames,
                                      ShadowCompatCore.ExpectedRole role,String profileSha){
        identity(entry,originalOldSource,role,profileSha);identity(entry,expectedAfterFrames,role,profileSha);
        if(role==ShadowCompatCore.ExpectedRole.KGP_20)return new Projection(expectedAfterFrames,0,0);
        Work work=new Work();Snapshot original=snapshot(originalOldSource,work),before=snapshot(expectedAfterFrames,work);
        require(original.rows.equals(before.rows),"EXPECTED_DEBUG_EARLIER_STAGE_RECORDS_CHANGED");require(original.code.keySet().equals(before.code.keySet()),"EXPECTED_DEBUG_EARLIER_METHOD_INVENTORY_CHANGED");
        byte[] result=expectedAfterFrames.clone();List<int[]> spans=new ArrayList<>();int changed=0,moved=0;
        for(Code method:before.code.values())for(Table table:method.tables){
            List<Row> sorted=new ArrayList<>(table.rows);sorted.sort((a,b)->{work.add(1);return primary(a,b);});boolean differs=false;
            for(int i=0;i<sorted.size();i++)if(sorted.get(i).ordinal!=i){differs=true;moved++;}
            if(!differs)continue;require(!method.opaque,"EXPECTED_DEBUG_OPAQUE_CODE_ATTRIBUTE");changed++;spans.add(new int[]{table.rowsStart,table.rowsStart+10*table.rows.size()});
            for(int i=0;i<sorted.size();i++)System.arraycopy(expectedAfterFrames,sorted.get(i).offset,result,table.rowsStart+10*i,10);
        }
        if(changed==0)return new Projection(expectedAfterFrames,0,0);
        spans.sort((a,b)->Integer.compare(a[0],b[0]));int cursor=0;
        for(int[] span:spans){require(span[0]>=cursor,"EXPECTED_DEBUG_ROW_SPAN_OVERLAP");for(int i=cursor;i<span[0];i++){work.add(1);require(result[i]==expectedAfterFrames[i],"EXPECTED_DEBUG_NON_ROW_BYTE_CHANGED");}cursor=span[1];}
        for(int i=cursor;i<result.length;i++){work.add(1);require(result[i]==expectedAfterFrames[i],"EXPECTED_DEBUG_NON_ROW_BYTE_CHANGED");}
        Snapshot after=snapshot(result,work);require(before.rows.equals(after.rows)&&before.code.keySet().equals(after.code.keySet()),"EXPECTED_DEBUG_FULL_RECORD_MULTISET_CHANGED");
        for(String key:before.code.keySet()){Code a=before.code.get(key),b=after.code.get(key);require(a.maxStack==b.maxStack&&a.maxLocals==b.maxLocals&&Arrays.equals(a.instructions,b.instructions),"EXPECTED_DEBUG_CODE_OR_MAX_CHANGED");}
        return new Projection(result,changed,moved);
    }
}
