/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
/** The current C16 KGP-only expected-source chain, with no compiler/min fallback. */
public final class ExpectedKgpOrigin {
 private ExpectedKgpOrigin(){}
 public static ShadowCompatCore.ProjectedEntry project(String name,byte[] source){
  ShadowCompatCore.validateEntryName(name);
  String plain=name.replaceFirst("^META-INF/versions/[0-9]+/","");
  boolean owned=plain.endsWith(".class")&&(plain.startsWith("com/google/common/")||plain.startsWith("com/google/thirdparty/"));
  if(!owned){
   if(!(name.startsWith("META-INF/maven/com.google.guava/guava/")||name.startsWith("META-INF/maven/com.google.guava/failureaccess/")))throw new IllegalArgumentException("ONLY_PROVEN_KGP_DEPENDENCY_MAVEN_OR_CLASS_ORIGIN");
   return ShadowCompatCore.relocateResource(name,source,ShadowCompatCore.relocationRules());
  }
  var role=ShadowCompatCore.ExpectedRole.KGP_20;
  ExpectedLocalVariableOrdering.validateOriginalLayout(name,source,role,ExpectedLocalVariableOrdering.PROFILE_SHA256);
  ExpectedClassSignatureValidation.validateOriginalLayout(name,source,role,ExpectedClassSignatureValidation.COMPLETE_HEADER_POLICY_SHA256);
  var policy=ShadowCompatCore.expectedAnnotationPolicy(role,ShadowCompatCore.PROGRAM_TABLE_SHA256,ShadowCompatCore.PROGRAM_MR_REVIEW_SHA256,ShadowCompatCore.PROGRAM_PEER_REVIEW_SHA256);
  var annotations=ShadowCompatCore.projectExpectedOldProgramAnnotations(name,source,policy);
  var frames=ExpectedFrameLiveness.project(name,annotations.bytes(),role,ExpectedFrameLiveness.SOURCE_AUTHORITY_SHA256);
  var refs=ExpectedReferenceTightening.project(name,frames.bytes(),role,ExpectedReferenceTightening.LIST_CAPACITY_POLICY_SHA256);
  var stack=ExpectedReferenceTightening.projectProgramStackJoin(name,refs.bytes(),role,null,ExpectedReferenceTightening.PROGRAM_STACK_JOIN_POLICY_SHA256);
  var sources=ExpectedReferenceTightening.projectSourceReferences(name,stack.bytes(),role,null,ExpectedSourceReferenceHierarchy.POLICY_SHA256);
  var completed=ExpectedReferenceTightening.projectCompletedSourceReferences(name,sources.bytes(),role,null,ExpectedReferenceTightening.COMPLETION_POLICY_SHA256);
  var signatures=ExpectedClassSignatureValidation.project(name,completed.bytes(),role,ExpectedClassSignatureValidation.COMPLETE_HEADER_POLICY_SHA256);
  var interfaces=ExpectedInterfaceSorting.project(name,source,signatures.bytes(),role,ExpectedInterfaceSorting.POLICY_SHA256);
  var debug=ExpectedLocalVariableOrdering.project(name,source,interfaces.bytes(),role,ExpectedLocalVariableOrdering.PROFILE_SHA256);
  var minDebug=ExpectedMinLocalVariableRemoval.project(name,source,debug.bytes(),role,ExpectedMinLocalVariableRemoval.PROFILE_SHA256);
  var projected=ShadowCompatCore.relocateClass(name,minDebug.bytes(),ShadowCompatCore.ReferenceProfile.KGP);
  projected=ShadowCompatCore.finalizeExpectedMinInterfaceSorting(name,source,projected,role,ExpectedMinInterfaceSorting.POLICY_SHA256);
  return ShadowCompatCore.finalizeExpectedMinInnerNames(name,source,projected,role,ExpectedMinInnerNames.POLICY_SHA256);
 }
}
