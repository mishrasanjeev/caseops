"""Public, offline control-flow matrix for the durable runtime cleanup derivative."""
import ast,errno,hashlib,io,json,os,pathlib,stat,sys,tempfile,time,types,unittest
from contextlib import ExitStack
FIELDS=('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns')
def frame(s):return tuple(getattr(s,k)for k in FIELDS)
def need(ok,code):
 if not ok:raise RuntimeError(code)
class FalsyError(Exception):
 def __bool__(self):return False
class FalsyControl(BaseException):
 def __bool__(self):return False
VECTORS=('ordinary','falsy','keyboard','exit','control','success')
def problem(kind):
 return {'ordinary':lambda:RuntimeError('PUBLIC_ORDINARY'),'falsy':lambda:FalsyError('PUBLIC_FALSY'),'keyboard':lambda:KeyboardInterrupt('PUBLIC_KEYBOARD'),'exit':lambda:SystemExit('PUBLIC_EXIT'),'control':lambda:FalsyControl('PUBLIC_CONTROL'),'success':lambda:None}[kind]()
def observed(fn):
 errors=[];result=None
 with ExitStack()as stack:
  stack.push(lambda t,e,b:e is None or(errors.append(e),True)[1]);result=fn()
 return (errors[0]if errors else None),result
def choose_body(body,fn):
 try:
  if body is not None:raise body
 finally:fn()
def select(text,names,scope):
 tree=ast.parse(text);nodes=[n for n in ast.walk(tree)if type(n)is ast.FunctionDef and n.name in names]
 if names==('close',):nodes=[m for n in ast.walk(tree)if type(n)is ast.ClassDef and n.name=='OwnedIO'for m in n.body if type(m)is ast.FunctionDef and m.name=='close']
 need(len(nodes)==len(names)and {n.name for n in nodes}==set(names)and all(not n.decorator_list for n in nodes),'EXACT_COMPLETE_METHOD_SELECTION')
 exec(compile(ast.Module(body=nodes,type_ignores=[]),'held-durable-sdk-source','exec'),scope);return scope
class OSProxy:
 def __init__(self,first=None):self.first=first;self.closed=[]
 def __getattr__(self,k):return getattr(os,k)
 def close(self,fd):
  os.close(fd);self.closed.append(fd)
  if len(self.closed)==1 and self.first is not None:raise self.first
class CleanupControls(unittest.TestCase):
 def setUp(self):self.temporary=tempfile.TemporaryDirectory(prefix='caseops-public-cleanup-');self.root=pathlib.Path(self.temporary.name)
 def tearDown(self):self.temporary.cleanup()
 def descriptors(self,label):
  base=self.root/label;base.mkdir(mode=0o700);rows=[]
  for i in range(3):
   p=base/('PUBLIC_'+str(i));fd=os.open(p,os.O_RDWR|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600);os.write(fd,b'PUBLIC');rows.append((fd,p,frame(os.fstat(fd))))
  return rows
 def closed(self,rows):
  for fd,*unused in rows:
   with self.assertRaises(OSError)as caught:os.fstat(fd)
   self.assertEqual(caught.exception.errno,errno.EBADF)
 def test_owner_close_preserves_rows_and_all_closes(self):
  for kind in VECTORS:
   with self.subTest(vector=kind):
    error=problem(kind);rows=self.descriptors('owner-'+kind);proxy=OSProxy(error);scope={'ExitStack':ExitStack,'_OWNER_ERRORS':[],'OPEN':[r[0]for r in rows],'CLOSE':[],'os':proxy}
    select(TEXTS['owner'],('owner_attempt','owner_choose','close'),scope)
    for fd,_,_ in rows:scope['close'](fd)
    caught,_=observed(lambda:scope['owner_choose'](None));self.assertIs(caught,error if error is not None and not isinstance(error,Exception)else None);self.closed(rows);self.assertEqual(proxy.closed,[r[0]for r in rows]);self.assertEqual(scope['OPEN'],[])
    self.assertEqual(scope['CLOSE'],[]if error is None else[{'fd':rows[0][0],'type':type(error).__name__,'errno':None}])
    if error is not None:self.assertIs(scope['_OWNER_ERRORS'][0][1],error)
    body=FalsyError('PUBLIC_BODY');scope['owner_choose'](body);self.assertTrue(error is None or any(type(error).__name__ in n for n in body.__notes__))
 def test_owner_terminal_attempts_preserve_pending_object(self):
  for kind in VECTORS:
   with self.subTest(vector=kind):
    error=problem(kind);body=FalsyControl('PUBLIC_PENDING_BODY');attempts=[];scope={'ExitStack':ExitStack,'_OWNER_ERRORS':[],'CLOSE':[],'runtime_errors':[],'failure':None,'terminal':{'passed':True}}
    select(TEXTS['owner'],('owner_attempt','owner_choose'),scope)
    def cleanup():
     for phase in('runtime-final','input-final','rss','counter','publication'):
      with scope['owner_attempt'](phase):
       attempts.append(phase)
       if error is not None:raise error
     scope['owner_choose'](body)
    caught,_=observed(lambda:choose_body(body,cleanup));self.assertIs(caught,body);self.assertEqual(attempts,['runtime-final','input-final','rss','counter','publication']);self.assertEqual(len(scope['_OWNER_ERRORS']),0 if error is None else 5)
    if error is not None:self.assertTrue(all(e is error for phase,e in scope['_OWNER_ERRORS']))
 def lifecycle(self,key):
  for kind in VECTORS:
   with self.subTest(vector=kind):
    error=problem(kind);rows=self.descriptors(key+'-'+kind);calls=[];scope={'os':os,'_need':need};select(TEXTS[key],('finalize_inputs',),scope)
    def charge(**kw):
     calls.append(kw)
     if len(calls)==1 and error is not None:raise error
    g={'HELD':rows,'PARENTS':{},'frame':frame,'stat':stat,'charge':charge}
    caught,report=observed(lambda:scope['finalize_inputs'](g));self.assertEqual(len(calls),3)
    if error is not None and not isinstance(error,Exception):self.assertIs(caught,error);report=error.caseops_input_final_report
    else:self.assertIsNone(caught)
    self.assertEqual(report['errors'],[]if error is None else[{'phase':'held-final','index':0,'type':type(error).__name__}]);self.assertEqual(report['passed'],error is None)
    calls.clear();body=FalsyError('PUBLIC_BODY');g['OWNER_PRIMARY']=body;caught,_=observed(lambda:choose_body(body,lambda:scope['finalize_inputs'](g)));self.assertIs(caught,body);self.assertEqual(len(calls),3);self.assertEqual(body.caseops_input_final_errors,()if error is None else(error,))
    for fd,_,_ in rows:os.close(fd)
    self.closed(rows)
 def test_runtime_input_finalizer_controls(self):self.lifecycle('lifecycle')
 def test_fixture_input_finalizer_controls(self):self.lifecycle('old_lifecycle')
 def test_guard_restores_objects_and_closes_after_control(self):
  for kind in VECTORS:
   with self.subTest(vector=kind):
    error=problem(kind);rows=self.descriptors('guard-'+kind)
    class Refusal(RuntimeError):pass
    def original(*a):pass
    def override(*a):pass
    class Base:get_data=original
    class Loader(Base):get_data=override
    fake=types.SimpleNamespace(meta_path=[],path=[],path_hooks=[],argv=[],path_importer_cache={});external=types.SimpleNamespace(_path_stat=override)
    scope={'ExitStack':ExitStack,'_need':need,'_frame':frame,'os':os,'sys':fake,'_machinery':types.SimpleNamespace(SourceFileLoader=Loader),'_external':external,'OfflineGuardRefusal':Refusal};select(TEXTS['guard'],('finalize',),scope)
    o=types.SimpleNamespace(closed=False,report=None,cache_fd=None,active=False,held={str(i):{'fd':fd,'path':str(path),'frame':before}for i,(fd,path,before)in enumerate(rows)},parents={},loader_override=override,original_get_data=original,loader_owned=False,stat_override=override,original_path_stat=original,role_path=None,role_hooks=None,role_importers=None,platform_facts=[],cache_requests=[],denied=[],_charge=lambda **kw:None)
    for attr,own,vals in(('meta_path','original_meta','meta_values'),('path','original_path','original_path_values'),('path_hooks','original_hooks','original_hook_values'),('argv','original_argv','original_argv_values')):setattr(o,own,getattr(fake,attr));setattr(o,vals,())
    o.original_importers=fake.path_importer_cache;o.original_importer_values={};calls=[]
    def metadata():
     calls.append(True)
     if error is not None:raise error
     return {'public':True}
    o.expected=True;o._runtime_metadata=metadata;body=FalsyError('PUBLIC_BODY');caught,report=observed(lambda:scope['finalize'](o,body));self.assertIsNone(caught);self.assertIs(body.guardReport,report);self.assertEqual(calls,[True]);self.assertEqual(o.cleanup_actual_errors,()if error is None else(error,));self.assertTrue(o.closed);self.closed(rows);self.assertNotIn('get_data',Loader.__dict__);self.assertIs(Loader.get_data,original);self.assertIs(external._path_stat,original)
    for attr,own in(('meta_path','original_meta'),('path','original_path'),('path_hooks','original_hooks'),('argv','original_argv')):self.assertIs(getattr(fake,attr),getattr(o,own));self.assertEqual(getattr(fake,attr),[])
    self.assertEqual(report['errors'],[]if error is None else[{'phase':'final-reconciliation','type':type(error).__name__,'message':str(error)if isinstance(error,Exception)else'CONTROL_FLOW_INTERRUPTION'}])

    rows2=self.descriptors('guard-free-'+kind);o.held={str(i):{'fd':fd,'path':str(path),'frame':before}for i,(fd,path,before)in enumerate(rows2)};o.closed=False;o.report=None;Loader.get_data=override;external._path_stat=override
    caught,report=observed(lambda:scope['finalize'](o));self.closed(rows2);self.assertNotIn('get_data',Loader.__dict__)
    if error is None:self.assertIsNone(caught);self.assertTrue(report['passed'])
    elif isinstance(error,Exception):self.assertIs(type(caught),Refusal);self.assertIs(caught.report,o.report)
    else:self.assertIs(caught,error);self.assertIs(error.guardReport,o.report)
 def test_old_io_close_preserves_ordinary_contract_and_controls(self):
  for kind in VECTORS:
   with self.subTest(vector=kind):
    error=problem(kind);rows=self.descriptors('io-'+kind);proxy=OSProxy(error);scope={'os':proxy,'subprocess':types.SimpleNamespace(TimeoutExpired=TimeoutError)};select(TEXTS['old_io'],('close',),scope);o=types.SimpleNamespace(java=None,outputs={},files=[r[0]for r in rows],close_errors=[])
    caught,result=observed(lambda:scope['close'](o));self.assertIs(caught,error if error is not None and not isinstance(error,Exception)else None);self.closed(rows);self.assertEqual(proxy.closed,[r[0]for r in rows]);self.assertEqual(o.close_errors,[]if error is None else[{'phase':'descriptor-close','type':type(error).__name__}]);self.assertEqual(o._close_actual_errors,()if error is None else(('descriptor-close',error),))
    if caught is None:self.assertIs(result,o.close_errors)
 def test_namespace_fd_cleanup_preserves_pending_body(self):
  for kind in VECTORS:
   with self.subTest(vector=kind):
    error=problem(kind);rows=self.descriptors('namespace-'+kind);proxy=OSProxy(error);scope={'os':proxy,'sys':sys,'need':need};select(TEXTS['namespace'],('done',),scope);body=FalsyError('PUBLIC_BODY');caught,_=observed(lambda:choose_body(body,lambda:scope['done']([r[0]for r in rows])));self.assertIs(caught,body);self.closed(rows);self.assertEqual(proxy.closed,[r[0]for r in rows]);self.assertEqual(scope['done'].errors,[]if error is None else[error])
 def fixture_final(self,key,body,error,label):
  rows=self.descriptors(label);events=[]
  class Owner:
   def __init__(self,selected):self.files=[r[0]for r in rows];self.reads=0;self.observations=0;self.selected=selected
   def close(self):
    for fd in self.files:os.close(fd);events.append(('close',fd))
    if self.selected is not None:raise self.selected
    return []
  owner=Owner(error);modules={'PUBLIC':object()};fake_sys=types.SimpleNamespace(exception=sys.exception,modules=modules);archive=types.SimpleNamespace(_MIN_ORIG={owner:1});wire=types.SimpleNamespace(_PACK_OWN={owner:1},_PACK_ADMITTED={owner:1})
  scope={'owners':[owner],'loaded':['PUBLIC'],'sys':fake_sys,'os':os,'errno':errno,'body_error':body,'obs_seed':0,'read_seed':0,'packed_owners':[owner],'wire':wire,'archive':archive,'NATIVE_IDS':['PUBLIC_CASE'],'results':[{'id':'PUBLIC_CASE','passed':True}],'denials':[],'budget':types.SimpleNamespace(artifact_written_bytes=0,decoded_bytes=0),'runtime_source_upper':0,'receipts':[{},{}],'tail':0,'packed_path_issued':False,'json':json,'print':lambda value:events.append(('report',value))}
  tree=ast.parse(TEXTS[key]);blocks=[n.finalbody for n in ast.walk(tree)if type(n)is ast.Try and n.finalbody and any(type(x)is ast.Assign and any(type(y)is ast.Name and y.id=='cleanup_errors'for y in x.targets)for x in n.finalbody)]
  need(len(blocks)==1,'EXACT_FIXTURE_FINAL_BLOCK');body_nodes=[]
  if body is not None:body_nodes=[ast.Raise(exc=ast.Name(id='PUBLIC_BODY',ctx=ast.Load()),cause=None)]
  fn=ast.FunctionDef(name='exercise',args=ast.arguments(posonlyargs=[],args=[],kwonlyargs=[],kw_defaults=[],defaults=[]),body=[ast.Global(names=['obs_seed']),ast.Try(body=body_nodes or[ast.Pass()],handlers=[],orelse=[],finalbody=blocks[0])],decorator_list=[]);scope['PUBLIC_BODY']=body;exec(compile(ast.fix_missing_locations(ast.Module(body=[fn],type_ignores=[])),'held-fixture-final','exec'),scope);caught,_=observed(scope['exercise']);self.assertIs(caught,body if body is not None else error);self.closed(rows);self.assertEqual(len([x for x in events if x[0]=='close']),3);self.assertNotIn('PUBLIC',modules)
  if key=='project':self.assertNotIn(owner,archive._MIN_ORIG);self.assertNotIn(owner,wire._PACK_OWN);self.assertNotIn(owner,wire._PACK_ADMITTED);self.assertEqual(len([x for x in events if x[0]=='report']),1)
 def test_distribution_fixture_primary_and_cleanup_selection(self):
  for kind in VECTORS:
   with self.subTest(vector=kind):self.fixture_final('distribution',FalsyError('PUBLIC_BODY'),problem(kind),'dist-body-'+kind);self.fixture_final('distribution',None,problem(kind),'dist-free-'+kind)
 def test_project_fixture_primary_and_cleanup_selection(self):
  for kind in VECTORS:
   with self.subTest(vector=kind):self.fixture_final('project',FalsyError('PUBLIC_BODY'),problem(kind),'project-body-'+kind);self.fixture_final('project',None,problem(kind),'project-free-'+kind)
 def test_complete_sources_compile_and_selected_contracts(self):
  self.assertEqual(set(TEXTS),{"owner","lifecycle","old_lifecycle","guard","old_io","namespace","distribution","project","producer_io","additional_9","additional_10","additional_11","additional_12","additional_13","additional_14","additional_15","additional_16","clock_bridge"})
  for key,text in TEXTS.items():compile(text,key,'exec')
  self.assertEqual(ast.dump(next(n for n in ast.walk(ast.parse(TEXTS['producer_io']))if type(n)is ast.ClassDef and n.name=='OwnedIO').body[-1]),ast.dump(next(n for n in ast.walk(ast.parse(TEXTS['old_io']))if type(n)is ast.ClassDef and n.name=='OwnedIO').body[-1]))
  namespace=ast.parse(TEXTS['namespace']);self.assertEqual(len([n for n in ast.walk(namespace)if type(n)is ast.FunctionDef and n.name=='owner_attempt']),0);self.assertIn("'owner_attempt'),g)",TEXTS['namespace']);self.assertIn("ExitStack=__import__('contextlib').ExitStack,_OWNER_ERRORS=[]",TEXTS['namespace'])
NATIVE_IDS=('test_owner_close_preserves_rows_and_all_closes','test_owner_terminal_attempts_preserve_pending_object','test_runtime_input_finalizer_controls','test_fixture_input_finalizer_controls','test_guard_restores_objects_and_closes_after_control','test_old_io_close_preserves_ordinary_contract_and_controls','test_namespace_fd_cleanup_preserves_pending_body','test_distribution_fixture_primary_and_cleanup_selection','test_project_fixture_primary_and_cleanup_selection','test_complete_sources_compile_and_selected_contracts')
def run_preflight(config,body_end):
 global TEXTS
 TEXTS={};held=[];read=0;observations=0;result=None
 try:
  for key,ref in config['sources'].items():
   need(time.monotonic()<body_end,'ORIGINAL20_DEADLINE');fd=os.open(ref['path'],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK);held.append((fd,ref,None));a=os.fstat(fd);need(stat.S_ISREG(a.st_mode)and a.st_uid==os.getuid()and a.st_nlink==1 and 0<a.st_size==ref['sizeBytes']<=32768 and frame(a)==frame(pathlib.Path(ref['path']).lstat()),'SOURCE_OWNED_DESCRIPTOR');raw=os.pread(fd,a.st_size,0);read+=len(raw);observations+=3;need(len(raw)==a.st_size and hashlib.sha256(raw).hexdigest()==ref['sha256']and frame(a)==frame(os.fstat(fd))==frame(pathlib.Path(ref['path']).lstat()),'SOURCE_SAME_FD_SHA9');held[-1]=(fd,ref,frame(a));TEXTS[key]=raw.decode('utf-8','strict');compile(TEXTS[key],ref['path'],'exec')
  suite=unittest.TestSuite(CleanupControls(name)for name in NATIVE_IDS);log=io.StringIO();runner=unittest.TextTestRunner(stream=log,verbosity=2);result=runner.run(suite);need(result.testsRun==len(NATIVE_IDS)and not result.skipped,'EXACT10_NATIVE_CASES');failed={getattr(test,'test_case',test)._testMethodName for test,detail in result.failures+result.errors};checks=[{'id':name,'passed':name not in failed}for name in NATIVE_IDS];return {'passed':result.wasSuccessful(),'checks':checks,'testsRun':result.testsRun,'failures':len(result.failures),'errors':len(result.errors),'nativeLog':log.getvalue(),'vectors':list(VECTORS),'newMatrixOnly':True,'producer54Requalified':False,'native83Credit':False,'uniqueSelectedSourceCount':len(TEXTS),'uniqueCompiledSourceCount':len(TEXTS),'heldSourceDescriptors':len(held),'readBytes':read,'metadataObservations':observations+2*len(held),'originalBodySeconds':20}
 finally:
  errors=[]
  for fd,ref,before in held:
   with ExitStack()as stack:
    stack.push(lambda t,e,b:e is None or(errors.append(e),True)[1]);need(before is not None and before==frame(os.fstat(fd))==frame(pathlib.Path(ref['path']).lstat()),'GLOBAL_FINAL_EVERY_HELD_SOURCE9')
  for fd,ref,before in held:
   with ExitStack()as stack:stack.push(lambda t,e,b:e is None or(errors.append(e),True)[1]);os.close(fd)
  need(read<=8388608 and observations+2*len(held)<=50000 and time.monotonic()<body_end,'ORIGINAL_MATRIX_CAPS')
  if errors:raise errors[0]
