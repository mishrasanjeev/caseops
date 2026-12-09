"""Public, offline control-flow matrix for the durable runtime cleanup derivative."""
import ast,errno,hashlib,io,json,os,pathlib,stat,sys,tempfile,time,types,unittest
from contextlib import ExitStack,contextmanager
FIELDS=('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns')
def frame(s):return tuple(getattr(s,k)for k in FIELDS)
def need(ok,code):
 if not ok:raise RuntimeError(code)
@contextmanager
def registered_fd(path,flags,mode,files):
 fd=None
 try:
  fd=os.open(path,flags,mode)
  yield fd
 except BaseException as primary:
  if fd is not None and fd not in files:
   try:os.close(fd)
   except BaseException as separate:primary.add_note('Separate descriptor registration cleanup: '+type(separate).__name__)
  raise
def cleanup_capture(errors):
 stack=ExitStack();stack.push(lambda t,e,b:e is None or(errors.append(e),True)[1]);return stack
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
 need(len(nodes)==len(names)and {n.name for n in nodes}==set(names)and all(not n.decorator_list or names in(('registered_fd',),('registered_source',))and len(n.decorator_list)==1 and type(n.decorator_list[0])is ast.Name and n.decorator_list[0].id=='contextmanager'for n in nodes),'EXACT_COMPLETE_METHOD_SELECTION')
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
  base=self.root/label;base.mkdir(mode=0o700);rows=[];files=[]
  try:
   for i in range(3):
    p=base/('PUBLIC_'+str(i))
    with registered_fd(p,os.O_RDWR|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,files)as fd:
     files.append(fd);os.write(fd,b'PUBLIC');rows.append((fd,p,frame(os.fstat(fd))))
   return rows
  except BaseException as primary:
   for fd in files:
    try:os.close(fd)
    except BaseException as separate:primary.add_note('Separate fixture descriptor cleanup: '+type(separate).__name__)
   raise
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
  modules=[]
  for key in('old_io','producer_io'):
   module=types.ModuleType('public_namespace_'+key);exec(compile(TEXTS[key],key,'exec'),vars(module));modules.append(module)
  ledger={'observations':0,'readBytes':0}
  def charge(n=0,obs=0):
   ledger['observations']+=obs;ledger['readBytes']+=n;need(ledger['observations']<=20000 and ledger['readBytes']<=8388608 and time.monotonic()<self.body_end,'ORIGINAL_NAMESPACE_MATRIX_RESERVATION')
  scope={'NAMESPACE_CONTROL':{'charge':charge,'snapshot':lambda:dict(ledger)},'OUT':self.root,'END':self.body_end,'counts':dict(ledger),'frame':frame,'need':need,'os':os,'stat':stat,'time':time,'OLD':modules[0]};select(TEXTS['namespace'],('fixture',),scope)
  old=scope['fixture'](modules[0],'actual-old-handoff',True);self.assertIsNone(old['error']);self.assertTrue(old['proof']['complete'])
  new=scope['fixture'](modules[1],'actual-new-handoff',True);self.assertIs(type(new['error']),modules[1].IoRefusal);self.assertEqual(new['errorCode'],'GLOBAL_FINAL_EVERY_OUTPUT_DIRECTORY9')
  positive=scope['fixture'](modules[1],'actual-positive-handoff',False);self.assertIsNone(positive['error']);self.assertEqual(positive['proof'],{'complete':True,'uniqueFiles':2,'uniqueDirectories':3,'bothNamespaceAndFinalMetadataObservationsPassed':True})
  late=scope['fixture'](modules[1],'actual-late-handoff',False,True);self.assertTrue(late['lateRefused'])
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
  helpers=[n for n in tree.body if type(n)is ast.FunctionDef and n.name=='capture'];need(len(helpers)==1,'EXACT_FIXTURE_CLEANUP_COLLECTOR')
  fn=ast.FunctionDef(name='exercise',args=ast.arguments(posonlyargs=[],args=[],kwonlyargs=[],kw_defaults=[],defaults=[]),body=[ast.Global(names=['obs_seed']),*helpers,ast.Try(body=body_nodes or[ast.Pass()],handlers=[],orelse=[],finalbody=blocks[0])],decorator_list=[]);scope['PUBLIC_BODY']=body;exec(compile(ast.fix_missing_locations(ast.Module(body=[fn],type_ignores=[])),'held-fixture-final','exec'),scope);caught,_=observed(scope['exercise']);self.assertIs(caught,body if body is not None else error);self.closed(rows);self.assertEqual(len([x for x in events if x[0]=='close']),3);self.assertNotIn('PUBLIC',modules)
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
  scope={'os':os,'contextmanager':contextmanager};select(TEXTS['old_io'],('registered_fd',),scope)
  openers=[('fixture',registered_fd),('old-io',scope['registered_fd'])]
  for key in('producer_io','lifecycle'):
   current={'os':os,'contextmanager':contextmanager};select(TEXTS[key],('registered_fd',),current);opener=current['registered_fd']
   if key=='lifecycle':opener=lambda path,flags,mode,files,held=opener:held(path,flags,files,mode)
   openers.append((key,opener))
  for name,opener in openers:
   for retained in(False,True):
    for kind in VECTORS:
     with self.subTest(registration=name,retained=retained,vector=kind):
      error=problem(kind);seen=[];path=self.root/('registration-'+name+'-'+str(retained)+'-'+kind)
      class Files(list):
       def append(self,fd):
        seen.append(fd)
        if retained:super().append(fd)
        if error is not None:raise error
        if not retained:super().append(fd)
      files=Files()
      def register():
       with opener(path,os.O_RDWR|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,files)as fd:
        files.append(fd);return fd
      caught,fd=observed(register);self.assertIs(caught,error);self.assertEqual(len(seen),1);self.assertEqual(stat.S_IMODE(path.lstat().st_mode),0o600)
      if error is None or retained:
       self.assertEqual(files,[seen[0]]);self.assertTrue(stat.S_ISREG(os.fstat(seen[0]).st_mode));os.close(files.pop())
      else:self.assertEqual(files,[])
      with self.assertRaises(OSError)as closed:os.fstat(seen[0])
      self.assertEqual(closed.exception.errno,errno.EBADF)
  current={'os':os,'contextmanager':contextmanager};select(TEXTS['guard'],('registered_source',),current)
  for retained in(False,True):
   for kind in VECTORS:
    with self.subTest(source_registration=kind,retained=retained):
     error=problem(kind);seen=[];path=self.root/('source-registration-'+str(retained)+'-'+kind);path.write_bytes(b'PUBLIC')
     class Rows(dict):
      def __setitem__(self,key,row):
       seen.append(row)
       if retained:super().__setitem__(key,row)
       if error is not None:raise error
       if not retained:super().__setitem__(key,row)
     rows=Rows()
     def register_source():
      with current['registered_source'](str(path),os.O_RDONLY|os.O_NOFOLLOW,rows)as row:rows[str(path)]=row
     caught,_=observed(register_source);self.assertIs(caught,error);self.assertEqual(len(seen),1);fd=seen[0]['fd']
     if error is None or retained:self.assertIs(rows[str(path)],seen[0]);self.assertTrue(stat.S_ISREG(os.fstat(fd).st_mode));os.close(fd)
     else:self.assertEqual(rows,{})
     with self.assertRaises(OSError)as closed:os.fstat(fd)
     self.assertEqual(closed.exception.errno,errno.EBADF)
  def fixtures(a,w):
   class Archive:
    entries={};_retired_index_rows={};index_fingerprint='ordinary';index_reopens=0
   class Owner:pass
   owner=Owner()
   names=a.QualifiedActiveNames((),Archive(),a._ACTIVE_NAMES_ISSUER)
   minimum=a._MinRows(('ordinary',),bytes(a._MR.size),('ordinary',),'0'*64,a._MIN_CAP)
   row=a._MinRow(minimum,0,a._MIN_CAP)
   frozen=a._FrozenExecutionPlan((),'0'*64,a._EXECUTION_PLAN_ISSUER)
   packed=w._PackedExecutionPlan(('ordinary',),bytes(w._PACK_RECORD.size),(),'0'*64,owner,'kgp',w._PACK_ISSUER)
   packedrow=w._PackedExecutionRow(packed,0,w._PACK_ISSUER)
   cases=[
    ('active-source-names',names,'_entries',a.Refusal,'ACTIVE_SOURCE_NAMES_IMMUTABLE'),
    ('minimum-row',row,'_at',a.Refusal,'IMMUTABLE_MIN_ROW'),
    ('minimum-rows',minimum,'_body',a.Refusal,'IMMUTABLE_MIN_ROWS'),
    ('frozen-plan',frozen,'_rows',a.Refusal,'IMMUTABLE_EXECUTION_PLAN'),
    ('packed-row',packedrow,'_at',w._PackedExecutionRefusal,'IMMUTABLE_PACKED_ROW'),
    ('packed-plan',packed,'_names',w._PackedExecutionRefusal,'IMMUTABLE_PACKED_PLAN')]
   issuers=[
    lambda:a.QualifiedActiveNames((),Archive(),object()),
    lambda:a._MinRow(minimum,0,object()),
    lambda:a._MinRows((),b'',(),'0'*64,object()),
    lambda:a._FrozenExecutionPlan((),'0'*64,object()),
    lambda:w._PackedExecutionRow(packed,0,object()),
    lambda:w._PackedExecutionPlan((),b'',(),'0'*64,owner,'kgp',object())]
   return cases,issuers,owner
  modules=[]
  for key in('additional_10','additional_11'):
   module=types.ModuleType('public_immutable_'+key);module.__file__=key+'.py';exec(compile(TEXTS[key],module.__file__,'exec'),module.__dict__);modules.append(module)
  a,w=modules;cases,issuers,owner=fixtures(a,w)
  self.assertEqual(len(cases),6)
  for case,obj,field,refusal,label in cases:
   with self.subTest(immutable=case):
    witness=object.__getattribute__(obj,field)
    for name in(field,'__control_unknown_attribute'):
     with self.assertRaises(refusal)as denied:delattr(obj,name)
     self.assertIsInstance(denied.exception,AttributeError);self.assertEqual(denied.exception.args,(label,));self.assertIs(object.__getattribute__(obj,field),witness)
     with self.assertRaises(refusal)as denied:setattr(obj,name,object())
     self.assertIs(type(denied.exception),refusal);self.assertNotIsInstance(denied.exception,AttributeError);self.assertEqual(denied.exception.args,(label,));self.assertIs(object.__getattribute__(obj,field),witness)
  for make in issuers:
   with self.assertRaises((a.Refusal,w._PackedExecutionRefusal))as denied:make()
   self.assertNotIsInstance(denied.exception,AttributeError)
  for deny in(lambda:a.require(False,'CONTROL_ORDINARY_REFUSAL'),lambda:w._pack_need(False,'CONTROL_ORDINARY_REFUSAL')):
   with self.assertRaises((a.Refusal,w._PackedExecutionRefusal))as denied:deny()
   self.assertNotIsInstance(denied.exception,AttributeError);self.assertEqual(denied.exception.args,('CONTROL_ORDINARY_REFUSAL',))
  provider={'__name__':'public_provider_controls'};exec(compile(TEXTS['additional_9'],'held-provider-source','exec'),provider)
  for suppressed in(False,True):
   error=FalsyControl('PUBLIC_PROVIDER_PENDING');attempts=[]
   class Archive:
    def provider_release_scope(self,pipeline):
     stack=ExitStack()
     if suppressed:stack.push(lambda t,e,b:True)
     return stack
   pipeline=object.__new__(provider['Pipeline']);pipeline.a=Archive()
   def prepare(client):attempts.append('prepare');raise error
   pipeline.prepare_all=prepare
   caught,_=observed(lambda:pipeline.run(None));self.assertEqual(attempts,['prepare'])
   if suppressed:self.assertIs(type(caught),provider['ProviderRefusal']);self.assertEqual(caught.args,('RELEASE_SCOPE_SUPPRESSION_REFUSED',))
   else:self.assertIs(caught,error)
  original_texts,original_need=TEXTS,need
  for kind in VECTORS[:-1]:
   with self.subTest(preflight_pending=kind):
    pending=problem(kind)
    def controlled_need(ok,code):
     if not ok and code=='ORIGINAL20_DEADLINE':raise pending
     return original_need(ok,code)
    try:
     run_preflight.__globals__['need']=controlled_need
     caught,_=observed(lambda:run_preflight({'sources':{'PUBLIC':{}}},0))
    finally:
     run_preflight.__globals__['need']=original_need;run_preflight.__globals__['TEXTS']=original_texts
    self.assertIs(caught,pending);self.assertTrue(any('Separate preflight cleanup: RuntimeError'==note for note in pending.__notes__))
    self.assertIs(need,original_need);self.assertIs(TEXTS,original_texts)
NATIVE_IDS=('test_owner_close_preserves_rows_and_all_closes','test_owner_terminal_attempts_preserve_pending_object','test_runtime_input_finalizer_controls','test_fixture_input_finalizer_controls','test_guard_restores_objects_and_closes_after_control','test_old_io_close_preserves_ordinary_contract_and_controls','test_namespace_fd_cleanup_preserves_pending_body','test_distribution_fixture_primary_and_cleanup_selection','test_project_fixture_primary_and_cleanup_selection','test_complete_sources_compile_and_selected_contracts')
def run_preflight(config,body_end):
 global TEXTS
 TEXTS={};held=[];files=[];read=0;observations=0;result=None;prior_body_end=getattr(CleanupControls,'body_end',None);CleanupControls.body_end=body_end
 try:
  for key,ref in config['sources'].items():
   need(time.monotonic()<body_end,'ORIGINAL20_DEADLINE')
   with registered_fd(ref['path'],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,0o400,files)as fd:
    files.append(fd);held.append((fd,ref,None));a=os.fstat(fd);need(stat.S_ISREG(a.st_mode)and a.st_uid==os.getuid()and a.st_nlink==1 and 0<a.st_size==ref['sizeBytes']<=32768 and frame(a)==frame(pathlib.Path(ref['path']).lstat()),'SOURCE_OWNED_DESCRIPTOR');raw=os.pread(fd,a.st_size,0);read+=len(raw);observations+=3;need(len(raw)==a.st_size and hashlib.sha256(raw).hexdigest()==ref['sha256']and frame(a)==frame(os.fstat(fd))==frame(pathlib.Path(ref['path']).lstat()),'SOURCE_SAME_FD_SHA9');held[-1]=(fd,ref,frame(a));TEXTS[key]=raw.decode('utf-8','strict');compile(TEXTS[key],ref['path'],'exec')
  suite=unittest.TestSuite(CleanupControls(name)for name in NATIVE_IDS);log=io.StringIO();runner=unittest.TextTestRunner(stream=log,verbosity=2);result=runner.run(suite);need(result.testsRun==len(NATIVE_IDS)and not result.skipped,'EXACT10_NATIVE_CASES');failed={getattr(test,'test_case',test)._testMethodName for test,detail in result.failures+result.errors};checks=[{'id':name,'passed':name not in failed}for name in NATIVE_IDS];return {'passed':result.wasSuccessful(),'checks':checks,'testsRun':result.testsRun,'failures':len(result.failures),'errors':len(result.errors),'nativeLog':log.getvalue(),'vectors':list(VECTORS),'newMatrixOnly':True,'producer54Requalified':False,'native83Credit':False,'uniqueSelectedSourceCount':len(TEXTS),'uniqueCompiledSourceCount':len(TEXTS),'heldSourceDescriptors':len(held),'readBytes':read,'metadataObservations':observations+2*len(held),'originalBodySeconds':20}
 finally:
  primary=sys.exception();errors=[]
  with cleanup_capture(errors):
   if prior_body_end is None:del CleanupControls.body_end
   else:CleanupControls.body_end=prior_body_end
  for fd,ref,before in held:
   with cleanup_capture(errors):need(before is not None and before==frame(os.fstat(fd))==frame(pathlib.Path(ref['path']).lstat()),'GLOBAL_FINAL_EVERY_HELD_SOURCE9')
  for fd in files:
   with cleanup_capture(errors):os.close(fd)
  with cleanup_capture(errors):need(read<=8388608 and observations+2*len(held)<=50000 and time.monotonic()<body_end,'ORIGINAL_MATRIX_CAPS')
  if primary is not None:
   for error in errors:primary.add_note('Separate preflight cleanup: '+type(error).__name__)
  elif errors:raise errors[0]
