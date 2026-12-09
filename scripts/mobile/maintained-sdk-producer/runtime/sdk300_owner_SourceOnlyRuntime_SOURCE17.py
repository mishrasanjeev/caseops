"""SOURCE ONLY. Canonical SDK300 owner."""
from pathlib import Path
from contextlib import ExitStack
import ast,hashlib,json,os,signal,stat,subprocess,sys,time
START=SDK300_LIFE['start'];END=SDK300_LIFE['end'];assert type(START)is float and type(END)is float and END==START+300
R=Path(os.environ['CASEOPS_SDK300_RUN_ROOT'])
D=R;O=Path(os.environ['CASEOPS_SDK300_OWNER_OUTPUT'])
FIXTURE_EXPECTED_JSON="{\"ai.caseops.compat.SdkOrdinaryFixtures\":[\"CASEOPS_ORDINARY_CORE_FIXTURES_PASSED assertions=164\",\"CASEOPS_EXPECTED_REFERENCE_FIXTURES_PASSED assertions=48\",\"CASEOPS_EXPECTED_LIST_CAPACITY_FIXTURES_PASSED assertions=61\",\"CASEOPS_EXPECTED_CLASS_SIGNATURE_FIXTURES_PASSED assertions=39\",\"CASEOPS_EXPECTED_GENERIC_ARGUMENT_FIXTURES_PASSED assertions=54\",\"CASEOPS_MISMATCH_INVENTORY_FIXTURES_PASSED assertions=9\",\"CASEOPS_EXPECTED_COMPLETE_HEADER_FIXTURES_PASSED assertions=80\",\"CASEOPS_DIAGNOSTIC_BUDGET_FIXTURES_PASSED assertions=10\",\"CASEOPS_FIRST_ROLE_PAIR_FIXTURES_PASSED assertions=10\",\"CASEOPS_EXPECTED_PROGRAM_STACK_JOIN_FIXTURES_PASSED assertions=30\",\"CASEOPS_EXPECTED_MIN_DEBUG_FIXTURES_PASSED assertions=40\",\"CASEOPS_COMPILER_SEMANTIC_DIAGNOSTIC_FIXTURES_PASSED assertions=19\",\"CASEOPS_EXPECTED_SOURCE_REFERENCE_HIERARCHY_FIXTURES_PASSED assertions=54\",\"CASEOPS_EXPECTED_SOURCE_REFERENCE_FIXTURES_PASSED assertions=39\",\"CASEOPS_EXPECTED_INTERFACE_SORT_FIXTURES_PASSED assertions=38\",\"CASEOPS_EXPECTED_MIN_INNER_NAME_FIXTURES_PASSED assertions=30\",\"CASEOPS_EXPECTED_FRAME_ZERO_FIXTURES_PASSED assertions=18\",\"CASEOPS_EXPECTED_SOURCE_REACHING_DEFINITIONS_FIXTURES_PASSED assertions=58\",\"CASEOPS_EXPECTED_COMPLETED_SOURCE_FIXTURES_PASSED assertions=26\",\"CASEOPS_EXPECTED_COMPLETED_LOCAL_FIXTURES_PASSED assertions=25\",\"CASEOPS_EXPECTED_MIN_INTERFACE_SORT_FIXTURES_PASSED assertions=24\",\"CASEOPS_EXPECTED_PUBLISHED_COMPILER_INPUT_FIXTURES_PASSED assertions=57\",\"CASEOPS_EXPECTED_PUBLISHED_ARCHIVE_FIXTURES_PASSED assertions=49\",\"CASEOPS_EXPECTED_QUALIFIED_MIN21_INPUT_FIXTURES_PASSED assertions=57\",\"CASEOPS_EXPECTED_QUALIFIED_MIN21_PROJECTION_FIXTURES_PASSED assertions=63\",\"CASEOPS_EXACT_PROGUARD_FIXTURES_PASSED assertions=128\",\"CASEOPS_EXPECTED_SDK_ORIGIN_CONTEXT_FIXTURES_PASSED assertions=24\"]}"
F=('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns')
frame=lambda a:tuple(getattr(a,k)for k in F)
READ=SDK300_LIFE['readSeed'];OBS=SDK300_LIFE['observationSeed'];assert type(READ)is int and type(OBS)is int and 0<=READ<=1073741824 and 0<=OBS<=5000
OPEN=[];HELD=[];CLOSE=[];outcome=None;failure=None;C=None
Z=None;CLEANUP=None;CURRENT_CHILD=None;RESOURCE_TERMINAL=None;RESOURCE_TERMINAL_ERROR=None
OWNER_PRIMARY=None;runtime_report=None;runtime_errors=[];LAUNCH_FAILURES=[]
PARENT_TAIL_ACTIVE=False;PARENT_TAIL_READ=0;PARENT_TAIL_OBS=0;PARENT_TAIL_SAMPLES=0;PARENT_TAIL_RESERVATION=None
assert os.environ.get('CASEOPS_SDK300_OWNER_GO')=='ROOT_REVIEWED_SDK300_ONCE'
os.umask(0o077);O.mkdir(mode=0o700)
def pre_read(n):
 if CLEANUP is None:assert n<=1073741824-READ-25165824,'FIXED_SHARED_CLEANUP_BOOTSTRAP_RESERVE'
 else:CLEANUP.guard_body_read(n)
def charge(n=0,obs=0):
 global READ,OBS,PARENT_TAIL_READ,PARENT_TAIL_OBS
 pre_read(n)
 if PARENT_TAIL_ACTIVE:
  assert 0<=n<=PARENT_TAIL_RESERVATION['readReserved']-PARENT_TAIL_READ and 0<=obs<=PARENT_TAIL_RESERVATION['observationsReserved']-PARENT_TAIL_OBS,'PARENT_RESERVED_TAIL_PREBOUND'
  PARENT_TAIL_READ+=n;PARENT_TAIL_OBS+=obs
 assert time.monotonic()<END and 0<=n<=1073741824-READ and 0<=obs<=5000-OBS
 READ+=n;OBS+=obs
_OWNER_ERRORS=[]
def owner_attempt(phase,fd=None):
 def record(t,e,b):
  global failure,RESOURCE_TERMINAL_ERROR,counters
  if e is not None:
   _OWNER_ERRORS.append((phase,e));name=type(e).__name__
   if phase=='close':CLOSE.append({'fd':fd,'type':name,'errno':getattr(e,'errno',None)})
   elif phase=='rss':RESOURCE_TERMINAL_ERROR={'type':name,'message':str(e)if isinstance(e,Exception)else'CONTROL_FLOW_INTERRUPTION'}
   elif phase=='counter':counters={'passed':False,'reconciliation':'UNVERIFIED','readBytes':None,'observations':None,'errorType':name}
   else:
    if phase=='publication':terminal['passed']=False
    runtime_errors.append({'type':name}if phase=='runtime-final'else{'phase':phase,'type':name})
    if failure is None:failure={'type':'SDK300InputFinalRefused'if phase=='input-final'else'SDK300RuntimeFinalizationRefused'}
  return True
 stack=ExitStack();stack.push(record);return stack
def owner_choose(primary):
 pick=primary if primary is not None else next((e for phase,e in _OWNER_ERRORS if not isinstance(e,Exception)),None)
 if pick is not None:
  for phase,error in _OWNER_ERRORS:
   if error is not pick:pick.add_note(phase+': '+type(error).__name__)
 if primary is None and pick is not None:raise pick
def close(fd):
 if fd not in OPEN:return
 OPEN.remove(fd)
 with owner_attempt('close',fd):os.close(fd)
"""Exact remaining-parent reservation."""
READ_CAP=1073741824
OBS_CAP=5000
SAMPLE_READ_MAX=7*(32768+4096)
MAX_REMAINING_SAMPLE_CALLS=102
ASSEMBLY_LOG_READ_MAX=8388608

def reserve_parent_tail(*,held_count_before_three_stages,parent_count,compiled_files,compiled_directories):
 values=(held_count_before_three_stages,parent_count,compiled_files,compiled_directories)
 assert all(type(n)is int and n>=0 for n in values)and compiled_files>0 and compiled_directories>0,'EXACT_PARENT_RESERVATION_COUNTS'
 compiled_obs=6*compiled_directories+compiled_files-2
 held_obs=2*(held_count_before_three_stages+4)
 log_obs=5
 read_reserved=MAX_REMAINING_SAMPLE_CALLS*SAMPLE_READ_MAX+ASSEMBLY_LOG_READ_MAX
 runtime_obs=SDK300_LIFE['tail_reserve'](globals())
 obs_reserved=MAX_REMAINING_SAMPLE_CALLS*4+compiled_obs+held_obs+2*parent_count+log_obs+runtime_obs
 assert 0<read_reserved<READ_CAP and 0<obs_reserved<OBS_CAP,'BOUNDED_PARENT_TAIL_RESERVATION'
 return{'kind':'sdk300-parent-tail-reservation-v1','remainingSampleCalls':MAX_REMAINING_SAMPLE_CALLS,'sampleReadMaximum':SAMPLE_READ_MAX,'assemblyLogReadMaximum':ASSEMBLY_LOG_READ_MAX,'compiledFinalObservations':compiled_obs,'runtimeFinalObservations':runtime_obs,'heldFinalObservations':held_obs,'parentFinalObservations':2*parent_count,'assemblyLogObservations':log_obs,'readReserved':read_reserved,'observationsReserved':obs_reserved,'childPhysicalReadLimitBytes':READ_CAP-read_reserved,'childFilesystemObservationLimit':OBS_CAP-obs_reserved}

PARENTS={};PARENT_FDS={}
def parent_identity(s):return tuple(getattr(s,k)for k in('st_dev','st_ino','st_mode','st_uid','st_gid'))
def canonical_input(ref):
 p=Path(ref['path']);assert p.anchor=='/'and str(p)==ref['path']and os.path.normpath(str(p))==str(p),'CANONICAL_ABSOLUTE_INPUT'
 previous=None
 for parent in reversed(p.parents):
  if parent not in PARENT_FDS:
   flags=os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_NONBLOCK
   with SDK300_LIFE["registered_fd"](str(parent)if previous is None else parent.name,flags,OPEN,**({}if previous is None else{'dir_fd':previous}))as fd:OPEN.append(fd)
   charge(obs=2);actual=os.fstat(fd);visible=parent.lstat()
   assert stat.S_ISDIR(actual.st_mode)and parent_identity(actual)==parent_identity(visible),'HELD_DIRECTORY_DESCRIPTOR_IDENTITY'
   PARENTS[parent]=parent_identity(actual);PARENT_FDS[parent]=fd
  previous=PARENT_FDS[parent]
 return p
def read(ref,maximum,keep=True,compiled=False):
 p=canonical_input(ref)
 with SDK300_LIFE["registered_fd"](p.name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,OPEN,dir_fd=PARENT_FDS[p.parent])as fd:OPEN.append(fd)
 try:
  charge(obs=2);a=os.fstat(fd)
  assert stat.S_ISREG(a.st_mode)and a.st_uid==os.getuid()and a.st_nlink==1 and 0<a.st_size<=maximum and(a.st_size==ref['sizeBytes']if not compiled else set(ref)=={'path'}and p.is_relative_to(O/'compiled-classes')and p.suffix=='.class')and frame(a)==frame(p.lstat())
  assert a.st_size<=1073741824-READ,"PRE_READ_WHOLE_EXTENT";pre_read(a.st_size)
  parts=[];n=0;h=hashlib.sha256()
  while n<a.st_size:
   charge();request=min(65536,a.st_size-n,1073741824-READ);assert request>0,"PRE_READ_REQUEST_BOUND";pre_read(request)
   part=os.read(fd,request);charge(len(part))
   if not part:break
   n+=len(part);assert n<=a.st_size;h.update(part)
   if keep:parts.append(part)
  b=b''.join(parts)if keep else None
  if not compiled:charge(obs=2)
  assert n==a.st_size and('sha256'not in ref or h.hexdigest()==ref['sha256'])
  if not compiled:assert frame(a)==frame(os.fstat(fd))==frame(p.lstat())
  HELD.append((fd,p,frame(a)));return b
 except BaseException:close(fd);raise
def stage(name,b):
 p=O/name
 with SDK300_LIFE["registered_fd"](p,os.O_RDWR|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,OPEN)as fd:OPEN.append(fd)
 try:
  charge(obs=2);a=os.fstat(fd);assert a.st_size==0 and a.st_nlink==1 and a.st_uid==os.getuid()and frame(a)==frame(p.lstat())
  pos=0
  while pos<len(b):charge();n=os.write(fd,memoryview(b)[pos:pos+65536]);assert n>0;pos+=n
  os.fsync(fd);os.lseek(fd,0,os.SEEK_SET);charge();assert len(b)+1<=1073741824-READ,"PRE_STAGE_READ_BOUND";pre_read(len(b)+1);actual=os.read(fd,len(b)+1);charge(len(actual));assert actual==b
  charge(obs=2);a=os.fstat(fd);assert frame(a)==frame(p.lstat());HELD.append((fd,p,frame(a)));os.lseek(fd,0,os.SEEK_SET);return fd
 except BaseException:close(fd);raise
def save(name,value):
 b=(json.dumps(value,indent=2)+'\n').encode();assert len(b)<=1048576
 with(O/name).open('xb')as f:f.write(b)
try:
 SDK300_LIFE['install_owner'](globals())
 qref={'path':sys.argv[1],'sha256':sys.argv[2],'sizeBytes':int(sys.argv[3])};qraw=read(qref,1048576);q=json.loads(qraw)
 assert q['kind']=='caseops-sdk300-complete-assembly-request-v1'and q['ready']is True and q['maximumSeconds']==300
 assert q['ownerOutput']==str(O)and q['artifactOutput']==str(O/'artifacts')and q['home']==os.environ['HOME']
 assert type(q['artifactWriteLimit'])is int and 0<q['artifactWriteLimit']<=1073741824
 assert set(q['inputs'])=={'oldGuava','oldFailure','patchedGuava','patchedFailure','kgp','projectCompiler','gradleCompilerMin','officialGradleZip'}
 assert sum(r['sizeBytes']for r in q['inputs'].values())==277005398
 assert set(q['originInputs'])=={'projectCompiler','gradleCompilerMin'}and{role:{key:row[key]for key in('sha256','sizeBytes')}for role,row in q['originInputs'].items()}=={'projectCompiler':{'sha256':'267817b8205a41c8b6d4a2cacfdec498b6749d5c659085d2b4d34ff61193b6ce','sizeBytes':2940154},'gradleCompilerMin':{'sha256':'733c1396c56479e97e337c6206a19f4041a71d8690bc216887e21d1c325c2e75','sizeBytes':3250771}}
 assert q['originSuppliers']=={'projectCompiler':{'artifact':'org.jetbrains.kotlin:kotlin-compiler:2.4.20','url':'https://repo.maven.apache.org/maven2/org/jetbrains/kotlin/kotlin-compiler/2.4.20/kotlin-compiler-2.4.20.jar','sha256':'038d406cc51d5fe3f6b5a16366a3f083b783bceb9e576e3103e695c3ce04e0fa','sizeBytes':60184475,'officialSha1':'5b9e1931b2dd9bc54d37568ffc733935b8667a3a','pgpVerification':'UNVERIFIED','projectionFormat':'CIU1-v1-all-owned-prefixes','expectedClasses':806,'relocation':'unchanged-compiler-shadow-map','ownedPrefixes':['com/google/common/','com/google/thirdparty/']},'gradleCompilerMin':{'artifact':'org.jetbrains.kotlin:kotlin-compiler-embeddable:2.4.21','url':'https://repo.maven.apache.org/maven2/org/jetbrains/kotlin/kotlin-compiler-embeddable/2.4.21/kotlin-compiler-embeddable-2.4.21.jar','sha256':'ef19419c765e7ac8404465fa026ca8fc4dbb8a822de0fc79aa53c8dce29f1d02','sizeBytes':58593291,'officialSha1':'3cd9c37c505fb9879e03ebeaf91d9c9500ab6eca','pgpVerification':'UNVERIFIED','projectionFormat':'CIU1-v1-all-owned-prefixes','expectedClasses':806,'relocation':'already-shaded-no-shadow-pass','ownedPrefixes':['org/jetbrains/kotlin/com/google/common/','org/jetbrains/kotlin/com/google/thirdparty/']}}
 assert q['resourceScope']['originInputSha256']=={role:ref['sha256']for role,ref in q['originInputs'].items()}
 assert q['resourceScope']['sourceSha256']==[x['ref']['sha256']for x in q['javaSources']]
 assert[x['canonicalName']for x in q['javaSources']]==['ShadowCompatCore.java','ExpectedFrameLiveness.java','ExpectedLocalVariableOrdering.java','ExpectedReferenceTightening.java','ShadowCompatCoreFixtures.java','ExpectedReferenceTighteningFixtures.java','ExpectedListCapacityFixtures.java','ExpectedClassSignatureValidation.java','ExpectedClassSignatureFixtures.java','ExpectedGenericArgumentFixtures.java','ExpectedCompleteHeaderFixtures.java','ExpectedProgramStackJoinFixtures.java','ExpectedMinLocalVariableRemoval.java','ExpectedMinDebugFixtures.java','CompilerSemanticDifferences.java','CompilerSemanticDifferencesFixtures.java','ExpectedSourceReferenceHierarchy.java','ExpectedSourceReferenceHierarchyFixtures.java','ExpectedSourceReferenceFixtures.java','ExpectedInterfaceSorting.java','ExpectedInterfaceSortingFixtures.java','ExpectedMinInnerNames.java','ExpectedMinInnerNamesFixtures.java','ExpectedFrameZeroFixtures.java','ExpectedSourceReachingDefinitions.java','ExpectedSourceReachingDefinitionsFixtures.java','ExpectedCompletedSourceFixtures.java','ExpectedCompletedLocalFixtures.java','ExpectedMinInterfaceSorting.java','ExpectedMinInterfaceSortingFixtures.java','OldOriginProbe.java','ExpectedPublishedCompilerInput.java','ExpectedPublishedArchive.java','ExpectedPublishedCompilerInputFixtures.java','ExpectedPublishedArchiveFixtures.java','DirectPublishedCompilerOriginProbe.java','ExpectedQualifiedMin21.java','ExpectedQualifiedMin21Input.java','ExpectedQualifiedMin21InputFixtures.java','ExpectedQualifiedMin21ProjectionFixtures.java','QualifiedMin21OriginProbe.java','ExpectedKgpOrigin.java','ExpectedSdkPublishedOrigins.java','CompatWorker.java','CompatProguardFixtures.java','ExpectedSdkOriginContextFixtures.java','SdkOrdinaryFixtures.java']
 assert q['fixtureAssertions']==q['resourceScope']['fixtureAssertions']==1254
 assert set(q['modules'])=={'io','provider','archive','wire','manifest','metadata','consumer'}
 assert q['fixtureMains']==['ai.caseops.compat.SdkOrdinaryFixtures']
 assert q['fixtureExpected']==json.loads(FIXTURE_EXPECTED_JSON)
 assert q['fixtureRedMains']==['ai.caseops.compat.ExpectedClassSignatureBeforeFixRegression','ai.caseops.compat.ExpectedGenericArgumentBeforeFixRegression','ai.caseops.compat.ExpectedCompleteHeaderBeforeFixRegression']
 assert q['minClassPolicy']=='full-official-patched-1974-finite-class-set'
 assert q['resourceScope']['inputSha256']=={role:ref['sha256']for role,ref in q['inputs'].items()}
 assert q['resourceScope']['moduleSha256']=={role:ref['sha256']for role,ref in q['modules'].items()}
 assert q['resourceScope']['entrySha256']==q['entry']['sha256']and q['resourceScope']['artifactWriteLimit']==q['artifactWriteLimit']
 assert q['parentCleanupAccounting']['sha256']==q['resourceScope']['parentCleanupAccountingSha256'],'EXACT_PARENT_CLEANUP_SOURCE_SCOPE'
 resource_ref=q['resourcePolicy'];resource_raw=read(resource_ref,32768);Z={'__name__':'sdk300_resource','__file__':resource_ref['path']};exec(compile(resource_raw,resource_ref['path'],'exec'),Z)
 assert Z['RESOURCE_CLASS']=='CASEOPS_MAINTAINED_SDK300_RECLAIMABLE_ZERO_POOL_V1'
 sup=read(q['supervisor'],32768).decode();assert sup.count('clock()-started>1800')==2 and sup.count('    started=clock()')==1
 sup=sup.replace('clock()-started>1800','clock()-started>300').replace('    started=clock()','    started=OWNER_START')
 lowline="low=low+1 if now['freePercent']<32 or now['swapFreeMiB']<256 else 0";assert sup.count(lowline)==1;sup=sup.replace(lowline,'low=low+1 if FINITE_LOW(now) else 0')
 C={'json':json,'os':os,'signal':signal,'subprocess':subprocess,'time':time,'OWNER_START':START,'FINITE_LOW':Z['finite_low']};nodes=[n for n in ast.parse(sup).body if isinstance(n,(ast.ClassDef,ast.FunctionDef))and n.name in('OwnedGroupCleanupError','group_members','cleanup_owned_group','supervise','supervise_resources')];assert len(nodes)==5;exec(compile(ast.Module(body=nodes,type_ignores=[]),q['supervisor']['path'],'exec'),C)
 helper=q['parentCleanupAccounting'];H={'__name__':'sdk_shared_cleanup'};exec(compile(read(helper,32768),helper['path'],'exec'),H);assert H['CLEANUP_CLASS']=='CASEOPS_SDK_SHARED24M_CLEANUP_PS_V1';CLEANUP=H['install_counted_sdk_cleanup'](C,globals())
 def sample():
  global PARENT_TAIL_SAMPLES
  if PARENT_TAIL_ACTIVE:
   assert PARENT_TAIL_SAMPLES<PARENT_TAIL_RESERVATION['remainingSampleCalls'],'PARENT_RESERVED_SAMPLE_COUNT'
   PARENT_TAIL_SAMPLES+=1
  maximum=(7 if CURRENT_CHILD is not None else 6)*(32768+4096);charge(obs=4);assert maximum<=1073741824-READ;pre_read(maximum)
  observed=Z['collect'](END,O,CURRENT_CHILD);charge(sum(r['stdoutBytes']+r['stderrBytes']for r in observed['probeReceipts']));return observed
 first=sample();save('resource-before-tools.json',first);Z['admit_start'](first)
 namespace_controls=SDK300_LIFE['run_namespace_controls'](globals());save('namespace-four-controls.json',namespace_controls)
 for name in('python','java','javac'):read(q[name],32*1024**2,False)
 assert len(q['asm'])==3 and{r['relativeName']:r['ref']['sha256']for r in q['asm']}==q['trustedAsmSha256']
 for item in q['asm']:
  assert item['relativeName']in('asm-9.10.1.jar','asm-commons-9.10.1.jar','asm-tree-9.10.1.jar')
  asm=read(item['ref'],1048576);stage(item['relativeName'],asm);asm=None
 for ref in q['jdkRuntimeInputs']:read(ref,192*1024**2,False)
 staged_java=[]
 for source in q['javaSources']:
  canonical=source['canonicalName'];assert canonical.endswith('.java')and '/'not in canonical and '\\'not in canonical and canonical not in staged_java
  source_raw=read(source['ref'],2097152);stage(canonical,source_raw);source_raw=None;staged_java.append(canonical)
 portable_source={source['canonicalName']:{'sha256':source['ref']['sha256'],'sizeBytes':source['ref']['sizeBytes']}for source in q['javaSources']}
 portable_source.update({role:{'sha256':ref['sha256'],'sizeBytes':ref['sizeBytes']}for role,ref in q['modules'].items()})
 def canon(v):return(json.dumps(v,sort_keys=True,separators=(',',':'),ensure_ascii=True)+'\n').encode('ascii')
 assert hashlib.sha256(canon(portable_source)).hexdigest()==q['portableSourceClosureSha256']
 finite_policy=json.loads(read(q['finitePolicy'],1048576));assert finite_policy['ready']is True and finite_policy['artifactWriteLimit']==q['artifactWriteLimit'],'EXPLICIT_ACTIVE_FINITE_POLICY_REQUIRED';portable_policy={k:finite_policy[k]for k in('publication','normalization','manifestMutation','notices','signatures','patchedModuleDescriptorAdmission','existingKgpModuleAndMr','outputSets')}
 portable_policy['proguardRules']=q['proguardRules'];portable_policy['minClassPolicy']=q['minClassPolicy']
 assert hashlib.sha256(canon(portable_policy)).hexdigest()==q['portablePolicySha256']
 assert q['finitePolicySha256']==q['finitePolicy']['sha256']
 classes=O/'compiled-classes';classes.mkdir(mode=0o700)
 phase_results=[]
 def phase(name,argv,env,stdin=None,passed=(),expected_exit=0):
  SDK300_LIFE['arm_phase'](globals(),name,argv,env,passed,expected_exit)
  global CURRENT_CHILD
  observed=sample();Z['admit_start'](observed);save('resource-before-'+name+'.json',observed)
  def launch(log):
   global CURRENT_CHILD
   child=subprocess.Popen(argv,stdin=stdin,stdout=log,stderr=log,cwd=O,env=env,pass_fds=passed,start_new_session=True);CURRENT_CHILD=child
   try:save('acknowledged-'+name+'.json',{'pid':child.pid,'pgid':child.pid,'argvSha256':hashlib.sha256(canon(argv)).hexdigest()})
   except BaseException as original:
    receipt={'phase':name,'pid':child.pid,'cleanup':None,'cleanupError':None};LAUNCH_FAILURES.append(receipt)
    try:receipt['cleanup']=C['cleanup_owned_group'](child)
    except BaseException as separate:receipt['cleanup']=getattr(separate,'report',None);receipt['cleanupError']=type(separate).__name__;original.add_note('Separate launch cleanup: '+type(separate).__name__)
    raise
   return child
  value=C['supervise_resources'](launch,sample,lambda:(O/(name+'.log')).open('xb'),lambda:(O/(name+'-resources.jsonl')).open('x'),cleanup=CLEANUP.cleanup);CURRENT_CHILD=None
  phase_results.append({'name':name,'actualExit':None if value['child']is None else value['child'].returncode,'abort':value['abort'],'originalException':None if value['original']is None else type(value['original']).__name__,'cleanupException':None if value['cleanupError']is None else type(value['cleanupError']).__name__,'cleanup':value['cleanup'],'closeErrors':[r[0]for r in value['closeErrors']]})
  assert value['child']is not None and value['child'].returncode==expected_exit and expected_exit in(0,1)and value['abort']is None and value['original']is None and value['cleanupError']is None and not value['closeErrors'],'SDK300_PHASE_FAILED'
 env={'PATH':'/usr/bin:/bin:/usr/sbin:/sbin','HOME':q['home'],'LANG':'C','LC_ALL':'C','TZ':'UTC','JAVA_HOME':q['javaHome']}
 compile_argv=[q['javac']['path'],'-J-Xmx192m','-proc:none','-g:none','-encoding','UTF-8','--release','21','-cp',os.pathsep.join(str(O/item['relativeName'])for item in q['asm']),'-d',str(classes),*[str(O/n)for n in staged_java]]
 phase('javac',compile_argv,env)
 compiled=SDK300_LIFE['inventory_classes'](globals())
 compiled_expected={classes/row['name']for row in compiled};compiled_dirs={classes}
 for path in compiled_expected:
  parent=path.parent
  while parent!=classes:compiled_dirs.add(parent);parent=parent.parent
 def reconcile_compiled_namespace(final=False):
  seen_files=set();seen_dirs=set();pending=[classes]
  while pending:
   parent=pending.pop();assert parent in compiled_dirs and parent not in seen_dirs,'UNIQUE_COMPILED_DIRECTORY';seen_dirs.add(parent);charge(obs=1);before=parent.lstat();assert stat.S_ISDIR(before.st_mode)and before.st_uid==os.getuid();names=set()
   with os.scandir(parent)as entries:
    while True:
     charge(obs=1)
     try:item=next(entries)
     except StopIteration:break
     assert item.name not in names,'UNIQUE_COMPILED_ENTRY';names.add(item.name);path=parent/item.name
     if path in compiled_dirs:
      charge(obs=1);value=path.lstat();assert value.st_uid==os.getuid()and stat.S_ISDIR(value.st_mode)and not stat.S_ISLNK(value.st_mode),'COMPILED_ENTRY_OWNERSHIP';pending.append(path)
     else:assert path in compiled_expected,'UNEXPLAINED_COMPILED_ENTRY';seen_files.add(path)
   charge(obs=1);assert frame(parent.lstat())==frame(before),'COMPILED_DIRECTORY_CHANGED_DURING_INVENTORY'
   if final:assert compiled_namespace_frames[parent]==(frame(before),names),'FINAL_COMPILED_NAMESPACE_CHANGED'
   else:compiled_namespace_frames[parent]=(frame(before),names)
  assert seen_files==compiled_expected and seen_dirs==compiled_dirs,'COMPLETE_COMPILED_ROOT_PRESENT_NAMESPACE'
 assert len(compiled)==213;save('trusted-compiled-class-inventory.json',{'sources':portable_source,'classes':compiled,'jdk':q['java']['sha256'],'asm':q['trustedAsmSha256'],'sdkArtifacts':0})
 fixture_cp=os.pathsep.join([str(classes),*[str(O/item['relativeName'])for item in q['asm']]])
 assert q['fixtureMains']==['ai.caseops.compat.SdkOrdinaryFixtures']
 assert q['fixtureExpected']==json.loads(FIXTURE_EXPECTED_JSON)
 red_specs=[('ai.caseops.compat.ExpectedClassSignatureBeforeFixRegression','CASEOPS_EXPECTED_CLASS_SIGNATURE_PREFIX_REGRESSION_ENTERED'),('ai.caseops.compat.ExpectedGenericArgumentBeforeFixRegression','CASEOPS_EXPECTED_GENERIC_ARGUMENT_PREFIX_REGRESSION_ENTERED'),('ai.caseops.compat.ExpectedCompleteHeaderBeforeFixRegression','CASEOPS_EXPECTED_COMPLETE_HEADER_PREFIX_REGRESSION_ENTERED')]
 assert q['fixtureRedMains']==[row[0]for row in red_specs]
 for red,marker in red_specs:
  phase_name='red-'+red.rsplit('.',1)[-1];phase(phase_name,[q['java']['path'],'-Xms32m','-Xmx192m','-cp',fixture_cp,red],env,expected_exit=1)
  log=O/(phase_name+'.log');charge(obs=1);st=log.lstat();text=read({'path':str(log),'sizeBytes':st.st_size},1048576).decode('utf-8','strict')
  assert text.count(marker)==1 and 'ai.caseops.compat.ShadowCompatCore$Refusal: OLD_WHOLE_CLASS_ORIGIN_MISMATCH'in text and not any(x in text for x in('PRE_FIX_CLASS_SIGNATURE_REGRESSION_DID_NOT_FAIL','PRE_FIX_GENERIC_ARGUMENT_REGRESSION_DID_NOT_FAIL','PRE_FIX_COMPLETE_HEADER_REGRESSION_DID_NOT_FAIL')),'THREE_GENUINE_PREFIX_REDS_REQUIRED'
 fixture='ai.caseops.compat.SdkOrdinaryFixtures';phase_name='fixture-SdkOrdinaryFixtures';phase(phase_name,[q['java']['path'],'-Xms32m','-Xmx192m','-cp',fixture_cp,fixture],env)
 log=O/(phase_name+'.log');charge(obs=1);st=log.lstat();text=read({'path':str(log),'sizeBytes':st.st_size},1048576).decode('utf-8','strict')
 actual_markers=[line for line in text.splitlines()if line.startswith('CASEOPS_')and '_FIXTURES_PASSED assertions='in line]
 assert actual_markers==q['fixtureExpected'][fixture]and all(text.count(x)==1 for x in actual_markers),'COMPLETE_EXACT_MANDATORY_1254_FIXTURE_COUNT'
 observed=[json.loads(line)for line in text.splitlines()if line.startswith('{')]
 registries=[row for row in observed if row.get('kind')=='caseops-pinned-jdk-reference-registry-proof'];capacity=[row for row in observed if row.get('kind')=='caseops-pinned-jdk-list-capacity-registry-proof']
 assert len(registries)==1 and registries[0]['runtime'].startswith('21.0.13.1+2')and registries[0]['module']=='java.base'and registries[0]['object']=='java.lang.Object'and registries[0]['map']=='java.util.Map'and registries[0]['hashMap']=='java.util.HashMap'and all(registries[0][k]is True for k in('bootstrapOnly','hashMapDirectMap','hashMapAssignableToMap','mapAssignableToObject')),'ACTUAL_BOOTSTRAP_JDK_REGISTRY_REQUIRED';assert len(capacity)==1 and capacity[0]['runtime'].startswith('21.0.13.1+2')and capacity[0]['module']=='java.base'and capacity[0]['list']=='java.util.List'and capacity[0]['arrayList']=='java.util.ArrayList'and all(capacity[0][k]is True for k in('bootstrapOnly','arrayListDirectList','arrayListAssignableToList','listAssignableToObject')),'ACTUAL_BOOTSTRAP_CAPACITY_REGISTRY_REQUIRED';save('ordinary-1254-and-three-red-proof.json',{'assertions':1254,'families':27,'allMarkers':actual_markers,'threeGenuinePrefixReds':True,'bootstrapRegistries':2,'sdkArtifacts':0});module_fds=[]
 for role in('io','provider','archive','wire','manifest','metadata','consumer'):
  if role=='io':fd,path,before=SDK300_LIFE['module_fd'](globals(),q['modules'][role])
  else:read(q['modules'][role],32768);fd,path,before=HELD[-1]
  module_fds.append({'role':role,'fd':fd,'ref':q['modules'][role],'metadata':before})
 manifest={'kind':'caseops-sdk300-owned-inherited-fds-v1','modules':module_fds,'inputs':[]};refs={**q['inputs'],**{'origin:'+key:ref for key,ref in q['originInputs'].items()},**{'metadata:'+key:ref for key,ref in q['metadataInputs'].items()}}
 for role,ref in refs.items():
  path=canonical_input(ref)
  with SDK300_LIFE["registered_fd"](path.name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,OPEN,dir_fd=PARENT_FDS[path.parent])as fd:OPEN.append(fd)
  charge(obs=2);s=os.fstat(fd);assert stat.S_ISREG(s.st_mode)and s.st_uid==os.getuid()and s.st_nlink==1 and 0<s.st_size==ref['sizeBytes']<=192*1024**2 and frame(s)==frame(path.lstat());HELD.append((fd,path,frame(s)));manifest['inputs'].append({'role':role,'fd':fd,'ref':ref,'metadata':frame(s)})
 child_q=dict(q);child_q['directDistributionOverride']=finite_policy['publication']['distribution']['directGuavaOverride'];child_q['compiledClasses']=str(classes);child_q['asm']=[{'relativeName':item['relativeName'],'ref':{'path':str(O/item['relativeName']),'sha256':item['ref']['sha256'],'sizeBytes':item['ref']['sizeBytes']}}for item in q['asm']];child_q['parentReadBytes']=READ;child_q['parentFileObservations']=OBS
 entry_raw=read(q['entry'],32768);SDK300_LIFE['prepare_child'](globals());PARENT_TAIL_RESERVATION=reserve_parent_tail(held_count_before_three_stages=len(HELD),parent_count=len(PARENTS),compiled_files=len(compiled_expected),compiled_directories=len(compiled_dirs));child_q.update({key:PARENT_TAIL_RESERVATION[key]for key in('childPhysicalReadLimitBytes','childFilesystemObservationLimit')});child_raw=canon(child_q);qfd=stage('sdk300-child-request.json',child_raw);manifest_raw=canon(manifest);mfd=stage('sdk300-child-manifest.json',manifest_raw)
 entry_program=SDK300_LIFE['entry_program'](globals(),entry_raw,qfd,mfd);assert type(entry_program)is bytes and 0<len(entry_program)<=131072,'EXACT_ISOLATED_ENTRY_PROGRAM_BOUND'
 efd=stage('sdk300-entry.py',entry_program);del entry_program,entry_raw;charge(131072)
 seed_read=READ;seed_obs=OBS
 assert seed_read<PARENT_TAIL_RESERVATION['childPhysicalReadLimitBytes']and seed_obs<PARENT_TAIL_RESERVATION['childFilesystemObservationLimit'],'CHILD_SEED_MUST_FIT_RESERVED_CEILINGS';save('parent-tail-reservation.json',{**PARENT_TAIL_RESERVATION,'parentReadSeed':seed_read,'parentObservationSeed':seed_obs});PARENT_TAIL_ACTIVE=True;env.update(CASEOPS_SDK300_CHILD_READ_LIMIT=str(PARENT_TAIL_RESERVATION['childPhysicalReadLimitBytes']),CASEOPS_SDK300_CHILD_OBS_LIMIT=str(PARENT_TAIL_RESERVATION['childFilesystemObservationLimit']),CASEOPS_SDK300_CHILD_GO='ROOT_REVIEWED_SDK300_ONCE',CASEOPS_SDK300_END_MONOTONIC=str(END),CASEOPS_SDK300_PARENT_READ=str(seed_read),CASEOPS_SDK300_PARENT_OBS=str(seed_obs));passed=tuple([qfd,mfd,*[r['fd']for r in module_fds],*[r['fd']for r in manifest['inputs']]]);phase('assembly',[q['python']['path'],'-I','-B','-S','-X','pycache_prefix='+SDK300_LIFE['child_cache'],'-',str(qfd),hashlib.sha256(child_raw).hexdigest(),str(len(child_raw)),str(mfd),hashlib.sha256(manifest_raw).hexdigest(),str(len(manifest_raw))],env,efd,passed);log=O/'assembly.log';charge(obs=1);s=log.lstat();raw=read({'path':str(log),'sizeBytes':s.st_size},8388608);lines=raw.decode('utf-8').splitlines();assert len(lines)==1;result=json.loads(lines[0]);assert result['kind']=='caseops-sdk-two-full-assembly-sets-v1'and result['passed']is True and result['closeErrors']==[]
 assert result['allThreeOriginsPassed']is True and result['allThreePlansClosed']is True and result['cleanJavaExit']is True and result['completeOutputNamespace']['complete']is True and result['completeOutputNamespace']['bothNamespaceAndFinalMetadataObservationsPassed']is True;assert set(result['freshOriginSeals'])=={'kgp','projectCompiler','gradleCompilerMin'}and{role:r['verifiedEntries']for role,r in result['freshOriginSeals'].items()}=={'kgp':2023,'projectCompiler':806,'gradleCompilerMin':806};assert all(row['sealed']is True and row['entries']==row['verifiedEntries']and row['inputSha256']==q['inputs'][role]['sha256']for role,row in result['freshOriginSeals'].items());assert 0<result['wireBytesCharged']<=134217728;assert result['sharedReadBytes']+READ-seed_read<=1073741824 and result['sharedFileObservations']+OBS-seed_obs<=5000;reconcile_compiled_namespace(True);save('sdk300-qualified-two-set-result.json',result)
except Exception as e:OWNER_PRIMARY=e;failure={'type':type(e).__name__,'message':str(e)}
finally:
 if OWNER_PRIMARY is None and sys.exception()is not None:OWNER_PRIMARY=sys.exception();failure={'type':type(OWNER_PRIMARY).__name__,'message':'CONTROL_FLOW_INTERRUPTION'}
 with owner_attempt('runtime-final'):
  runtime_report=SDK300_LIFE['finalize_owner'](globals(),OWNER_PRIMARY)
  if type(runtime_report)is not dict or runtime_report.get('passed')is not True:
   if failure is None:failure={'type':'SDK300RuntimeFinalizationRefused'}
 with owner_attempt('input-final'):
  input_final=SDK300_LIFE['finalize_inputs'](globals());runtime_errors.extend(input_final['errors'])
  if not input_final['passed']and failure is None:failure={'type':'SDK300InputFinalRefused'}
 if Z is not None:
  with owner_attempt('rss'):RESOURCE_TERMINAL=Z['terminal_rss']()
 for fd in list(OPEN):close(fd)
 with owner_attempt('counter'):counters=SDK300_LIFE['counter_final'](globals())
 terminal={'kind':'caseops-sdk300-owner-terminal-v1','ownerPid':os.getpid(),'passed':failure is None and not CLOSE and RESOURCE_TERMINAL_ERROR is None and counters['passed'],'failure':failure,'descriptorCloseFailures':CLOSE,'phases':locals().get('phase_results',[]),'seconds':time.monotonic()-START,'terminalObservedRss':RESOURCE_TERMINAL,'terminalRssError':RESOURCE_TERMINAL_ERROR,'nativeAcceptance':False,'canonicalConsumptionVerified':False,'freshSecurityAuditVerified':False,'cleanupAccounting':None if CLEANUP is None else CLEANUP.proof(),'parentTailReserved':PARENT_TAIL_RESERVATION,'parentTailObservedRead':PARENT_TAIL_READ,'parentTailObservedMetadata':PARENT_TAIL_OBS,'parentTailSamples':PARENT_TAIL_SAMPLES,'runtimeReport':runtime_report,'runtimeErrors':runtime_errors,'combinedCounters':counters,'namespaceControls':locals().get('namespace_controls'),'entryProgramBytes':locals().get('SDK300_ENTRY_WIRE_BYTES'),'launchFailures':LAUNCH_FAILURES,'lastAcknowledgedPid':None if CURRENT_CHILD is None else CURRENT_CHILD.pid}
 with owner_attempt('publication'):save('terminal.json',terminal)
 terminal['passed']=terminal['passed']and failure is None
 with owner_attempt('publication'):print(json.dumps(terminal))
 owner_choose(OWNER_PRIMARY)
if not terminal['passed']:raise SystemExit(1)
