/* SPDX-License-Identifier: Apache-2.0
 * CaseOps expected-only singleton reference provenance adapter.
 * This is not a general verifier or upstream build reproduction.
 */
package ai.caseops.compat;

import java.util.*;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.Type;
import org.objectweb.asm.tree.*;

public final class ExpectedReferenceTightening {
    private ExpectedReferenceTightening() {}
    public static final String POLICY_SHA256="535e096be5b61f46be4486b332749749760e148df249cb3d2bae5821fd4b17db";
    public static final String LIST_CAPACITY_POLICY_SHA256="07fded0393dd52e24cb6ddb8d968a408a872d1986a24bbe3d1b53cb943a49d0a";
    private static final int CLASS_LIMIT=2097152;
    private static final long WORK_LIMIT=4_000_000L;
    private static void need(boolean ok,String why){if(!ok)throw new ShadowCompatCore.Refusal(why);}
    static final class Work {long n;void add(long k){need(k>=0&&n<=WORK_LIMIT-k,"EXPECTED_REFERENCE_WORK_BOUND");n+=k;}}
    private static final Map<String,Class<?>> JDK=Map.of("java/lang/Object",Object.class,"java/util/Map",java.util.Map.class,"java/util/HashMap",java.util.HashMap.class);
    public static void verifyPinnedJdkRegistry(){
        need(Runtime.version().feature()==21&&System.getProperty("java.runtime.version","").startsWith(ShadowCompatCore.REQUIRED_JDK),"EXPECTED_REFERENCE_PINNED_JDK21");
        for(var item:JDK.entrySet())need(item.getValue().getClassLoader()==null&&item.getValue().getModule()==Object.class.getModule()&&item.getValue().getModule().getName().equals("java.base")&&item.getValue().getName().replace('.','/').equals(item.getKey()),"EXPECTED_REFERENCE_BOOTSTRAP_METADATA_ONLY");
        need(Arrays.asList(java.util.HashMap.class.getInterfaces()).contains(java.util.Map.class),"EXPECTED_REFERENCE_DIRECT_HASHMAP_MAP");
        need(java.util.Map.class.isAssignableFrom(java.util.HashMap.class)&&Object.class.isAssignableFrom(java.util.Map.class),"EXPECTED_REFERENCE_ACTUAL_JDK_ASSIGNABILITY");
    }

    private static final Map<String,Class<?>> LIST_JDK=Map.of("java/lang/Object",Object.class,"java/util/Map",java.util.Map.class,"java/util/HashMap",java.util.HashMap.class,"java/util/List",java.util.List.class,"java/util/ArrayList",java.util.ArrayList.class);
    public static void verifyListCapacityJdkRegistry(){
        verifyPinnedJdkRegistry();
        for(var item:LIST_JDK.entrySet())need(item.getValue().getClassLoader()==null&&item.getValue().getModule()==Object.class.getModule()&&item.getValue().getModule().getName().equals("java.base")&&item.getValue().getName().replace('.','/').equals(item.getKey()),"EXPECTED_LIST_REFERENCE_BOOTSTRAP_METADATA_ONLY");
        need(Arrays.asList(java.util.ArrayList.class.getInterfaces()).contains(java.util.List.class),"EXPECTED_LIST_REFERENCE_DIRECT_ARRAYLIST_LIST");
        need(java.util.List.class.isAssignableFrom(java.util.ArrayList.class)&&Object.class.isAssignableFrom(java.util.List.class),"EXPECTED_LIST_REFERENCE_ACTUAL_JDK_ASSIGNABILITY");
    }
    public static final class Projection {
        private final byte[] bytes;private final int frames,types,entries;
        private Projection(byte[] b,int f,int t,int e){bytes=b.clone();frames=f;types=t;entries=e;}
        public byte[] bytes(){return bytes.clone();}public int changedFrames(){return frames;}public int changedTypes(){return types;}public int patchedRawEntries(){return entries;}
    }
    private static void extent(byte[] b,int p,int n){need(p>=0&&n>=0&&p<=b.length-n,"EXPECTED_REFERENCE_RAW_EXTENT");}
    private static int u2(byte[] b,int p){extent(b,p,2);return (b[p]&255)<<8|(b[p+1]&255);}
    private static int i4(byte[] b,int p){extent(b,p,4);return (b[p]&255)<<24|(b[p+1]&255)<<16|(b[p+2]&255)<<8|(b[p+3]&255);}
    private static void put2(byte[] b,int p,int n){extent(b,p,2);need(n>0&&n<=65535,"EXPECTED_REFERENCE_CP_INDEX");b[p]=(byte)(n>>>8);b[p+1]=(byte)n;}
    private static final class Ref {
        final Object value;final int cpOffset;
        Ref(Object value,int cpOffset){this.value=value;this.cpOffset=cpOffset;}
    }
    private record RawFrame(int rank,List<Ref> locals,List<Ref> stack){}
    private record RawMethod(int maxStack,int maxLocals,byte[] code,List<RawFrame> frames,boolean opaque){}
    private static final class At {int p;At(int p){this.p=p;}}
    private static Ref verification(byte[] b,At at,int end,ClassReader reader,char[] chars){
        extent(b,at.p,1);int tag=b[at.p++]&255;need(tag<=8,"EXPECTED_REFERENCE_VERIFICATION_TAG");
        if(tag==7){need(at.p<=end-2,"EXPECTED_REFERENCE_OBJECT_ENTRY_EXTENT");int offset=at.p;String name=reader.readClass(at.p,chars);at.p+=2;need(name!=null,"EXPECTED_REFERENCE_OBJECT_CP");return new Ref(name,offset);}
        if(tag==8){need(at.p<=end-2,"EXPECTED_REFERENCE_UNINITIALIZED_EXTENT");int offset=u2(b,at.p);at.p+=2;return new Ref(List.of("uninitialized",offset),-1);}
        return new Ref(Integer.valueOf(tag),-1);
    }
    private static List<Ref> initial(String name,String desc,int access){
        List<Ref> result=new ArrayList<>();if((access&Opcodes.ACC_STATIC)==0)result.add(new Ref(name.equals("<init>")?Opcodes.UNINITIALIZED_THIS:"@this",-1));
        for(Type type:Type.getArgumentTypes(desc))result.add(new Ref(switch(type.getSort()){
            case Type.BOOLEAN,Type.BYTE,Type.CHAR,Type.SHORT,Type.INT->Opcodes.INTEGER;
            case Type.FLOAT->Opcodes.FLOAT;case Type.LONG->Opcodes.LONG;case Type.DOUBLE->Opcodes.DOUBLE;
            case Type.OBJECT->type.getInternalName();case Type.ARRAY->type.getDescriptor();default->throw new ShadowCompatCore.Refusal("EXPECTED_REFERENCE_PARAMETER_DESCRIPTOR");},-1));
        return result;
    }
    private static List<RawFrame> frames(byte[] b,int begin,int size,ClassReader reader,char[] chars,int[] ranks,List<Ref> initial,Work work){
        extent(b,begin,size);need(size>=2,"EXPECTED_REFERENCE_STACKMAP_HEADER");int end=begin+size;At at=new At(begin);int count=u2(b,at.p);at.p+=2;int previous=-1;
        List<Ref> locals=new ArrayList<>(initial);List<RawFrame> result=new ArrayList<>();
        for(int i=0;i<count;i++){
            work.add(1);need(at.p<end,"EXPECTED_REFERENCE_FRAME_HEADER");int kind=b[at.p++]&255,delta;List<Ref> stack=new ArrayList<>();
            if(kind<=63)delta=kind;
            else if(kind<=127){delta=kind-64;stack.add(verification(b,at,end,reader,chars));}
            else if(kind==247){delta=u2(b,at.p);at.p+=2;stack.add(verification(b,at,end,reader,chars));}
            else if(kind>=248&&kind<=250){delta=u2(b,at.p);at.p+=2;int chop=251-kind;need(chop<=locals.size(),"EXPECTED_REFERENCE_CHOP_EXTENT");locals=new ArrayList<>(locals.subList(0,locals.size()-chop));}
            else if(kind==251){delta=u2(b,at.p);at.p+=2;}
            else if(kind>=252&&kind<=254){delta=u2(b,at.p);at.p+=2;locals=new ArrayList<>(locals);for(int j=0;j<kind-251;j++)locals.add(verification(b,at,end,reader,chars));}
            else if(kind==255){delta=u2(b,at.p);at.p+=2;int n=u2(b,at.p);at.p+=2;locals=new ArrayList<>();for(int j=0;j<n;j++)locals.add(verification(b,at,end,reader,chars));n=u2(b,at.p);at.p+=2;for(int j=0;j<n;j++)stack.add(verification(b,at,end,reader,chars));}
            else throw new ShadowCompatCore.Refusal("EXPECTED_REFERENCE_RESERVED_FRAME_KIND");
            int offset=previous+delta+1;need(offset>=0&&offset<ranks.length-1&&ranks[offset]>=0,"EXPECTED_REFERENCE_FRAME_OPCODE_BOUNDARY");previous=offset;
            result.add(new RawFrame(ranks[offset],List.copyOf(locals),List.copyOf(stack)));need(at.p<=end,"EXPECTED_REFERENCE_FRAME_ATTRIBUTE_EXTENT");
        }
        need(at.p==end,"EXPECTED_REFERENCE_COMPLETE_STACKMAP");return result;
    }
    private static Map<String,RawMethod> rawMethods(byte[] b,Work work){
        ClassReader r=new ClassReader(b);char[] chars=new char[r.getMaxStringLength()];int p=r.header+6;p+=2+2*u2(b,p);
        int fields=u2(b,p);p+=2;for(int i=0;i<fields;i++){work.add(1);int count=u2(b,p+6);p+=8;for(int j=0;j<count;j++){int n=i4(b,p+2);need(n>=0,"EXPECTED_REFERENCE_FIELD_ATTRIBUTE_LENGTH");extent(b,p,6+n);p+=6+n;}}
        int methods=u2(b,p);p+=2;Map<String,RawMethod> result=new LinkedHashMap<>();
        Set<String> known=Set.of("StackMapTable","LineNumberTable","LocalVariableTable","LocalVariableTypeTable","RuntimeVisibleTypeAnnotations","RuntimeInvisibleTypeAnnotations");
        for(int i=0;i<methods;i++){
            work.add(1);int access=u2(b,p);String name=r.readUTF8(p+2,chars),desc=r.readUTF8(p+4,chars);int attrs=u2(b,p+6);p+=8;
            for(int j=0;j<attrs;j++){
                String attr=r.readUTF8(p,chars);int n=i4(b,p+2);need(n>=0,"EXPECTED_REFERENCE_METHOD_ATTRIBUTE_LENGTH");extent(b,p,6+n);
                if("Code".equals(attr)){
                    int data=p+6,end=data+n;need(n>=12,"EXPECTED_REFERENCE_CODE_HEADER");int maxStack=u2(b,data),maxLocals=u2(b,data+2),len=i4(b,data+4);need(len>0&&len<=65535&&len<=n-12,"EXPECTED_REFERENCE_CODE_LENGTH");
                    byte[] code=Arrays.copyOfRange(b,data+8,data+8+len);int[] ranks=ExpectedLocalVariableOrdering.ranks(code,new ExpectedLocalVariableOrdering.Work());int q=data+8+len;q+=2+8*u2(b,q);need(q<=end-2,"EXPECTED_REFERENCE_EXCEPTION_EXTENT");int count=u2(b,q);q+=2;
                    List<RawFrame> stack=List.of();Set<String> seen=new HashSet<>();boolean opaque=false;
                    for(int k=0;k<count;k++){work.add(1);String ca=r.readUTF8(q,chars);int z=i4(b,q+2);need(z>=0&&q<=end-6-z,"EXPECTED_REFERENCE_CODE_ATTRIBUTE_LENGTH");need(seen.add(ca),"EXPECTED_REFERENCE_MULTIPLE_CODE_ATTRIBUTES");opaque|=!known.contains(ca);if("StackMapTable".equals(ca))stack=frames(b,q+6,z,r,chars,ranks,initial(name,desc,access),work);q+=6+z;}
                    need(q==end,"EXPECTED_REFERENCE_COMPLETE_CODE");need(result.putIfAbsent(name+desc,new RawMethod(maxStack,maxLocals,code,stack,opaque))==null,"EXPECTED_REFERENCE_DUPLICATE_CODE");
                }p+=6+n;
            }
        }
        int attrs=u2(b,p);p+=2;for(int i=0;i<attrs;i++){int n=i4(b,p+2);need(n>=0,"EXPECTED_REFERENCE_CLASS_ATTRIBUTE_LENGTH");extent(b,p,6+n);p+=6+n;}need(p==b.length,"EXPECTED_REFERENCE_COMPLETE_CLASS");return result;
    }
    private record Handler(int start,int end,int target){}
    private static int target(LabelNode label,IdentityHashMap<AbstractInsnNode,Integer> at,int count,boolean end){Integer p=at.get(label);need(p!=null&&p>=0&&(p<count||end&&p==count),"EXPECTED_REFERENCE_SOURCE_LABEL");return p;}
    private static int[] next(AbstractInsnNode node,int p,int count,IdentityHashMap<AbstractInsnNode,Integer> at){
        int op=node.getOpcode();need(op!=Opcodes.JSR&&op!=Opcodes.RET,"EXPECTED_REFERENCE_SUBROUTINE_UNSUPPORTED");
        if(node instanceof JumpInsnNode jump){int t=target(jump.label,at,count,false);if(op==Opcodes.GOTO)return new int[]{t};need((op>=Opcodes.IFEQ&&op<=Opcodes.IF_ACMPNE)||op==Opcodes.IFNULL||op==Opcodes.IFNONNULL,"EXPECTED_REFERENCE_JUMP_KIND");need(p+1<count,"EXPECTED_REFERENCE_CONDITIONAL_END");return new int[]{t,p+1};}
        if(node instanceof TableSwitchInsnNode table){int[] a=new int[table.labels.size()+1];a[0]=target(table.dflt,at,count,false);for(int i=0;i<table.labels.size();i++)a[i+1]=target(table.labels.get(i),at,count,false);return a;}
        if(node instanceof LookupSwitchInsnNode lookup){need(lookup.keys.size()==lookup.labels.size(),"EXPECTED_REFERENCE_SWITCH_SHAPE");int[] a=new int[lookup.labels.size()+1];a[0]=target(lookup.dflt,at,count,false);for(int i=0;i<lookup.labels.size();i++)a[i+1]=target(lookup.labels.get(i),at,count,false);return a;}
        if(op==Opcodes.ATHROW||op>=Opcodes.IRETURN&&op<=Opcodes.RETURN)return new int[0];need(op>=0&&op<=Opcodes.IFNONNULL&&p+1<count,"EXPECTED_REFERENCE_FALLTHROUGH");return new int[]{p+1};
    }
    static boolean[] reachableWithout(int[][] next,List<int[]> handlers,int excluded,Work work){
        boolean[] reached=new boolean[next.length];boolean excludedVisited=false;ArrayDeque<Integer> q=new ArrayDeque<>();q.add(0);
        while(!q.isEmpty()){work.add(1);int at=q.removeFirst();if(at==excluded){if(excludedVisited)continue;excludedVisited=true;for(int[] h:handlers){work.add(1);need(h.length==3&&h[0]>=0&&h[0]<h[1]&&h[1]<=next.length&&h[2]>=0&&h[2]<next.length,"EXPECTED_REFERENCE_HANDLER_BOUND");if(at>=h[0]&&at<h[1])q.add(h[2]);}continue;}if(reached[at])continue;reached[at]=true;for(int t:next[at]){need(t>=0&&t<next.length,"EXPECTED_REFERENCE_CFG_TARGET");q.add(t);}for(int[] h:handlers){work.add(1);need(h.length==3&&h[0]>=0&&h[0]<h[1]&&h[1]<=next.length&&h[2]>=0&&h[2]<next.length,"EXPECTED_REFERENCE_HANDLER_BOUND");if(at>=h[0]&&at<h[1])q.add(h[2]);}}
        return reached;
    }
    static boolean dominatesExistingFrame(boolean[] full,boolean[] bypass,int writer,int frame){
        need(full.length==bypass.length&&writer>=0&&writer<full.length&&frame>=0&&frame<full.length,"EXPECTED_REFERENCE_DOMINANCE_INDEX");
        return full[writer]&&full[frame]&&writer!=frame&&!bypass[frame];
    }
    private static int slots(List<Ref> locals){int n=0;for(Ref ref:locals)n+=Objects.equals(ref.value,Opcodes.LONG)||Objects.equals(ref.value,Opcodes.DOUBLE)?2:1;return n;}
    private static int parameters(MethodNode m){int n=(m.access&Opcodes.ACC_STATIC)==0?1:0;for(Type t:Type.getArgumentTypes(m.desc))n+=t.getSize();return n;}
    private static boolean literalInt(AbstractInsnNode node){
        int op=node.getOpcode();return op>=Opcodes.ICONST_M1&&op<=Opcodes.ICONST_5
            ||node instanceof IntInsnNode&&(op==Opcodes.BIPUSH||op==Opcodes.SIPUSH)
            ||node instanceof LdcInsnNode literal&&literal.cst instanceof Integer;
    }
    private static String producer(List<AbstractInsnNode> real,int p,boolean listCapacity){
        Map<String,Class<?>> registry=listCapacity?LIST_JDK:JDK;
        if(!(real.get(p)instanceof VarInsnNode store)||store.getOpcode()!=Opcodes.ASTORE)return null;
        if(p>=2&&real.get(p-1).getOpcode()==Opcodes.DUP&&real.get(p-2)instanceof FieldInsnNode field&&field.getOpcode()==Opcodes.GETSTATIC){Type t=Type.getType(field.desc);if(t.getSort()==Type.OBJECT&&registry.containsKey(t.getInternalName()))return t.getInternalName();}
        if(p>=3&&real.get(p-1)instanceof MethodInsnNode init&&init.getOpcode()==Opcodes.INVOKESPECIAL&&!init.itf&&init.name.equals("<init>")&&init.desc.equals("()V")&&real.get(p-2).getOpcode()==Opcodes.DUP&&real.get(p-3)instanceof TypeInsnNode create&&create.getOpcode()==Opcodes.NEW&&create.desc.equals(init.owner)&&registry.containsKey(create.desc))return create.desc;
        if(listCapacity&&p>=4&&real.get(p-1)instanceof MethodInsnNode init&&init.getOpcode()==Opcodes.INVOKESPECIAL&&!init.itf&&init.name.equals("<init>")&&init.desc.equals("(I)V")&&literalInt(real.get(p-2))&&real.get(p-3).getOpcode()==Opcodes.DUP&&real.get(p-4)instanceof TypeInsnNode create&&create.getOpcode()==Opcodes.NEW&&create.desc.equals(init.owner)&&(create.desc.equals("java/util/ArrayList")||create.desc.equals("java/util/HashMap")))return create.desc;
        return null;
    }
    private static int producerStart(List<AbstractInsnNode> real,int p,boolean listCapacity){return real.get(p-1).getOpcode()==Opcodes.DUP?p-2:listCapacity&&real.get(p-1)instanceof MethodInsnNode init&&init.desc.equals("(I)V")?p-4:p-3;}
    private static Map<Integer,String> method(MethodNode method,RawMethod raw,Work work,boolean listCapacity){
        Map<String,Class<?>> registry=listCapacity?LIST_JDK:JDK;
        need(method.maxStack==raw.maxStack&&method.maxLocals==raw.maxLocals,"EXPECTED_REFERENCE_MAX_PARSER_PARITY");
        List<AbstractInsnNode> real=new ArrayList<>();IdentityHashMap<AbstractInsnNode,Integer> at=new IdentityHashMap<>();Map<Integer,FrameNode> expanded=new HashMap<>();
        for(AbstractInsnNode node:method.instructions){at.put(node,real.size());if(node.getOpcode()>=0)real.add(node);if(node instanceof FrameNode f)need(expanded.put(real.size(),f)==null,"EXPECTED_REFERENCE_DUPLICATE_FRAME");}
        int count=real.size();need(count>0&&count<=65535,"EXPECTED_REFERENCE_INSTRUCTION_BOUND");int[][] next=new int[count][];int[] writers=new int[method.maxLocals];Arrays.fill(writers,-1);List<int[]> handlers=new ArrayList<>();
        for(TryCatchBlockNode h:method.tryCatchBlocks)handlers.add(new int[]{target(h.start,at,count,false),target(h.end,at,count,true),target(h.handler,at,count,false)});
        for(int i=0;i<count;i++){work.add(1);AbstractInsnNode node=real.get(i);int op=node.getOpcode();next[i]=next(node,i,count,at);int slot=-1,width=1;
            if(node instanceof VarInsnNode var&&op>=Opcodes.ISTORE&&op<=Opcodes.ASTORE){slot=var.var;width=op==Opcodes.LSTORE||op==Opcodes.DSTORE?2:1;}
            else if(node instanceof IincInsnNode inc)slot=inc.var;
            if(slot>=0){need(slot<=writers.length-width,"EXPECTED_REFERENCE_WRITE_SLOT_EXTENT");for(int s=slot;s<slot+width;s++)writers[s]=writers[s]==-1?i:-2;}
        }
        need(expanded.size()==raw.frames.size(),"EXPECTED_REFERENCE_FRAME_INVENTORY_PARITY");
        boolean[] fullReachable=reachableWithout(next,handlers,-1,work);
        Map<Integer,String> proposed=new HashMap<>();Set<Integer> forbidden=new HashSet<>();Map<Integer,boolean[]> dominance=new HashMap<>();int parameterSlots=parameters(method);
        // Every use of one physical CP-u2 operand is inspected, including
        // compressed-frame inheritance and stack uses. No hidden wider patch.
        for(RawFrame f:raw.frames){
            FrameNode asm=expanded.get(f.rank);need(asm!=null&&asm.type==Opcodes.F_NEW,"EXPECTED_REFERENCE_FRAME_RANK_PARITY");
            List<Object> a=asm.local==null?List.of():asm.local,b=asm.stack==null?List.of():asm.stack;
            need(a.size()==f.locals.size()&&b.size()==f.stack.size(),"EXPECTED_REFERENCE_FRAME_SHAPE_PARITY");
            int slot=0;
            for(int i=0;i<f.locals.size();i++){
                Ref ref=f.locals.get(i);Object value=ref.value;Object av=a.get(i);
                if(!(value instanceof List<?>)&&!Objects.equals(value,"@this"))need(Objects.equals(value,av),"EXPECTED_REFERENCE_FRAME_LOCAL_PARITY");
                String desired=null;
                if(ref.cpOffset>=0&&value instanceof String old&&slot>=parameterSlots&&slot<writers.length&&writers[slot]>=0&&registry.containsKey(old)){
                    int writer=writers[slot];String type=producer(real,writer,listCapacity);
                    if(type!=null&&!type.equals(old)&&registry.get(old).isAssignableFrom(registry.get(type))){
                        boolean[] bypass=dominance.computeIfAbsent(writer,x->reachableWithout(next,handlers,x,work));
                        int start=producerStart(real,writer,listCapacity);boolean block=true;
                        for(int p=start+1;p<=writer;p++)for(int from=0;from<count;from++){work.add(1);for(int t:next[from]){work.add(1);if(t==p&&from!=p-1)block=false;}for(int[] h:handlers){work.add(1);if(h[2]==p)block=false;}}
                        if(dominatesExistingFrame(fullReachable,bypass,writer,f.rank)&&block)desired=type;
                    }
                }
                if(ref.cpOffset>=0){if(desired==null)forbidden.add(ref.cpOffset);else{String prior=proposed.putIfAbsent(ref.cpOffset,desired);if(prior!=null&&!prior.equals(desired))forbidden.add(ref.cpOffset);}}
                slot+=Objects.equals(value,Opcodes.LONG)||Objects.equals(value,Opcodes.DOUBLE)?2:1;
            }
            need(slot<=method.maxLocals,"EXPECTED_REFERENCE_LOCAL_SLOT_BOUND");
            for(int i=0;i<f.stack.size();i++){Ref ref=f.stack.get(i);if(ref.cpOffset>=0)forbidden.add(ref.cpOffset);if(!(ref.value instanceof List<?>))need(Objects.equals(ref.value,b.get(i)),"EXPECTED_REFERENCE_FRAME_STACK_PARITY");}
        }
        for(int p:forbidden)proposed.remove(p);if(!proposed.isEmpty())need(!raw.opaque,"EXPECTED_REFERENCE_OPAQUE_CODE_ATTRIBUTE");return proposed;
    }
    public static Projection project(String entry,byte[] expectedAfterFrames,ShadowCompatCore.ExpectedRole role,String policy){
        boolean listCapacity=LIST_CAPACITY_POLICY_SHA256.equals(policy);
        need((POLICY_SHA256.equals(policy)||listCapacity)&&policy.matches("[0-9a-f]{64}")&&role!=null,"EXPECTED_REFERENCE_POLICY_REQUIRED");need(expectedAfterFrames!=null&&expectedAfterFrames.length>0&&expectedAfterFrames.length<=CLASS_LIMIT,"EXPECTED_REFERENCE_CLASS_BOUND");
        ShadowCompatCore.validateEntryName(entry);ClassReader reader=new ClassReader(expectedAfterFrames);String name=reader.getClassName();need(entry.equals(name+".class")&&(name.startsWith("com/google/common/")||name.startsWith("com/google/thirdparty/")),"EXPECTED_REFERENCE_SOURCE_SCOPE");
        if(role==ShadowCompatCore.ExpectedRole.KGP_20)return new Projection(expectedAfterFrames,0,0,0);if(listCapacity)verifyListCapacityJdkRegistry();else verifyPinnedJdkRegistry();Work work=new Work();Map<String,RawMethod> before=rawMethods(expectedAfterFrames,work);
        ClassNode tree=new ClassNode(Opcodes.ASM9);reader.accept(tree,ClassReader.EXPAND_FRAMES);Map<Integer,String> changes=new HashMap<>();
        for(MethodNode m:tree.methods){RawMethod raw=before.get(m.name+m.desc);if(raw!=null)changes.putAll(method(m,raw,work,listCapacity));}
        if(changes.isEmpty())return new Projection(expectedAfterFrames,0,0,0);
        Map<String,Integer> cp=new HashMap<>();char[] chars=new char[reader.getMaxStringLength()];for(int i=1;i<reader.getItemCount();i++){int p=reader.getItem(i);if(p>0&&reader.readByte(p-1)==7)cp.putIfAbsent(reader.readUTF8(p,chars),i);}
        byte[] result=expectedAfterFrames.clone();Set<Integer> permitted=new HashSet<>();for(var change:changes.entrySet()){Integer index=cp.get(change.getValue());need(index!=null,"EXPECTED_REFERENCE_EXISTING_CP_CLASS_REQUIRED");put2(result,change.getKey(),index);permitted.add(change.getKey());permitted.add(change.getKey()+1);}
        for(int i=0;i<result.length;i++){work.add(1);need(permitted.contains(i)||result[i]==expectedAfterFrames[i],"EXPECTED_REFERENCE_NON_FRAME_OPERAND_CHANGED");}
        Map<String,RawMethod> after=rawMethods(result,work);need(before.keySet().equals(after.keySet()),"EXPECTED_REFERENCE_METHOD_INVENTORY_CHANGED");int changedFrames=0,changedTypes=0;
        for(String key:before.keySet()){
            RawMethod a=before.get(key),b=after.get(key);need(a.maxStack==b.maxStack&&a.maxLocals==b.maxLocals&&Arrays.equals(a.code,b.code)&&a.frames.size()==b.frames.size(),"EXPECTED_REFERENCE_CODE_MAX_TOPOLOGY_CHANGED");
            for(int i=0;i<a.frames.size();i++){RawFrame x=a.frames.get(i),y=b.frames.get(i);need(x.rank==y.rank&&x.locals.size()==y.locals.size()&&x.stack.size()==y.stack.size(),"EXPECTED_REFERENCE_FRAME_TOPOLOGY_CHANGED");boolean changed=false;
                for(int j=0;j<x.locals.size();j++){Ref old=x.locals.get(j),now=y.locals.get(j);String wanted=changes.get(old.cpOffset);need(old.cpOffset==now.cpOffset&&Objects.equals(now.value,wanted==null?old.value:wanted),"EXPECTED_REFERENCE_UNPLANNED_LOCAL_CHANGE");if(wanted!=null){changed=true;changedTypes++;}}
                for(int j=0;j<x.stack.size();j++)need(Objects.equals(x.stack.get(j).value,y.stack.get(j).value),"EXPECTED_REFERENCE_STACK_CHANGED");if(changed)changedFrames++;
            }
        }
        return new Projection(result,changedFrames,changedTypes,changes.size());
    }

    public static final String PROGRAM_STACK_JOIN_POLICY_SHA256="00933435e66f210a1a418dff68b2afb127a325b40e399c988a79b04e15ae7d9b";
    static final String PROGRAM_OUTER="com/google/common/collect/AbstractMapBasedMultimap";
    static final String PROGRAM_RANDOM=PROGRAM_OUTER+"$RandomAccessWrappedList",PROGRAM_LIST=PROGRAM_OUTER+"$WrappedList",PROGRAM_COLLECTION=PROGRAM_OUTER+"$WrappedCollection";
    static final String PROGRAM_DESC="(Ljava/lang/Object;Ljava/util/List;L"+PROGRAM_COLLECTION+";)Ljava/util/List;";
    private static final Map<String,String> PINNED_PROGRAM_HEADERS=Map.of(PROGRAM_RANDOM,"99df89dd46cdbf79af78ac334afc547673f4f4147ce0a291e28e75d0e6a82305",PROGRAM_LIST,"25f7a09d3fbbab8b761d05d9fd66c2d24680b2ad972e3276b754ce04a6087f95",PROGRAM_COLLECTION,"058765e6385d57f616dc7a3a8ff86d873994e2407d2481c0e5e839a707309413");
    public static Set<String> requiredProgramHeaderEntries(){Set<String> out=new HashSet<>();for(String name:PINNED_PROGRAM_HEADERS.keySet())out.add(name+".class");return Set.copyOf(out);}
    public static final class ProgramHeaders {
        private final boolean synthetic;
        private ProgramHeaders(boolean synthetic){this.synthetic=synthetic;}
    }
    private static ProgramHeaders checkProgramHeaders(Map<String,byte[]> headers,boolean synthetic){
        need(headers!=null&&headers.keySet().equals(requiredProgramHeaderEntries()),"EXPECTED_PROGRAM_HEADERS_COMPLETE_FIXED_INVENTORY");
        for(String name:PINNED_PROGRAM_HEADERS.keySet()){
            byte[] raw=headers.get(name+".class");need(raw!=null&&raw.length>0&&raw.length<=CLASS_LIMIT,"EXPECTED_PROGRAM_HEADER_CLASS_BOUND");
            if(!synthetic)need(ShadowCompatCore.sha256(raw).equals(PINNED_PROGRAM_HEADERS.get(name)),"EXPECTED_PROGRAM_HEADER_IMMUTABLE_CLASS_SHA");
            ClassReader reader=new ClassReader(raw);need(reader.getClassName().equals(name),"EXPECTED_PROGRAM_HEADER_PATH_IDENTITY");
            String parent=name.equals(PROGRAM_RANDOM)?PROGRAM_LIST:name.equals(PROGRAM_LIST)?PROGRAM_COLLECTION:"java/util/AbstractCollection";
            List<String> interfaces=name.equals(PROGRAM_RANDOM)?List.of("java/util/RandomAccess"):name.equals(PROGRAM_LIST)?List.of("java/util/List"):List.of();
            need(reader.getAccess()==32&&reader.getSuperName().equals(parent)&&Arrays.asList(reader.getInterfaces()).equals(interfaces),"EXPECTED_PROGRAM_HEADER_DIRECT_HIERARCHY");
        }
        return new ProgramHeaders(synthetic);
    }
    public static ProgramHeaders pinnedProgramHeaders(Map<String,byte[]> headers,String policy){need(PROGRAM_STACK_JOIN_POLICY_SHA256.equals(policy),"EXPECTED_PROGRAM_STACK_POLICY_REQUIRED");return checkProgramHeaders(headers,false);}
    static ProgramHeaders fixtureProgramHeaders(Map<String,byte[]> headers){return checkProgramHeaders(headers,true);}
    public static Projection projectProgramStackJoin(String entry,byte[] expected,ShadowCompatCore.ExpectedRole role,ProgramHeaders headers,String policy){
        need(PROGRAM_STACK_JOIN_POLICY_SHA256.equals(policy)&&role!=null,"EXPECTED_PROGRAM_STACK_POLICY_REQUIRED");
        need(expected!=null&&expected.length>0&&expected.length<=CLASS_LIMIT,"EXPECTED_PROGRAM_STACK_CLASS_BOUND");ShadowCompatCore.validateEntryName(entry);
        if(role!=ShadowCompatCore.ExpectedRole.COMPILER_20||!entry.equals(PROGRAM_OUTER+".class"))return new Projection(expected,0,0,0);
        need(headers!=null&&!headers.synthetic,"EXPECTED_PROGRAM_PRODUCTION_PINNED_HEADERS_REQUIRED");return programStackJoin(expected);
    }
    static Projection fixtureProgramStackJoin(byte[] expected,ProgramHeaders headers){need(headers!=null&&headers.synthetic,"EXPECTED_PROGRAM_SYNTHETIC_FIXTURE_BOUNDARY");return programStackJoin(expected);}
    private static int programRank(InsnList instructions,LabelNode target){int rank=0;for(AbstractInsnNode instruction:instructions){if(instruction==target)return rank;if(instruction.getOpcode()>=0)rank++;}throw new ShadowCompatCore.Refusal("EXPECTED_PROGRAM_BRANCH_LABEL_IDENTITY");}
    private static Projection programStackJoin(byte[] expected){
        need(expected!=null&&expected.length>0&&expected.length<=CLASS_LIMIT,"EXPECTED_PROGRAM_STACK_CLASS_BOUND");Work work=new Work();ClassReader reader=new ClassReader(expected);need(reader.getClassName().equals(PROGRAM_OUTER),"EXPECTED_PROGRAM_STACK_CLASS_IDENTITY");Map<String,RawMethod> before=rawMethods(expected,work);ClassNode tree=new ClassNode(Opcodes.ASM9);reader.accept(tree,ClassReader.EXPAND_FRAMES);MethodNode target=null;
        for(MethodNode method:tree.methods)if(method.name.equals("wrapList")&&method.desc.equals(PROGRAM_DESC)){need(target==null,"EXPECTED_PROGRAM_UNIQUE_TARGET_METHOD");target=method;}
        need(target!=null&&target.access==16&&target.maxStack==6&&target.maxLocals==4&&target.tryCatchBlocks.isEmpty(),"EXPECTED_PROGRAM_EXACT_TARGET_METHOD");
        List<AbstractInsnNode> real=new ArrayList<>();for(AbstractInsnNode instruction:target.instructions){work.add(1);if(instruction.getOpcode()>=0)real.add(instruction);}
        int[] opcodes={25,193,153,187,89,25,25,25,25,183,167,187,89,25,25,25,25,183,176};need(real.size()==opcodes.length,"EXPECTED_PROGRAM_EXACT_TWO_PRODUCER_SHAPE");
        for(int i=0;i<opcodes.length;i++){work.add(1);need(real.get(i).getOpcode()==opcodes[i],"EXPECTED_PROGRAM_EXACT_PRODUCER_OPCODE");}
        int[][] variables={{0,2},{5,0},{6,1},{7,2},{8,3},{13,0},{14,1},{15,2},{16,3}};
        for(int[] pair:variables)need(real.get(pair[0])instanceof VarInsnNode variable&&variable.var==pair[1],"EXPECTED_PROGRAM_EXACT_PRODUCER_LOCAL");
        need(real.get(1)instanceof TypeInsnNode test&&test.desc.equals("java/util/RandomAccess"),"EXPECTED_PROGRAM_EXACT_BRANCH_TEST");
        need(real.get(2)instanceof JumpInsnNode branch&&programRank(target.instructions,branch.label)==11&&real.get(10)instanceof JumpInsnNode join&&programRank(target.instructions,join.label)==18,"EXPECTED_PROGRAM_EXACT_BRANCH_JOIN");
        String ctor="(L"+PROGRAM_OUTER+";Ljava/lang/Object;Ljava/util/List;L"+PROGRAM_COLLECTION+";)V";
        for(int arm=0;arm<2;arm++){
            String type=arm==0?PROGRAM_RANDOM:PROGRAM_LIST;int create=arm==0?3:11,init=arm==0?9:17;
            need(real.get(create)instanceof TypeInsnNode allocation&&allocation.desc.equals(type),"EXPECTED_PROGRAM_EXACT_NEW_PRODUCER");
            need(real.get(init)instanceof MethodInsnNode call&&call.owner.equals(type)&&call.name.equals("<init>")&&call.desc.equals(ctor)&&!call.itf,"EXPECTED_PROGRAM_EXACT_INITIALIZED_PRODUCER");
        }
        RawMethod raw=before.get("wrapList"+PROGRAM_DESC);need(raw!=null&&!raw.opaque&&raw.maxStack==6&&raw.maxLocals==4&&raw.frames.size()==2,"EXPECTED_PROGRAM_RAW_METHOD_AND_FRAME_INVENTORY");
        RawFrame branch=raw.frames.get(0),join=raw.frames.get(1);need(branch.rank==11&&branch.stack.isEmpty()&&branch.locals.size()==4&&join.rank==18&&join.locals.isEmpty()&&join.stack.size()==1,"EXPECTED_PROGRAM_EXACT_JOIN_FRAME_TOPOLOGY");
        Ref old=join.stack.get(0);need(old.cpOffset>=0&&Objects.equals(old.value,"java/util/List"),"EXPECTED_PROGRAM_EXISTING_INTERFACE_STACK_SLOT");
        Map<String,Integer> cp=new HashMap<>();char[] chars=new char[reader.getMaxStringLength()];for(int i=1;i<reader.getItemCount();i++){work.add(1);int p=reader.getItem(i);if(p>0&&reader.readByte(p-1)==7)cp.putIfAbsent(reader.readUTF8(p,chars),i);}
        Integer index=cp.get(PROGRAM_LIST);need(index!=null,"EXPECTED_PROGRAM_EXISTING_SUPERCLASS_CP_REQUIRED");byte[] result=expected.clone();put2(result,old.cpOffset,index);
        for(int i=0;i<result.length;i++){work.add(1);need(i==old.cpOffset||i==old.cpOffset+1||result[i]==expected[i],"EXPECTED_PROGRAM_ONLY_ONE_STACK_CP_OPERAND");}
        Map<String,RawMethod> after=rawMethods(result,work);need(before.keySet().equals(after.keySet()),"EXPECTED_PROGRAM_COMPLETE_METHOD_INVENTORY_UNCHANGED");int planned=0;
        for(String key:before.keySet()){
            RawMethod a=before.get(key),b=after.get(key);need(a.maxStack==b.maxStack&&a.maxLocals==b.maxLocals&&a.opaque==b.opaque&&Arrays.equals(a.code,b.code)&&a.frames.size()==b.frames.size(),"EXPECTED_PROGRAM_CODE_AND_FRAME_LAYOUT_UNCHANGED");
            for(int i=0;i<a.frames.size();i++){
                RawFrame x=a.frames.get(i),y=b.frames.get(i);need(x.rank==y.rank&&x.locals.size()==y.locals.size()&&x.stack.size()==y.stack.size(),"EXPECTED_PROGRAM_FRAME_ARITY_UNCHANGED");
                for(int j=0;j<x.locals.size();j++)need(x.locals.get(j).cpOffset==y.locals.get(j).cpOffset&&Objects.equals(x.locals.get(j).value,y.locals.get(j).value),"EXPECTED_PROGRAM_LOCALS_UNCHANGED");
                for(int j=0;j<x.stack.size();j++){Ref was=x.stack.get(j),now=y.stack.get(j);boolean selected=was.cpOffset==old.cpOffset;need(was.cpOffset==now.cpOffset&&Objects.equals(now.value,selected?PROGRAM_LIST:was.value),"EXPECTED_PROGRAM_ONLY_PLANNED_STACK_TYPE");if(selected)planned++;}
            }
        }
        need(planned==1,"EXPECTED_PROGRAM_EXACT_ONE_CHANGED_STACK_ENTRY");return new Projection(result,1,1,1);
    }

    public record SourceProjection(byte[] bytes,int changedFrames,int changedTypes,int patchedRawEntries,int appendedClassConstants){}
    private record SourceExpr(int start,String type,boolean nullOnly){}
    private static final class SourceContext {
        final MethodNode method;final RawMethod raw;final Work work;final ExpectedSourceReferenceHierarchy.Registry registry;final String owner;
        final List<AbstractInsnNode> real=new ArrayList<>();final IdentityHashMap<AbstractInsnNode,Integer> at=new IdentityHashMap<>();final Map<Integer,FrameNode> expanded=new HashMap<>();final List<int[]> handlers=new ArrayList<>();final Map<Integer,boolean[]> bypass=new HashMap<>();final Map<Integer,String> parameterTypes=new HashMap<>();final int[][] next;final int[] writers;final boolean[] reachable;
        SourceContext(MethodNode method,RawMethod raw,Work work,ExpectedSourceReferenceHierarchy.Registry registry,String owner){
            this.method=method;this.raw=raw;this.work=work;this.registry=registry;this.owner=owner;
            need(method.maxStack==raw.maxStack&&method.maxLocals==raw.maxLocals,"SOURCE_REFERENCE_MAX_PARSER_PARITY");
            for(AbstractInsnNode node:method.instructions){work.add(1);at.put(node,real.size());if(node.getOpcode()>=0)real.add(node);if(node instanceof FrameNode frame)need(expanded.put(real.size(),frame)==null,"SOURCE_REFERENCE_UNIQUE_FRAME");}
            need(!real.isEmpty()&&real.size()<=65535,"SOURCE_REFERENCE_INSTRUCTION_BOUND");next=new int[real.size()][];writers=new int[method.maxLocals];Arrays.fill(writers,-1);
            for(TryCatchBlockNode handler:method.tryCatchBlocks)handlers.add(new int[]{target(handler.start,at,real.size(),false),target(handler.end,at,real.size(),true),target(handler.handler,at,real.size(),false)});
            for(int i=0;i<real.size();i++){work.add(1);AbstractInsnNode node=real.get(i);next[i]=ExpectedReferenceTightening.next(node,i,real.size(),at);int slot=-1,width=1;if(node instanceof VarInsnNode var&&var.getOpcode()>=Opcodes.ISTORE&&var.getOpcode()<=Opcodes.ASTORE){slot=var.var;width=var.getOpcode()==Opcodes.LSTORE||var.getOpcode()==Opcodes.DSTORE?2:1;}else if(node instanceof IincInsnNode inc)slot=inc.var;if(slot>=0){need(slot<=writers.length-width,"SOURCE_REFERENCE_WRITE_SLOT_EXTENT");for(int j=slot;j<slot+width;j++)writers[j]=writers[j]==-1?i:-2;}}
            reachable=reachableWithout(next,handlers,-1,work);need(expanded.size()==raw.frames.size(),"SOURCE_REFERENCE_FRAME_INVENTORY_PARITY");int slot=0;if((method.access&Opcodes.ACC_STATIC)==0){if(!method.name.equals("<init>"))parameterTypes.put(0,owner);slot++;}for(Type type:Type.getArgumentTypes(method.desc)){String name=sourceType(type);if(name!=null)parameterTypes.put(slot,name);slot+=type.getSize();}
        }
        boolean dominates(int writer,int point){if(writer<0||point<0||point>=real.size())return false;boolean[] without=bypass.computeIfAbsent(writer,p->reachableWithout(next,handlers,p,work));return dominatesExistingFrame(reachable,without,writer,point);}
        boolean block(int start,int end){if(start<0||start>end||end>=real.size())return false;for(int p=start+1;p<=end;p++)for(int from=0;from<real.size();from++){work.add(1);for(int to:next[from]){work.add(1);if(to==p&&from!=p-1)return false;}for(int[] handler:handlers){work.add(1);if(handler[2]==p)return false;}}return true;}
    }
    private static String sourceType(Type type){return type.getSort()==Type.OBJECT?type.getInternalName():type.getSort()==Type.ARRAY?type.getDescriptor():null;}
    private static boolean sourceArgument(AbstractInsnNode node,Type type,int maxLocals){
        int op=node.getOpcode();if(type.getSort()==Type.OBJECT||type.getSort()==Type.ARRAY)return op==Opcodes.ACONST_NULL||node instanceof VarInsnNode v&&op==Opcodes.ALOAD&&v.var>=0&&v.var<maxLocals;
        if(node instanceof VarInsnNode v){int wanted=switch(type.getSort()){case Type.LONG->Opcodes.LLOAD;case Type.DOUBLE->Opcodes.DLOAD;case Type.FLOAT->Opcodes.FLOAD;default->Opcodes.ILOAD;};return op==wanted&&v.var>=0&&v.var<=maxLocals-type.getSize();}
        return switch(type.getSort()){case Type.LONG->op==Opcodes.LCONST_0||op==Opcodes.LCONST_1||node instanceof LdcInsnNode l&&l.cst instanceof Long;case Type.DOUBLE->op==Opcodes.DCONST_0||op==Opcodes.DCONST_1||node instanceof LdcInsnNode l&&l.cst instanceof Double;case Type.FLOAT->op>=Opcodes.FCONST_0&&op<=Opcodes.FCONST_2||node instanceof LdcInsnNode l&&l.cst instanceof Float;default->literalInt(node);};
    }
    private static SourceExpr sourceExpr(SourceContext c,int end,int depth,Set<Integer> visiting){
        c.work.add(1);if(depth>=16||end<0||end>=c.real.size()||!visiting.add(end))return null;
        try{
            AbstractInsnNode node=c.real.get(end);int op=node.getOpcode();String type=null;
            if(op==Opcodes.ACONST_NULL)return new SourceExpr(end,null,true);
            if(node instanceof MethodInsnNode call&&call.name.equals("<init>")){
                if(op!=Opcodes.INVOKESPECIAL||call.itf||Type.getReturnType(call.desc).getSort()!=Type.VOID)return null;Type[] args=Type.getArgumentTypes(call.desc);if(args.length>8||end<args.length+2)return null;int start=end-args.length-2;
                if(!(c.real.get(start)instanceof TypeInsnNode allocation)||allocation.getOpcode()!=Opcodes.NEW||!allocation.desc.equals(call.owner)||c.real.get(start+1).getOpcode()!=Opcodes.DUP)return null;
                for(int i=0;i<args.length;i++)if(!sourceArgument(c.real.get(start+2+i),args[i],c.method.maxLocals))return null;
                return c.registry.known(allocation.desc)?new SourceExpr(start,allocation.desc,false):null;
            }
            if(node instanceof MethodInsnNode call)type=sourceType(Type.getReturnType(call.desc));
            else if(node instanceof InvokeDynamicInsnNode call)type=sourceType(Type.getReturnType(call.desc));
            else if(node instanceof FieldInsnNode field&&(op==Opcodes.GETFIELD||op==Opcodes.GETSTATIC))type=sourceType(Type.getType(field.desc));
            else if(node instanceof TypeInsnNode operand&&op==Opcodes.CHECKCAST)type=operand.desc;
            else if(node instanceof TypeInsnNode operand&&op==Opcodes.ANEWARRAY)type=operand.desc.startsWith("[")?"["+operand.desc:"[L"+operand.desc+";";
            else if(node instanceof VarInsnNode load&&op==Opcodes.ALOAD){
                int slot=load.var;if(slot<0||slot>=c.writers.length)return null;int writer=c.writers[slot];
                if(writer==-1)type=c.parameterTypes.get(slot);
                else if(writer>=0&&c.real.get(writer).getOpcode()==Opcodes.ASTORE&&c.dominates(writer,end)){
                    SourceExpr value=sourceExpr(c,writer-1,depth+1,visiting);if(value!=null&&c.block(value.start,writer))return new SourceExpr(end,value.type,value.nullOnly);
                }
            }
            else if(op==Opcodes.DUP){SourceExpr value=sourceExpr(c,end-1,depth+1,visiting);if(value!=null)return new SourceExpr(value.start,value.type,value.nullOnly);}
            return type!=null&&c.registry.known(type)?new SourceExpr(end,type,false):null;
        }finally{visiting.remove(end);}
    }
    private static String sourceStackType(SourceContext c,int rank){
        if(rank<0||rank>=c.real.size()||!c.reachable[rank])return null;for(int[] handler:c.handlers)if(handler[2]==rank)return null;
        List<Integer> predecessors=new ArrayList<>();for(int from=0;from<c.real.size();from++){c.work.add(1);if(!c.reachable[from])continue;for(int to:c.next[from])if(to==rank){predecessors.add(from);break;}}
        if(predecessors.isEmpty()||predecessors.size()>16)return null;String joined=null;boolean typed=false;
        for(int from:predecessors){AbstractInsnNode last=c.real.get(from);int expressionEnd=from;
            if(last.getOpcode()==Opcodes.GOTO)expressionEnd=from-1;else if(last instanceof JumpInsnNode||last instanceof TableSwitchInsnNode||last instanceof LookupSwitchInsnNode)return null;
            SourceExpr value=sourceExpr(c,expressionEnd,0,new HashSet<>());if(value==null||!c.block(value.start,from))return null;if(value.nullOnly)continue;
            if(!typed){joined=value.type;typed=true;}else{joined=c.registry.common(joined,value.type,c.work::add);if(joined==null)return null;}
        }
        return typed?joined:null;
    }
    private static void sourcePropose(Ref reference,String desired,Map<Integer,String> proposed,Set<Integer> forbidden){
        if(reference.cpOffset<0)return;if(desired==null)forbidden.add(reference.cpOffset);else{String previous=proposed.putIfAbsent(reference.cpOffset,desired);if(previous!=null&&!previous.equals(desired))forbidden.add(reference.cpOffset);}
    }
    private static Map<Integer,String> sourceMethod(MethodNode method,RawMethod raw,Work work,ExpectedSourceReferenceHierarchy.Registry registry,String owner){
        if(raw.frames.isEmpty())return Map.of();SourceContext c=new SourceContext(method,raw,work,registry,owner);Map<Integer,String> proposed=new HashMap<>();Set<Integer> forbidden=new HashSet<>();int parameters=parameters(method);
        for(RawFrame frame:raw.frames){FrameNode asm=c.expanded.get(frame.rank);need(asm!=null&&asm.type==Opcodes.F_NEW,"SOURCE_REFERENCE_EXPANDED_FRAME_PARITY");List<Object> locals=asm.local==null?List.of():asm.local,stack=asm.stack==null?List.of():asm.stack;need(frame.locals.size()==locals.size()&&frame.stack.size()==stack.size(),"SOURCE_REFERENCE_FRAME_SHAPE_PARITY");int slot=0;
            for(int i=0;i<frame.locals.size();i++){
                Ref reference=frame.locals.get(i);Object value=reference.value;if(!(value instanceof List<?>)&&!Objects.equals(value,"@this"))need(Objects.equals(value,locals.get(i)),"SOURCE_REFERENCE_LOCAL_PARSER_PARITY");String desired=null;
                if(reference.cpOffset>=0&&value instanceof String old&&slot>=parameters&&slot<c.writers.length&&c.writers[slot]>=0){int writer=c.writers[slot];if(c.real.get(writer).getOpcode()==Opcodes.ASTORE){SourceExpr expression=sourceExpr(c,writer-1,0,new HashSet<>());if(expression!=null&&!expression.nullOnly&&!expression.type.equals(old)&&registry.assignable(expression.type,old,work::add)&&c.dominates(writer,frame.rank)&&c.block(expression.start,writer))desired=expression.type;}}
                sourcePropose(reference,desired,proposed,forbidden);slot+=Objects.equals(value,Opcodes.LONG)||Objects.equals(value,Opcodes.DOUBLE)?2:1;
            }
            need(slot<=method.maxLocals,"SOURCE_REFERENCE_LOCAL_SLOT_BOUND");String joined=frame.stack.size()==1?sourceStackType(c,frame.rank):null;
            for(int i=0;i<frame.stack.size();i++){Ref reference=frame.stack.get(i);Object value=reference.value;if(!(value instanceof List<?>))need(Objects.equals(value,stack.get(i)),"SOURCE_REFERENCE_STACK_PARSER_PARITY");String desired=value instanceof String old&&joined!=null&&!joined.equals(old)&&registry.assignable(joined,old,work::add)?joined:null;sourcePropose(reference,desired,proposed,forbidden);}
        }
        for(int offset:forbidden)proposed.remove(offset);if(!proposed.isEmpty())need(!raw.opaque,"SOURCE_REFERENCE_OPAQUE_CODE_ATTRIBUTE");return proposed;
    }
    private record SourcePatched(byte[] bytes,int bodyDelta,int appended){}
    private static SourcePatched sourcePatch(byte[] expected,ClassReader reader,Map<Integer,String> changes,Work work){
        Map<String,Integer> indices=new HashMap<>();char[] chars=new char[reader.getMaxStringLength()];for(int i=1;i<reader.getItemCount();i++){work.add(1);int p=reader.getItem(i);if(p>0&&reader.readByte(p-1)==7)indices.putIfAbsent(reader.readUTF8(p,chars),i);}
        SortedSet<String> missing=new TreeSet<>(changes.values());missing.removeAll(indices.keySet());need(reader.getItemCount()<=65535-2*missing.size(),"SOURCE_REFERENCE_CP_APPEND_CAPACITY");java.io.ByteArrayOutputStream extra=new java.io.ByteArrayOutputStream();int next=reader.getItemCount();
        try(java.io.DataOutputStream out=new java.io.DataOutputStream(extra)){for(String type:missing){work.add(type.length()+1);need(type.length()<=65535,"SOURCE_REFERENCE_TYPE_NAME_BOUND");out.writeByte(1);out.writeUTF(type);out.writeByte(7);out.writeShort(next);indices.put(type,next+1);next+=2;}}catch(java.io.IOException e){throw new ShadowCompatCore.Refusal("SOURCE_REFERENCE_CP_APPEND_UTF_BOUND");}
        byte[] added=extra.toByteArray();need(expected.length<=CLASS_LIMIT-added.length,"SOURCE_REFERENCE_OUTPUT_CLASS_BOUND");byte[] result=new byte[expected.length+added.length];System.arraycopy(expected,0,result,0,reader.header);System.arraycopy(added,0,result,reader.header,added.length);System.arraycopy(expected,reader.header,result,reader.header+added.length,expected.length-reader.header);if(added.length>0)put2(result,8,next);
        for(var change:changes.entrySet()){need(change.getKey()>=reader.header,"SOURCE_REFERENCE_FRAME_OPERAND_IN_BODY");put2(result,change.getKey()+added.length,indices.get(change.getValue()));}
        for(int i=0;i<result.length;i++){work.add(1);if(added.length>0&&i>=reader.header&&i<reader.header+added.length){need(result[i]==added[i-reader.header],"SOURCE_REFERENCE_ONLY_OWNED_CP_APPEND");continue;}int original=i-(i>=reader.header+added.length?added.length:0);if(added.length>0&&(original==8||original==9))continue;boolean frame=changes.containsKey(original)||changes.containsKey(original-1);need(frame||result[i]==expected[original],"SOURCE_REFERENCE_UNRELATED_BYTE_CHANGE");}
        return new SourcePatched(result,added.length,missing.size());
    }
    private static SourceProjection sourceProject(String entry,byte[] expected,ShadowCompatCore.ExpectedRole role,ExpectedSourceReferenceHierarchy.Registry registry,boolean fixture,String policy){
        need(ExpectedSourceReferenceHierarchy.POLICY_SHA256.matches("[0-9a-f]{64}")&&ExpectedSourceReferenceHierarchy.POLICY_SHA256.equals(policy)&&role!=null,"SOURCE_REFERENCE_POLICY_REQUIRED");need(expected!=null&&expected.length>0&&expected.length<=CLASS_LIMIT,"SOURCE_REFERENCE_INPUT_BOUND");ShadowCompatCore.validateEntryName(entry);
        if(role==ShadowCompatCore.ExpectedRole.KGP_20)return new SourceProjection(expected,0,0,0,0);need(registry!=null&&registry.productionPinned()!=fixture,"SOURCE_REFERENCE_REGISTRY_MODE");ClassReader reader=new ClassReader(expected);need(entry.equals(reader.getClassName()+".class")&&(reader.getClassName().startsWith("com/google/common/")||reader.getClassName().startsWith("com/google/thirdparty/")),"SOURCE_REFERENCE_OWNED_ENTRY_IDENTITY");if(!registry.known(reader.getClassName()))return new SourceProjection(expected,0,0,0,0);
        Work work=new Work();Map<String,RawMethod> before=rawMethods(expected,work);ClassNode tree=new ClassNode(Opcodes.ASM9);reader.accept(tree,ClassReader.EXPAND_FRAMES);Map<Integer,String> changes=new HashMap<>();for(MethodNode method:tree.methods){RawMethod raw=before.get(method.name+method.desc);if(raw!=null)changes.putAll(sourceMethod(method,raw,work,registry,tree.name));}
        if(changes.isEmpty())return new SourceProjection(expected,0,0,0,0);SourcePatched patched=sourcePatch(expected,reader,changes,work);Map<String,RawMethod> after=rawMethods(patched.bytes,work);need(before.keySet().equals(after.keySet()),"SOURCE_REFERENCE_COMPLETE_METHOD_INVENTORY");int changedFrames=0,changedTypes=0;
        for(String key:before.keySet()){RawMethod a=before.get(key),b=after.get(key);need(a.maxStack==b.maxStack&&a.maxLocals==b.maxLocals&&a.opaque==b.opaque&&Arrays.equals(a.code,b.code)&&a.frames.size()==b.frames.size(),"SOURCE_REFERENCE_CODE_LAYOUT_UNCHANGED");for(int i=0;i<a.frames.size();i++){RawFrame x=a.frames.get(i),y=b.frames.get(i);need(x.rank==y.rank&&x.locals.size()==y.locals.size()&&x.stack.size()==y.stack.size(),"SOURCE_REFERENCE_FRAME_ARITY_UNCHANGED");boolean changed=false;for(int kind=0;kind<2;kind++){List<Ref> left=kind==0?x.locals:x.stack,right=kind==0?y.locals:y.stack;for(int j=0;j<left.size();j++){Ref old=left.get(j),now=right.get(j);String desired=changes.get(old.cpOffset);need((old.cpOffset<0?now.cpOffset==old.cpOffset:now.cpOffset==old.cpOffset+patched.bodyDelta)&&Objects.equals(now.value,desired==null?old.value:desired),"SOURCE_REFERENCE_ONLY_PLANNED_FRAME_TYPES");if(desired!=null){changed=true;changedTypes++;}}}if(changed)changedFrames++;}}
        return new SourceProjection(patched.bytes,changedFrames,changedTypes,changes.size(),patched.appended);
    }
    public static SourceProjection projectSourceReferences(String entry,byte[] expected,ShadowCompatCore.ExpectedRole role,ExpectedSourceReferenceHierarchy.Registry registry,String policy){return sourceProject(entry,expected,role,registry,false,policy);}
    static SourceProjection fixtureSourceReferences(String entry,byte[] expected,ShadowCompatCore.ExpectedRole role,ExpectedSourceReferenceHierarchy.Registry registry,String policy){return sourceProject(entry,expected,role,registry,true,policy);}
    public static final String COMPLETION_POLICY_SHA256="b597758a3c2ee2cc4b43c6bba112d9ce2c443b3a5fccecdc35a4dd89a8ad9ade";
    private static final class CompletionContext {
        final SourceContext source;final Map<Integer,ExpectedSourceReachingDefinitions.Flow> flows=new HashMap<>();
        CompletionContext(SourceContext source){this.source=source;}
    }
    private static SourceExpr completionValue(CompletionContext cc,int slot,int point,int depth,Set<Integer> visiting){
        SourceContext c=cc.source;c.work.add(1);if(depth>=16||slot<0||slot>=c.writers.length)return null;int writer=c.writers[slot];
        if(writer==-1){String type=c.parameterTypes.get(slot);return type!=null&&c.registry.known(type)?new SourceExpr(point,type,false):null;}
        int[] definitions;
        if(writer>=0){if(!c.dominates(writer,point))return null;definitions=new int[]{writer};}
        else definitions=cc.flows.computeIfAbsent(slot,key->ExpectedSourceReachingDefinitions.analyze(c.real,c.next,c.handlers,key,c.method.maxLocals,c.work::add)).at(point);
        String joined=null;boolean typed=false,any=false;
        for(int definition:definitions){c.work.add(1);if(definition<0||definition>=c.real.size()||c.real.get(definition).getOpcode()!=Opcodes.ASTORE)return null;SourceExpr value=completionExpr(cc,definition-1,depth+1,visiting);if(value==null||!c.block(value.start,definition))return null;any=true;if(value.nullOnly)continue;if(!typed){joined=value.type;typed=true;}else{joined=c.registry.common(joined,value.type,c.work::add);if(joined==null)return null;}}
        return !any?null:new SourceExpr(point,joined,!typed);
    }
    private static boolean completionCategory(Type actual,Type wanted){int a=actual.getSort(),b=wanted.getSort();if(b==Type.OBJECT||b==Type.ARRAY)return a==Type.OBJECT||a==Type.ARRAY;return b>=Type.BOOLEAN&&b<=Type.INT?a>=Type.BOOLEAN&&a<=Type.INT:a==b;}
    private static int completionArgumentStart(SourceContext c,int end,Type wanted,int depth){
        c.work.add(1);if(depth>=16||end<0||end>=c.real.size())return -1;AbstractInsnNode node=c.real.get(end);int op=node.getOpcode();
        if(sourceArgument(node,wanted,c.method.maxLocals))return end;
        if(node instanceof FieldInsnNode f&&(op==Opcodes.GETFIELD||op==Opcodes.GETSTATIC)){
            if(!completionCategory(Type.getType(f.desc),wanted))return -1;return op==Opcodes.GETSTATIC?end:completionArgumentStart(c,end-1,Type.getObjectType(f.owner),depth+1);
        }
        if(node instanceof MethodInsnNode call&&!call.name.equals("<init>")){
            if(!completionCategory(Type.getReturnType(call.desc),wanted))return -1;Type[] args=Type.getArgumentTypes(call.desc);if(args.length>8)return -1;int cursor=end-1;
            for(int i=args.length-1;i>=0;i--){int begin=completionArgumentStart(c,cursor,args[i],depth+1);if(begin<0)return -1;cursor=begin-1;}
            if(op!=Opcodes.INVOKESTATIC){int begin=completionArgumentStart(c,cursor,Type.getObjectType(call.owner),depth+1);if(begin<0)return -1;cursor=begin-1;}return cursor+1;
        }
        if(node instanceof TypeInsnNode cast&&op==Opcodes.CHECKCAST&&(wanted.getSort()==Type.OBJECT||wanted.getSort()==Type.ARRAY))return completionArgumentStart(c,end-1,Type.getObjectType("java/lang/Object"),depth+1);
        return -1;
    }
    private static SourceExpr completionExpr(CompletionContext cc,int end,int depth,Set<Integer> visiting){
        SourceContext c=cc.source;
        c.work.add(1);if(depth>=16||end<0||end>=c.real.size()||!visiting.add(end))return null;
        try{
            AbstractInsnNode node=c.real.get(end);int op=node.getOpcode();String type=null;
            if(op==Opcodes.ACONST_NULL)return new SourceExpr(end,null,true);
            if(node instanceof FieldInsnNode field&&op==Opcodes.PUTFIELD&&end>=2&&c.real.get(end-1).getOpcode()==Opcodes.DUP_X1){
                Type fieldType=Type.getType(field.desc);if(fieldType.getSort()!=Type.OBJECT&&fieldType.getSort()!=Type.ARRAY)return null;SourceExpr value=completionExpr(cc,end-2,depth+1,visiting);String target=sourceType(fieldType);
                if(value==null||value.nullOnly||!c.registry.assignable(value.type,target,c.work::add))return null;int receiver=completionArgumentStart(c,value.start-1,Type.getObjectType(field.owner),depth+1);return receiver<0?null:new SourceExpr(receiver,value.type,false);
            }
            if(node instanceof MethodInsnNode call&&call.name.equals("<init>")){
                if(op!=Opcodes.INVOKESPECIAL||call.itf||Type.getReturnType(call.desc).getSort()!=Type.VOID)return null;Type[] args=Type.getArgumentTypes(call.desc);if(args.length>8)return null;int cursor=end-1;
                for(int i=args.length-1;i>=0;i--){int begin=completionArgumentStart(c,cursor,args[i],depth+1);if(begin<0)return null;cursor=begin-1;}
                if(cursor<1||c.real.get(cursor).getOpcode()!=Opcodes.DUP||!(c.real.get(cursor-1)instanceof TypeInsnNode allocation)||allocation.getOpcode()!=Opcodes.NEW||!allocation.desc.equals(call.owner))return null;
                return c.registry.known(allocation.desc)?new SourceExpr(cursor-1,allocation.desc,false):null;
            }
            if(node instanceof MethodInsnNode call)type=sourceType(Type.getReturnType(call.desc));
            else if(node instanceof InvokeDynamicInsnNode call)type=sourceType(Type.getReturnType(call.desc));
            else if(node instanceof FieldInsnNode field&&(op==Opcodes.GETFIELD||op==Opcodes.GETSTATIC))type=sourceType(Type.getType(field.desc));
            else if(node instanceof TypeInsnNode operand&&op==Opcodes.CHECKCAST)type=operand.desc;
            else if(node instanceof TypeInsnNode operand&&op==Opcodes.ANEWARRAY)type=operand.desc.startsWith("[")?"["+operand.desc:"[L"+operand.desc+";";
            else if(node instanceof VarInsnNode load&&op==Opcodes.ALOAD){return completionValue(cc,load.var,end,depth+1,visiting);}
            else if(op==Opcodes.DUP){SourceExpr value=completionExpr(cc,end-1,depth+1,visiting);if(value!=null)return new SourceExpr(value.start,value.type,value.nullOnly);}
            return type!=null&&c.registry.known(type)?new SourceExpr(end,type,false):null;
        }finally{visiting.remove(end);}
    }
    private static String completionStackType(CompletionContext cc,int rank){
        SourceContext c=cc.source;
        if(rank<0||rank>=c.real.size()||!c.reachable[rank])return null;for(int[] handler:c.handlers)if(handler[2]==rank)return null;
        List<Integer> predecessors=new ArrayList<>();for(int from=0;from<c.real.size();from++){c.work.add(1);if(!c.reachable[from])continue;for(int to:c.next[from])if(to==rank){predecessors.add(from);break;}}
        if(predecessors.isEmpty()||predecessors.size()>16)return null;String joined=null;boolean typed=false;
        for(int from:predecessors){AbstractInsnNode last=c.real.get(from);int expressionEnd=from;
            if(last.getOpcode()==Opcodes.GOTO)expressionEnd=from-1;else if(last instanceof JumpInsnNode||last instanceof TableSwitchInsnNode||last instanceof LookupSwitchInsnNode)return null;
            SourceExpr value=completionExpr(cc,expressionEnd,0,new HashSet<>());if(value==null||!c.block(value.start,from))return null;if(value.nullOnly)continue;
            if(!typed){joined=value.type;typed=true;}else{joined=c.registry.common(joined,value.type,c.work::add);if(joined==null)return null;}
        }
        return typed?joined:null;
    }
    private static Map<Integer,String> completionMethod(MethodNode method,RawMethod raw,Work work,ExpectedSourceReferenceHierarchy.Registry registry,String owner){
        if(raw.frames.isEmpty())return Map.of();SourceContext c=new SourceContext(method,raw,work,registry,owner);CompletionContext cc=new CompletionContext(c);Map<Integer,String> proposed=new HashMap<>();Set<Integer> forbidden=new HashSet<>();int parameters=parameters(method);
        for(RawFrame frame:raw.frames){FrameNode asm=c.expanded.get(frame.rank);need(asm!=null&&asm.type==Opcodes.F_NEW,"SOURCE_REFERENCE_EXPANDED_FRAME_PARITY");List<Object> locals=asm.local==null?List.of():asm.local,stack=asm.stack==null?List.of():asm.stack;need(frame.locals.size()==locals.size()&&frame.stack.size()==stack.size(),"SOURCE_REFERENCE_FRAME_SHAPE_PARITY");int slot=0;
            for(int i=0;i<frame.locals.size();i++){
                Ref reference=frame.locals.get(i);Object value=reference.value;if(!(value instanceof List<?>)&&!Objects.equals(value,"@this"))need(Objects.equals(value,locals.get(i)),"SOURCE_REFERENCE_LOCAL_PARSER_PARITY");String desired=null;
                if(reference.cpOffset>=0&&value instanceof String old&&slot>=parameters&&slot<c.writers.length){SourceExpr expression=completionValue(cc,slot,frame.rank,0,new HashSet<>());if(expression!=null&&!expression.nullOnly&&!expression.type.equals(old)&&registry.assignable(expression.type,old,work::add))desired=expression.type;}
                sourcePropose(reference,desired,proposed,forbidden);slot+=Objects.equals(value,Opcodes.LONG)||Objects.equals(value,Opcodes.DOUBLE)?2:1;
            }
            need(slot<=method.maxLocals,"SOURCE_REFERENCE_LOCAL_SLOT_BOUND");String joined=frame.stack.size()==1?completionStackType(cc,frame.rank):null;
            for(int i=0;i<frame.stack.size();i++){Ref reference=frame.stack.get(i);Object value=reference.value;if(!(value instanceof List<?>))need(Objects.equals(value,stack.get(i)),"SOURCE_REFERENCE_STACK_PARSER_PARITY");String desired=value instanceof String old&&joined!=null&&!joined.equals(old)&&registry.assignable(joined,old,work::add)?joined:null;sourcePropose(reference,desired,proposed,forbidden);}
        }
        for(int offset:forbidden)proposed.remove(offset);if(!proposed.isEmpty())need(!raw.opaque,"SOURCE_REFERENCE_OPAQUE_CODE_ATTRIBUTE");return proposed;
    }
    private static SourceProjection completionProject(String entry,byte[] expected,ShadowCompatCore.ExpectedRole role,ExpectedSourceReferenceHierarchy.Registry registry,boolean fixture,String policy){
        need(COMPLETION_POLICY_SHA256.matches("[0-9a-f]{64}")&&COMPLETION_POLICY_SHA256.equals(policy)&&role!=null,"COMPLETED_SOURCE_REFERENCE_POLICY_REQUIRED");need(expected!=null&&expected.length>0&&expected.length<=CLASS_LIMIT,"SOURCE_REFERENCE_INPUT_BOUND");ShadowCompatCore.validateEntryName(entry);
        if(role==ShadowCompatCore.ExpectedRole.KGP_20)return new SourceProjection(expected,0,0,0,0);need(registry!=null&&registry.productionPinned()!=fixture,"SOURCE_REFERENCE_REGISTRY_MODE");ClassReader reader=new ClassReader(expected);need(entry.equals(reader.getClassName()+".class")&&(reader.getClassName().startsWith("com/google/common/")||reader.getClassName().startsWith("com/google/thirdparty/")),"SOURCE_REFERENCE_OWNED_ENTRY_IDENTITY");if(!registry.known(reader.getClassName()))return new SourceProjection(expected,0,0,0,0);
        Work work=new Work();Map<String,RawMethod> before=rawMethods(expected,work);ClassNode tree=new ClassNode(Opcodes.ASM9);reader.accept(tree,ClassReader.EXPAND_FRAMES);Map<Integer,String> changes=new HashMap<>();for(MethodNode method:tree.methods){RawMethod raw=before.get(method.name+method.desc);if(raw!=null)changes.putAll(completionMethod(method,raw,work,registry,tree.name));}
        if(changes.isEmpty())return new SourceProjection(expected,0,0,0,0);SourcePatched patched=sourcePatch(expected,reader,changes,work);Map<String,RawMethod> after=rawMethods(patched.bytes,work);need(before.keySet().equals(after.keySet()),"SOURCE_REFERENCE_COMPLETE_METHOD_INVENTORY");int changedFrames=0,changedTypes=0;
        for(String key:before.keySet()){RawMethod a=before.get(key),b=after.get(key);need(a.maxStack==b.maxStack&&a.maxLocals==b.maxLocals&&a.opaque==b.opaque&&Arrays.equals(a.code,b.code)&&a.frames.size()==b.frames.size(),"SOURCE_REFERENCE_CODE_LAYOUT_UNCHANGED");for(int i=0;i<a.frames.size();i++){RawFrame x=a.frames.get(i),y=b.frames.get(i);need(x.rank==y.rank&&x.locals.size()==y.locals.size()&&x.stack.size()==y.stack.size(),"SOURCE_REFERENCE_FRAME_ARITY_UNCHANGED");boolean changed=false;for(int kind=0;kind<2;kind++){List<Ref> left=kind==0?x.locals:x.stack,right=kind==0?y.locals:y.stack;for(int j=0;j<left.size();j++){Ref old=left.get(j),now=right.get(j);String desired=changes.get(old.cpOffset);need((old.cpOffset<0?now.cpOffset==old.cpOffset:now.cpOffset==old.cpOffset+patched.bodyDelta)&&Objects.equals(now.value,desired==null?old.value:desired),"SOURCE_REFERENCE_ONLY_PLANNED_FRAME_TYPES");if(desired!=null){changed=true;changedTypes++;}}}if(changed)changedFrames++;}}
        return new SourceProjection(patched.bytes,changedFrames,changedTypes,changes.size(),patched.appended);
    }
    public static SourceProjection projectCompletedSourceReferences(String entry,byte[] expected,ShadowCompatCore.ExpectedRole role,ExpectedSourceReferenceHierarchy.Registry registry,String policy){return completionProject(entry,expected,role,registry,false,policy);}
    static SourceProjection fixtureCompletedSourceReferences(String entry,byte[] expected,ShadowCompatCore.ExpectedRole role,ExpectedSourceReferenceHierarchy.Registry registry,String policy){return completionProject(entry,expected,role,registry,true,policy);}
}
