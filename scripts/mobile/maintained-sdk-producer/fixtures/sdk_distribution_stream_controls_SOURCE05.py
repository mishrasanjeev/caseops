import ast,copy,errno,hashlib,json,os,stat,sys,tempfile,time,types,zipfile
q=json.load(sys.stdin);END=q['start']+20
assert time.monotonic()<END
for row in q['sources'].values():assert len(row['raw'].encode())==row['sizeBytes'] and hashlib.sha256(row['raw'].encode()).hexdigest()==row['sha256']
def tree(key):return ast.parse(q['sources'][key]['raw'],filename=q['sources'][key]['path'])
def cls(t,name):return next(n for n in t.body if isinstance(n,ast.ClassDef)and n.name==name)
def method(c,name):return next(n for n in c.body if isinstance(n,ast.FunctionDef)and n.name==name)
def same(a,b):return ast.dump(a,include_attributes=False)==ast.dump(b,include_attributes=False)
old_io,new_io=tree('oldIO'),tree('newIO');copy_io=copy.deepcopy(new_io);copy_io.body=[n for n in copy_io.body if not(isinstance(n,ast.ClassDef)and n.name=='_DistributionReadback')];copy_io_class=cls(copy_io,'OwnedIO');copy_io_class.body=[n for n in copy_io_class.body if not(isinstance(n,ast.FunctionDef)and n.name=='seal_zip')];assert same(old_io,copy_io)
old_provider,new_provider=tree('oldProvider'),tree('newProvider');old_class,new_class=cls(old_provider,'Pipeline'),cls(new_provider,'Pipeline');old_verify=method(old_class,'normalized_verify');new_verify=method(new_class,'normalized_verify');new_archive_verify=method(new_class,'normalized_archive_verify');assert same(ast.Module(body=old_verify.body[2].body,type_ignores=[]),ast.Module(body=new_archive_verify.body,type_ignores=[]));assert same(ast.Module(body=old_verify.body[:2],type_ignores=[]),ast.Module(body=new_verify.body[:2],type_ignores=[]));assert ast.dump(old_verify.args)==ast.dump(new_verify.args)and old_verify.decorator_list==new_verify.decorator_list==[]
expected_distribution=copy.deepcopy(method(old_class,'distribution'));pending=next(n for n in ast.walk(expected_distribution)if isinstance(n,ast.For)and isinstance(n.iter,ast.Name)and n.iter.id=='pending');assert len(pending.body)==5
pending.body=ast.parse("record=self.io.seal_zip(output,192*1024**2,plan,self.normalized_archive_verify);self.output_sets[generation]['distribution']=record;records.append(record['sha256'])").body
assert same(expected_distribution,method(new_class,'distribution'))
old_methods={n.name:n for n in old_class.body if isinstance(n,ast.FunctionDef)};new_methods={n.name:n for n in new_class.body if isinstance(n,ast.FunctionDef)};assert set(new_methods)==set(old_methods)|{'normalized_archive_verify'}
for name,node in old_methods.items():
 if name not in('normalized_verify','distribution'):assert same(node,new_methods[name])
expected_provider=copy.deepcopy(old_provider)
assert isinstance(expected_provider.body[0],ast.Expr)and isinstance(expected_provider.body[0].value,ast.Constant)and expected_provider.body[0].value.value=='Supplier DATA provider.'and expected_provider.body[0].lineno==1
direct=[i for i,n in enumerate(expected_provider.body)if isinstance(n,ast.Expr)and isinstance(n.value,ast.Constant)and n.value.value=='Direct Guava DATA.'and n.lineno==23];assert len(direct)==1
del expected_provider.body[direct[0]];del expected_provider.body[0]
expected_class=cls(expected_provider,'Pipeline');old_wrapper=method(expected_class,'normalized_verify');wrapper=copy.deepcopy(old_wrapper);assert len(wrapper.body)==3 and isinstance(wrapper.body[2],ast.With)and len(wrapper.body[2].items)==1
wrapper.body[2].items[0].optional_vars=ast.Name(id='z',ctx=ast.Store());wrapper.body[2].body=ast.parse('self.normalized_archive_verify(z,plan)').body
archive_method=ast.parse('def normalized_archive_verify(self,archive,plan):'+chr(10)+' pass').body[0];archive_method.body=copy.deepcopy(old_wrapper.body[2].body)
index=expected_class.body.index(old_wrapper);expected_class.body[index]=wrapper;expected_class.body.insert(index+1,archive_method)
index=expected_class.body.index(method(expected_class,'distribution'));expected_class.body[index]=copy.deepcopy(expected_distribution)
assert same(expected_provider,new_provider)
# No semantic variant executes before the complete exact AST gates above.
denials=[]
def audit(event,args):
 if event.startswith(('socket.','http.client.','urllib.','subprocess.','os.spawn','os.exec','os.fork','ctypes.'))or event in('os.system','os.posix_spawn','os.posix_spawnp'):
  denials.append(event);raise RuntimeError('PUBLIC_STREAM_FIXTURE_CONSTRUCTOR_DENIED')
sys.addaudithook(audit)
loaded=[]
def load(key,name):
 row=q['sources'][key];m=types.ModuleType(name);m.__file__=row['path'];sys.modules[name]=m;loaded.append(name);exec(compile(row['raw'],row['path'],'exec'),m.__dict__);return m
io=load('newIO','public_stream_io');provider=load('newProvider','public_stream_provider');old=load('oldProvider','public_old_provider');archive=load('archive','public_stream_archive')
origins={getattr(getattr(m,'__spec__',None),'origin',None)for m in sys.modules.values()};origins={p for p in origins if type(p)is str and p.startswith('/')};assert all(p.startswith(q['runtimePrefix']+'/')and p[len(q['runtimePrefix'])+1:]in q['runtimeHashes']for p in origins);runtime_source_upper=sum(q['runtimeHashes'][p[len(q['runtimePrefix'])+1:]]['sizeBytes']for p in origins);assert runtime_source_upper<=4194304
results=[];owners=[];read_seed=q['sourceReadSeed'];obs_seed=q['sourceObservationSeed'];budget=archive.Budget(END,artifact_write_limit=8388608);root_name='caseops-gradle-9.9.2-guava33.8.0-r1';distribution_name=root_name+'.zip';root=root_name+'/'
payload=hashlib.shake_256(b'caseops-owned-public-one-pass-zip-fixture-v1').digest(1048576+131072)
bodies={root:b'',root+'a.bin':payload,root+'b-empty.txt':b'',root+'c-mode-zero.bin':b'mode-zero',root+'d-notice.txt':b'Synthetic public fixture; no supplier or release authority.'}
plan=[{'name':name,'sha256':hashlib.sha256(raw).hexdigest(),'sizeBytes':len(raw),'unixMode':stat.S_IFDIR|0o755 if name.endswith('/')else 0 if 'mode-zero'in name else stat.S_IFREG|0o644,'sourceKey':'generated:'+name}for name,raw in sorted(bodies.items())]
def parts(key):
 raw=bodies[key.removeprefix('generated:')]
 for at in range(0,len(raw),65536):yield raw[at:at+65536]
def make_owner(path):
 global read_seed,obs_seed
 request={'parentReadBytes':read_seed,'parentFileObservations':obs_seed,'childPhysicalReadLimitBytes':16777216,'childFilesystemObservationLimit':5000,'artifactOutput':path,'ready':True,'artifactWriteLimit':8388608,'modules':{'provider':{'path':q['sources']['newProvider']['path']}}};owned=io.OwnedIO(request,END);owners.append(owned);owned.origins_closed=owned.plans_closed=owned.clean_java_exit=True;owned.bind_budget(budget);p=object.__new__(provider.Pipeline);p.io=owned;p.a=archive;p.budget=budget;return owned,p
receipts=[]
with tempfile.TemporaryDirectory(prefix='caseops-stream-public-')as temporary:
 try:
  owned,p=make_owner(temporary+'/main');old_p=object.__new__(old.Pipeline);old_p.io=owned;old_p.a=archive;old_p.budget=budget
  def positive():
   for generation in(0,1):
    f=owned.output_file(generation,distribution_name);archive.write_archive(f,plan,parts,budget,collect_proofs=False);raw,oracle=owned.seal_output(f,192*1024**2);old_p.normalized_verify(raw,plan);p.normalized_verify(raw,plan);raw=None;before=owned.reads;record=owned.seal_zip(f,192*1024**2,plan,p.normalized_archive_verify);assert record==oracle and owned.reads-before==record['size'];receipt=owned.distribution_read_prebounds[generation]['physicalReadback'];assert receipt['bytes']==receipt['hashedBytes']==record['size']and receipt['tailBytes']<=1048576 and receipt['rollingPrefixBytesMaximum']==65536;receipts.append({'generation':generation,'record':record,'stream':receipt})
   assert receipts[0]['record']==receipts[1]['record']
  def cached_protocol():
   row=next(r for r in owned.outputs.values()if r['generation']==0);reader=io._DistributionReadback(owned,row['fd'],receipts[0]['record']['size'])
   try:
    reader.finish();before=owned.reads
    for offset,whence in((-1,0),(1,2)):
     try:reader.seek(offset,whence)
     except io.IoRefusal:pass
     else:raise AssertionError('BAD_SEEK_ACCEPTED')
    reader.seek(0)
    try:reader.read(1)
    except io.IoRefusal as error:assert error.args==('DISTRIBUTION_PREFIX_REQUEST_OR_BACKWARD_BOUND',)
    else:raise AssertionError('UNCACHED_BACKWARD_ACCEPTED')
    reader.seek(reader.tail_start);assert len(reader.read(22))==22 and owned.reads==before
    try:reader.read(True)
    except io.IoRefusal:pass
    else:raise AssertionError('BOOL_READ_ACCEPTED')
   finally:reader.close()
   try:reader.read(1)
   except io.IoRefusal:pass
   else:raise AssertionError('CLOSED_READ_ACCEPTED')
  def callback_guard():
   row=next(iter(owned.outputs.values()));before=owned.reads
   try:owned.seal_zip(row['file'],192*1024**2,plan,lambda a,b:None)
   except io.IoRefusal as error:assert error.args==('EXACT_CURRENT_PROVIDER_NORMALIZER',)
   else:raise AssertionError('UNKNOWN_CALLBACK_ACCEPTED')
   assert owned.reads==before
  for name,fn in(('ast-first-exact-old-loop-and-role-sealer',lambda:None),('two-independent-writes-native-zipfile-byte-hash-mode-parity',positive),('bounded-tail-prefix-backward-seek-and-close-refusals',cached_protocol),('exact-current-provider-callback-only-before-read',callback_guard)):
   try:fn();results.append({'id':name,'passed':True})
   except BaseException as error:results.append({'id':name,'passed':False,'errorType':type(error).__name__});raise
  read_seed=owned.reads;obs_seed=owned.observations
  def small(path):
   owned,p=make_owner(path);f=owned.output_file(0,distribution_name);small_bodies={root:b'',root+'a.bin':b'public'};small_plan=[{'name':n,'sha256':hashlib.sha256(b).hexdigest(),'sizeBytes':len(b),'unixMode':stat.S_IFDIR|0o755 if n.endswith('/')else stat.S_IFREG|0o644,'sourceKey':n}for n,b in sorted(small_bodies.items())];archive.write_archive(f,small_plan,lambda key:iter((small_bodies[key],))if small_bodies[key]else iter(()),budget,collect_proofs=False);return owned,p,f,small_plan
  def crc_failure():
   global read_seed,obs_seed
   x,p,f,sp=small(temporary+'/crc');f.flush();size=os.fstat(x.outputs[id(f)]['fd']).st_size;reader=io._DistributionReadback(x,x.outputs[id(f)]['fd'],size)
   try:
    with zipfile.ZipFile(reader)as z:
     z.infolist()[-1].CRC^=1
     try:p.normalized_archive_verify(z,sp)
     except zipfile.BadZipFile:pass
     else:raise AssertionError('BAD_CRC_ACCEPTED')
   finally:reader.close()
   read_seed=x.reads;obs_seed=x.observations
  def late_metadata():
   global read_seed,obs_seed
   x,p,f,sp=small(temporary+'/late');original=x.charge;state={'count':0}
   def tapped(current,n=0,obs=0):
    if obs==2:
     state['count']+=1
     if state['count']==2:f.seek(0,2);budget.written(1);f.write(b'!');f.flush();os.fsync(f.fileno())
    return original(n,obs)
   x.charge=types.MethodType(tapped,x)
   try:x.seal_zip(f,192*1024**2,sp,p.normalized_archive_verify)
   except io.IoRefusal as error:assert error.args==('OUTPUT_SAME_FD_FINAL_METADATA',)
   else:raise AssertionError('LATE_FILE_MUTATION_ACCEPTED')
   assert x.records==[{},{}];read_seed=x.reads;obs_seed=x.observations
  def eof_and_clock_identity():
   global read_seed,obs_seed
   x,p=make_owner(temporary+'/eof');f=x.output_file(0,distribution_name)
   try:io._DistributionReadback(x,x.outputs[id(f)]['fd'],1)
   except io.IoRefusal as error:assert error.args==('DISTRIBUTION_EARLY_EOF',)
   else:raise AssertionError('EARLY_EOF_ACCEPTED')
   original=x.clock;sentinel=io.IoRefusal('PUBLIC_ORIGINAL_CLOCK_SENTINEL')
   def refused():raise sentinel
   x.clock=refused
   try:io._DistributionReadback(x,x.outputs[id(f)]['fd'],1)
   except io.IoRefusal as error:assert error is sentinel
   else:raise AssertionError('ORIGINAL_CLOCK_NOT_PRESERVED')
   finally:x.clock=original
   read_seed=x.reads;obs_seed=x.observations
  for name,fn in(('actual-native-zipfile-crc-failure-propagates',crc_failure),('actual-seal-final-file-mutation-refuses-record',late_metadata),('early-eof-and-original-clock-object-preserved',eof_and_clock_identity)):
   try:fn();results.append({'id':name,'passed':True})
   except BaseException as error:results.append({'id':name,'passed':False,'errorType':type(error).__name__});raise
 finally:
  from contextlib import ExitStack
  body_error=sys.exception();cleanup_errors=[]
  def capture():
   stack=ExitStack();stack.push(lambda t,e,b:e is None or(cleanup_errors.append(e),True)[1]);return stack
  for x in owners:
   fds=list(x.files)
   with capture():
    close_rows=x.close()
    assert close_rows==[]
   for fd in fds:
    with capture():
     try:os.fstat(fd)
     except OSError as error:
      if error.errno!=errno.EBADF:raise
     else:raise AssertionError('OWNED_FD_NOT_CLOSED_BEFORE_FIXTURE_CLEANUP')
  for name in loaded:
   with capture():sys.modules.pop(name,None)
  if body_error is not None:
   for error in cleanup_errors:body_error.add_note('Separate public fixture cleanup: '+type(error).__name__)
  elif cleanup_errors:
   for error in cleanup_errors[1:]:cleanup_errors[0].add_note('Separate public fixture cleanup: '+type(error).__name__)
   raise cleanup_errors[0]
assert budget.artifact_written_bytes<=8388608 and budget.decoded_bytes<=16777216
assert len(results)==7 and all(r['passed']for r in results)and denials==[]and time.monotonic()<END and read_seed<=16777216 and obs_seed<=5000
print(json.dumps({'kind':'PUBLIC_OWNED_DISTRIBUTION_STREAM_UNIT','passed':True,'nativeCases':results,'firstASTGate':True,'records':receipts,'readBytes':read_seed,'observations':obs_seed,'runtimeSourceUpperPrechargedBytes':4194304,'actualLoadedRuntimeSourceBytesUpper':runtime_source_upper,'decodedBytes':budget.decoded_bytes,'artifactWrittenBytes':budget.artifact_written_bytes,'constructorDenials':denials,'allOwnedFDsEBADFBeforeFixtureCleanup':True,'realFunctions':['complete original archive writer/Budget','complete old and new provider bytes verifier','exact extracted normalized archive loop','complete new OwnedIO and stream reader/seal_zip','complete unchanged rawbytes seal_output'],'doubles':['synthetic release/origin/plan/Java-exit flags','public q request','owned source_for bytes','one charged late-metadata callback','one original-clock sentinel'],'sdkOrSupplierOrPrivateRuntimeAuthority':False}))
