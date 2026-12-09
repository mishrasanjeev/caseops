"""SOURCE ONLY. Caller-bound offline stdlib/source byte guard, not a general sandbox."""
import sys,os,stat,json,hashlib,resource,types
from contextlib import ExitStack,contextmanager
import _imp
import importlib.machinery as _machinery
import _frozen_importlib_external as _external

_FIELDS=('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns')
def _frame(value):return tuple(str(getattr(value,key))for key in _FIELDS)
class OfflineGuardRefusal(RuntimeError):pass
def _need(value,code):
 if not value:raise OfflineGuardRefusal(code)

@contextmanager
def registered_source(path,flags,rows):
 fd,row=None,None
 try:
  fd=os.open(path,flags)
  row={'fd':fd,'path':path,'bytes':None,'frame':None}
  yield row
 except BaseException as primary:
  if fd is not None and(row is None or rows.get(path)is not row):
   try:os.close(fd)
   except BaseException as separate:primary.add_note('Separate source registration cleanup: '+type(separate).__name__)
  raise
class OfflineStdlibGuard:
 def __init__(self,binding,clock,charge):
  self.binding=binding;self.clock=clock;self.charge=charge;self.held={};self.parents={};self.report=None;self.active=False;self.closed=False;self.platform_facts=[];self.cache_requests=[];self.denied=[];self.executions=[]
  self.original_main=sys.modules.get('__main__');self.original_argv=sys.argv;self.original_argv_values=tuple(sys.argv);self.original_path=sys.path;self.original_path_values=tuple(sys.path);self.original_hooks=sys.path_hooks;self.original_hook_values=tuple(sys.path_hooks);self.original_importers=sys.path_importer_cache;self.original_importer_values=dict(sys.path_importer_cache);self.original_meta=sys.meta_path;self.meta_values=tuple(sys.meta_path)
  self.loader_owned='get_data'in _machinery.SourceFileLoader.__dict__;self.original_get_data=_machinery.SourceFileLoader.get_data;self.original_path_stat=_external._path_stat
  self.loader_override=None;self.stat_override=None;self.role_path=None;self.role_hooks=None;self.role_importers=None;self.cache_fd=None;self.cache_frame=None
  try:self._install()
  except BaseException as primary:self.finalize(primary);raise
 def _check(self):
  now=self.clock();_need(type(now)in(int,float)and not self.closed and self.binding['originalStart']<=now<self.binding['absoluteBodyEnd'],'ORIGINAL_OFFLINE_BODY_END')
  _need(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss<=self.binding['rssBytes'],'ORIGINAL_OFFLINE_RSS')
 def _charge(self,read_bytes=0,observations=0):
  self._check();self.charge(read_bytes=read_bytes,observations=observations)
 def _canonical(self,path):
  _need(type(path)is str and os.path.isabs(path)and os.path.normpath(path)==path,'CANONICAL_GUARD_PATH')
  parent=os.path.dirname(path)
  while True:
   if parent not in self.parents:
    self._charge(observations=1);value=os.lstat(parent);_need(stat.S_ISDIR(value.st_mode),'NO_SYMLINK_GUARD_PARENT');self.parents[parent]=_frame(value)[:5]
   if parent==os.path.dirname(parent):break
   parent=os.path.dirname(parent)
 def read_verified(self,ref,maximum=1048576,retain=True):
  empty_stdlib=type(ref)is dict and type(ref.get('sizeBytes'))is int and ref['sizeBytes']==0 and ref.get('sha256')=='e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'and ref.get('path')in getattr(self,'source_paths',{})and self.source_paths[ref['path']]['sizeBytes']==0 and self.source_paths[ref['path']]['sha256']==ref['sha256']and tuple(ref.get('frame',()))==tuple(self.source_paths[ref['path']]['frame'])and str(ref['frame'][6])=='0'
  _need(type(ref)is dict and type(ref.get('path'))is str and type(ref.get('sha256'))is str and len(ref['sha256'])==64 and type(ref.get('sizeBytes'))is int and (0<ref['sizeBytes']<=maximum or empty_stdlib),'TYPED_HELD_SOURCE_REFERENCE')
  path=ref['path'];_need(path in self.allowed_refs and self.allowed_refs[path]['sha256']==ref['sha256']and self.allowed_refs[path]['sizeBytes']==ref['sizeBytes'],'EXACT_CALLER_OR_RUNTIME_REFERENCE')
  self._canonical(path)
  if path in self.held:
   row=self.held[path];self._charge(observations=2);_need(_frame(os.fstat(row['fd']))==row['frame']==_frame(os.lstat(path)),'HELD_SOURCE_CURRENT_IDENTITY');return row['bytes']if retain else None
  # Reserve both open and eventual close before acquiring a descriptor. Never refund.
  self._charge(observations=2)
  with registered_source(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,self.held)as row:self.held[path]=row
  fd=row['fd']
  self._charge(observations=2);before=os.fstat(fd);expected=ref.get('frame');_need(stat.S_ISREG(before.st_mode)and before.st_uid==os.getuid()and before.st_nlink==1 and before.st_size==ref['sizeBytes']and _frame(before)==_frame(os.lstat(path))and(expected is None or _frame(before)==tuple(expected)),'HELD_DESCRIPTOR_PATH_FRAME')
  parts=[];size=0;digest=hashlib.sha256()
  while size<ref['sizeBytes']:
   requested=min(65536,ref['sizeBytes']-size);self._charge(read_bytes=requested);raw=os.read(fd,requested);_need(bool(raw),'HELD_SOURCE_EARLY_EOF');parts.append(raw);digest.update(raw);size+=len(raw)
  self._charge(observations=2);_need(digest.hexdigest()==ref['sha256']and _frame(before)==_frame(os.fstat(fd))==_frame(os.lstat(path)),'HELD_SAME_FD_SHA_FINAL');row['bytes']=b''.join(parts);row['frame']=_frame(before);return row['bytes']if retain else None
 def _runtime_metadata(self):
  # Parent DATA owns the only whole-prefix censuses. No child directory walk.
  for path in sorted(self.runtime_selected):
   name=path[len(self.prefix)+1:];self._charge(observations=1);_need(_frame(os.lstat(path))==self.expected[name]['frame'],'CURRENT_SELECTED_RUNTIME_FILE')
  # AFTER cache discovery and every selected file, reconcile all selected ancestors.
  for path in sorted(self.runtime_directories):
   name='.'if path==self.prefix else path[len(self.prefix)+1:];self._charge(observations=1);_need(_frame(os.lstat(path))==self.expected[name]['frame'],'GLOBAL_SELECTED_RUNTIME_DIRECTORY9')
  return{'kind':'EXACT_SELECTED_RUNTIME_FRAME_RECONCILIATION','checkedFiles':len(self.runtime_selected),'checkedDirectories':len(self.runtime_directories),'childWholePrefixTraversals':0,'wholePrefixFinalOwnedByParentDATA':True,'allRuntimeBytesRehashed':False,'selectedByteAuthority':'PARENT_HELD_SAME_FD_SHA_LEASE'}
 def _cache(self):
  self._charge(observations=4);_need(_frame(os.fstat(self.cache_fd))==self.cache_frame==_frame(os.lstat(self.cache)),'EXACT_EMPTY_CACHE_DIRECTORY')
  with os.scandir(self.cache_fd)as entries:
   self._charge(observations=1);_need(next(entries,None)is None,'EMPTY_CACHE_NAMES')
 def _install(self):
  b=self.binding;_need(b['kind']=='OFFLINE_STDLIB_TEST_CALLER_BINDING'and b['ready']is True and b['parentDataReceipt']is not None,'EXPLICIT_OFFLINE_CALLER_ADMISSION');self._check()
  _need(b['rootRoleAcceptance']=={"path":"/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/release-review-20261129-01/root-cache-free-python31318-qualification-role-acceptance-01.json","sha256":"2a87793efd09d44ce7db8773854e708d606beb98e028b6085cbb9a8ff3701903","sizeBytes":5898},'EXACT_ROOT_ACCEPTANCE_ISSUER');_need(sys.argv==b['literalArgv'],'EXACT_BOOTSTRAP_ARGV')
  self.prefix=b['runtimePrefix'];self.cache=b['cache']['path'];_need(sys.executable==b['python']['path']and sys.prefix==sys.base_prefix==self.prefix and sys.version_info[:3]==(3,13,18),'EXACT_QUALIFIED_RUNTIME')
  _need(sys.flags.isolated==1 and sys.flags.no_site==1 and sys.dont_write_bytecode and sys.flags.safe_path and sys.pycache_prefix==self.cache and sys._xoptions=={'pycache_prefix':self.cache},'EXACT_ISOLATED_EMPTY_CACHE_CONSTRUCTOR')
  _need(self.meta_values==(_machinery.BuiltinImporter,_machinery.FrozenImporter,_machinery.PathFinder),'EXACT_STANDARD_IMPORTERS')
  refs=[b[key]for key in('rootRoleAcceptance','metadataSnapshot','runtimeFileHashes','identity','nativeStaticClosure','parentDataReceipt')]+b['sourceRefs']+b.get('dataRefs',[])
  self.allowed_refs={ref['path']:ref for ref in refs};_need(len(self.allowed_refs)==len(refs),'UNIQUE_CALLER_REFERENCES')
  acceptance=json.loads(self.read_verified(b['rootRoleAcceptance']));_need(acceptance['kind']=='ROOT_CACHE_FREE_PYTHON31318_QUALIFICATION_ROLE_ACCEPTANCE'and acceptance['passed']is True and acceptance['generalRuntimeClearance']is False,'EXACT_ROOT_ROLE_ACCEPTANCE')
  _need(acceptance['metadataSnapshot']==b['metadataSnapshot']and acceptance['runtimeFileHashes']==b['runtimeFileHashes']and acceptance['identity']==b['identity']and acceptance['nativeStaticClosure']==b['nativeStaticClosure'],'ROOT_ACCEPTED_TABLE_REFERENCES')
  metadata=json.loads(self.read_verified(b['metadataSnapshot']));hashes=json.loads(self.read_verified(b['runtimeFileHashes']));identity=json.loads(self.read_verified(b['identity']));json.loads(self.read_verified(b['nativeStaticClosure']));data=json.loads(self.read_verified(b['parentDataReceipt']))
  _need(metadata['root']==self.prefix and metadata['rootPresent']and metadata['completeEntries']==1846 and len(hashes)==1680,'EXACT_RUNTIME_TABLE_SHAPE')
  _need(data['kind']=='OFFLINE_STDLIB_PARENT_RUNTIME_DATA_ADMISSION'and data['passed']is True and data['runtimePrefix']==self.prefix and data['rootRoleAcceptance']==b['rootRoleAcceptance']and data['heldThroughConstructorAndFinal']is True and data['parentFinalQualificationRequired']is True and data['wholePrefixBeforeReconciled']is True and data['wholePrefixFinalReconciliationRequired']is True and data['completePrefixEntries']==1846,'EXACT_PARENT_DATA_LEASE')
  self.expected={}
  for name,value in metadata['files'].items():self.expected[name]={'kind':'file','frame':tuple(value)}
  for name,value in metadata['directories'].items():self.expected[name]={'kind':'directory','frame':tuple(value)}
  for name,value in metadata['links'].items():self.expected[name]={'kind':'link','frame':tuple(value['frame']),'target':value['target']}
  _need(len(self.expected)==1846,'UNIQUE_ROOT_PRESENT_TABLE')
  self.source_paths={};self.source_names=set()
  for name,row in hashes.items():
   if name.startswith('lib/python3.13/')and name.endswith('.py')and '/site-packages/'not in name and '/__pycache__/'not in name:
    path=self.prefix+'/'+name;self.source_paths[path]={'path':path,**row,'frame':metadata['files'][name]};relative=name[len('lib/python3.13/'):-3];module=relative[:-9]if relative.endswith('/__init__')else relative;self.source_names.add(module.replace('/','.'))
  lease={row['path']:row for row in data['runtimeFiles']};_need(len(lease)==len(data['runtimeFiles']),'UNIQUE_PARENT_RUNTIME_FILES');required=set(self.source_paths)|{self.prefix+'/bin/python3.13',self.prefix+'/lib/libpython3.13.dylib'}
  _need(required<=set(lease),'COMPLETE_PARENT_SELECTED_RUNTIME_BYTES')
  self.runtime_selected=required;self.runtime_directories={self.prefix}
  for path in required:
   parent=os.path.dirname(path)
   while parent.startswith(self.prefix+'/'):
    relative=parent[len(self.prefix)+1:];_need(relative in metadata['directories'],'SELECTED_RUNTIME_ANCESTOR_IN_ROOT_TABLE');self.runtime_directories.add(parent);parent=os.path.dirname(parent)

  for path in required:
   name=path[len(self.prefix)+1:];row=lease[path];_need(row['sha256']==hashes[name]['sha256']and row['sizeBytes']==hashes[name]['sizeBytes']and tuple(row['frame'])==tuple(metadata['files'][name]),'EXACT_PARENT_SELECTED_FILE_IDENTITY')
  self.allowed_refs.update(self.source_paths);self.entry_refs={(row['name'],row['ref']['path']):row for row in b['moduleEntries']};_need(len(self.entry_refs)==len(b['moduleEntries']),'UNIQUE_EXECUTION_ENTRIES')
  self.firstparty={ref['path']:ref for ref in b['sourceRefs']};self.allowed_names=self.source_names|set(sys.builtin_module_names)|set(_imp._frozen_module_names())|{row['name']for row in b['moduleEntries']}|set(_FROZEN_ALIASES)|set(GENERATED_EXPAT_IDENTITIES)
  self.extension_paths={row['path']for row in identity['loadedNativeModules'].values()if row['kind']=='extension'}
  self._canonical(self.cache);self._charge(observations=2);self.cache_fd=os.open(self.cache,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW);self._charge(observations=2);value=os.fstat(self.cache_fd);self.cache_frame=tuple(b['cache']['frame']);_need(stat.S_ISDIR(value.st_mode)and value.st_uid==os.getuid()and stat.S_IMODE(value.st_mode)==0o500 and _frame(value)==self.cache_frame==_frame(os.lstat(self.cache)),'OWNED_0500_CACHE_IDENTITY');self._cache();self.before=self._runtime_metadata()
  guard=self
  def source_data(loader,path):return guard._source_data(path)
  def path_stat(path):guard._charge(observations=1);return guard.original_path_stat(path)
  self.loader_override=source_data;self.stat_override=path_stat;_machinery.SourceFileLoader.get_data=source_data;_external._path_stat=path_stat
  self.role_path=[self.prefix+'/lib/python3.13',self.prefix+'/lib/python3.13/lib-dynload']+b.get('firstPartySearchPaths',[])
  _need(all(path in{os.path.dirname(ref['path'])for ref in b['sourceRefs']}for path in b.get('firstPartySearchPaths',[])),'ONLY_EXACT_FIRSTPARTY_SEARCH_PARENTS')
  self.role_path_values=tuple(self.role_path)
  self.role_hooks=[_machinery.FileFinder.path_hook((_machinery.SourceFileLoader,tuple(_machinery.SOURCE_SUFFIXES)))];self.role_importers={};sys.path=self.role_path;sys.path_hooks=self.role_hooks;sys.path_importer_cache=self.role_importers;self.role_hook_values=tuple(self.role_hooks)
  self.active=True;sys.addaudithook(self._audit);self._module_origins()
 def _source_data(self,path):
  self._check();_need(type(path)is str,'SOURCE_PATH_TYPE')
  if path.endswith(('.pyc','.pyo')):
   _need(path.startswith(self.cache+'/')and len(self.cache_requests)<1024,'ONLY_FRESH_CACHE_POLICY_LOOKUP');self.cache_requests.append(path);raise FileNotFoundError('POLICY_BLOCKED_BYTECODE_LOOKUP')
  _need(path in self.source_paths or path in self.firstparty,'NO_UNADMITTED_IMPORT_SOURCE')
  return self.read_verified(self.allowed_refs[path],maximum=8388608)
 def _audit(self,event,args):
  if not self.active:return
  self._check()
  if event.startswith(('socket.','http.client.','urllib.','subprocess.','os.spawn','os.exec','os.fork'))or event in('os.system','os.posix_spawn','os.posix_spawnp','ctypes.dlopen','ctypes.dlsym','ctypes.call_function'):
   if len(self.denied)<32:self.denied.append(event)
   raise OfflineGuardRefusal('OFFLINE_CONSTRUCTOR_DISPATCH_DENIED')
  if event=='os.listdir'and sys._getframe(1).f_code.co_name=='_fill_cache':self._charge(observations=1)
  if event=='import':
   _need(sys.meta_path is self.original_meta and tuple(sys.meta_path)==self.meta_values and sys.path is self.role_path and tuple(sys.path)==self.role_path_values and sys.path_hooks is self.role_hooks and tuple(sys.path_hooks)==self.role_hook_values and sys.path_importer_cache is self.role_importers,'UNCHANGED_FINITE_IMPORT_MECHANISM')
   name,filename=args[:2]
   if name in('msvcrt','nt','_winapi'):
    caller=sys._getframe(1);pair=(caller.f_code.co_filename,caller.f_lineno);expected=name=='msvcrt'and pair==(self.prefix+'/lib/python3.13/subprocess.py',71)or name=='nt'and pair[0]=='<frozen ntpath>'and pair[1]in(172,279,474,516,559,868,880)or name=='_winapi'and pair==('<frozen ntpath>',45)
    _need(sys.platform=='darwin'and filename is None and expected and name not in sys.modules and name not in sys.builtin_module_names and name not in _imp._frozen_module_names(),'EXACT_UNSUPPORTED_PLATFORM_LOOKUP');fact=(name,pair[0],pair[1]);_need(fact not in self.platform_facts and len(self.platform_facts)<9,'FINITE_PLATFORM_LOOKUP_FACTS');self.platform_facts.append(fact);raise ModuleNotFoundError('POLICY_BLOCKED_UNSUPPORTED_PLATFORM_LOOKUP',name=name)
   _need(name in self.allowed_names,'ONLY_ADMITTED_STDLIB_OR_FIRSTPARTY_IMPORT')
   if filename is not None:_need(filename in self.extension_paths or filename in self.source_paths or filename in self.firstparty,'ONLY_QUALIFIED_IMPORT_FILENAME')
 def execute_verified(self,ref,*,name='__main__',argv=None,module=None):
  self._check();entry=self.entry_refs.get((name,ref['path']));_need(entry is not None and entry['ref']==ref,'EXACT_EXECUTION_ENTRY');raw=self.read_verified(ref,maximum=8388608);module=types.ModuleType(name)if module is None else module;_need(type(module)is types.ModuleType,'GENUINE_EXECUTION_MODULE')
  standard={'__name__','__doc__','__package__','__loader__','__spec__','__file__'};_need(set(vars(module))-standard==set(entry.get('injectedKeys',[])),'ONLY_PREDECLARED_INJECTION_KEYS')
  if entry.get('injectedKeys'):
   _need(entry['injectedKeys']==['CASEOPS_TAIL21_LIFECYCLE'],'ONLY_LITERAL_TAIL_LIFECYCLE_INJECTION');life=module.CASEOPS_TAIL21_LIFECYCLE;_need(type(life)is dict and set(life)=={'guard','clock','snapshot','record_result','start','requestReference'}and life['guard']is self and life['clock']is self.clock and life['start']==self.binding['originalStart']and life['requestReference']==self.binding['requestReference'],'EXACT_TAIL_LIFECYCLE')
  actual_argv=[ref['path']]if argv is None else argv;_need(actual_argv==entry['argv'],'EXACT_MODULE_ARGV');prior=sys.modules.get(name);existed=name in sys.modules;prior_argv=sys.argv
  module.__name__=name;module.__file__=ref['path'];module.__spec__=None;sys.modules[name]=module;sys.argv=actual_argv;self.executions.append((name,module,ref))
  try:exec(compile(raw,ref['path'],'exec'),vars(module));return module
  finally:
   self.executions.pop();sys.argv=prior_argv
   if existed:sys.modules[name]=prior
   else:sys.modules.pop(name,None)
 def _module_origins(self):
  rows=[];frozen=set(_imp._frozen_module_names())
  for name,module in sorted(sys.modules.items()):
   spec=getattr(module,'__spec__',None);origin=getattr(spec,'origin',None);loader=getattr(module,'__loader__',None)
   if origin is None:
    if name=='__main__':_need(module is self.original_main and spec is None and getattr(module,'__file__',None)==self.binding['bootstrapMainFile'],'EXACT_HELD_BOOTSTRAP_MAIN');kind='held-bootstrap'
    else:_need(generated_expat_identity(name,module,sys.modules.get('pyexpat'),_machinery),'ONLY_EXACT_GENERATED_BUILTIN_DATA');kind='builtin-pyexpat-generated-data'
   elif origin=='built-in':_need(name in sys.builtin_module_names and spec.name==name and spec.loader is _machinery.BuiltinImporter and loader is spec.loader and '__file__'not in vars(module),'EXACT_BUILTIN_PROVENANCE');kind='builtin'
   elif origin=='frozen':_need(spec.name in frozen and spec.loader is _machinery.FrozenImporter and loader is spec.loader and(name==spec.name or _FROZEN_ALIASES.get(name)==spec.name and sys.modules.get(spec.name)is module),'EXACT_FROZEN_PROVENANCE');kind='frozen'
   else:
    _need(type(spec.loader)in(_machinery.SourceFileLoader,_machinery.ExtensionFileLoader)and loader is spec.loader and spec.name==name and loader.name==name and loader.path==origin and(origin in self.source_paths or origin in self.firstparty or origin in self.extension_paths),'EXACT_ADMITTED_FILE_PROVENANCE');kind='file'
   cached=getattr(module,'__cached__',None)
   if cached is not None:_need(type(cached)is str and cached.startswith(self.cache+'/'),'ONLY_FRESH_MODULE_CACHE_IDENTITY')
   rows.append({'name':name,'kind':kind,'origin':origin})
  _need(len(rows)<=512,'FINITE_MODULE_INVENTORY');return rows
 def finalize(self,primary=None):
  if self.closed:
   _need(self.report is not None,'FINALIZER_REPORT_AVAILABLE');return self.report
  errors=[];actual=[];after=None;origins=None
  def attempt(phase,message=False,errno=False):
   def record(t,e,b):
    if e is not None:
     actual.append(e);row={'phase':phase,'type':type(e).__name__}
     if message:row['message']=str(e)if isinstance(e,Exception)else'CONTROL_FLOW_INTERRUPTION'
     if errno:row['errno']=getattr(e,'errno',None)
     errors.append(row)
    return True
   stack=ExitStack();stack.push(record);return stack
  try:
   with attempt('final-reconciliation',True):
    if self.cache_fd is not None:self._cache()
    if hasattr(self,'expected'):after=self._runtime_metadata()
    if self.active:origins=self._module_origins()
    for row in self.held.values():
     self._charge(observations=2);_need(row['frame']is not None and row['frame']==_frame(os.fstat(row['fd']))==_frame(os.lstat(row['path'])),'FINAL_EVERY_HELD_SOURCE')
    for path,identity in self.parents.items():self._charge(observations=1);_need(_frame(os.lstat(path))[:5]==identity,'FINAL_EVERY_SOURCE_PARENT')
  finally:
   self.active=False
   with attempt('source-adapter-observation'):
    expected=self.loader_override if self.loader_override is not None else self.original_get_data
    if _machinery.SourceFileLoader.get_data is not expected:errors.append({'phase':'source-adapter-identity','type':'OfflineGuardRefusal','message':'SOURCE_BYTE_ADAPTER_CHANGED'})
   with attempt('source-adapter-restoration',True):
    if self.loader_owned:_machinery.SourceFileLoader.get_data=self.original_get_data
    elif 'get_data'in _machinery.SourceFileLoader.__dict__:del _machinery.SourceFileLoader.get_data
    _need(_machinery.SourceFileLoader.get_data is self.original_get_data and('get_data'in _machinery.SourceFileLoader.__dict__)==self.loader_owned,'EXACT_LOADER_ATTRIBUTE_RESTORATION')
   with attempt('import-stat-observation'):
    expected=self.stat_override if self.stat_override is not None else self.original_path_stat
    if _external._path_stat is not expected:errors.append({'phase':'import-stat-identity','type':'OfflineGuardRefusal','message':'IMPORT_STAT_ADAPTER_CHANGED'})
   with attempt('import-stat-restoration',True):_external._path_stat=self.original_path_stat;_need(_external._path_stat is self.original_path_stat,'EXACT_IMPORT_STAT_RESTORATION')
   for attribute,original,values,expected,expected_values in(
    ('meta_path',self.original_meta,self.meta_values,self.original_meta,self.meta_values),
    ('path',self.original_path,self.original_path_values,self.role_path if self.role_path is not None else self.original_path,getattr(self,'role_path_values',self.original_path_values)),
    ('path_hooks',self.original_hooks,self.original_hook_values,self.role_hooks if self.role_hooks is not None else self.original_hooks,getattr(self,'role_hook_values',self.original_hook_values)),
    ('argv',self.original_argv,self.original_argv_values,self.original_argv,self.original_argv_values)):
    with attempt(attribute+'-observation'):_need(getattr(sys,attribute)is expected and tuple(getattr(sys,attribute))==tuple(expected_values)and tuple(original)==tuple(values),'IMPORT_STATE_IDENTITY_OR_CONTENT_CHANGED')
    with attempt(attribute+'-restoration'):original[:]=values;setattr(sys,attribute,original);_need(getattr(sys,attribute)is original and tuple(original)==tuple(values),'IMPORT_STATE_RESTORATION')
   with attempt('path-importer-cache-observation'):_need(sys.path_importer_cache is(self.role_importers if self.role_importers is not None else self.original_importers)and self.original_importers==self.original_importer_values,'IMPORT_CACHE_OBJECT_OR_ORIGINAL_CONTENT_CHANGED')
   with attempt('path-importer-cache-restoration'):self.original_importers.clear();self.original_importers.update(self.original_importer_values);sys.path_importer_cache=self.original_importers;_need(sys.path_importer_cache is self.original_importers and self.original_importers==self.original_importer_values,'EXACT_IMPORT_CACHE_RESTORATION')
   for row in self.held.values():
    with attempt('source-close',errno=True):os.close(row['fd'])
   if self.cache_fd is not None:
    with attempt('cache-close',errno=True):os.close(self.cache_fd)
   self.closed=True;self.cleanup_actual_errors=tuple(actual);self.report={'kind':'OFFLINE_STDLIB_GUARD_FINAL_REPORT','passed':not errors,'errors':errors,'runtimeBefore':getattr(self,'before',None),'runtimeAfter':after,'moduleOrigins':origins,'platformPolicyDenials':self.platform_facts,'cacheLookupsPolicyDenied':len(self.cache_requests),'constructorDenials':self.denied,'allGuardFDCloseAttemptsComplete':True,'newCleanupWindow':False,'dynamicNativeImagesObserved':False,'genericNativeClearance':False,'bodyFilesystemCompletelyObserved':False}
  control=next((e for e in actual if not isinstance(e,Exception)),None)
  if primary is not None:primary.guardReport=self.report
  elif control is not None:control.guardReport=self.report;raise control
  if errors:
   if primary is not None:primary.guardReport=self.report;primary.add_note('Separate offline guard finalization failure');return self.report
   error=OfflineGuardRefusal('OFFLINE_GUARD_FINALIZATION_REFUSED');error.report=self.report;raise error
  return self.report

def install_offline_stdlib_guard(binding,*,clock,charge):return OfflineStdlibGuard(binding,clock,charge)

# GENERATED_EXPAT_IDENTITIES and generated_expat_identity are appended byte-exactly
# from the root-reviewed qualification probe before this SOURCE file is frozen.
_FROZEN_ALIASES={'collections.abc':'_collections_abc','os.path':'posixpath','importlib._bootstrap':'_frozen_importlib','importlib._bootstrap_external':'_frozen_importlib_external'}

GENERATED_EXPAT_IDENTITIES={'pyexpat.errors':('errors','pyexpat.errors'),'pyexpat.model':('model','pyexpat.model'),'xml.parsers.expat.errors':('errors','pyexpat.errors'),'xml.parsers.expat.model':('model','pyexpat.model')}
def generated_expat_identity(name,module,owner,machinery):
 row=GENERATED_EXPAT_IDENTITIES.get(name)
 if row is None or type(owner)is not type(sys)or type(module)is not type(sys)or sys.modules.get('pyexpat')is not owner:return False
 spec=getattr(owner,'__spec__',None)
 if getattr(owner,'__name__',None)!='pyexpat'or 'pyexpat'not in sys.builtin_module_names or getattr(spec,'name',None)!='pyexpat'or getattr(spec,'origin',None)!='built-in'or getattr(spec,'loader',None)is not machinery.BuiltinImporter or getattr(owner,'__loader__',None)is not machinery.BuiltinImporter or '__file__'in vars(owner):return False
 attr,canonical=row;fields=vars(module)
 return getattr(owner,attr,None)is module and sys.modules.get(canonical)is module and getattr(module,'__name__',None)==canonical and '__spec__'in fields and fields['__spec__']is None and '__loader__'in fields and fields['__loader__']is None and '__file__'not in fields

