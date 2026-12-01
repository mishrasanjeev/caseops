"""SOURCE ONLY. Public fixtures."""
import os,sys,stat,time,hashlib,types,json
from pathlib import Path
START=NAMESPACE_CONTROL['start'];END=NAMESPACE_CONTROL['end'];counts=dict(NAMESPACE_CONTROL['incomingSourceLedger']);OUT=Path(NAMESPACE_CONTROL['output']);FIELDS=('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns');frame=lambda s:tuple(getattr(s,k)for k in FIELDS)
def need(v,code):
 if not v:raise AssertionError(code)
def load(ref,raw,name):
 need(type(raw)is bytes and len(raw)==ref['sizeBytes']and hashlib.sha256(raw).hexdigest()==ref['sha256'],'PINNED_NAMESPACE_METHOD_SOURCE');m=types.ModuleType(name);m.__file__=ref['path'];exec(compile(raw,m.__file__,'exec'),vars(m));return m
OLD=load(NAMESPACE_CONTROL['oldIO'],OLD_IO_RAW,'public_old_sdk_io');NEW=load(NAMESPACE_CONTROL['newIO'],NEW_IO_RAW,'public_new_sdk_io');results=[]
def fixture(module,name,insert,late=False):
 meter=NAMESPACE_CONTROL['charge'];meter(obs=3);root=OUT/name;root.mkdir(mode=0o700);left=root/'left';right=root/'right';left.mkdir(mode=0o700);right.mkdir(mode=0o700);fds=[];paths=[]
 try:
  for parent in(left,right):
   meter(obs=2);path=parent/'PUBLIC.data';fd=os.open(path,os.O_RDWR|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600);fds.append(fd);need(os.write(fd,b'PUBLIC')==6,'PUBLIC_FULL_WRITE');os.fsync(fd);paths.append(path)
  meter(obs=5);io=module.OwnedIO.__new__(module.OwnedIO);io.root=root;io.end=END;io.reads=io.observations=0;io.read_limit=1073741824;io.observation_limit=5000;io.dirs={p:p.lstat()for p in(root,left,right)};io.outputs={i:{'path':path,'fd':fd,'frame':frame(os.fstat(fd))}for i,(path,fd)in enumerate(zip(paths,fds,strict=True))}
  class OS:
   def __getattr__(self,key):return getattr(os,key)
  original_charge=io.charge
  def metered_charge(n=0,obs=0):
   meter(n,obs);return original_charge(n,obs)
  io.charge=metered_charge;proxy=OS();visits={};completed=[];inserted=[];original_os=module.os
  class Directory:
   def __init__(self,p):self.path=p;self.real=None
   def __enter__(self):
    self.real=os.scandir(self.path);visits[self.path]=visits.get(self.path,0)+1
    if insert and not inserted and self.path in(left,right)and visits[self.path]==2 and completed:
     meter(obs=4);earlier=completed[-1];need(earlier!=self.path and earlier in(left,right),'REAL_EARLIER_SIBLING_VISITED');before=frame(earlier.lstat());late=earlier/'PUBLIC_LATE.data';fd=os.open(late,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
     try:need(os.write(fd,b'PUBLIC_LATE')==11,'LATE_FULL_WRITE');os.fsync(fd)
     finally:os.close(fd)
     after=frame(earlier.lstat());need(before!=after,'REAL_METADATA_CHANGED_NOT_FABRICATED');inserted.append({'path':late,'before':before,'after':after})
    return self.real
   def __exit__(self,*args):
    self.real.close()
    if self.path in(left,right)and visits[self.path]==2:completed.append(self.path)
  proxy.scandir=lambda p:Directory(p);module.os=proxy;caught=None;proof=None
  try:proof=io.reconcile_output_namespace()
  except Exception as error:caught=error
  finally:module.os=original_os
  need(module.os is original_os,'LOCAL_OS_PROXY_RESTORED');late_refused=False
  if late:
   need(caught is None and proof['complete']is True,'LATE_TEST_AFTER_COMPLETE_NAMESPACE');need(io.reconcile_final_output_directories()=={'complete':True,'uniqueDirectories':3,'lateDirectoryMetadataPassed':True},'LATE_POSITIVE_BEFORE_MUTATION')
   meter(obs=2);need(all(stat.S_ISREG(os.fstat(fd).st_mode)for fd in fds),'LATE_ACTUAL_HELD_FILES')
   cache=OUT/'PUBLIC_FINAL_CACHE';meter(obs=1);cache.mkdir(mode=0o700);meter(obs=3)
   with os.scandir(cache)as entries:need(next(entries,None)is None,'LATE_ACTUAL_EMPTY_CACHE_WALK')
   meter(obs=4);before=frame(left.lstat());fd=os.open(left/'PUBLIC_POST_GUARD.data',os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
   try:need(os.write(fd,b'PUBLIC')==6,'LATE_AFTER_GUARD_WRITE');os.fsync(fd)
   finally:os.close(fd)
   need(frame(left.lstat())!=before,'LATE_AFTER_GUARD_REAL_METADATA');error=None
   try:io.reconcile_final_output_directories()
   except Exception as original:error=original
   need(type(error)is module.IoRefusal and error.args==('LATE_FINAL_EVERY_OUTPUT_DIRECTORY9',),'LATE_AFTER_GUARD_INSERT_REFUSED');late_refused=True
  counts.update(NAMESPACE_CONTROL['snapshot']());need(time.monotonic()<END and counts['observations']<=50000 and counts['readBytes']<=8388608,'ORIGINAL_NAMESPACE_CONTROL_LEDGER');need(not insert or len(inserted)==1,'ACTUAL_INSERT_REACHED');return {'proof':proof,'error':caught,'observations':io.observations,'inserted':bool(inserted),'lateRefused':late_refused,'errorCode':None if caught is None else caught.args[0]if len(caught.args)==1 and type(caught.args[0])is str else None}
 finally:
  for fd in fds:os.close(fd)
def run_extra_qualification(ctx):
 need=ctx['need'];charge=ctx['charge'];snapshot=ctx['snapshot'];clock=ctx['clock'];os=ctx['os'];stat=ctx['stat'];ast=ctx['ast'];types=ctx['types'];hashlib=ctx['hashlib'];json=ctx['json'];time=ctx['time'];io=ctx['io'];Path=io.Path;frame=io.frame;root=Path(ctx['output']);cases=[]
 charge(obs=2);root.mkdir(mode=0o700);(root/'namespace-controls').mkdir(mode=0o700)
 def load(raw,ref,names,scope):
  need(len(raw)==ref['sizeBytes']and hashlib.sha256(raw).hexdigest()==ref['sha256'],'QUALIFICATION_HELD_METHOD_BYTES');tree=ast.parse(raw);nodes=[n for n in ast.walk(tree)if type(n)is ast.FunctionDef and n.name in names];need(len(nodes)==len(names)and {n.name for n in nodes}==set(names)and all(not n.decorator_list for n in nodes),'EXACT_COMPLETE_PUBLIC_METHODS');exec(compile(ast.Module(body=nodes,type_ignores=[]),ref['path'],'exec'),scope)
 g={'__name__':'PUBLIC_COMPOSED_SDK_OWNER','Path':Path,'os':os,'stat':stat,'time':time,'hashlib':hashlib,'ast':ast,'types':types,'END':ctx['end'],'READ':snapshot()['readBytes'],'OBS':snapshot()['observations'],'CLEANUP':None,'OPEN':[],'HELD':[],'CLOSE':[],'PARENTS':{},'PARENT_FDS':{},'O':root,'frame':frame}
 def charged(n=0,obs=0):charge(n,obs);g['READ']=snapshot()['readBytes'];g['OBS']=snapshot()['observations']
 g.update(charge=charged,ExitStack=__import__('contextlib').ExitStack,_OWNER_ERRORS=[]);load(ctx['ownerRaw'],ctx['ownerRef'],('pre_read','parent_identity','canonical_input','read','close','owner_attempt'),g)
 h={'__name__':'PUBLIC_COMPOSED_SDK_INVENTORY','hashlib':hashlib,'os':os,'types':types,'_need':need,'owner_raw':ctx['ownerRaw'],'boot':{'ownerRef':ctx['ownerRef']}}
 load(ctx['helperRaw'],ctx['helperRef'],('_inventory','finalize_inputs','_public_compiled_controls'),h);cases.append(h['_public_compiled_controls'](g));need(not g['OPEN']and not g['CLOSE'],'COMPILED_PUBLIC_FIXTURE_CLOSED')
 def new_inputs(label):
  path=root/label;charge(obs=1);path.mkdir(mode=0o700);fds=[];rows=[]
  try:
   for i in range(13):
    p=path/('PUBLIC_'+str(i)+'.data');charge(obs=3);fd=os.open(p,os.O_RDWR|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600);fds.append(fd);need(os.write(fd,b'PUBLIC')==6,'PUBLIC_INPUT_FULL_WRITE');os.fsync(fd);s=os.fstat(fd);need(frame(s)==frame(p.lstat()),'PUBLIC_INPUT_FRAME');ref={'path':str(p),'sha256':hashlib.sha256(b'PUBLIC').hexdigest(),'sizeBytes':6};rows.append((fd,str(p),frame(s),ref))
   q={'inheritedInputs':{p:{'fd':fd,'ref':ref,'metadata':before}for fd,p,before,ref in rows}};obj=io.OwnedIO.__new__(io.OwnedIO);obj.q=q;obj.end=ctx['end'];obj.reads=obj.observations=0;obj.read_limit=1073741824;obj.observation_limit=5000;obj.inputs={};obj.files=[];obj._deferred_input_final=None;original=obj.charge
   def metered(n=0,obs=0):charge(n,obs);return original(n,obs)
   obj.charge=metered;return obj,rows,fds
  except BaseException as primary:
   for fd in fds:
    try:os.close(fd)
    except BaseException as separate:primary.add_note('PUBLIC_CLOSE_ERROR_'+type(separate).__name__)
   raise
 def done(fds):
  p=sys.exception();done.errors=es=[]
  for fd in fds:
   with __import__('contextlib').ExitStack()as a:a.push(lambda t,e,b:e is None or(es.append(e),True)[1]);os.close(fd)
  if p is None:
   for e in es:
    if not isinstance(e,Exception):raise e
   need(not es,'PUBLIC_INPUT_FDS_CLOSED')
  else:
   for e in es:p.add_note(type(e).__name__)
 obj,rows,fds=new_inputs('before-first-use');old_os=io.os;reads=[]
 try:
  first=rows[0];bad=list(first[2]);bad[6]+=1;obj.q['inheritedInputs'][first[1]]['metadata']=tuple(bad)
  class Proxy:
   def __getattr__(self,k):return getattr(os,k)
  proxy=Proxy();proxy.read=lambda *a:(reads.append(a),os.read(*a))[1];io.os=proxy;error=None
  try:obj.read_ref(first[3],64)
  except Exception as e:error=e
  finally:io.os=old_os
  need(type(error)is io.IoRefusal and error.args==('ADMITTED_INPUT_DESCRIPTOR_FRAME',)and not reads and not obj.inputs,'INHERITED_EXPECTED_FRAME_BEFORE_READ');cases.append({'id':'deferred-inherited-metadata-refused-before-first-body-read','passed':True})
 finally:io.os=old_os;done(fds)
 obj,rows,fds=new_inputs('late-union')
 try:
  inherited=tuple((fd,p,before)for fd,p,before,ref in rows);late=obj.defer_input_finals(inherited,());need(obj.read_ref(rows[0][3],64)==b'PUBLIC','ACTUAL_INHERITED_READ_HASH');report=late();need(report=={'complete':True,'uniqueDescriptors':13},'UNUSED_INHERITED_FINALS_RETAINED');error=None
  try:late()
  except Exception as e:error=e
  need(type(error)is io.IoRefusal and error.args==('SINGLE_ENTRY_INPUT_FINAL_DELEGATION',),'LATE_FINAL_DELEGATION_SINGLE_USE')
  obj._deferred_input_final=None;late=obj.defer_input_finals(inherited,());charge(obs=1);os.lseek(fds[-1],0,os.SEEK_END);need(os.write(fds[-1],b'X')==1,'UNUSED_INPUT_MUTATION');os.fsync(fds[-1]);error=None
  try:late()
  except Exception as e:error=e
  need(type(error)is io.IoRefusal and error.args==('FINAL_HELD_DESCRIPTOR_FRAME',),'UNUSED_INPUT_REAL_LATE_CHANGE_REFUSED');cases.append({'id':'late-input-union-retains-unused-inherited-descriptors','passed':True})
 finally:done(fds)
 obj,rows,fds=new_inputs('alias-union')
 try:
  inherited=tuple((fd,p,before)for fd,p,before,ref in rows);late=obj.defer_input_finals(inherited,((rows[0][0],rows[1][1],rows[0][2]),));before=obj.observations;error=None
  try:late()
  except Exception as e:error=e
  need(type(error)is io.IoRefusal and error.args==('LATE_HELD_INPUT_FRAME_OR_ALIAS_CONFLICT',)and obj.observations==before,'CONFLICT_BEFORE_NATIVE_OBSERVATION');cases.append({'id':'late-input-union-rejects-frame-and-descriptor-aliases','passed':True})
 finally:done(fds)
 obj,rows,fds=new_inputs('default-final')
 try:
  need(obj.read_ref(rows[0][3],64)==b'PUBLIC','DEFAULT_INPUT_READ');obj.records=[{},{}];obj.outputs={};obj.root=root;charge(obs=1);obj.dirs={root:root.lstat()};obj.reconcile_output_namespace=lambda:{'complete':True};obj.reconcile_two_sets([{},{}]);charge(obs=1);os.lseek(fds[0],0,os.SEEK_END);need(os.write(fds[0],b'X')==1,'DEFAULT_INPUT_MUTATION');os.fsync(fds[0]);error=None
  try:obj.reconcile_two_sets([{},{}])
  except Exception as e:error=e
  need(type(error)is io.IoRefusal and error.args==('FINAL_HELD_INPUT_IDENTITY',),'DEFAULT_INPUT_FINAL_ORIGINAL_GUARD');cases.append({'id':'standalone-input-final-identity-guard-preserved','passed':True})
 finally:done(fds)
 entry_tree=ast.parse(ctx['entryRaw']);entry_nodes=[node for node in entry_tree.body if type(node)in(ast.Import,ast.ImportFrom)or type(node)is ast.Assign and any(type(t)is ast.Name and t.id=='F'for t in node.targets)or type(node)is ast.FunctionDef and node.name in('frame','need','run')];need(len([n for n in entry_nodes if type(n)is ast.FunctionDef and n.name=='run'])==1,'ENTRY_RUN_LEXICAL_SCOPE')
 def entry_vector(mode):
  directory=root/('complete-entry-'+mode);charge(obs=1);directory.mkdir(mode=0o700);owned=set();trace=[];writes=[];body=RuntimeError('PUBLIC_BODY');control=KeyboardInterrupt('PUBLIC_CONTROL');publication=RuntimeError('PUBLIC_PUBLICATION');after_close=RuntimeError('PUBLIC_AFTER_CLOSE');original_argv=sys.argv;original_values=tuple(sys.argv);envkeys=('CASEOPS_SDK300_END_MONOTONIC','CASEOPS_SDK300_CHILD_GO','CASEOPS_SDK300_CHILD_READ_LIMIT','CASEOPS_SDK300_CHILD_OBS_LIMIT','CASEOPS_SDK300_PARENT_READ','CASEOPS_SDK300_PARENT_OBS');oldenv={k:os.environ.get(k)for k in envkeys}
  def stage(name,raw):
   p=directory/name;charge(obs=3);fd=os.open(p,os.O_RDWR|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600);owned.add(fd);need(os.write(fd,raw)==len(raw),'COMPLETE_PUBLIC_WRITE');os.fsync(fd);s=os.fstat(fd);need(frame(s)==frame(p.lstat()),'PUBLIC_STAGE_FRAME');return fd,{'path':str(p),'sha256':hashlib.sha256(raw).hexdigest(),'sizeBytes':len(raw)},frame(s)
  try:
   modules={};module_rows=[]
   for role in('io','provider','archive','wire','manifest','metadata','consumer'):
    fd,ref,metadata=stage('PUBLIC_MODULE_'+role+'.data',b'PUBLIC_MODULE');modules[role]=ref;module_rows.append({'role':role,'fd':fd,'ref':ref})
   inputs={};origins={};metadata_inputs={};input_rows=[]
   for i in range(13):
    fd,ref,metadata=stage('PUBLIC_INPUT_'+str(i)+'.data',b'PUBLIC_INPUT');role=('input'+str(i))if i<8 else('origin:origin'+str(i))if i<10 else('metadata:metadata'+str(i));(inputs if i<8 else origins if i<10 else metadata_inputs)[role.split(':')[-1]]=ref;input_rows.append({'role':role,'fd':fd,'ref':ref,'metadata':list(metadata)})
   q={'kind':'caseops-sdk300-complete-assembly-request-v1','fixturePolicy':'PUBLIC_NO_SDK_NO_TOOL_NO_ARTIFACT','ready':True,'maximumSeconds':300,'artifactWriteLimit':1,'modules':modules,'inputs':inputs,'originInputs':origins,'metadataInputs':metadata_inputs,'childPhysicalReadLimitBytes':8388608,'childFilesystemObservationLimit':5000};manifest={'kind':'caseops-sdk300-owned-inherited-fds-v1','modules':module_rows,'inputs':input_rows};qfd,qref,_=stage('PUBLIC_REQUEST.json',json.dumps(q).encode());mfd,mref,_=stage('PUBLIC_FDS.json',json.dumps(manifest).encode());expected_entry=[qfd,mfd]if mode=='early'else[qfd,mfd,*[r['fd']for r in module_rows],*[r['fd']for r in input_rows]];extra=[]
   for i in range(2):extra.append(stage('PUBLIC_RAW_FD_'+str(i),b'PUBLIC')[0])
   class Stream:
    closed=False
    def __init__(self,name):self.name=name
    def close(self):trace.append(self.name);self.closed=True
   class ControlStream(Stream):
    def close(self):super().close();raise control
   class OrdinaryStream(Stream):
    def close(self):super().close();raise after_close
   class Java:
    def __init__(self):self.stdin=ControlStream('stdin');self.stdout=Stream('stdout')
    def poll(self):return 0
   class PublicIO(io.OwnedIO):
    def __init__(self,request,end):
     self.q=request;self.end=end;self.reads=request['parentReadBytes'];self.observations=request['parentFileObservations'];self.read_limit=8388608;self.observation_limit=5000;self.inputs={};self._deferred_input_final=None;self.files=list(extra);self.outputs={0:{'file':OrdinaryStream('artifact')}};self.close_errors=[];self.java=Java()
    def charge(self,n=0,obs=0):charge(n,obs);self.reads+=n;self.observations+=obs
    def spawn_java(self,*args):trace.append('PUBLIC_NO_JAVA');return None
    def reconcile_final_output_directories(self):return {'publicDouble':True,'complete':False}
   class Pipeline:
    def __init__(self,*args):pass
    def run(self,client):
     if mode=='body':raise body
     return {'kind':'PUBLIC_NO_SDK_RESULT','sdkArtifactsAccepted':False}
   def install(*args):
    if mode=='early':raise body
   def module(ref,raw,name):return types.SimpleNamespace(OwnedIO=PublicIO)if name=='sdk300_io'else types.SimpleNamespace(Pipeline=Pipeline)if name=='sdk300_provider'else types.SimpleNamespace()
   life={'start':ctx['start'],'install_entry':install,'execute_module':module,'bind_io':lambda *a:None,'finalize_entry':lambda p:{'passed':p is None,'constructorDenials':[],'publicDouble':True}}
   class OS:
    def __getattr__(self,name):return getattr(os,name)
    def fstat(self,fd):charge(obs=1);return os.fstat(fd)
    def lstat(self,p):charge(obs=1);return os.lstat(p)
    def read(self,fd,n):need(fd in owned and n<=8388608-snapshot()['readBytes'],'PUBLIC_READ_PREFLIGHT');raw=os.read(fd,n);charge(len(raw));return raw
    def close(self,fd):
     need(fd in owned,'PUBLIC_DESCRIPTOR_OWNER');trace.append(('fd',fd));os.close(fd);owned.remove(fd)
     if fd==expected_entry[0]and mode=='body':raise after_close
   scope={'__name__':'PUBLIC_COMPLETE_ENTRY','SDK300_ENTRY_LIFE':life};exec(compile(ast.Module(body=entry_nodes,type_ignores=[]),ctx['entryRef']['path'],'exec'),scope);scope['os']=OS()
   def output(value):
    writes.append(value)
    if mode in('body','control'):raise publication
   scope['print']=output;sys.argv=['-',str(qfd),qref['sha256'],str(qref['sizeBytes']),str(mfd),mref['sha256'],str(mref['sizeBytes'])];os.environ.update(dict(zip(envkeys,(str(ctx['end']),'ROOT_REVIEWED_SDK300_ONCE','8388608','5000','0','0'))));caught=None
   try:scope['run']()
   except (Exception,KeyboardInterrupt,SystemExit,GeneratorExit)as error:
    if error is not(body if mode in('early','body')else control):raise
    caught=error
   finally:
    sys.argv=original_argv;original_argv[:]=original_values
    for key,value in oldenv.items():
     if value is None:os.environ.pop(key,None)
     else:os.environ[key]=value
   for fd in expected_entry+([]if mode=='early'else extra):
    charge(obs=1);missing=None
    try:os.fstat(fd)
    except OSError as error:missing=error
    need(type(missing)is OSError and missing.errno==9,'ACTUAL_ENTRY_AND_IO_DESCRIPTOR_ABSENCE')
   need(caught is(body if mode in('early','body')else control),'ENTRY_PRIMARY_OR_CONTROL_IDENTITY');need([r[1]for r in trace if type(r)is tuple]==expected_entry,'ENTRY_ALL_INHERITED_CLOSE_ATTEMPTS');need(len(writes)==1,'ENTRY_PUBLICATION_ATTEMPT')
   if mode!='early':need(trace.index('stdin')<trace.index('stdout')<trace.index('artifact'),'REAL_IO_CLOSE_ALL_CALLBACKS')
   es=getattr(caught,'caseops_entry_cleanup_errors',());need(mode=='early'or any(e is control for phase,e in es),'ACTUAL_CONTROL_RETAINED_SEPARATELY');need(mode=='early'or any(e is publication for phase,e in es),'PUBLICATION_ERROR_CANNOT_REPLACE_SELECTED')
   return {'mode':mode,'passed':True,'realFunctions':['complete-entry-run-with-helpers','OwnedIO.close','defer_input_finals'],'doubles':['module','IO-init','Java','Pipeline','runtime-final','late-output','publication'],'producerModulesExecuted':False,'privateRuntimeExecuted':False,'subjectCountersSynthetic':True,'outerPhysicalCountersNotReset':True}
  finally:
   sys.argv=original_argv;original_argv[:]=original_values
   for key,value in oldenv.items():
    if value is None:os.environ.pop(key,None)
    else:os.environ[key]=value
   for fd in list(owned):
    try:os.close(fd)
    except OSError as error:
     if error.errno!=9:raise
    owned.remove(fd)
 entry_scenarios=[entry_vector(mode)for mode in('early','body','control')];cases.append({'id':'late-input-final-failure-preserves-primary-and-all-closes','passed':True,'completeRunLexicalScope':True,'scenarios':entry_scenarios})
 cleanup_scope={'__name__':'PUBLIC_ARCHIVE_CLEANUP','ExitStack':__import__('contextlib').ExitStack}
 load(ctx['archiveRaw'],ctx['archiveRef'],('account_failed_decoded_read','_min_activate','provider_release_scope'),cleanup_scope)
 class Refusal(ValueError):pass
 cleanup_scope['Refusal']=Refusal;cleanup_scope['require']=need
 body=RuntimeError('PUBLIC_DECODE_BODY');control=KeyboardInterrupt('PUBLIC_ACCOUNT_CONTROL')
 def fail_account(n):raise control
 cleanup_scope['account_failed_decoded_read'](types.SimpleNamespace(decoded=fail_account),7,body);need(body.caseops_accounting_errors==(control,)and body.caseops_decode_failures==[{'requestedBytes':7,'conservativelyChargedBytes':0,'exactDecodedBytesKnown':False,'accountingFailure':{'errorClass':'KeyboardInterrupt','code':'ACCOUNTING_EXCEPTION'}}],'ACTUAL_ACCOUNTING_BODY_CONTROL_RETAINED')
 trace=[]
 def min_fail(arc):raise body
 def close_fail():trace.append('min-close');raise control
 cleanup_scope['_min_live']=min_fail;caught=None
 try:cleanup_scope['_min_activate'](types.SimpleNamespace(close=close_fail))
 except type(body) as e:caught=e
 need(caught is body and body.caseops_archive_cleanup_errors==(control,)and trace==['min-close'],'ACTUAL_MIN_PRIMARY_CLOSE_IDENTITY')
 for with_body in(True,False):
  p=types.SimpleNamespace(cache={});calls=[];first=RuntimeError('PUBLIC_RELEASE_FIRST');second=KeyboardInterrupt('PUBLIC_RELEASE_SECOND')
  def release(role):
   calls.append(role);p.cache.pop(role)
   if role=='first':raise first
   raise second
  p.release=release;caught=None
  try:
   with cleanup_scope['provider_release_scope'](p):
    p.cache.update(first=object(),second=object())
    if with_body:raise body
  except type(body) as e:caught=e
  need(caught is(body if with_body else first)and calls==['first','second']and p._release_attempts==tuple(calls)and p._release_errors==(('first',first),('second',second))and not p.cache,'ACTUAL_EXIT_TIME_ROLE_DRAIN_PRIMARY_FIRST')
 load(ctx['providerRaw'],ctx['providerRef'],('run',),cleanup_scope);p=types.SimpleNamespace(cache={},a=types.SimpleNamespace(provider_release_scope=cleanup_scope['provider_release_scope']));calls=[]
 def prepare(client):p.cache.update(first=1,second=2);raise body
 def release(role):calls.append(role);p.cache.pop(role);raise control
 p.prepare_all=prepare;p.release=release;caught=None
 try:cleanup_scope['run'](p,None)
 except type(body) as e:caught=e
 need(caught is body and calls==['first','second']and not p.cache,'ACTUAL_PROVIDER_RUN_EXACT_SCOPE_DELEGATION')
 obj=io.OwnedIO.__new__(io.OwnedIO);obj.java=None;obj.outputs={0:{'file':types.SimpleNamespace(close=fail_account)}};obj.files=[];obj.close_errors=[]
 def ordinary_close():raise body
 obj.outputs[0]['file'].close=ordinary_close;returned=obj.close();need(returned is obj.close_errors and returned==[{'phase':'artifact-stream-close','type':'RuntimeError'}],'ORDINARY_CLOSE_ROW_RETURN_PRESERVED')
 cases[-1]['archiveCleanup']={'accounting':True,'minClose':True,'exitTimeDrain':True,'realFunctions':['account_failed_decoded_read','_min_activate','provider_release_scope','Pipeline.run','OwnedIO.close'],'doubles':['budget.decoded','_min_live','arc.close','cache.release','Pipeline.prepare_all','require','Refusal']}

 output_root=root/'late-output-fd';charge(obs=3);output_root.mkdir(mode=0o700);left=output_root/'left';right=output_root/'right';left.mkdir(mode=0o700);right.mkdir(mode=0o700);fds=[];paths=[];old_os=io.os;visited={};completed=[];mutated=[]
 try:
  for parent in(left,right):
   p=parent/'PUBLIC.data';charge(obs=3);fd=os.open(p,os.O_RDWR|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600);fds.append(fd);need(os.write(fd,b'PUBLIC')==6,'OUTPUT_FIXTURE_WRITE');os.fsync(fd);paths.append(p)
  obj=io.OwnedIO.__new__(io.OwnedIO);obj.root=output_root;obj.end=ctx['end'];obj.reads=obj.observations=0;obj.read_limit=1073741824;obj.observation_limit=5000;charge(obs=5);obj.dirs={p:p.lstat()for p in(output_root,left,right)};obj.outputs={i:{'path':p,'fd':fd,'frame':frame(os.fstat(fd))}for i,(p,fd)in enumerate(zip(paths,fds,strict=True))};original_charge=obj.charge
  def metered(n=0,obs=0):charge(n,obs);return original_charge(n,obs)
  obj.charge=metered
  class Directory:
   def __init__(self,p):self.path=p;self.real=None
   def __enter__(self):self.real=os.scandir(self.path);visited[self.path]=visited.get(self.path,0)+1;return self.real
   def __exit__(self,*args):
    self.real.close()
    if self.path in(left,right)and visited[self.path]==2:
     completed.append(self.path)
     if len(completed)==2:
      fd=fds[0];charge(obs=2);before=frame(os.fstat(fd));os.lseek(fd,0,os.SEEK_END);need(os.write(fd,b'X')==1,'LATE_OUTPUT_FD_MUTATION');os.fsync(fd);need(frame(os.fstat(fd))!=before,'REAL_FD_METADATA_CHANGED');mutated.append(True)
  class Proxy:
   def __getattr__(self,k):return getattr(os,k)
  proxy=Proxy();proxy.scandir=lambda p:Directory(p);io.os=proxy;caught=None
  try:obj.reconcile_output_namespace()
  except Exception as e:caught=e
  finally:io.os=old_os
  need(type(caught)is io.IoRefusal and caught.args==('FINAL_ACKNOWLEDGED_OUTPUT_DESCRIPTOR_FRAME',)and mutated==[True],'LATE_OUTPUT_FINAL_PAIR_STILL_REQUIRED');cases.append({'id':'output-final-descriptor-pair-rejects-change-after-both-path-passes','passed':True})
 finally:
  io.os=old_os;done(fds)
 base={'__name__':'PUBLIC_COMMON_RUNTIME','__file__':ctx['baseRef']['path']};exec(compile(ctx['baseRaw'],ctx['baseRef']['path'],'exec'),base);original_base=base['OfflineStdlibGuard'];unknown=b'PUBLIC_ORIGINAL_RETURN';delegations=[]
 class PublicBase:
  def __init__(self,binding,clock,charge):
   self.binding=binding;self.clock=clock;self.charge=charge;self.closed=False;cells=dict(zip(self.read_verified.__func__.__code__.co_freevars,[c.cell_contents for c in self.read_verified.__func__.__closure__]));known=cells['known'];self.allowed_refs={p:{'path':p,'sha256':r[1],'sizeBytes':r[2],**({'frame':list(r[3])}if p.startswith(binding['runtimePrefix']+'/')else{})}for p,r in known.items()}
  def read_verified(self,ref,maximum=1048576,retain=True):delegations.append((self,ref,maximum,retain));return unknown
  def _charge(self,read_bytes=0,observations=0):self._check();self.charge(read_bytes=read_bytes,observations=observations)
 private_base=dict(base);private_base['OfflineStdlibGuard']=PublicBase;adapter={'__name__':'PUBLIC_RUNTIME47_VECTOR','__file__':ctx['adapterRef']['path'],'BASE_GUARD05':private_base};exec(compile(ctx['adapterRaw'],ctx['adapterRef']['path'],'exec'),adapter);binding=ctx['runtimeBinding'];binding={**binding,'diagnosticRole':'sdk300-worker','originalStart':ctx['start'],'absoluteBodyEnd':ctx['end']}
 def billed(*,read_bytes=0,observations=0):charge(read_bytes,observations)
 guard=adapter['DiagnosticRuntimeGuard'](binding,clock=clock,charge=billed,constructor_check=lambda *a:None,runtime_envelope=ctx['runtimeEnvelope']);ref=binding['rootRoleAcceptance'];raw=guard.read_verified(ref);need(type(raw)is bytes and guard.read_verified(ref)is raw and guard.read_verified(ref,retain=False)is None,'ACTUAL_RUNTIME47_KNOWN_RETURN_IDENTITY');before=len(delegations)
 def refusal(call,code):
  caught=None
  try:call()
  except Exception as e:caught=e
  need(type(caught)is adapter['OfflineGuardRefusal']and caught.args==(code,),'RUNTIME47_EXPECTED_EXACT_REFUSAL');return caught
 refusal(lambda:guard.read_verified(ref,maximum=ref['sizeBytes']-1),'EXACT_RUNTIME47_KNOWN_REFERENCE');refusal(lambda:guard.read_verified({**ref,'sha256':'0'*64}),'EXACT_RUNTIME47_KNOWN_REFERENCE');refusal(lambda:guard.read_verified({**ref,'sizeBytes':True}),'EXACT_RUNTIME47_KNOWN_REFERENCE');refusal(lambda:guard.read_verified({**ref,'extra':1}),'EXACT_RUNTIME47_KNOWN_REFERENCE');refusal(lambda:guard.read_verified.__func__(object(),ref),'EXACT_RUNTIME47_RECEIVER');need(len(delegations)==before,'KNOWN_BAD_REFERENCE_NEVER_DELEGATED');unknown_ref={'path':'/PUBLIC/UNKNOWN','sizeBytes':1,'sha256':'0'*64};need(guard.read_verified(unknown_ref,maximum=17,retain=False)is unknown and delegations[-1]==(guard,unknown_ref,17,False),'UNKNOWN_ORIGINAL_SIGNATURE_AND_RETURN');bad_type={'path':[]};need(guard.read_verified(bad_type)is unknown and delegations[-1][1]is bad_type,'INVALID_UNKNOWN_ORIGINAL_DELEGATION')
 source_ref=next(r for p,r in guard.allowed_refs.items()if p.startswith(binding['runtimePrefix']+'/'));bad_frame={**source_ref,'frame':list(source_ref['frame'])};bad_frame['frame'][0]=str(int(bad_frame['frame'][0])+1);refusal(lambda:guard.read_verified(bad_frame,maximum=8388608),'EXACT_RUNTIME47_KNOWN_REFERENCE')
 guard.closed=True
 try:refusal(lambda:guard.read_verified(ref),'ORIGINAL_OFFLINE_BODY_END')
 finally:guard.closed=False
 sentinel=RuntimeError('PUBLIC_CLOCK_SENTINEL');old_clock=guard.clock
 def stop():raise sentinel
 guard.clock=stop;caught=None
 try:guard.read_verified(ref)
 except type(sentinel) as e:caught=e
 finally:guard.clock=old_clock
 need(caught is sentinel,'RUNTIME47_ORIGINAL_CLOCK_EXCEPTION_IDENTITY')
 z=sys.modules['zlib'];b64=__import__('base64');names=list(adapter['_CORE6'])+['source:'+name for name in adapter['_RUNTIME41']]
 def envelope(raw):
  packed=z.compress(raw,9);return {'kind':'SDK300_RUNTIME47_DATA_V1','plainBytes':len(raw),'plainSha256':hashlib.sha256(raw).hexdigest(),'compressedBytes':len(packed),'data':b64.b64encode(packed).decode('ascii')}
 tiny=envelope(b'PUBLIC');packed=b64.b64decode(tiny['data']);extra={**tiny,'compressedBytes':len(packed)+1,'data':b64.b64encode(packed+b'X').decode('ascii')};refusal(lambda:adapter['_runtime47'](binding,extra,billed),'RUNTIME47_WHOLE_DATA_SHA_EOF');short={**tiny,'compressedBytes':len(packed)-1,'data':b64.b64encode(packed[:-1]).decode('ascii')};refusal(lambda:adapter['_runtime47'](binding,short,billed),'RUNTIME47_WHOLE_DATA_SHA_EOF')
 row={'path':'/PUBLIC','sizeBytes':1,'sha256':hashlib.sha256(b'X').hexdigest()};manifest={'kind':'SDK300_RUNTIME47_MEMBERS_V1','members':[{'name':name,'ref':dict(row),'frame':['0']*9}for name in names]}
 def pack_manifest(value):
  text=json.dumps(value,separators=(',',':')).encode();return envelope(len(text).to_bytes(4,'big')+text+b'X'*47)
 refusal(lambda:adapter['_runtime47'](binding,pack_manifest(manifest),billed),'EXACT_RUNTIME47_CORE_REFERENCE');manifest['members'][0]['ref']['sha256']='0'*64;refusal(lambda:adapter['_runtime47'](binding,pack_manifest(manifest),billed),'RUNTIME47_MEMBER_SHA');manifest['members'][0]['name']='PUBLIC_WRONG';refusal(lambda:adapter['_runtime47'](binding,pack_manifest(manifest),billed),'EXACT_RUNTIME47_MEMBER_ORDER');refusal(lambda:adapter['_runtime47'](binding,{**tiny,'extra':1},billed),'EXACT_RUNTIME47_ENVELOPE')
 original=RuntimeError('PUBLIC_CHARGE_SENTINEL');caught=None
 def charge_refusal(**kwargs):raise original
 try:adapter['_runtime47'](binding,tiny,charge_refusal)
 except type(original) as e:caught=e
 need(caught is original and base['OfflineStdlibGuard']is original_base,'CODEC_CHARGE_IDENTITY_AND_PRODUCTION_BASE_UNCHANGED');guard.closed=True;cases.append({'id':'runtime47-fixed-members-issuer-receiver-and-original-delegation-guards','passed':True,'syntheticBaseOnly':True,'realCommonBaseMutation':False,'filesystemOrProcessPermissionGranted':False})
 helper_tree=ast.parse(ctx['helperRaw']);checks=[n for n in ast.walk(helper_tree)if type(n)is ast.Call and type(n.func)is ast.Name and n.func.id=='_need'and len(n.args)==2 and type(n.args[1])is ast.Constant and n.args[1].value=='EXACT_RAW_HELPER_LITERAL_BYTES'];need(len(checks)==1,'EXACT_HELPER_LITERAL_PREDICATE');predicate=compile(ast.Expression(body=checks[0].args[0]),ctx['helperRef']['path'],'eval');raw=ctx['helperRaw'];need(eval(predicate,{'helper_raw':raw}),'REAL_HELPER_LITERAL_POSITIVE');literal='raw=rb'+chr(39)*3+raw.decode('ascii')+chr(39)*3+'\n';value=ast.literal_eval(ast.parse(literal).body[0].value);need(type(value)is bytes and value==raw and hashlib.sha256(value).hexdigest()==ctx['helperRef']['sha256'],'REAL_HELPER_LITERAL_ROUNDTRIP')
 for bad in(raw+b'\0',raw+b'\r',raw+chr(39).encode()*3+b'\n',raw[:-1],raw+b'\\'):
  need(not eval(predicate,{'helper_raw':bad}),'RAW_HELPER_LITERAL_NEGATIVE')
 cases.append({'id':'verified-helper-source-literal-roundtrip-and-format-refusals','passed':True});clock();return cases

old=fixture(OLD,'old-real-tree',True);need(old['proof']['complete']is True and old['error']is None,'OLD_REAL_LATE_INSERT_RED_REQUIRED');results.append({'id':'old-canonical-namespace-real-late-insert-escapes-red','passed':True,'observations':old['observations']})
new=fixture(NEW,'new-real-tree',True);need(type(new['error'])is NEW.IoRefusal and new['errorCode']=='GLOBAL_FINAL_EVERY_OUTPUT_DIRECTORY9','NEW_REAL_LATE_INSERT_REFUSED');results.append({'id':'new-canonical-namespace-real-late-insert-refused','passed':True,'observations':new['observations']})
positive=fixture(NEW,'new-positive-tree',False);need(positive['error']is None and positive['proof']=={'complete':True,'uniqueFiles':2,'uniqueDirectories':3,'bothNamespaceAndFinalMetadataObservationsPassed':True},'NEW_COMPLETE_POSITIVE_PRESERVED');results.append({'id':'new-canonical-positive-complete-namespace-preserved','passed':True,'observations':positive['observations']})
late=fixture(NEW,'new-late-after-guard-tree',False,True);need(late['lateRefused']is True,'LATE_AFTER_GUARD_WORKFLOW_REQUIRED');results.append({'id':'new-canonical-late-insert-after-guard-work-refused','passed':True,'observations':late['observations']})
result={'kind':'ACTUAL_CANONICAL_SDK_NAMESPACE_GLOBAL_DIRECTORY_CONTROLS','passed':len(results)==4 and all(r['passed']for r in results),'testsRun':4,'sourceLedger':counts,'fixtureCleanupErrors':[],'clockSeconds':time.monotonic()-START,'cases':results,'oldRedObserved':True,'metadataFabricated':False,'localOSProxiesRestored':True,'allPublicFileDescriptorsClosed':True,'fixtureFilesRetained':True,'sdkAcceptance':False};raw=(json.dumps(result,separators=(',',':'))+'\n').encode();need(len(raw)<=65536,'NAMESPACE_NATIVE64K');NAMESPACE_CONTROL['record_result'](result)
