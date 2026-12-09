"""SOURCE ONLY. Fixed diagnostic role; inherited guard05 remains unchanged."""
# The held bootstrap supplies BASE_GUARD05 and verifies its exact pinned bytes.
BASE=BASE_GUARD05
sys=BASE['sys'];os=BASE['os'];types=BASE['types'];_imp=BASE['_imp'];_machinery=BASE['_machinery'];_need=BASE['_need'];OfflineGuardRefusal=BASE['OfflineGuardRefusal'];_FROZEN_ALIASES=BASE['_FROZEN_ALIASES'];GENERATED_EXPAT_IDENTITIES=BASE['GENERATED_EXPAT_IDENTITIES'];generated_expat_identity=BASE['generated_expat_identity']
_RUNTIME41=("_compression.py","_opcode_metadata.py","_weakrefset.py","ast.py","base64.py","bisect.py","bz2.py","contextlib.py","copy.py","dataclasses.py","dis.py","encodings/cp437.py","fnmatch.py","glob.py","importlib/_abc.py","inspect.py","linecache.py","locale.py","lzma.py","opcode.py","pathlib/__init__.py","pathlib/_abc.py","pathlib/_local.py","selectors.py","shutil.py","signal.py","struct.py","subprocess.py","threading.py","token.py","tokenize.py","typing.py","warnings.py","weakref.py","xml/__init__.py","xml/etree/ElementPath.py","xml/etree/ElementTree.py","xml/etree/__init__.py","zipfile/__init__.py","zipfile/_path/__init__.py","zipfile/_path/glob.py",)
_CORE6=('rootRoleAcceptance','metadataSnapshot','runtimeFileHashes','identity','nativeStaticClosure','parentDataReceipt')
def _runtime47(binding,envelope,charge):
 _need(type(envelope)is dict and set(envelope)=={'kind','plainBytes','plainSha256','compressedBytes','data'}and envelope['kind']=='SDK300_RUNTIME47_DATA_V1','EXACT_RUNTIME47_ENVELOPE')
 encoded=BASE['json'].dumps(envelope,separators=(',',':')).encode();extent=envelope['plainBytes'];_need(len(encoded)<=786432 and type(extent)is int and 0<extent<=2382801 and type(envelope['compressedBytes'])is int and 0<envelope['compressedBytes']<=589824 and type(envelope['plainSha256'])is str and len(envelope['plainSha256'])==64 and type(envelope['data'])is str,'RUNTIME47_EXTENT_PREBOUND')
 z=__import__('zlib');b=__import__('binascii')
 for name,module in(('zlib',z),('binascii',b)):_need(type(module)is types.ModuleType and sys.modules.get(name)is module and module.__spec__.name==name and module.__spec__.origin=='built-in'and module.__spec__.loader is _machinery.BuiltinImporter and getattr(module,'__file__',None)is None and _imp.is_builtin(name),'RUNTIME47_EXACT_BUILTIN_CODEC')
 packed=b.a2b_base64(envelope['data'],strict_mode=True);_need(len(packed)==envelope['compressedBytes'],'RUNTIME47_COMPRESSED_EXTENT');charge(read_bytes=extent);decoder=z.decompressobj();raw=decoder.decompress(packed,extent+1)
 _need(len(raw)==extent and decoder.eof and not decoder.unused_data and not decoder.unconsumed_tail and BASE['hashlib'].sha256(raw).hexdigest()==envelope['plainSha256'],'RUNTIME47_WHOLE_DATA_SHA_EOF');n=int.from_bytes(raw[:4],'big');_need(0<n<=32768 and n+4<=len(raw),'RUNTIME47_MANIFEST_BOUND');manifest=BASE['json'].loads(raw[4:4+n]);_need(type(manifest)is dict and set(manifest)=={'kind','members'}and manifest['kind']=='SDK300_RUNTIME47_MEMBERS_V1'and type(manifest['members'])is list and len(manifest['members'])==47,'EXACT_RUNTIME47_MEMBERS');wanted=list(_CORE6)+['source:'+name for name in _RUNTIME41];_need([row.get('name')for row in manifest['members']if type(row)is dict]==wanted,'EXACT_RUNTIME47_MEMBER_ORDER');members={};offset=4+n
 for row in manifest['members']:
  _need(set(row)=={'name','ref','frame'}and type(row['ref'])is dict and set(row['ref'])=={'path','sha256','sizeBytes'}and type(row['frame'])is list and len(row['frame'])==9 and all(type(v)is str and v.lstrip('-').isdigit()for v in row['frame']),'TYPED_RUNTIME47_MEMBER');ref=row['ref'];size=ref['sizeBytes'];_need(type(ref['path'])is str and type(ref['sha256'])is str and len(ref['sha256'])==64 and type(size)is int and 0<size<=1048576 and size<=len(raw)-offset,'RUNTIME47_MEMBER_EXTENT');value=raw[offset:offset+size];offset+=size;_need(BASE['hashlib'].sha256(value).hexdigest()==ref['sha256'],'RUNTIME47_MEMBER_SHA');members[row['name']]=(ref['path'],ref['sha256'],size,tuple(row['frame']),value)
 _need(offset==len(raw),'RUNTIME47_MEMBER_EOF')
 for key in _CORE6:
  row=members[key];_need(binding[key]=={'path':row[0],'sha256':row[1],'sizeBytes':row[2]},'EXACT_RUNTIME47_CORE_REFERENCE')
 hashes=BASE['json'].loads(members['runtimeFileHashes'][4]);metadata=BASE['json'].loads(members['metadataSnapshot'][4]);prefix=binding['runtimePrefix'];_need(metadata['root']==prefix,'EXACT_RUNTIME47_PREFIX')
 for name in _RUNTIME41:
  relative='lib/python3.13/'+name;row=members['source:'+name];_need(row[:3]==(prefix+'/'+relative,hashes[relative]['sha256'],hashes[relative]['sizeBytes'])and row[3]==tuple(metadata['files'][relative]),'EXACT_RUNTIME47_SOURCE_REFERENCE')
 return tuple(members[name]for name in wanted)
class DiagnosticRuntimeGuard(BASE['OfflineStdlibGuard']):
 def __init__(self,binding,*,clock,charge,constructor_check,runtime_envelope):
  _need(binding['diagnosticRole']in('sdk300-owner','sdk300-worker')and binding['parentDataReceipt']is not None,'EXACT_DIAGNOSTIC_RUNTIME_ROLE')
  self._issued={};self._constructor_check=constructor_check;self.constructor_receipts=[]
  issued=_runtime47(binding,runtime_envelope,charge);known={row[0]:row for row in issued};_need(len(known)==47,'UNIQUE_RUNTIME47_PATHS');original=super().read_verified;receiver=self
  def read(current,ref,maximum=1048576,retain=True):
   _need(current is receiver,'EXACT_RUNTIME47_RECEIVER')
   path=ref.get('path')if type(ref)is dict else None
   if type(path)is not str or path not in known:return original(ref,maximum,retain)
   receiver._check();row=known[path];source=path.startswith(binding['runtimePrefix']+'/');keys={'path','sha256','sizeBytes','frame'}if source else {'path','sha256','sizeBytes'}
   _need(type(maximum)is int and maximum>=row[2]and type(retain)is bool and set(ref)==keys and ref['sha256']==row[1]and ref['sizeBytes']==row[2]and type(ref['sizeBytes'])is int and receiver.allowed_refs.get(path)==ref and(not source or tuple(ref['frame'])==row[3]),'EXACT_RUNTIME47_KNOWN_REFERENCE');receiver._charge(read_bytes=row[2]);return row[4]if retain else None
  self.read_verified=types.MethodType(read,self)
  super().__init__(binding,clock,charge)
 def _check(self):
  now=self.clock();_need(type(now)in(int,float)and not self.closed and self.binding['originalStart']<=now<self.binding['absoluteBodyEnd'],'ORIGINAL_OFFLINE_BODY_END')
 def _runtime_metadata(self):
  # Runtime-only whole-prefix/file authority stays in the explicit parent DATA
  # lease, held through final reconciliation. Every ACTUAL source read/import
  # stat still calls the inherited original diagnostic READ/OBS callback.
  return {'kind':'PARENT_HELD_RUNTIME_DATA_LEASE','checkedFilesByChild':0,'childWholePrefixTraversals':0,'wholePrefixFinalOwnedByParentDATA':True,'selectedByteAuthority':'PARENT_HELD_SAME_FD_SHA_LEASE','parentFinalQualificationRequired':True}
 def execute_held_module(self,ref,raw,name):
  self._check();_need(type(raw)is bytes and ref['path']in self.firstparty and self.firstparty[ref['path']]==ref and len(raw)==ref['sizeBytes']and BASE['hashlib'].sha256(raw).hexdigest()==ref['sha256'],'EXACT_SAME_FD_DIAGNOSTIC_EXEC_BYTES')
  _need(type(name)is str and name in('sdk300_io','sdk300_provider','sdk300_archive','sdk300_wire','sdk300_manifest','sdk300_metadata','sdk300_consumer')and name not in self._issued and name not in sys.modules,'UNIQUE_DIAGNOSTIC_EXEC_MODULE')
  module=types.ModuleType(name);module.__file__=ref['path'];self._issued[name]=(module,dict(ref));sys.modules[name]=module
  exec(compile(raw,ref['path'],'exec'),module.__dict__);return module
 def _audit(self,event,args):
  if not self.active:return
  if event=='subprocess.Popen':
   # Callback is a private fixed-role closure from held bootstrap source. Its
   # existing phase/argv/executable/count/deadline checks run BEFORE dispatch.
   # Cleanup PS uses its original already-acknowledged 12+8 end, not a reset.
   try:
    label=self._constructor_check(event,args)
    _need(type(label)is str and label in('sdk300-javac','sdk300-red-signature','sdk300-red-generic','sdk300-red-header','sdk300-ordinary','sdk300-assembly','real-wire-java','fixed-resource-probe','canonical-cleanup-ps'),'FINITE_DIAGNOSTIC_CONSTRUCTOR_RECEIPT')
    _need(len(self.constructor_receipts)<self.binding['maximumConstructorReceipts'],'FINITE_DIAGNOSTIC_CONSTRUCTOR_COUNT')
   except BaseException:
    if len(self.denied)<32:self.denied.append(event)
    raise
   self.constructor_receipts.append(label);return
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
 def _module_origins(self):
  rows=[];frozen=set(_imp._frozen_module_names())
  for name,module in sorted(sys.modules.items()):
   issued=self._issued.get(name)
   if issued is not None:
    expected,ref=issued
    _need(module is expected and type(module)is types.ModuleType and module.__name__==name and module.__file__==ref['path']and module.__spec__ is None and getattr(module,'__loader__',None)is None,'EXACT_DIAGNOSTIC_HELD_EXEC_MODULE')
    rows.append({'name':name,'kind':'same-fd-verified-firstparty-exec','origin':ref['path']});continue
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
  try:return super().finalize(primary)
  finally:
   if self.report is not None:
    self.report['diagnosticRole']=self.binding['diagnosticRole'];self.report['constructorReceipts']=list(self.constructor_receipts);self.report['genericProcessAllowance']=False
   for name,(module,ref)in self._issued.items():
    if sys.modules.get(name)is module:sys.modules.pop(name,None)

