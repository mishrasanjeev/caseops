/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.util.*;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.tree.*;
/** Finite graph data only; no generated class is defined, initialized or run. */
public final class ExpectedSourceReachingDefinitionsFixtures {
 private static int count;private static final Set<String> names=new HashSet<>();
 private static void check(String name,boolean value){if(!names.add(name)||!value)throw new AssertionError(name);count++;}
 private static void refused(String name,Runnable action,String reason){try{action.run();}catch(ShadowCompatCore.Refusal expected){check(name,reason.equals(expected.getMessage()));return;}throw new AssertionError(name+"_NOT_REFUSED");}
 private static AbstractInsnNode nop(){return new InsnNode(Opcodes.NOP);}
 private static AbstractInsnNode store(int slot){return new VarInsnNode(Opcodes.ASTORE,slot);}
 private static AbstractInsnNode branch(){return new JumpInsnNode(Opcodes.IFEQ,new LabelNode());}
 private static AbstractInsnNode jump(){return new JumpInsnNode(Opcodes.GOTO,new LabelNode());}
 private static List<AbstractInsnNode> nodes(AbstractInsnNode...nodes){return List.of(nodes);}
 private static int[][] chain(int n){int[][] out=new int[n][];for(int i=0;i<n;i++)out[i]=i+1<n?new int[]{i+1}:new int[0];return out;}
 private static ExpectedSourceReachingDefinitions.Flow flow(List<AbstractInsnNode> real,int[][] next,List<int[]> handlers,int slot,int locals){return ExpectedSourceReachingDefinitions.analyze(real,next,handlers,slot,locals,u->{if(u<0)throw new AssertionError("NEGATIVE_WORK");});}
 private static ExpectedSourceReachingDefinitions.Flow flow(List<AbstractInsnNode> real,int[][] next){return flow(real,next,List.of(),1,4);}
 private static boolean equal(int[] actual,int...expected){return Arrays.equals(actual,expected);}
 private static ExpectedSourceReachingDefinitions.Flow fanout(int writers,boolean unknown){int end=writers+(unknown?2:1);List<AbstractInsnNode> nodes=new ArrayList<>();nodes.add(branch());for(int i=0;i<writers;i++)nodes.add(store(1));if(unknown)nodes.add(nop());nodes.add(nop());int[][] next=new int[nodes.size()][];next[0]=new int[writers+(unknown?1:0)];for(int i=0;i<next[0].length;i++)next[0][i]=i+1;for(int i=1;i<end;i++)next[i]=new int[]{end};next[end]=new int[0];return flow(nodes,next);}
 private static final class Counter implements ExpectedSourceReachingDefinitions.Budget {long used,limit;Counter(long limit){this.limit=limit;}public void add(long units){if(units<0)throw new AssertionError("NEGATIVE_WORK");used+=units;if(used>limit)throw new ShadowCompatCore.Refusal("EXPECTED_REFERENCE_WORK_BOUND");}}
 public static void main(String[] args){
  check("no external arguments",args.length==0);
  var straight=flow(nodes(nop(),nop(),nop()),chain(3));check("implicit method entry remains unknown",equal(straight.at(2),-1));
  var one=flow(nodes(store(1),nop(),nop()),chain(3));check("unique dominating writer reaches later frame",equal(one.at(2),0));check("before store never uses its own normal definition",equal(one.at(0),-1));
  var reuse=flow(nodes(store(1),nop(),store(1),nop()),chain(4));check("later dead slot reuse does not poison earlier frame",equal(reuse.at(1),0));check("later frame uses latest executed definition",equal(reuse.at(3),2));
  var join=flow(nodes(branch(),store(1),store(1),nop()),new int[][]{{1,2},{3},{3},{}});check("branch definitions union in deterministic order",equal(join.at(3),1,2));
  var partial=flow(nodes(branch(),store(1),nop(),nop()),new int[][]{{1,2},{3},{3},{}});check("uninitialized branch retains entry sentinel",equal(partial.at(3),-1,1));
  var loop=flow(nodes(store(1),branch(),store(1),jump(),nop()),new int[][]{{1},{2,4},{3},{1},{}});check("nullable loop carriage retains entry and loop writer",equal(loop.at(1),0,2));check("loop exit retains all reaching definitions",equal(loop.at(4),0,2));
  var backward=flow(nodes(nop(),nop(),store(1),jump()),new int[][]{{1},{2},{3},{1}});check("higher ranked loopback writer is not index filtered",equal(backward.at(1),-1,2));
  var dead=flow(nodes(store(1),nop(),store(1)),new int[][]{{1},{},{1}});check("unreachable writer predecessor cannot authorize a type",equal(dead.at(1),0));check("unreachable point returns unknown sentinel",equal(dead.at(2),-1));
  var self=flow(nodes(store(1),branch()),new int[][]{{1},{1}});check("normal self cycle terminates with earlier definition",equal(self.at(1),0));
  var handler=flow(nodes(store(1),store(1),nop(),nop()),new int[][]{{1},{2},{},{}},List.of(new int[]{1,2,3}),1,4);check("handler carries pre store state instead of post store",equal(handler.at(3),0));
  var entryHandler=flow(nodes(store(1),nop(),nop()),new int[][]{{1},{},{}},List.of(new int[]{0,1,2}),1,4);check("exception from first store retains uninitialized entry",equal(entryHandler.at(2),-1));
  var mixed=flow(nodes(store(1),store(1),nop()),chain(3),List.of(new int[]{1,2,2}),1,4);check("normal and exceptional edges remain distinct",equal(mixed.at(2),0,1));
  var handlerLoop=flow(nodes(store(1),branch(),store(1),nop()),new int[][]{{1},{2},{1},{}},List.of(new int[]{1,3,3}),1,4);check("handler includes loop carried pre states",equal(handlerLoop.at(3),0,2));
  var deadHandler=flow(nodes(store(1),nop(),store(1),nop()),new int[][]{{1},{},{},{}},List.of(new int[]{2,3,3}),1,4);check("unreachable protected range cannot reach handler",equal(deadHandler.at(3),-1));
  check("category two store defines its first slot",equal(flow(nodes(new VarInsnNode(Opcodes.LSTORE,1),nop()),chain(2),List.of(),1,4).at(1),0));
  check("category two store defines its overlapping second slot",equal(flow(nodes(new VarInsnNode(Opcodes.DSTORE,1),nop()),chain(2),List.of(),2,4).at(1),0));
  check("nonoverlapping wide store preserves reference definition",equal(flow(nodes(store(1),new VarInsnNode(Opcodes.LSTORE,2),nop()),chain(3)).at(2),0));
  check("IINC is a new untyped definition",equal(flow(nodes(store(1),new IincInsnNode(1,1),nop()),chain(3)).at(2),1));
  check("integer overwrite is retained for outer producer rejection",equal(flow(nodes(store(1),new VarInsnNode(Opcodes.ISTORE,1),nop()),chain(3)).at(2),1));
  check("load never creates a definition",equal(flow(nodes(store(1),new VarInsnNode(Opcodes.ALOAD,1),nop()),chain(3)).at(2),0));
  check("unrelated increment does not overwrite selected slot",equal(flow(nodes(store(1),new IincInsnNode(2,1),nop()),chain(3)).at(2),0));
  var sixteen=fanout(16,false);int[] wanted=new int[16];for(int i=0;i<16;i++)wanted[i]=i+1;check("exact sixteen definitions are admitted",Arrays.equals(sixteen.at(17),wanted));
  refused("seventeen reaching definitions fail closed",()->fanout(17,false).at(18),"SOURCE_REACHING_DEFINITION_SET_BOUND");
  int[] fifteen=new int[16];fifteen[0]=-1;for(int i=1;i<16;i++)fifteen[i]=i;check("unknown plus fifteen writers fits same finite set",Arrays.equals(fanout(15,true).at(17),fifteen));
  refused("unknown sentinel counts toward sixteen definition cap",()->fanout(16,true).at(18),"SOURCE_REACHING_DEFINITION_SET_BOUND");
  int[] externallyChanged=join.at(3);externallyChanged[0]=999;check("cached results are defensively copied",equal(join.at(3),1,2));
  int[][] mutableNext={{1,2},{3},{3},{}};var mutableNodes=nodes(branch(),store(1),store(1),nop());var snapNext=flow(mutableNodes,mutableNext);mutableNext[0]=new int[]{1};mutableNext[2]=new int[0];check("normal edge snapshot is immutable after admission",equal(snapNext.at(3),1,2)&&equal(flow(mutableNodes,mutableNext).at(3),1));
  int[] mutableHandler={1,2,3};var snapHandler=flow(nodes(store(1),store(1),nop(),nop()),new int[][]{{1},{2},{},{}},List.of(mutableHandler),1,4);mutableHandler[0]=0;check("handler snapshot is immutable after admission",equal(snapHandler.at(3),0)&&equal(flow(nodes(store(1),store(1),nop(),nop()),new int[][]{{1},{2},{},{}},List.of(mutableHandler),1,4).at(3),-1,0));
  VarInsnNode mutableStore=new VarInsnNode(Opcodes.ASTORE,1);var snapDefinition=flow(nodes(mutableStore,nop()),chain(2));mutableStore.var=2;check("writer definitions are snapshotted before later mutation",equal(snapDefinition.at(1),0)&&equal(flow(nodes(mutableStore,nop()),chain(2)).at(1),-1));
  RuntimeException original=new IllegalStateException("SHARED_WORK_EXHAUSTED");boolean identity=false;try{ExpectedSourceReachingDefinitions.analyze(nodes(nop()),chain(1),List.of(),1,4,u->{throw original;});}catch(RuntimeException error){identity=error==original;}check("caller budget exception is propagated unchanged",identity);
  Counter shared=new Counter(Long.MAX_VALUE);var measured=ExpectedSourceReachingDefinitions.analyze(nodes(store(1),nop()),chain(2),List.of(),1,4,shared);measured.at(1);shared.limit=shared.used;refused("cached defensive return still charges original shared budget",()->measured.at(1),"EXPECTED_REFERENCE_WORK_BOUND");
  Counter global=new Counter(4000000);int[][] dense=new int[2000][];int[] all=new int[2000];for(int i=0;i<all.length;i++)all[i]=i;Arrays.fill(dense,all);refused("actual dense graph honors unchanged four million controller",()->ExpectedSourceReachingDefinitions.analyze(Collections.nCopies(2000,nop()),dense,List.of(),1,4,global),"EXPECTED_REFERENCE_WORK_BOUND");
  refused("budget callback required",()->ExpectedSourceReachingDefinitions.analyze(nodes(nop()),chain(1),List.of(),1,4,null),"SOURCE_REACHING_BUDGET_REQUIRED");
  refused("empty graph refused",()->flow(List.of(),new int[0][]),"SOURCE_REACHING_GRAPH_BOUND");
  refused("graph and normal edge inventory must match",()->flow(nodes(nop()),new int[0][]),"SOURCE_REACHING_GRAPH_BOUND");
  refused("overlarge instruction inventory refused before traversal",()->flow(Collections.nCopies(65536,nop()),new int[65536][]),"SOURCE_REACHING_GRAPH_BOUND");
  refused("label is not a real instruction",()->flow(nodes(new LabelNode()),chain(1)),"SOURCE_REACHING_REAL_INSTRUCTION_REQUIRED");
  refused("normal target must name an existing rank",()->flow(nodes(nop()),new int[][]{{1}}),"SOURCE_REACHING_NORMAL_TARGET_BOUND");
  refused("normal target cannot be negative",()->flow(nodes(nop()),new int[][]{{-1}}),"SOURCE_REACHING_NORMAL_TARGET_BOUND");
  refused("null normal edge row refused",()->flow(nodes(nop()),new int[][]{null}),"SOURCE_REACHING_NORMAL_EDGE_BOUND");
  refused("handler has exactly three fields",()->flow(nodes(nop()),chain(1),List.of(new int[]{0,1}),1,4),"SOURCE_REACHING_HANDLER_BOUND");
  refused("empty protected range refused",()->flow(nodes(nop()),chain(1),List.of(new int[]{0,0,0}),1,4),"SOURCE_REACHING_HANDLER_BOUND");
  refused("handler target must exist",()->flow(nodes(nop()),chain(1),List.of(new int[]{0,1,1}),1,4),"SOURCE_REACHING_HANDLER_BOUND");
  refused("protected end is bounded",()->flow(nodes(nop()),chain(1),List.of(new int[]{0,2,0}),1,4),"SOURCE_REACHING_HANDLER_BOUND");
  refused("selected slot cannot be negative",()->flow(nodes(nop()),chain(1),List.of(),-1,4),"SOURCE_REACHING_LOCAL_BOUND");
  refused("selected slot must be below max locals",()->flow(nodes(nop()),chain(1),List.of(),4,4),"SOURCE_REACHING_LOCAL_BOUND");
  refused("max locals remains u2 bounded",()->flow(nodes(nop()),chain(1),List.of(),1,65536),"SOURCE_REACHING_LOCAL_BOUND");
  refused("wide store cannot exceed actual local extent",()->flow(nodes(new VarInsnNode(Opcodes.LSTORE,3)),chain(1)),"SOURCE_REACHING_VARIABLE_SLOT_BOUND");
  refused("negative IINC slot refused",()->flow(nodes(new IincInsnNode(-1,1)),chain(1)),"SOURCE_REACHING_VARIABLE_SLOT_BOUND");
  refused("store operand shape cannot hide a definition",()->flow(nodes(new InsnNode(Opcodes.ASTORE)),chain(1)),"SOURCE_REACHING_VARIABLE_INSTRUCTION_SHAPE");
  refused("increment operand shape cannot hide a definition",()->flow(nodes(new InsnNode(Opcodes.IINC)),chain(1)),"SOURCE_REACHING_INCREMENT_INSTRUCTION_SHAPE");
  refused("negative point refused",()->one.at(-1),"SOURCE_REACHING_POINT_BOUND");
  refused("end rank is not an instruction point",()->one.at(3),"SOURCE_REACHING_POINT_BOUND");
  if(count!=58)throw new AssertionError("EXACT_SOURCE_REACHING_DEFINITIONS_FIXTURE_COUNT_"+count);System.out.println("CASEOPS_EXPECTED_SOURCE_REACHING_DEFINITIONS_FIXTURES_PASSED assertions="+count);
 }
}
