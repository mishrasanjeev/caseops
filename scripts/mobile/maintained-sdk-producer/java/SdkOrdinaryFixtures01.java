/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
/** All ordinary SDK origin/finite-plan fixtures; no supplier/projection/archive input. */
public final class SdkOrdinaryFixtures {
 private static final long START=System.nanoTime();
 private static void deadline(){if(System.nanoTime()-START>=45000000000L)throw new AssertionError("ORIGINAL_FIXTURE45_DEADLINE");}
 public static void main(String[] args)throws Exception{
  if(args.length!=0||Runtime.version().feature()!=21||!System.getProperty("java.runtime.version","").startsWith(ShadowCompatCore.REQUIRED_JDK)||Runtime.getRuntime().maxMemory()>192L*1024*1024)throw new AssertionError("EXACT_FIXTURE_JDK_HEAP_ARGUMENTS");
  deadline();ShadowCompatCoreFixtures.main(new String[0]);
  deadline();ExpectedReferenceTighteningFixtures.main(new String[0]);
  deadline();ExpectedListCapacityFixtures.main(new String[0]);
  deadline();ExpectedClassSignatureFixtures.main(new String[0]);
  deadline();ExpectedGenericArgumentFixtures.main(new String[0]);
  deadline();ExpectedMismatchInventoryFixtures.main(new String[0]);
  deadline();ExpectedCompleteHeaderFixtures.main(new String[0]);
  deadline();ExpectedDiagnosticBudgetFixtures.main(new String[0]);
  deadline();ExpectedFirstRolePairFixtures.main(new String[0]);
  deadline();ExpectedProgramStackJoinFixtures.main(new String[0]);
  deadline();ExpectedMinDebugFixtures.main(new String[0]);
  deadline();CompilerSemanticDifferencesFixtures.main(new String[0]);
  deadline();ExpectedSourceReferenceHierarchyFixtures.main(new String[0]);
  deadline();ExpectedSourceReferenceFixtures.main(new String[0]);
  deadline();ExpectedInterfaceSortingFixtures.main(new String[0]);
  deadline();ExpectedMinInnerNamesFixtures.main(new String[0]);
  deadline();ExpectedFrameZeroFixtures.main(new String[0]);
  deadline();ExpectedSourceReachingDefinitionsFixtures.main(new String[0]);
  deadline();ExpectedCompletedSourceFixtures.main(new String[0]);
  deadline();ExpectedCompletedLocalFixtures.main(new String[0]);
  deadline();ExpectedMinInterfaceSortingFixtures.main(new String[0]);
  deadline();ExpectedPublishedCompilerInputFixtures.main(new String[0]);
  deadline();ExpectedPublishedArchiveFixtures.main(new String[0]);
  deadline();ExpectedQualifiedMin21InputFixtures.main(new String[0]);
  deadline();ExpectedQualifiedMin21ProjectionFixtures.main(new String[0]);
  deadline();CompatProguardFixtures.main(new String[0]);
  deadline();ExpectedSdkOriginContextFixtures.main(new String[0]);
  deadline();
 }
}
