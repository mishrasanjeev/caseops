/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.objectweb.asm.*;

/** SOURCE ONLY: synthetic catalogs never acquire production supplier authority. */
public final class ExpectedSdkOriginContextFixtures {
 private static final String PLAIN="com/google/common/SdkOriginFixture";
 private static final String SHADED="org/jetbrains/kotlin/"+PLAIN;
 private static final String SYNTHETIC_SOURCE="1".repeat(64),TARGET="2".repeat(64),KGP_AUTHORITY="3".repeat(64);
 private static int assertions;
 private static final Set<String> labels=new HashSet<>();
 @FunctionalInterface private interface Work {void run()throws Exception;}
 private static void check(String name,boolean ok){if(!labels.add(name)||!ok)throw new AssertionError(name);assertions++;}
 private static void reject(String name,String reason,Work work)throws Exception{boolean denied=false;try{work.run();}catch(IllegalArgumentException|UnsupportedOperationException e){denied=reason==null||e.getMessage()!=null&&e.getMessage().contains(reason);}check(name,denied);}
 private static boolean denied(String reason,Work work)throws Exception{try{work.run();return false;}catch(IllegalArgumentException e){return e.getMessage()!=null&&e.getMessage().contains(reason);}}
 private static byte[] model(String owner,int value,String annotation){
  ClassWriter w=new ClassWriter(0);w.visit(Opcodes.V1_8,Opcodes.ACC_PUBLIC|Opcodes.ACC_SUPER,owner,null,"java/lang/Object",null);w.visitSource("SdkOriginFixture.java",null);
  AnnotationVisitor a=w.visitAnnotation("L"+owner+"$Marker;",true);a.visit("value",annotation);a.visitEnd();
  MethodVisitor m=w.visitMethod(Opcodes.ACC_PUBLIC|Opcodes.ACC_STATIC,"value","()I",null,null);m.visitCode();m.visitInsn(value==1?Opcodes.ICONST_1:Opcodes.ICONST_2);m.visitInsn(Opcodes.IRETURN);m.visitMaxs(1,0);m.visitEnd();w.visitEnd();return w.toByteArray();
 }
 private static byte[] model(String owner){return model(owner,1,"ORIGINAL");}
 private static byte[] sha(byte[] b){return HexFormat.of().parseHex(ShadowCompatCore.sha256(b));}
 private static byte[] frame(String owner)throws IOException{
  byte[] name=(owner+".class").getBytes(StandardCharsets.UTF_8),body=model(owner);ByteArrayOutputStream raw=new ByteArrayOutputStream();DataOutputStream out=new DataOutputStream(raw);out.writeInt(0x43495531);out.writeInt(1);out.write(HexFormat.of().parseHex(SYNTHETIC_SOURCE));out.writeInt(1);out.writeShort(name.length);out.write(name);out.writeInt(body.length);out.write(sha(body));out.write(body);out.flush();return raw.toByteArray();
 }
 private static ExpectedSdkPublishedOrigins.Catalog catalog(String role)throws Exception{return ExpectedSdkPublishedOrigins.fixture(role,frame(role.equals("projectCompiler")?PLAIN:SHADED),SYNTHETIC_SOURCE,1,(bytes,members)->{});}
 private static byte[] payload(WorkOut writer)throws Exception{ByteArrayOutputStream bytes=new ByteArrayOutputStream();DataOutputStream out=new DataOutputStream(bytes);writer.write(out);out.flush();return bytes.toByteArray();}
 @FunctionalInterface private interface WorkOut {void write(DataOutputStream out)throws Exception;}
 private static void text(DataOutputStream out,String value)throws IOException{byte[] b=value.getBytes(StandardCharsets.UTF_8);out.writeInt(b.length);out.write(b);}
 private static void blob(DataOutputStream out,byte[] value)throws IOException{out.writeInt(value.length);out.write(value);}
 private static void begin(CompatWorker.FixtureHarness harness,String role,String authority)throws Exception{harness.request(6,payload(out->{text(out,role);out.writeInt(1);text(out,TARGET);text(out,authority);}));}
 private static void verify(CompatWorker.FixtureHarness harness,String role,String owner,byte[] actual)throws Exception{harness.request(10,payload(out->{text(out,role);text(out,owner+".class");blob(out,actual);}));}
 private static CompatWorker.FixtureHarness ready(String role)throws Exception{var h=CompatWorker.fixtures();var catalog=catalog(role);h.loadSynthetic(role,catalog);begin(h,role,catalog.projectionSha256());return h;}
 private static void seal(CompatWorker.FixtureHarness h,String role)throws Exception{h.request(7,payload(out->text(out,role)));}
 private static byte[] legacyName(String role,String name,String sourceName,byte[] actual,byte[] source)throws Exception{return payload(out->{text(out,role);text(out,name);text(out,sourceName);blob(out,actual);blob(out,source);});}
 private static byte[] legacy(String role,String name,byte[] actual,byte[] source)throws Exception{return legacyName(role,name,PLAIN+".class",actual,source);}
 private static CompatWorker.FixtureHarness oneSeal()throws Exception{var h=ready("projectCompiler");verify(h,"projectCompiler",SHADED,model(SHADED));seal(h,"projectCompiler");return h;}
 private static byte[] patch()throws Exception{return payload(out->{text(out,"kgp");text(out,PLAIN+".class");blob(out,model(PLAIN));});}
 private static CompatWorker.FixtureHarness threeSeals()throws Exception{
  var h=CompatWorker.fixtures();begin(h,"kgp",KGP_AUTHORITY);h.request(2,legacy("kgp",SHADED+".class",model(SHADED),model(PLAIN)));seal(h,"kgp");
  for(String role:List.of("projectCompiler","gradleCompilerMin")){var c=catalog(role);h.loadSynthetic(role,c);begin(h,role,c.projectionSha256());verify(h,role,SHADED,model(SHADED));seal(h,role);}return h;
 }
 public static void main(String[] args)throws Exception{
  byte[] source20=frame(PLAIN),source21=frame(SHADED),saved20=source20.clone(),saved21=source21.clone();long[] charged={0,0};
  var compiler=ExpectedSdkPublishedOrigins.fixture("projectCompiler",source20,SYNTHETIC_SOURCE,1,(bytes,members)->{charged[0]+=bytes;charged[1]+=members;});
  var minimum=ExpectedSdkPublishedOrigins.fixture("gradleCompilerMin",source21,SYNTHETIC_SOURCE,1,(bytes,members)->{charged[0]+=bytes;charged[1]+=members;});
  check("completeIndependentCatalogNames",compiler.names().equals(Set.of(SHADED+".class"))&&minimum.names().equals(Set.of(SHADED+".class"))&&compiler.expectedCount()==1&&minimum.expectedCount()==1);
  check("compilerCatalogIndependentWholeGold",Arrays.equals(ShadowCompatCore.canonicalClass(compiler.expected(SHADED+".class").bytes()),ShadowCompatCore.canonicalClass(model(SHADED))));
  check("minimumCatalogIndependentWholeGold",Arrays.equals(ShadowCompatCore.canonicalClass(minimum.expected(SHADED+".class").bytes()),ShadowCompatCore.canonicalClass(model(SHADED))));
  check("sharedAccountingChargedExactCatalogExtentAndMembers",charged[0]==source20.length+source21.length&&charged[1]==2&&compiler.chargedBytes()==source20.length&&minimum.chargedBytes()==source21.length&&compiler.chargedMembers()==1&&minimum.chargedMembers()==1);
  check("supplierAndProjectionIdentityAreSeparate",compiler.sourceSha256().equals(SYNTHETIC_SOURCE)&&minimum.sourceSha256().equals(SYNTHETIC_SOURCE)&&compiler.projectionSha256().equals(ShadowCompatCore.sha256(source20))&&minimum.projectionSha256().equals(ShadowCompatCore.sha256(source21))&&!compiler.projectionSha256().equals(minimum.projectionSha256()));
  var maven=CompatWorker.fixtures();begin(maven,"kgp",KGP_AUTHORITY);String mavenName="META-INF/maven/com.google.guava/guava/pom.xml";
  reject("kgpMavenOriginRemainsByteExactRed","OLD_RESOURCE_OR_SERVICE_ORIGIN_MISMATCH",()->maven.request(2,legacyName("kgp",mavenName,mavenName,"CHANGED".getBytes(StandardCharsets.UTF_8),"ORIGINAL".getBytes(StandardCharsets.UTF_8))));
  byte[] copied=compiler.expected(SHADED+".class").bytes();copied[0]^=1;check("catalogProjectedPayloadAccessorIsDefensive",compiler.expected(SHADED+".class").bytes()[0]==(byte)0xca&&Arrays.equals(source20,saved20)&&Arrays.equals(source21,saved21));
  reject("catalogNameSetIsImmutable",null,()->compiler.names().clear());
  check("syntheticCatalogsNeverClaimProductionPin",!compiler.productionPinned()&&!minimum.productionPinned());
  reject("syntheticCompilerCannotEnterProductionCatalog",null,()->ExpectedSdkPublishedOrigins.load("projectCompiler",saved20,(bytes,members)->{}));
  reject("syntheticMinCannotEnterProductionCatalog",null,()->ExpectedSdkPublishedOrigins.load("gradleCompilerMin",saved21,(bytes,members)->{}));
  RuntimeException budgetFailure=new IllegalStateException("SYNTHETIC_SHARED_RESERVATION_REFUSAL");boolean original=false;try{ExpectedSdkPublishedOrigins.fixture("projectCompiler",saved20,SYNTHETIC_SOURCE,1,(bytes,members)->{throw budgetFailure;});}catch(RuntimeException e){original=e==budgetFailure;}check("sharedBudgetFailurePreservesOriginalIdentity",original);
  var wrongLegacy=ready("projectCompiler");reject("compilerCannotUseOldGuavaOriginFallback","SDK_KGP_ONLY_LEGACY_ORIGIN",()->wrongLegacy.request(2,legacy("projectCompiler",SHADED+".class",model(SHADED),model(PLAIN))));
  var wrongQualified=CompatWorker.fixtures();begin(wrongQualified,"kgp",KGP_AUTHORITY);reject("kgpCannotUseQualifiedCompilerOrigin","SDK_QUALIFIED_ROLE_REQUIRED",()->verify(wrongQualified,"kgp",SHADED,model(SHADED)));
  var unloaded=CompatWorker.fixtures();reject("qualifiedContextCannotBeginBeforeCatalog","SDK_QUALIFIED_CONTEXT_REQUIRED",()->begin(unloaded,"projectCompiler",compiler.projectionSha256()));
  var duplicateCatalog=CompatWorker.fixtures();duplicateCatalog.loadSynthetic("projectCompiler",compiler);var wrongRoleCatalog=CompatWorker.fixtures();check("duplicateOrWrongRoleCatalogCannotReplaceAuthority",denied("SDK_QUALIFIED_CATALOG_ALREADY_LOADED",()->duplicateCatalog.loadSynthetic("projectCompiler",compiler))&&denied("SDK_QUALIFIED_CATALOG_ROLE_MISMATCH",()->wrongRoleCatalog.loadSynthetic("projectCompiler",minimum)));
  var missing=ready("projectCompiler");var duplicateOrigin=ready("projectCompiler");verify(duplicateOrigin,"projectCompiler",SHADED,model(SHADED));
  check("missingOrDuplicateOriginCannotSeal",denied("INCOMPLETE_OLD_ORIGIN_SCOPE",()->seal(missing,"projectCompiler"))&&denied("DUPLICATE_OR_EXCESS_ORIGIN",()->verify(duplicateOrigin,"projectCompiler",SHADED,model(SHADED))));
  var unknown=ready("projectCompiler");reject("unexplainedQualifiedMemberCannotBeCompared","SDK_UNEXPLAINED_QUALIFIED_NAME",()->verify(unknown,"projectCompiler",SHADED+"Unknown",model(SHADED+"Unknown")));
  var code=ready("projectCompiler");reject("targetRuntimeCodeMutationUsesWholeOracle","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->verify(code,"projectCompiler",SHADED,model(SHADED,2,"ORIGINAL")));
  var metadata=ready("gradleCompilerMin");reject("targetRetainedMetadataMutationUsesWholeOracle","OLD_WHOLE_CLASS_ORIGIN_MISMATCH",()->verify(metadata,"gradleCompilerMin",SHADED,model(SHADED,1,"CHANGED")));
  var badAuthority=CompatWorker.fixtures();badAuthority.loadSynthetic("projectCompiler",compiler);reject("differentProjectionCannotBindOriginContext","SDK_QUALIFIED_AUTHORITY_MISMATCH",()->begin(badAuthority,"projectCompiler","0".repeat(64)));
  var beforeProjection=oneSeal();var beforePlan=oneSeal();
  check("oneSealedRoleCannotOpenProjectionOrPlan",denied("ALL_THREE_OLD_ORIGINS_REQUIRED_BEFORE_REPLACEMENT",()->beforeProjection.request(1,patch()))&&denied("ALL_THREE_OLD_ORIGINS_REQUIRED_BEFORE_REPLACEMENT",()->beforePlan.request(8,payload(out->text(out,"kgp")))));
  var complete=threeSeals();byte[] response=complete.request(1,patch());check("freshThreeCanonicalSealsPermitProjectionAndReleaseCatalogBytes",response.length>0&&complete.catalogReleased("projectCompiler")&&complete.catalogReleased("gradleCompilerMin"));
  var trailing=CompatWorker.fixtures();trailing.loadSynthetic("projectCompiler",compiler);byte[] valid=payload(out->{text(out,"projectCompiler");out.writeInt(1);text(out,TARGET);text(out,compiler.projectionSha256());});var truncated=CompatWorker.fixtures();truncated.loadSynthetic("projectCompiler",compiler);check("trailingAndTruncatedRequestFieldsRefuse",denied("WIRE_EXTRA_FIELDS",()->trailing.request(6,Arrays.copyOf(valid,valid.length+1)))&&denied("WIRE_TRUNCATED_TEXT",()->truncated.request(6,Arrays.copyOf(valid,valid.length-1))));
  if(assertions!=24)throw new AssertionError("EXACT_SDK_ORIGIN_CONTEXT_FIXTURES:"+assertions);
  System.out.println("CASEOPS_EXPECTED_SDK_ORIGIN_CONTEXT_FIXTURES_PASSED assertions="+assertions);
 }
}
