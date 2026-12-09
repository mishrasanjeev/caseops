package ai.caseops.compat;
import java.util.*;
public final class CompatProguardFixtures {
 static int assertions;
 static void check(boolean value){assertions++;if(!value)throw new AssertionError("PROGUARD_FIXTURE");}
 static void reject(Runnable code,String reason){assertions++;try{code.run();throw new AssertionError("ACCEPTED_"+reason);}catch(IllegalArgumentException e){if(!reason.equals(e.getMessage()))throw e;}}
 static List<ShadowCompatCore.PlanEntry> plan(List<ShadowCompatCore.EntrySummary> base,List<ShadowCompatCore.MetadataChange> changes){return ShadowCompatCore.deterministicEntryPlan(base,List.of(),List.of(),changes,ShadowCompatCore.Mode.FULL_KOTLIN_ARTIFACT,Set.of());}
 public static void main(String[] args){
  var base=new ArrayList<ShadowCompatCore.EntrySummary>(List.of(new ShadowCompatCore.EntrySummary("META-INF/proguard/base.pro","ce97c9ab37d0beb7d84119dfd89742e4f58a572edd03edd7d65677d87fef7fb1",1248L,0),
new ShadowCompatCore.EntrySummary("META-INF/proguard/cache.pro","a08fc3b420ca91003745bc63a454e6ede2db969264e29cf8e9eeaa44d0e43095",341L,0),
new ShadowCompatCore.EntrySummary("META-INF/proguard/collect.pro","a8f89b3614aa64ba84cd5d66c1afe1b947461cf5e8319e2bb93928278e38798b",1090L,0),
new ShadowCompatCore.EntrySummary("META-INF/proguard/concurrent.pro","93a9e183c10e3c31118423d069dc8280376a039910c38862ec723cbe419e8118",1305L,0),
new ShadowCompatCore.EntrySummary("META-INF/proguard/hash.pro","a082bb188a9d048a06d49da0c38a06fa06cfc1a3498ef629c793f47f95507fcc",351L,0),
new ShadowCompatCore.EntrySummary("META-INF/proguard/io.pro","0089cb31ad07649cf3ec2e7eb1a99a1b240a433625701943ddd5c2ac9a4574ba",62L,0),
new ShadowCompatCore.EntrySummary("META-INF/proguard/primitives.pro","ac5b4a03fd46715a52a92213edff9f1b9402ec4cd770ee2726a6fb9004d7e618",52L,0)));
  var changes=List.of(new ShadowCompatCore.MetadataChange("META-INF/proguard/base.pro","ce97c9ab37d0beb7d84119dfd89742e4f58a572edd03edd7d65677d87fef7fb1",new ShadowCompatCore.Replacement(new ShadowCompatCore.EntrySummary("META-INF/proguard/base.pro","924108ff1bb9564fbe1ff02384c6f3bf708b9cb7683417a4e5ef44bb472c8e88",1388L,0),"patchedGuava:META-INF/proguard/base.pro")),
new ShadowCompatCore.MetadataChange("META-INF/proguard/cache.pro","a08fc3b420ca91003745bc63a454e6ede2db969264e29cf8e9eeaa44d0e43095",new ShadowCompatCore.Replacement(new ShadowCompatCore.EntrySummary("META-INF/proguard/cache.pro","a08fc3b420ca91003745bc63a454e6ede2db969264e29cf8e9eeaa44d0e43095",341L,0),"patchedGuava:META-INF/proguard/cache.pro")),
new ShadowCompatCore.MetadataChange("META-INF/proguard/collect.pro","a8f89b3614aa64ba84cd5d66c1afe1b947461cf5e8319e2bb93928278e38798b",new ShadowCompatCore.Replacement(new ShadowCompatCore.EntrySummary("META-INF/proguard/collect.pro","8c814117d05d41d6dcd6fa938dd080b31065caf28112b2e5abc6b394166fc8f6",1057L,0),"patchedGuava:META-INF/proguard/collect.pro")),
new ShadowCompatCore.MetadataChange("META-INF/proguard/concurrent.pro","93a9e183c10e3c31118423d069dc8280376a039910c38862ec723cbe419e8118",new ShadowCompatCore.Replacement(new ShadowCompatCore.EntrySummary("META-INF/proguard/concurrent.pro","0e35edaaf4870506b580c98a9cfec6adb20aeb5ada56c44e6aaa0b5e66209134",1693L,0),"patchedGuava:META-INF/proguard/concurrent.pro")),
new ShadowCompatCore.MetadataChange("META-INF/proguard/hash.pro","a082bb188a9d048a06d49da0c38a06fa06cfc1a3498ef629c793f47f95507fcc",new ShadowCompatCore.Replacement(new ShadowCompatCore.EntrySummary("META-INF/proguard/hash.pro","a082bb188a9d048a06d49da0c38a06fa06cfc1a3498ef629c793f47f95507fcc",351L,0),"patchedGuava:META-INF/proguard/hash.pro")),
new ShadowCompatCore.MetadataChange("META-INF/proguard/io.pro","0089cb31ad07649cf3ec2e7eb1a99a1b240a433625701943ddd5c2ac9a4574ba",null),
new ShadowCompatCore.MetadataChange("META-INF/proguard/primitives.pro","ac5b4a03fd46715a52a92213edff9f1b9402ec4cd770ee2726a6fb9004d7e618",new ShadowCompatCore.Replacement(new ShadowCompatCore.EntrySummary("META-INF/proguard/primitives.pro","ac5b4a03fd46715a52a92213edff9f1b9402ec4cd770ee2726a6fb9004d7e618",52L,0),"patchedGuava:META-INF/proguard/primitives.pro")));
  var gson=new ShadowCompatCore.EntrySummary("META-INF/proguard/gson.pro","e4536a0b2d78966478338e1a176475ee75081eeb7d01fc204e0dbc12584de6c6",3180L,33188);base.add(gson);
  var output=plan(base,changes);check(output.size()==8);check(output.stream().filter(p->p.action()==ShadowCompatCore.Action.REMOVE_EXPLICIT_METADATA).count()==1);check(output.stream().filter(p->p.action()==ShadowCompatCore.Action.CHANGE_EXPLICIT_METADATA).count()==6);
  var kept=output.stream().filter(p->p.name().equals(gson.name())).findFirst().orElseThrow();check(kept.action()==ShadowCompatCore.Action.KEEP_EXACT&&kept.expectedOutput().equals(gson));
  for(var change:changes){
   var bad=new ShadowCompatCore.MetadataChange(change.name(),"0".repeat(64),change.replacement());reject(()->plan(base,List.of(bad)),"EXACT_GUAVA_PROGUARD_OLD_HASH");
   var absent=new ShadowCompatCore.MetadataChange(change.name(),"ABSENT",change.replacement());reject(()->plan(base,List.of(absent)),"EXACT_GUAVA_PROGUARD_OLD_HASH");
   CompatWorker.requireProguardRole("kgp",change.name());check(true);
   for(var role:List.of("projectCompiler","gradleCompilerMin"))reject(()->CompatWorker.requireProguardRole(role,change.name()),"KGP_ONLY_FINITE_GUAVA_PROGUARD_CHANGE");
   if(change.replacement()!=null){var p=change.replacement();var e=p.entry();var wrong=new ShadowCompatCore.MetadataChange(change.name(),change.expectedOldSha256(),new ShadowCompatCore.Replacement(new ShadowCompatCore.EntrySummary(e.name(),"0".repeat(64),e.size(),e.unixMode()),p.sourceKey()));reject(()->plan(base,List.of(wrong)),"EXACT_PATCHED_GUAVA_PROGUARD_IDENTITY");}
  }
  for(var name:List.of("META-INF/proguard/gson.pro","META-INF/proguard/unknown.pro")){
   reject(()->new ShadowCompatCore.MetadataChange(name,"0".repeat(64),null),"NONRUNTIME_FINITE_METADATA_ONLY");reject(()->CompatWorker.requireProguardRole("kgp",name),"KGP_ONLY_FINITE_GUAVA_PROGUARD_CHANGE");
  }
  var collision=new ArrayList<>(base);collision.set(0,new ShadowCompatCore.EntrySummary(base.get(0).name(),"0".repeat(64),base.get(0).size(),base.get(0).unixMode()));reject(()->plan(collision,changes),"OLD_METADATA_HASH_MISMATCH");
  for(var change:changes){
   var old=base.stream().filter(e->e.name().equals(change.name())).findFirst().orElseThrow();
   for(var wrong:List.of(new ShadowCompatCore.EntrySummary(old.name(),old.sha256(),old.size()+1,old.unixMode()),new ShadowCompatCore.EntrySummary(old.name(),old.sha256(),old.size(),old.unixMode()^1))){var mutated=new ArrayList<>(base);mutated.set(mutated.indexOf(old),wrong);reject(()->plan(mutated,changes),"EXACT_GUAVA_PROGUARD_BASE_SIZE_MODE");}
   var replacement=change.replacement();if(replacement==null)replacement=new ShadowCompatCore.Replacement(old,"patchedGuava:"+old.name());{
    for(var role:List.of("kgp","projectCompiler","gradleCompilerMin")){
     reject(()->CompatWorker.requirePatchedProguardVector(role,change.name()),"GUAVA_PROGUARD_REQUIRES_FINITE_CHANGE");
     for(var sha:List.of(replacement.entry().sha256(),"0".repeat(64))){var e=replacement.entry();var bare=new ShadowCompatCore.Replacement(new ShadowCompatCore.EntrySummary(e.name(),sha,e.size(),e.unixMode()),replacement.sourceKey());reject(()->ShadowCompatCore.deterministicEntryPlan(List.of(),List.of(),List.of(bare),List.of(),role.equals("gradleCompilerMin")?ShadowCompatCore.Mode.MINIMAL_GRADLE_COMPILER:ShadowCompatCore.Mode.FULL_KOTLIN_ARTIFACT,Set.of()),"GUAVA_PROGUARD_REQUIRES_FINITE_CHANGE");}
    }
   }
  }
  check(base.stream().filter(e->e.name().endsWith(".pro")).count()==8);System.out.println("CASEOPS_EXACT_PROGUARD_FIXTURES_PASSED assertions="+assertions);
 }
}
