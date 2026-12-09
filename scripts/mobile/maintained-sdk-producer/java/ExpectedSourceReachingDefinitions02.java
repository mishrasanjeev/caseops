/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.util.*;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.tree.*;
/** Inert instruction graph only. Gives writer ranks, never an inferred type. */
public final class ExpectedSourceReachingDefinitions {
 private ExpectedSourceReachingDefinitions(){}
 @FunctionalInterface public interface Budget {void add(long units);}
 private static void need(boolean ok,String reason){if(!ok)throw new ShadowCompatCore.Refusal(reason);}
 public static final class Flow {
  private final int[] definitions;private final int[][] predecessors,handlers,cache;private final boolean[] reachable;private final Budget budget;
  private Flow(int[] definitions,int[][] predecessors,int[][] handlers,boolean[] reachable,Budget budget){this.definitions=definitions;this.predecessors=predecessors;this.handlers=handlers;this.reachable=reachable;this.budget=budget;budget.add(definitions.length);cache=new int[definitions.length][];}
  private int push(int state,boolean[] seen,int[] pending,int used){budget.add(1);if(!seen[state]){need(used<pending.length,"SOURCE_REACHING_STATE_BOUND");seen[state]=true;pending[used++]=state;}return used;}
  private int add(int definition,int[] found,int count){int position=0;while(position<count){budget.add(1);if(found[position]==definition)return count;if(found[position]>definition)break;position++;}need(count<16,"SOURCE_REACHING_DEFINITION_SET_BOUND");budget.add(count-position+1L);System.arraycopy(found,position,found,position+1,count-position);found[position]=definition;return count+1;}
  private int[] copy(int[] values){budget.add(values.length);return values.clone();}
  /** Definitions immediately BEFORE point, including every reachable loopback. */
  public int[] at(int point){
   budget.add(1);need(point>=0&&point<definitions.length,"SOURCE_REACHING_POINT_BOUND");if(cache[point]!=null)return copy(cache[point]);
   if(!reachable[point]){budget.add(1);cache[point]=new int[]{-1};return copy(cache[point]);}
   int n=definitions.length;budget.add(4L*n+16);boolean[] seen=new boolean[2*n];int[] pending=new int[2*n],found=new int[16];int used=push(2*point,seen,pending,0),count=0;
   while(used>0){
    budget.add(1);int state=pending[--used],rank=state/2;
    if((state&1)!=0){if(definitions[rank]>=0)count=add(definitions[rank],found,count);else used=push(2*rank,seen,pending,used);continue;}
    if(rank==0)count=add(-1,found,count);
    for(int predecessor:predecessors[rank]){budget.add(1);if(reachable[predecessor])used=push(2*predecessor+1,seen,pending,used);}
    // Exceptional predecessors use BEFORE the protected instruction, even if
    // that instruction normally defines the selected slot. Never AFTER-store.
    for(int[] handler:handlers){budget.add(1);if(handler[2]==rank)for(int protectedRank=handler[0];protectedRank<handler[1];protectedRank++){budget.add(1);if(reachable[protectedRank])used=push(2*protectedRank,seen,pending,used);}}
   }
   if(count==0)count=add(-1,found,count);budget.add(count);cache[point]=Arrays.copyOf(found,count);return copy(cache[point]);
  }
 }
 public static Flow analyze(List<AbstractInsnNode> real,int[][] next,List<int[]> handlers,int slot,int maxLocals,Budget budget){
  need(budget!=null,"SOURCE_REACHING_BUDGET_REQUIRED");budget.add(1);
  need(real!=null&&next!=null&&handlers!=null&&real.size()>0&&real.size()<=65535&&next.length==real.size()&&handlers.size()<=65535,"SOURCE_REACHING_GRAPH_BOUND");
  need(maxLocals>0&&maxLocals<=65535&&slot>=0&&slot<maxLocals,"SOURCE_REACHING_LOCAL_BOUND");int n=real.size();budget.add(4L*n+4L*handlers.size());
  int[] definitions=new int[n],degree=new int[n];int[][] normal=new int[n][],exceptions=new int[handlers.size()][];boolean[] reachable=new boolean[n];Arrays.fill(definitions,-1);long edges=0;
  for(int rank=0;rank<n;rank++){
   budget.add(1);AbstractInsnNode instruction=real.get(rank);need(instruction!=null&&instruction.getOpcode()>=0,"SOURCE_REACHING_REAL_INSTRUCTION_REQUIRED");int operation=instruction.getOpcode();
   need(!(operation>=Opcodes.ILOAD&&operation<=Opcodes.ALOAD||operation>=Opcodes.ISTORE&&operation<=Opcodes.ASTORE||operation==Opcodes.RET)||instruction instanceof VarInsnNode,"SOURCE_REACHING_VARIABLE_INSTRUCTION_SHAPE");need(operation!=Opcodes.IINC||instruction instanceof IincInsnNode,"SOURCE_REACHING_INCREMENT_INSTRUCTION_SHAPE");
   if(instruction instanceof VarInsnNode variable){int width=operation==Opcodes.LLOAD||operation==Opcodes.DLOAD||operation==Opcodes.LSTORE||operation==Opcodes.DSTORE?2:1;need(variable.var>=0&&variable.var<=maxLocals-width,"SOURCE_REACHING_VARIABLE_SLOT_BOUND");if(operation>=Opcodes.ISTORE&&operation<=Opcodes.ASTORE&&slot>=variable.var&&slot<variable.var+width)definitions[rank]=rank;}
   else if(instruction instanceof IincInsnNode increment){need(increment.var>=0&&increment.var<maxLocals,"SOURCE_REACHING_VARIABLE_SLOT_BOUND");if(increment.var==slot)definitions[rank]=rank;}
   int[] outgoing=next[rank];need(outgoing!=null&&outgoing.length<=65535,"SOURCE_REACHING_NORMAL_EDGE_BOUND");edges+=outgoing.length;need(edges<=4000000,"SOURCE_REACHING_GRAPH_EDGE_BOUND");budget.add(outgoing.length+1L);normal[rank]=outgoing.clone();
   for(int target:normal[rank]){budget.add(1);need(target>=0&&target<n,"SOURCE_REACHING_NORMAL_TARGET_BOUND");degree[target]++;}
  }
  for(int i=0;i<exceptions.length;i++){budget.add(1);int[] handler=handlers.get(i);need(handler!=null&&handler.length==3&&handler[0]>=0&&handler[0]<handler[1]&&handler[1]<=n&&handler[2]>=0&&handler[2]<n,"SOURCE_REACHING_HANDLER_BOUND");exceptions[i]=handler.clone();}
  budget.add(n+edges);int[][] predecessors=new int[n][];for(int rank=0;rank<n;rank++){budget.add(1);predecessors[rank]=new int[degree[rank]];}budget.add(n);Arrays.fill(degree,0);
  for(int rank=0;rank<n;rank++)for(int target:normal[rank]){budget.add(1);predecessors[target][degree[target]++]=rank;}
  budget.add(n);int[] pending=new int[n];int head=0,tail=1;pending[0]=0;reachable[0]=true;
  while(head<tail){budget.add(1);int rank=pending[head++];for(int target:normal[rank]){budget.add(1);if(!reachable[target]){reachable[target]=true;pending[tail++]=target;}}
   for(int[] handler:exceptions){budget.add(1);if(rank>=handler[0]&&rank<handler[1]&&!reachable[handler[2]]){reachable[handler[2]]=true;pending[tail++]=handler[2];}}
  }
  budget.add(1);return new Flow(definitions,predecessors,exceptions,reachable,budget);
 }
}
