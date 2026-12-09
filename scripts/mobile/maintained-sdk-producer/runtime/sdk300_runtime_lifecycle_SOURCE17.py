"""SOURCE ONLY. Private finite six-phase SDK300 lifecycle; no generic process role."""
import base64,hashlib,json,os,resource,sys,time,types
from contextlib import contextmanager
_LABELS=('sdk300-javac','sdk300-red-signature','sdk300-red-generic','sdk300-red-header','sdk300-ordinary','sdk300-assembly')
_PHASES=('javac','red-ExpectedClassSignatureBeforeFixRegression','red-ExpectedGenericArgumentBeforeFixRegression','red-ExpectedCompleteHeaderBeforeFixRegression','fixture-SdkOrdinaryFixtures','assembly')
@contextmanager
def registered_fd(path,flags,files,mode=0o400,**kwargs):
 fd=None
 try:
  fd=os.open(path,flags,mode,**kwargs)
  yield fd
 except BaseException as primary:
  if fd is not None and fd not in files:
   try:os.close(fd)
   except BaseException as separate:primary.add_note('Separate descriptor registration cleanup: '+type(separate).__name__)
  raise
def _need(ok,code):
 if not ok:raise RuntimeError(code)
def _raw(ref,raw,maximum):
 _need(type(ref)is dict and type(raw)is bytes and type(ref['sizeBytes'])is int and 0<len(raw)==ref['sizeBytes']<=maximum and hashlib.sha256(raw).hexdigest()==ref['sha256'],'EXACT_SDK_RUNTIME_SOURCE_BYTES');return raw
def _base(boot,base_raw,adapter_raw):
 b={'__name__':'sdk300_runtime_base','__file__':boot['guardRef']['path']};exec(compile(_raw(boot['guardRef'],base_raw,32768),b['__file__'],'exec'),b)
 a={'__name__':'sdk300_runtime_adapter','__file__':boot['adapterRef']['path'],'BASE_GUARD05':b};exec(compile(_raw(boot['adapterRef'],adapter_raw,32768),a['__file__'],'exec'),a);return b,a

def make_sdk300_owner_lifecycle(boot,base_raw,adapter_raw,helper_raw,owner_raw,clock_lease):
 _need(clock_lease is not None,'SDK300_REQUIRED_CLOCK_LEASE')
 _need(type(boot)is dict and type(boot['start'])is float and boot['end']==boot['start']+300,'ORIGINAL_SDK300_LIFECYCLE')
 _raw(boot['helperRef'],helper_raw,32768);_raw(boot['ownerRef'],owner_raw,32768);state={'owner':None,'guard':None,'active':None,'phaseCounts':{label:0 for label in _LABELS},'phaseIndex':0,'constructors':0,'base':None,'adapter':None,'ioSource':None,'lastCleanupEnd':None,'psBegin':None,'workerTemplateRaw':None,'runtimeEnvelope':None,'pythonLease':None}
 def clock():
  now=time.monotonic();_need(boot['start']<=now<boot['end']and resource.getrusage(resource.RUSAGE_SELF).ru_maxrss<=536870912,'ORIGINAL_SDK300_RUNTIME_CLOCK_RSS');return now
 def charge(*,read_bytes=0,observations=0):
  g=state['owner'];g['pre_read'](read_bytes);g['charge'](read_bytes,observations)
 def constructor(event,args):
  g=state['owner'];_need(event=='subprocess.Popen'and len(args)==4 and type(args[0])is str and type(args[1])in(list,tuple),'SDK300_FIXED_CONSTRUCTOR_SHAPE');argv=tuple(args[1]);_need(argv and args[0]==argv[0],'SDK300_EXECUTABLE_ARGV_IDENTITY');cwd=None if args[2]is None else os.fspath(args[2]);env=args[3]
  cleanup=g.get('CLEANUP');ps=None if cleanup is None else cleanup.ps
  if argv==('/bin/ps','-axo','pid=,pgid=,uid=,stat='):
   _need(cwd is None and env is None and ps is not None and ps.deadline is not None and time.monotonic()<ps.deadline,'SDK300_ACTIVE_ORIGINAL_CLEANUP_WINDOW');return 'canonical-cleanup-ps'
  clock();probes={('/usr/bin/memory_pressure','-Q'),('/usr/sbin/sysctl','-n','kern.memorystatus_vm_pressure_level'),('/usr/sbin/sysctl','vm.swapusage'),('/usr/sbin/sysctl','-n','hw.memsize'),('/usr/bin/vm_stat',),('/bin/launchctl','print','system/com.apple.dynamic_pager')};live=g.get('CURRENT_CHILD');live_argv=None if live is None else('/bin/ps','-o','rss=','-p',str(live.pid))
  if argv in probes or live_argv is not None and argv==live_argv:
   _need(cwd is None and env=={'PATH':'/usr/bin:/bin:/usr/sbin:/sbin','LANG':'C','LC_ALL':'C'},'SDK300_FIXED_RESOURCE_ENV');return 'fixed-resource-probe'
  active=state['active'];_need(active is not None and active['used']is False and argv==active['argv']and cwd==str(g['O'])and env==active['env'],'SDK300_EXACT_ARMED_PHASE');active['used']=True;state['phaseCounts'][active['label']]+=1;return active['label']
 def install_owner(g):
  _need(state['owner']is None and g['START']==boot['start']and g['END']==boot['end']and g['READ']==boot['readSeed']and g['OBS']==boot['observationSeed'],'SDK300_OWNER_SINGLE_SHARED_START_SEED');state['owner']=g
  _need(sys.executable==boot['prefix']+'/bin/python3.13'and sys.flags.isolated==sys.flags.no_site==1 and sys.dont_write_bytecode and sys.pycache_prefix==boot['ownerCache']and sys._xoptions=={'pycache_prefix':boot['ownerCache']},'SDK300_EXACT_OWNER_FLAGS')
  actual={getattr(getattr(m,'__spec__',None),'origin',None)for m in tuple(sys.modules.values())};actual={p for p in actual if type(p)is str and p.startswith(boot['prefix']+'/')and p.endswith('.py')};_need(actual<=set(boot['ownerStartupPaths']),'SDK300_OWNER_PREPAID_STARTUP_ORIGINS')
  b,a=_base(boot,base_raw,adapter_raw);state['base']=b;state['adapter']=a;binding=clock_lease.map_binding(g['read'](boot['ownerBindingRef'],131072),boot,'sdk300-owner');_need(binding['diagnosticRole']=='sdk300-owner'and binding['originalStart']==boot['start']and binding['absoluteBodyEnd']==boot['end']and binding['maximumConstructorReceipts']==10000,'SDK300_EXACT_OWNER_BINDING');state['runtimeEnvelope']=json.loads(g['read'](boot['runtimePayloadRef'],786432));state['guard']=a['DiagnosticRuntimeGuard'](binding,clock=clock,charge=charge,constructor_check=constructor,runtime_envelope=state['runtimeEnvelope'])
  guard=state['guard'];method=guard.read_verified;cells=dict(zip(method.__func__.__code__.co_freevars,(c.cell_contents for c in method.__func__.__closure__)));origin=cells['original'];ref=guard.binding['parentDataReceipt'];row=cells['known'][ref['path']]
  _need(method.__self__ is guard and cells['receiver']is guard and origin.__self__ is guard and origin.__func__ is b['OfflineStdlibGuard'].read_verified,'SDK300_PRIVATE_PARENT_LEASE_ISSUER')
  charge(read_bytes=len(row[4]));data=json.loads(_raw(ref,row[4],262144));python=guard.binding['python'];rows=[r for r in data['runtimeFiles']if r['path']==python['path']]
  _need(len(rows)==1 and {k:rows[0][k]for k in('path','sha256','sizeBytes')}==python and tuple(rows[0]['frame'])==guard.expected['bin/python3.13']['frame']and python['path']==sys.executable and data['runtimePrefix']==boot['prefix']and data['rootRoleAcceptance']==guard.binding['rootRoleAcceptance']and data['heldThroughConstructorAndFinal']is True and data['wholePrefixBeforeReconciled']is True and data['wholePrefixFinalReconciliationRequired']is True and data['parentFinalQualificationRequired']is True,'SDK300_AUTHENTICATED_PARENT_PYTHON_LEASE')
  state['pythonLease']={'authenticated':True,'used':False,'ref':dict(python),'frame':tuple(rows[0]['frame']),'parentDataReceipt':dict(ref),'parentFinalRequired':True,'standaloneExecutionAuthority':False,'logicalBytes':0};original_read=g['read']
  def read(ref,maximum,keep=True,compiled=False):
   if type(ref)is dict and ref.get('path')==python['path']:
    _need(g is state['owner']and state['phaseIndex']==0 and not state['pythonLease']['used']and not guard.closed and ref==python and type(maximum)is int and maximum==33554432 and keep is False and compiled is False,'SDK300_PARENT_PYTHON_READ_REFUSED');g['pre_read'](python['sizeBytes']);g['charge'](python['sizeBytes']);state['pythonLease'].update(used=True,logicalBytes=python['sizeBytes']);return None
   return original_read(ref,maximum,keep,compiled)
  g['read']=read
 def arm_phase(g,name,argv,env,passed,expected_exit):
  _need(g is state['owner']and state['phaseIndex']<6 and name==_PHASES[state['phaseIndex']]and(state['active']is None or state['active']['used']),'SDK300_SIX_ORDERED_PHASES');index=state['phaseIndex'];q=g['q'];
  if index==0:
   ps=g['CLEANUP'].ps;original=ps.begin;owned='begin'in vars(ps);prior=vars(ps).get('begin')
   def begin(deadline):
    returned=original(deadline);state['lastCleanupEnd']=deadline;return returned
   state['psBegin']=(ps,original,owned,prior,begin);ps.begin=begin
  ordinary_env={'PATH':'/usr/bin:/bin:/usr/sbin:/sbin','HOME':q['home'],'LANG':'C','LC_ALL':'C','TZ':'UTC','JAVA_HOME':q['javaHome']};expected=None
  if index==0:expected=[q['javac']['path'],'-J-Xmx192m','-proc:none','-g:none','-encoding','UTF-8','--release','21','-cp',os.pathsep.join(str(g['O']/item['relativeName'])for item in q['asm']),'-d',str(g['classes']),*[str(g['O']/n)for n in g['staged_java']]]
  elif index<5:
   main=q['fixtureRedMains'][index-1]if index<4 else 'ai.caseops.compat.SdkOrdinaryFixtures';expected=[q['java']['path'],'-Xms32m','-Xmx192m','-cp',g['fixture_cp'],main]
  else:
   expected=[q['python']['path'],'-I','-B','-S','-X','pycache_prefix='+boot['childCache'],'-',str(g['qfd']),hashlib.sha256(g['child_raw']).hexdigest(),str(len(g['child_raw'])),str(g['mfd']),hashlib.sha256(g['manifest_raw']).hexdigest(),str(len(g['manifest_raw']))]
   ordinary_env.update(CASEOPS_SDK300_CHILD_READ_LIMIT=str(g['PARENT_TAIL_RESERVATION']['childPhysicalReadLimitBytes']),CASEOPS_SDK300_CHILD_OBS_LIMIT=str(g['PARENT_TAIL_RESERVATION']['childFilesystemObservationLimit']),CASEOPS_SDK300_CHILD_GO='ROOT_REVIEWED_SDK300_ONCE',CASEOPS_SDK300_END_MONOTONIC=str(g['END']),CASEOPS_SDK300_PARENT_READ=str(g['seed_read']),CASEOPS_SDK300_PARENT_OBS=str(g['seed_obs']));_need(tuple(passed)==tuple([g['qfd'],g['mfd'],*[r['fd']for r in g['module_fds']],*[r['fd']for r in g['manifest']['inputs']]])and g['PARENT_TAIL_ACTIVE']is True,'SDK300_EXACT_ORIGINAL_INHERITED_FD_SET')
  _need(type(argv)is list and argv==expected and env==ordinary_env and expected_exit==(1 if index in(1,2,3)else 0)and(index==5 or not passed),'SDK300_ORIGINAL_PHASE_ARGUMENTS');state['active']={'label':_LABELS[index],'argv':tuple(argv),'env':dict(env),'used':False};state['phaseIndex']+=1
 def entry_program(g,entry_raw,qfd,mfd):
  _need(g is state['owner']and state['phaseIndex']==5,'SDK300_ENTRY_AFTER_FIVE_COMPLETE_PHASES');_raw(g['q']['entry'],entry_raw,32768)
  _need(type(state['workerTemplateRaw'])is bytes,'SDK300_PRE_ADMITTED_WORKER_TEMPLATE');binding=clock_lease.map_binding(state['workerTemplateRaw'],boot,'sdk300-worker');binding.update(diagnosticRole='sdk300-worker',originalStart=boot['start'],absoluteBodyEnd=boot['end'],literalArgv=['-',str(qfd),hashlib.sha256(g['child_raw']).hexdigest(),str(len(g['child_raw'])),str(mfd),hashlib.sha256(g['manifest_raw']).hexdigest(),str(len(g['manifest_raw']))],bootstrapMainFile=g['q']['entry']['path'],cache=boot['childCacheRef'],maximumConstructorReceipts=10000)
  child_boot={key:boot[key]for key in('start','end','prefix','guardRef','adapterRef','helperRef','childStartupPaths')};child_boot['childStartupNames']=[path[len(boot['prefix'])+1:]for path in child_boot.pop('childStartupPaths')];_need([boot['prefix']+'/'+name for name in child_boot['childStartupNames']]==boot['childStartupPaths'],'EXACT_STARTUP54_DATA_ROUNDTRIP');child_boot['binding']=binding;child_boot['entryRef']=g['q']['entry'];profile=json.dumps(child_boot,separators=(',',':')).encode();_need(len(profile)<=24576,'SDK300_ENTRY_PROFILE24K');_need(helper_raw.isascii()and helper_raw.endswith(b'\n')and b'\0'not in helper_raw and b'\r'not in helper_raw and b'\x27'*3 not in helper_raw,'EXACT_RAW_HELPER_LITERAL_BYTES');b64=lambda raw:repr(base64.b64encode(raw))
  program=("__file__="+repr(g['q']['entry']['path'])+"\nimport base64,json\nSDK300_P_BOOT=json.loads(base64.b64decode("+b64(profile)+"))\nSDK300_P_BOOT['childStartupPaths']=[SDK300_P_BOOT['prefix']+'/'+name for name in SDK300_P_BOOT.pop('childStartupNames')]\nSDK300_BASE_RAW=base64.b64decode("+b64(base_raw)+")\nSDK300_ADAPTER_RAW=base64.b64decode("+b64(adapter_raw)+")\nSDK300_HELPER_RAW=rb"+chr(39)*3+helper_raw.decode('ascii')+chr(39)*3+"\nassert len(SDK300_HELPER_RAW)==SDK300_P_BOOT['helperRef']['sizeBytes'] and __import__('hashlib').sha256(SDK300_HELPER_RAW).hexdigest()==SDK300_P_BOOT['helperRef']['sha256'],'SDK300_HELPER_LITERAL_ROUNDTRIP'\nSDK300_ENTRY_RAW=base64.b64decode("+b64(entry_raw)+")\nSDK300_HELPER={'__name__':'sdk300_private_lifecycle','__file__':SDK300_P_BOOT['helperRef']['path']}\nexec(compile(SDK300_HELPER_RAW,SDK300_HELPER['__file__'],'exec'),SDK300_HELPER)\nSDK300_ENTRY_LIFE=SDK300_HELPER['make_sdk300_entry_lifecycle'](SDK300_P_BOOT,SDK300_BASE_RAW,SDK300_ADAPTER_RAW)\nexec(compile(SDK300_ENTRY_RAW,__file__,'exec'),globals())\n").encode();_need(len(program)<=131072,'SDK300_ENTRY_GENERATED_PROGRAM131K');g['SDK300_ENTRY_WIRE_BYTES']=len(program);return program
 def inventory_classes(g):
  _need(g is state['owner']and state['phaseIndex']==1,'SDK300_FRESH_INVENTORY_AFTER_JAVAC');return _inventory(g,213)
 def _inventory(g,expected_count):
  classes=g['classes'];pending=[classes];files=set();dirs=set();snapshots={};rows=[];first=len(g['HELD']);charge=g['charge'];frame=g['frame'];stat=g['stat']
  while pending:
   parent=pending.pop();_need(parent not in dirs,'UNIQUE_FRESH_COMPILED_DIRECTORY');dirs.add(parent);charge(obs=1);before=parent.lstat();_need(stat.S_ISDIR(before.st_mode)and before.st_uid==os.getuid(),'FRESH_COMPILED_DIRECTORY_OWNER');names=set()
   with g['os'].scandir(parent)as entries:
    while True:
     charge(obs=1)
     try:item=next(entries)
     except StopIteration:break
     _need(item.name not in names,'UNIQUE_FRESH_COMPILED_ENTRY');names.add(item.name);path=parent/item.name
     if path in{classes/'ai',classes/'ai/caseops',classes/'ai/caseops/compat'}:
      charge(obs=1);value=path.lstat();_need(stat.S_ISDIR(value.st_mode)and value.st_uid==os.getuid(),'FRESH_COMPILED_CHILD_DIRECTORY');pending.append(path)
     else:
      _need(path.suffix=='.class'and path not in files and len(rows)<512,'UNIQUE_FRESH_CLASS_LEAF');name=str(path.relative_to(classes));_need(name.startswith('ai/caseops/compat/'),'FINITE_FRESH_CLASS_NAMESPACE');raw=g['read']({'path':str(path)},2097152,compiled=True);files.add(path);rows.append({'name':name,'sha256':hashlib.sha256(raw).hexdigest(),'sizeBytes':len(raw)});raw=None
   charge(obs=1);_need(frame(parent.lstat())==frame(before),'FRESH_COMPILED_DIRECTORY_STABLE');snapshots[parent]=(frame(before),names)
  _need(len(rows)==len(files)==expected_count and len(dirs)==4,'EXACT_FRESH_CLASS_COUNT_AND_4_DIRECTORIES')
  # These are the deferred original post-SHA FD/path checks, not cached frames.
  checked=set()
  for fd,path,before in g['HELD'][first:]:
   _need(path in files and path not in checked,'EXACT_FRESH_CLASS_FD_MEMBERSHIP');checked.add(path);charge(obs=2);_need(frame(os.fstat(fd))==before==frame(path.lstat()),'GLOBAL_FRESH_CLASS_POST_HASH_FD_PATH9')
  _need(checked==files,'COMPLETE_FRESH_CLASS_FD_SET')
  for path,(before,names)in snapshots.items():charge(obs=1);_need(frame(path.lstat())==before,'GLOBAL_INITIAL_EVERY_COMPILED_DIRECTORY9')
  g['compiled_namespace_frames']=snapshots;return rows
 def prepare_child(g):
  _need(g is state['owner']and state['phaseIndex']==5 and state['workerTemplateRaw']is None,'SDK300_WORKER_TEMPLATE_ONCE_BEFORE_RESERVE');state['workerTemplateRaw']=g['read'](boot['workerBindingTemplateRef'],131072);g['child_q']['sdk300RuntimeBytes']=state['runtimeEnvelope']
 def tail_reserve(g):
  guard=state['guard'];_need(g is state['owner']and guard is not None,'SDK300_EXACT_RUNTIME_TAIL_ISSUER');shape=(len(guard.held),len(guard.parents));state['guardTailShape']=shape;return 5+2*shape[0]+shape[1]
 def finalize_inputs(g):
  from contextlib import ExitStack
  errors=[];actual=[];frame=g['frame'];charge=g['charge'];stat=g['stat']
  def attempt(row):
   def record(t,e,b):
    if e is not None:actual.append(e);errors.append({**row,'type':type(e).__name__})
    return True
   stack=ExitStack();stack.push(record);return stack
  for index,(fd,path,before)in enumerate(g['HELD']):
   with attempt({'phase':'held-final','index':index}):charge(obs=2);_need(frame(os.fstat(fd))==before==frame(path.lstat()),'FINAL_SDK300_HELD_DESCRIPTOR_PATH')
  for path,before in g['PARENTS'].items():
   with attempt({'phase':'parent-final'}):charge(obs=2);value=os.fstat(g['PARENT_FDS'][path]);_need(stat.S_ISDIR(value.st_mode)and g['parent_identity'](value)==before==g['parent_identity'](path.lstat()),'FINAL_SDK300_PARENT_IDENTITY')
  for path,(before,names)in g.get('compiled_namespace_frames',{}).items():
   with attempt({'phase':'compiled-directory-final'}):charge(obs=1);_need(frame(path.lstat())==before,'GLOBAL_FINAL_EVERY_COMPILED_DIRECTORY9')
  report={'passed':not errors,'errors':errors,'allHeldFinalAfterRuntimeCacheWork':True,'compiledDirectoryFinalLast':True};primary=g.get('OWNER_PRIMARY');control=next((e for e in actual if not isinstance(e,Exception)),None)
  if primary is not None:
   primary.caseops_input_final_errors=tuple(actual)
   for error in actual:primary.add_note('Separate SDK input final: '+type(error).__name__)
  elif control is not None:control.caseops_input_final_report=report;raise control
  return report
 def _public_compiled_controls(g):
  ast=g['ast'];nodes=[n for n in ast.walk(ast.parse(owner_raw))if type(n)is ast.FunctionDef and n.name=='reconcile_compiled_namespace'];_need(len(nodes)==1 and not nodes[0].decorator_list,'EXACT_CANONICAL_COMPILED_WALK_AST');borrowed=dict(g['PARENT_FDS']);outcomes=[]
  for generation in range(2):
   base=g['O']/'namespace-controls'/('PUBLIC_COMPILED_'+str(generation));g['charge'](obs=5);base.mkdir(mode=0o700);classes=base/'compiled-classes';classes.mkdir(mode=0o700);p=classes
   for name in('ai','caseops','compat'):p=p/name;p.mkdir(mode=0o700)
   for name in('PUBLIC_A.class','PUBLIC_B.class'):
    g['charge'](obs=2);fd=os.open(p/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    try:_need(os.write(fd,b'PUBLIC')==6,'PUBLIC_CLASS_FULL_WRITE');os.fsync(fd)
    finally:os.close(fd)
   pub=dict(g);pub.update(O=base,classes=classes,OPEN=[],HELD=[],CLOSE=[],PARENTS={},PARENT_FDS=dict(borrowed),PARENT_TAIL_ACTIVE=False);late=[]
   def charged(n=0,obs=0):g['charge'](n,obs);pub['READ']=g['READ'];pub['OBS']=g['OBS']
   pub['charge']=charged
   for name in('pre_read','canonical_input','read','close'):
    original=g[name];copy=types.FunctionType(original.__code__,pub,original.__name__,original.__defaults__,original.__closure__);copy.__kwdefaults__=original.__kwdefaults__;pub[name]=copy
   class OS:
    def __getattr__(self,key):return getattr(os,key)
   proxy=OS()
   def mutate():
    g['charge'](obs=4);before=g['frame'](classes.lstat());fd=os.open(classes/'PUBLIC_LATE.class',os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    try:_need(os.write(fd,b'PUBLIC')==6,'PUBLIC_LATE_CLASS_FULL_WRITE');os.fsync(fd)
    finally:os.close(fd)
    _need(g['frame'](classes.lstat())!=before,'REAL_COMPILED_DIRECTORY_MUTATION');late.append(True)
   def scan(path):
    if generation==0 and path==p and not late:mutate()
    return os.scandir(path)
   proxy.scandir=scan;pub['os']=proxy
   try:
    if generation==0:
     original=None
     try:_inventory(pub,2)
     except Exception as error:original=error
     _need(type(original)is RuntimeError and original.args==('GLOBAL_INITIAL_EVERY_COMPILED_DIRECTORY9',)and len(late)==1,'FUSED_INITIAL_REAL_LATE_INSERT_REFUSED');outcomes.append(True)
    else:
     rows=_inventory(pub,2);_need(len(rows)==2,'FUSED_POSITIVE_ACTUAL_TWO_FILES');pub.update(compiled_expected={classes/r['name']for r in rows},compiled_dirs=set(pub['compiled_namespace_frames']));exec(compile(ast.Module(body=nodes,type_ignores=[]),boot['ownerRef']['path'],'exec'),pub);pub['reconcile_compiled_namespace'](True)
     # Simulate the later real cache walk, then mutate after namespace discovery.
     cache=base/'PUBLIC_CACHE';g['charge'](obs=4);cache.mkdir(mode=0o700)
     with os.scandir(cache)as entries:_need(next(entries,None)is None,'PUBLIC_COMPILED_LATE_EMPTY_CACHE')
     mutate();report=finalize_inputs(pub);_need(report['passed']is False and any(r['phase']=='compiled-directory-final'for r in report['errors'])and len(late)==1,'FUSED_FINAL_AFTER_CACHE_REAL_INSERT_REFUSED');outcomes.append(True)
   finally:
    for fd in list(pub['OPEN']):pub['close'](fd)
    _need(not pub['CLOSE']and g['PARENT_FDS']==borrowed,'PUBLIC_COMPILED_FDS_CLOSED_BORROWED_UNCHANGED')
  return {'id':'compiled-namespace-fused-initial-and-final-late-insert-refused','passed':outcomes==[True,True],'realFilesystem':True,'metadataFabricated':False,'publicFilesRetained':True}
 def run_namespace_controls(g):
  _need(g is state['owner']and state['phaseIndex']==0 and state['ioSource']is None,'SDK300_QUALIFICATION_BEFORE_TOOLS');q=g['q'];claim=q['publicQualification'];refs=claim['refs']
  _need(set(refs)=={'receipt','acceptance','oldIO','control'}and refs['oldIO']==q['namespaceOldIO']and refs['control']==q['namespaceControls'],'SDK300_FINITE_FOUR_QUALIFICATION_REFS')
  raw={key:g['read'](ref,32768)for key,ref in refs.items()};proof=json.loads(raw['receipt']);accepted=json.loads(raw['acceptance'])
  _need(accepted['kind']=='ROOT_INDEPENDENT_PUBLIC_THIRTEEN_QUALIFICATION_ACCEPTANCE'and accepted['passed']is True and accepted['reconciliation']=={'path':refs['receipt']['path'],'sha256':refs['receipt']['sha256']}and accepted['exact13IdsAnd4P9S']is True and accepted['firstASTFormatGatePassed']is True and accepted['allFD641AndRuntime1846Final']is True and accepted['strictSPNaturalClosureAndAbsence']is True and accepted['noSdkJavaGradleOrNative83Acceptance']is True,'SDK300_ROOT_QUALIFICATION_ACCEPTANCE')
  _need(proof['kind']=='SDK_PUBLIC_THIRTEEN_ACK_CLOCK_RECONCILIATION'and proof['passed']is True and proof['nativeInventory']['complete']==claim['nativeIds']and proof['nativeInventory']['nativeCounts']=={'P':4,'S':9,'total':13,'failures':0}and proof['formatFirst']['passed']is True and proof['formatFirst']['firstSemanticGate']is True and proof['controlRef']==refs['control'],'SDK300_EXACT_SEPARATE_PUBLIC13_RECEIPT')
  _need(proof['refs']['config']==claim['descriptorConfiguration']and proof['refs']['activeControl']==claim['descriptorControlPlan']and proof['refs']['grant']==claim['qualificationGrant'],'SDK300_IMMUTABLE_QUALIFIED_CONFIG_REFS')
  sources=proof['sourceControlRefs'];_need(proof['currentNewIO']==q['modules']['io']and sources['archiveSemantic']==q['modules']['archive']and sources['provider']==q['modules']['provider']and sources['sdkEntry']==q['entry']and sources['sdkOwner']==boot['ownerRef']and sources['runtimeAdapter']==boot['adapterRef']and sources['base']==boot['guardRef']and sources['sdkHelper']==claim['qualifiedHelper10'],'SDK300_CURRENT_QUALIFIED_METHOD_SOURCES')
  tree=g['ast'].parse(helper_raw);lines=helper_raw.splitlines(keepends=True);pins={}
  for node in g['ast'].walk(tree):
   if type(node)is g['ast'].FunctionDef and node.name in claim['helperMethodPins']:
    _need(not node.decorator_list and node.name not in pins and node.col_offset==1,'SDK300_COMPLETE_QUALIFIED_HELPER_METHOD');pins[node.name]=hashlib.sha256(b''.join(lines[node.lineno-1:node.end_lineno])).hexdigest()
  _need(pins==claim['helperMethodPins']and len(pins)==3 and _public_compiled_controls.__name__ in pins,'SDK300_UNCHANGED_QUALIFIED_HELPER_SEGMENTS')
  guard=state['guard'];adapter=state['adapter'];before=(g['READ'],g['OBS'],dict(guard.held),dict(guard.parents),tuple(guard.denied),tuple(guard.constructor_receipts))
  python=state['pythonLease']['ref']
  for changed,maximum,keep,compiled in(({**python,'sha256':'0'*64},33554432,False,False),({**python,'extra':True},33554432,False,False),(python,True,False,False),(python,33554432,True,False),(python,33554432,False,True)):
   try:g['read'](changed,maximum,keep,compiled)
   except RuntimeError as error:_need(type(error)is RuntimeError and error.args==('SDK300_PARENT_PYTHON_READ_REFUSED',),'SDK300_EXACT_PYTHON_NEGATIVE')
   else:raise RuntimeError('SDK300_PYTHON_NEGATIVE_REQUIRED')
  ref=guard.binding['rootRoleAcceptance'];value=guard.read_verified(ref);_need(type(value)is bytes and hashlib.sha256(value).hexdigest()==ref['sha256']and guard.read_verified(ref)is value and guard.read_verified(ref,retain=False)is None,'SDK300_PRIVATE_KNOWN_RETURN_IDENTITY')
  def refuses(call,code):
   try:call()
   except adapter['OfflineGuardRefusal']as error:_need(error.args==(code,),'SDK300_PRIVATE_EXACT_REFUSAL');return
   raise RuntimeError('SDK300_PRIVATE_REFUSAL_REQUIRED')
  refuses(lambda:guard.read_verified.__func__(object(),ref),'EXACT_RUNTIME47_RECEIVER')
  for changed in({**ref,'sha256':'0'*64},{**ref,'sizeBytes':True},{**ref,'extra':True}):refuses(lambda changed=changed:guard.read_verified(changed),'EXACT_RUNTIME47_KNOWN_REFERENCE')
  refuses(lambda:guard.read_verified(ref,maximum=ref['sizeBytes']-1),'EXACT_RUNTIME47_KNOWN_REFERENCE')
  source=guard.source_paths[boot['prefix']+'/lib/python3.13/contextlib.py'];changed={**source,'frame':list(source['frame'])};changed['frame'][0]=str(int(changed['frame'][0])+1);refuses(lambda:guard.read_verified(changed,maximum=8388608),'EXACT_RUNTIME47_KNOWN_REFERENCE')
  _need(guard.closed is False,'SDK300_PRIVATE_OPEN_GUARD_REQUIRED');guard.closed=True
  try:refuses(lambda:guard.read_verified(ref),'ORIGINAL_OFFLINE_BODY_END')
  finally:guard.closed=False
  unknown={'path':'/PUBLIC_UNADMITTED_RUNTIME47','sha256':'0'*64,'sizeBytes':1};refuses(lambda:guard.read_verified(unknown),'EXACT_CALLER_OR_RUNTIME_REFERENCE')
  issuer={**guard.binding,'rootRoleAcceptance':{**ref,'sha256':'0'*64}};refuses(lambda:adapter['_runtime47'](issuer,state['runtimeEnvelope'],charge),'EXACT_RUNTIME47_CORE_REFERENCE')
  _need(g['OBS']==before[1]and guard.held==before[2]and guard.parents==before[3]and tuple(guard.denied)==before[4]and tuple(guard.constructor_receipts)==before[5]and g['READ']-before[0]==3*ref['sizeBytes']+state['runtimeEnvelope']['plainBytes'],'SDK300_PRIVATE_ZERO_HIDDEN_FS_OR_DENIAL_MUTATION')
  state['qualification']={'passed':True,'separatePublicQualification':refs['receipt'],'rootAcceptance':refs['acceptance'],'publicNativeIds':claim['nativeIds'],'qualifiedHelper10':claim['qualifiedHelper10'],'currentWholeHelperExecution':'THIS_S_ROLE','unchangedHelperMethodPins':pins,'privateRuntimeControls':{'passed':True,'actualInstalledCanonicalDelegate':True,'syntheticBase':False,'knownIdentity':True,'receiver':True,'knownBadRef':True,'metadataMismatch':True,'closed':True,'unknownCanonicalRefusal':True,'issuerMismatch':True,'newFilesystemObservations':0,'billedLogicalBytes':g['READ']-before[0],'denialsUnchanged':True},'parentPythonLease':state['pythonLease'],'notReexecutedPublicControls':True};return state['qualification']
 def module_fd(g,ref):
  _need(g is state['owner']and ref==g['q']['modules']['io']and state['ioSource']is None,'SDK300_SINGLE_ORDINARY_IO_MODULE_READ');g['read'](ref,32768);fd,path,before=g['HELD'][-1];state['ioSource']=(dict(ref),fd,path,before);return fd,path,before
 def counter_final(g):
  result=g.get('result');seed_read=g.get('seed_read');seed_obs=g.get('seed_obs');valid=type(result)is dict and type(result.get('sharedReadBytes'))is int and type(result.get('sharedFileObservations'))is int and type(seed_read)is int and type(seed_obs)is int
  read=None if not valid else result['sharedReadBytes']+g['READ']-seed_read;obs=None if not valid else result['sharedFileObservations']+g['OBS']-seed_obs;return {'passed':valid and 0<=read<=1073741824 and 0<=obs<=5000,'reconciliation':'MERGED'if valid else'UNVERIFIED','readBytes':read,'observations':obs}
 def finalize_owner(g,primary):
  _need(g is state['owner'],'SDK300_FINAL_SAME_OWNER');guard=state['guard']
  if guard is None:return {'passed':False,'constructorDenials':[],'phaseConstructors':dict(state['phaseCounts']),'guardInstalled':False,'clockBridge':clock_lease.proof()}
  report=None;restored=True
  try:report=guard.finalize(primary=primary)
  finally:
   row=state['psBegin']
   if row is not None:
    ps,original,owned,prior,override=row;unchanged=vars(ps).get('begin')is override
    if owned:ps.begin=prior
    elif 'begin'in vars(ps):del ps.begin
    current=ps.begin;restored=unchanged and ('begin'in vars(ps))is owned and(current is prior if owned else getattr(current,'__self__',None)is getattr(original,'__self__',None)and getattr(current,'__func__',None)is getattr(original,'__func__',None))
  _need(type(report)is dict,'SDK300_TYPED_RUNTIME_FINAL');report['parentPythonLease']=state['pythonLease'];report['lastCleanupEnd']=state['lastCleanupEnd'];report['clockBridge']=clock_lease.proof(state['lastCleanupEnd']);report['cleanupBeginRestored']=restored;report['phaseConstructors']=dict(state['phaseCounts']);report['phaseSequenceComplete']=state['phaseIndex']==6 and all(n==1 for n in state['phaseCounts'].values());report['passed']=report['passed']and state['pythonLease']is not None and state['pythonLease']['used']is True and primary is None and restored and report['phaseSequenceComplete']and not report['constructorDenials'];return report
 return {'registered_fd':registered_fd,'start':boot['start'],'end':boot['end'],'readSeed':boot['readSeed'],'observationSeed':boot['observationSeed'],'child_cache':boot['childCache'],'install_owner':install_owner,'arm_phase':arm_phase,'entry_program':entry_program,'finalize_owner':finalize_owner,'run_namespace_controls':run_namespace_controls,'module_fd':module_fd,'counter_final':counter_final,'inventory_classes':inventory_classes,'tail_reserve':tail_reserve,'finalize_inputs':finalize_inputs,'prepare_child':prepare_child}

def make_sdk300_entry_lifecycle(boot,base_raw,adapter_raw):
 state={'guard':None,'io':None,'q':None,'modules':{},'javaDispatches':0,'boot_charge':None,'snapshot':None};b,a=_base(boot,base_raw,adapter_raw)
 def clock():
  io=state['io']
  if io is not None:io.clock();return time.monotonic()
  now=time.monotonic();_need(boot['start']<=now<boot['end']and resource.getrusage(resource.RUSAGE_SELF).ru_maxrss<=536870912,'SDK300_ORIGINAL_ENTRY_BOOTSTRAP_CLOCK_RSS');return now
 def charge(*,read_bytes=0,observations=0):
  if state['io']is None:state['boot_charge'](read_bytes,observations)
  else:state['io'].charge(read_bytes,observations)
 def constructor(event,args):
  q=state['q'];io=state['io'];_need(event=='subprocess.Popen'and len(args)==4 and io is not None and state['javaDispatches']==0,'SDK300_SINGLE_REAL_WIRE_JAVA');clock();expected=[q['java']['path'],'-Xmx192m','-cp',os.pathsep.join([q['compiledClasses'],*[item['ref']['path']for item in q['asm']]]),'ai.caseops.compat.CompatWorker','--caseops-bounded-wire-v2'];_need(args[0]==expected[0]and type(args[1])is list and args[1]==expected and os.fspath(args[2])==str(io.root)and args[3]=={'PATH':'/usr/bin:/bin','HOME':q['home'],'LANG':'C','LC_ALL':'C'},'SDK300_EXACT_REAL_WIRE_JAVA_ARGS');state['javaDispatches']+=1;return 'real-wire-java'
 def install_entry(q,boot_charge,snapshot,read_limit,obs_limit):
  _need(state['q']is None and q['ready']is True and q['maximumSeconds']==300 and q['childPhysicalReadLimitBytes']==read_limit and q['childFilesystemObservationLimit']==obs_limit,'SDK300_EXACT_ENTRY_SCOPE');state.update(q=q,boot_charge=boot_charge,snapshot=snapshot)
  actual={getattr(getattr(m,'__spec__',None),'origin',None)for m in tuple(sys.modules.values())};actual={p for p in actual if type(p)is str and p.startswith(boot['prefix']+'/')and p.endswith('.py')};_need(actual<=set(boot['childStartupPaths']),'SDK300_ENTRY_PREPAID_STARTUP_ORIGINS');binding=boot['binding'];_need(binding['diagnosticRole']=='sdk300-worker'and binding['literalArgv']==sys.argv and binding['maximumConstructorReceipts']==10000,'SDK300_EXACT_ENTRY_BINDING');state['guard']=a['DiagnosticRuntimeGuard'](binding,clock=clock,charge=charge,constructor_check=constructor,runtime_envelope=q['sdk300RuntimeBytes'])
 def execute_module(ref,raw,name):
  _need(state['guard']is not None and state['io']is None,'SDK300_MODULES_BEFORE_IO');module=state['guard'].execute_held_module(ref,raw,name);state['modules'][name]=module;return module
 def bind_io(io,read_seed,obs_seed,modules):
  _need(state['io']is None and type(io)is modules['io'].OwnedIO and state['modules']['sdk300_io']is modules['io']and type(read_seed)is int and type(obs_seed)is int and io.reads==read_seed and io.observations==obs_seed+1 and io.read_limit==state['q']['childPhysicalReadLimitBytes']and io.observation_limit==state['q']['childFilesystemObservationLimit'],'SDK300_EXACT_IO_SINGLE_OBSERVATION_HANDOFF');state['io']=io
 def finalize_entry(primary):
  guard=state['guard']
  if guard is None:return {'passed':False,'constructorDenials':[],'javaDispatches':state['javaDispatches'],'guardInstalled':False}
  report=guard.finalize(primary=primary);report['javaDispatches']=state['javaDispatches'];report['passed']=report['passed']and primary is None and state['javaDispatches']==1 and not report['constructorDenials'];return report
 return {'start':boot['start'],'install_entry':install_entry,'execute_module':execute_module,'bind_io':bind_io,'finalize_entry':finalize_entry}
