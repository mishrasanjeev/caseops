/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.io.*;
import java.util.*;

/** Immutable independent publisher catalogs; no target class loading or inventory filtering. */
public final class ExpectedSdkPublishedOrigins {
 private ExpectedSdkPublishedOrigins(){}
 private static void need(boolean ok,String code){if(!ok)throw new IllegalArgumentException(code);}
 public static boolean qualifiedRole(String role){return "projectCompiler".equals(role)||"gradleCompilerMin".equals(role);}
 public static String supplierSha(String role){need(qualifiedRole(role),"SDK_QUALIFIED_ROLE_REQUIRED");return role.equals("projectCompiler")?ExpectedPublishedCompilerInput.SOURCE_SHA256:ExpectedQualifiedMin21Input.SOURCE_SHA256;}
 public static String projectionSha(String role){need(qualifiedRole(role),"SDK_QUALIFIED_ROLE_REQUIRED");return role.equals("projectCompiler")?ExpectedPublishedCompilerInput.PROJECTION_SHA256:ExpectedQualifiedMin21Input.PROJECTION_SHA256;}
 public static int projectionBytes(String role){need(qualifiedRole(role),"SDK_QUALIFIED_ROLE_REQUIRED");return role.equals("projectCompiler")?ExpectedPublishedCompilerInput.PROJECTION_BYTES:ExpectedQualifiedMin21Input.PROJECTION_BYTES;}
 public static final class Catalog {
  private final String role,source,projection;private final SortedMap<String,ShadowCompatCore.ProjectedEntry> entries;private final boolean pinned;private final long bytes;private final int members;
  private Catalog(String role,String source,String projection,SortedMap<String,ShadowCompatCore.ProjectedEntry> entries,boolean pinned,long bytes,int members){this.role=role;this.source=source;this.projection=projection;this.entries=Collections.unmodifiableSortedMap(new TreeMap<>(entries));this.pinned=pinned;this.bytes=bytes;this.members=members;}
  public Set<String> names(){return entries.keySet();}
  public ShadowCompatCore.ProjectedEntry expected(String name){need(entries.containsKey(name),"SDK_UNEXPLAINED_QUALIFIED_NAME");return entries.get(name);}
  public String role(){return role;}public String sourceSha256(){return source;}public String projectionSha256(){return projection;}public int expectedCount(){return entries.size();}public long chargedBytes(){return bytes;}public int chargedMembers(){return members;}public boolean productionPinned(){return pinned;}
 }
 private static final class Charge implements ExpectedQualifiedMin21Input.Budget {
  final ExpectedPublishedCompilerInput.Budget shared;final int maximumBytes,maximumMembers;long bytes;int members;
  Charge(ExpectedPublishedCompilerInput.Budget shared,int maximumBytes,int maximumMembers){need(shared!=null,"SDK_SHARED_CATALOG_BUDGET_REQUIRED");this.shared=shared;this.maximumBytes=maximumBytes;this.maximumMembers=maximumMembers;}
  public void charge(long decoded,int entries){need(decoded>=0&&decoded<=maximumBytes-bytes&&entries>=0&&entries<=maximumMembers-members,"SDK_CATALOG_RESERVATION_BOUND");shared.charge(decoded,entries);bytes+=decoded;members+=entries;}
 }
 public static Catalog load(String role,byte[] projection,ExpectedPublishedCompilerInput.Budget shared)throws IOException{
  need(qualifiedRole(role),"SDK_QUALIFIED_ROLE_REQUIRED");need(projection!=null&&projection.length==projectionBytes(role),"SDK_PINNED_CATALOG_EXTENT");Charge charge=new Charge(shared,projection.length,806);SortedMap<String,ShadowCompatCore.ProjectedEntry> expected;
  if(role.equals("projectCompiler")){var parsed=ExpectedPublishedCompilerInput.parsePinned(projection,charge);expected=ExpectedPublishedCompilerInput.expected(parsed,charge);}
  else{var parsed=ExpectedQualifiedMin21Input.parsePinned(projection,charge);expected=ExpectedQualifiedMin21Input.expected(parsed,charge);}
  need(expected.size()==806&&charge.bytes==projection.length&&charge.members==806,"SDK_COMPLETE_CATALOG_AND_RESERVATION");return new Catalog(role,supplierSha(role),projectionSha(role),expected,true,charge.bytes,charge.members);
 }
 /** Explicit synthetic grammar route. Only the package-private worker harness can install it. */
 static Catalog fixture(String role,byte[] projection,String sourceSha,int count,ExpectedPublishedCompilerInput.Budget shared)throws IOException{
  need(qualifiedRole(role),"SDK_QUALIFIED_ROLE_REQUIRED");need(projection!=null&&projection.length>0&&projection.length<=8388608&&count>0&&count<=100000,"SDK_FIXTURE_CATALOG_EXTENT");Charge charge=new Charge(shared,projection.length,count);SortedMap<String,ShadowCompatCore.ProjectedEntry> expected;
  if(role.equals("projectCompiler")){var parsed=ExpectedPublishedCompilerInput.fixture(projection,sourceSha,count,charge);expected=ExpectedPublishedCompilerInput.expected(parsed,charge);}
  else{var parsed=ExpectedQualifiedMin21Input.fixture(projection,sourceSha,count,charge);expected=ExpectedQualifiedMin21Input.expected(parsed,charge);}
  need(expected.size()==count&&charge.bytes==projection.length&&charge.members==count,"SDK_COMPLETE_CATALOG_AND_RESERVATION");return new Catalog(role,sourceSha,ShadowCompatCore.sha256(projection),expected,false,charge.bytes,charge.members);
 }
}
