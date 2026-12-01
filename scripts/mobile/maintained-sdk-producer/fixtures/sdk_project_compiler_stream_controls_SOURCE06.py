import ast,copy,errno,hashlib,io,json,os,stat,sys,tempfile,time,types,weakref,zipfile
q=json.load(sys.stdin);END=q['start']+20
assert time.monotonic()<END
for row in q['sources'].values():assert len(row['raw'].encode())==row['sizeBytes'] and hashlib.sha256(row['raw'].encode()).hexdigest()==row['sha256']
def tree(key):return ast.parse(q['sources'][key]['raw'],filename=q['sources'][key]['path'])
def cls(t,name):return next(n for n in t.body if isinstance(n,ast.ClassDef)and n.name==name)
def method(c,name):return next(n for n in c.body if isinstance(n,ast.FunctionDef)and n.name==name)
def same(a,b):return ast.dump(a,include_attributes=False)==ast.dump(b,include_attributes=False)
old_io,new_io=tree('oldIO'),tree('newIO');copy_io=copy.deepcopy(new_io);reader=cls(copy_io,'_CompilerReadback');assert [n.id for n in reader.bases]==['_DistributionReadback']and reader.decorator_list==[]
copy_io.body.remove(reader);io_class=cls(copy_io,'OwnedIO');added=method(io_class,'seal_prepared');assert [n.arg for n in added.args.args]==['self','f','maximum','plan','provider']and added.args.defaults==[]and added.args.kwonlyargs==[]and added.args.vararg is added.args.kwarg is None and added.decorator_list==[];io_class.body.remove(added);assert same(old_io,copy_io)
for node in old_io.body:
 if isinstance(node,ast.ClassDef)and node.name=='_DistributionReadback':assert ast.get_source_segment(q['sources']['oldIO']['raw'],node)==ast.get_source_segment(q['sources']['newIO']['raw'],cls(new_io,node.name))
for name in('seal_output','seal_zip'):
 assert ast.get_source_segment(q['sources']['oldIO']['raw'],method(cls(old_io,'OwnedIO'),name))==ast.get_source_segment(q['sources']['newIO']['raw'],method(cls(new_io,'OwnedIO'),name))
old_provider,new_provider=tree('oldProvider'),tree('newProvider');expected=copy.deepcopy(old_provider);preflight=next(n for n in expected.body if isinstance(n,ast.FunctionDef)and n.name=='direct_guava_preflight');assert isinstance(preflight.body[0],ast.Expr)and isinstance(preflight.body[0].value,ast.Constant)and preflight.body[0].value.value=='Held ZIP/two-body check.';del preflight.body[0]
role=method(cls(expected,'Pipeline'),'write_prepared_role');loop=next(n for n in role.body if isinstance(n,ast.For)and isinstance(n.target,ast.Name)and n.target.id=='generation');matches=[(i,n)for i,n in enumerate(loop.body)if isinstance(n,ast.Assign)and isinstance(n.targets[0],ast.Tuple)and [v.id for v in n.targets[0].elts]==['raw','record']];assert len(matches)==1;index,assignment=matches[0];assert isinstance(assignment.value,ast.Call)and assignment.value.func.attr=='seal_output'and len(assignment.value.args)==2 and assignment.value.keywords==[];assignment.value.func.attr='seal_prepared';assignment.value.args.extend([ast.Name(id='plan',ctx=ast.Load()),ast.Name(id='self',ctx=ast.Load())]);normalize=loop.body[index+1];assert isinstance(normalize,ast.Expr)and isinstance(normalize.value,ast.Call)and normalize.value.func.attr=='normalized_verify'and [n.id for n in normalize.value.args]==['raw','plan'];loop.body[index+1]=ast.If(test=ast.parse('raw is not None',mode='eval').body,body=[normalize],orelse=[]);assert same(expected,new_provider)
for name in('normalized_verify','normalized_archive_verify','distribution'):
 assert ast.get_source_segment(q['sources']['oldProvider']['raw'],method(cls(old_provider,'Pipeline'),name))==ast.get_source_segment(q['sources']['newProvider']['raw'],method(cls(new_provider,'Pipeline'),name))
# No semantic variant executes before these complete whole-module AST gates.
denials=[]
def audit(event,args):
 if event.startswith(('socket.','http.client.','urllib.','subprocess.','os.spawn','os.exec','os.fork','ctypes.'))or event in('os.system','os.posix_spawn','os.posix_spawnp'):
  denials.append(event);raise RuntimeError('PUBLIC_COMPILER_FIXTURE_CONSTRUCTOR_DENIED')
sys.addaudithook(audit)
loaded=[]
def load(key,name):
 row=q['sources'][key];m=types.ModuleType(name);m.__file__=row['path'];sys.modules[name]=m;loaded.append(name);exec(compile(row['raw'],row['path'],'exec'),m.__dict__);return m
subject=load('newIO','public_compiler_io');provider=load('newProvider','public_compiler_provider');old=load('oldProvider','public_old_compiler_provider');archive=load('archive','public_compiler_archive');wire=load('wire','public_compiler_wire')
origins={getattr(getattr(m,'__spec__',None),'origin',None)for m in tuple(sys.modules.values())};origins={p for p in origins if type(p)is str and p.startswith('/')};assert all(p.startswith(q['runtimePrefix']+'/')and p[len(q['runtimePrefix'])+1:]in q['runtimeHashes']for p in origins);runtime_source_upper=sum(q['runtimeHashes'][p[len(q['runtimePrefix'])+1:]]['sizeBytes']for p in origins);assert runtime_source_upper<=4194304
results=[];owners=[];tail=None;packed_path_issued=False;read_seed=q['sourceReadSeed'];obs_seed=q['sourceObservationSeed'];budget=archive.Budget(END,artifact_write_limit=8388608);receipts=[];packed_owners=[]
NATIVE_IDS=['compiler-ast-first-whole-module-and-default-bytepaths','compiler-two-generations-large-central-native-four-hash-parity','compiler-plan-tail-bound-and-uncached-backward-refusals','compiler-provider-budget-owner-role-and-plan-before-read','compiler-native-crc-failure-publishes-no-record','compiler-final-owned-file-mutation-publishes-no-record','compiler-eof-clock-identity-and-legacy-raw-role-delegation']
def carry(x):
 global read_seed,obs_seed
 read_seed=x.reads;obs_seed=x.observations
def make_owner(path):
 request={'parentReadBytes':read_seed,'parentFileObservations':obs_seed,'childPhysicalReadLimitBytes':16777216,'childFilesystemObservationLimit':5000,'artifactOutput':path,'ready':True,'artifactWriteLimit':8388608,'modules':{'provider':{'path':q['sources']['newProvider']['path']},'wire':{'path':q['sources']['wire']['path']}}};x=subject.OwnedIO(request,END);owners.append(x);x.origins_closed=x.plans_closed=x.clean_java_exit=True;x.bind_budget(budget);p=object.__new__(provider.Pipeline);p.io=x;p.a=archive;p.budget=budget;p.wire=None;p._all_live_preflight=True;p.prepared_plan_hashes={};p.output_sets=[{},{}];p.cache={};p.rows={'projectCompiler':{}};p.prepared_buffers={'projectCompiler':{}};return x,p
def public_plan(bodies):return[{'name':n,'sha256':hashlib.sha256(b).hexdigest(),'sizeBytes':len(b),'unixMode':stat.S_IFDIR|0o755 if n.endswith('/')else 0 if n.endswith('zero-mode.bin')else stat.S_IFREG|0o644,'sourceKey':'generated:'+n}for n,b in sorted(bodies.items())]
def parts(bodies,key):
 raw=bodies[key.removeprefix('generated:')]
 for at in range(0,len(raw),65536):yield raw[at:at+65536]
def packed(p,rows,role='projectCompiler'):
 p.wire=wire;witness=object();archive._MIN_ORIG[p]=witness;wire._PACK_ADMITTED[p]=(id(archive),id(wire),witness,None);digest=budget.canonical_sha256(rows);p.prepared_plan_hashes['projectCompiler']=digest
 frozen=archive._FrozenExecutionPlan(tuple(archive._FrozenExecutionRow(row,archive._EXECUTION_PLAN_ISSUER)for row in rows),digest,archive._EXECUTION_PLAN_ISSUER);plan=wire._pack_frozen_plan(frozen,p,role,archive,{r['sourceKey']:r['sourceKey']for r in rows});bind_plan(p,plan,role);packed_owners.append(p);return plan
def bind_plan(p,plan,role='projectCompiler'):wire._PACK_OWN[p]={role:(weakref.ref(plan),tuple(id(getattr(plan,k))for k in('_names','_body','_keys','_digest','_owner','_role')))}
def prepared(p,plan,bodies):
 generated={'generated:'+name:raw for name,raw in bodies.items()};p.prepared_buffers['projectCompiler']=dict(generated);return{'role':'projectCompiler','plan':plan,'generated':generated,'generated_meta':{}}
def small(path):
 x,p=make_owner(path);bodies={'fixture/':b'','fixture/value.bin':b'public-compiler-fixture'};rows=public_plan(bodies);p.prepared_plan_hashes['projectCompiler']=budget.canonical_sha256(rows);f=x.output_file(0,'projectCompiler.jar');archive.write_archive(f,rows,lambda key:parts(bodies,key),budget,collect_proofs=False);return x,p,f,rows
with tempfile.TemporaryDirectory(prefix='caseops-compiler-stream-public-')as temporary:
 body_error=None
 try:
  x,p=make_owner(temporary+'/main');bodies={'fixture/':b'','fixture/zero-mode.bin':b'zero-mode'};bodies.update({'fixture/'+('x'*220)+format(n,'04x')+'.class':b'public-class'for n in range(4096)});rows=public_plan(bodies);plan=packed(p,rows);packed_path_issued=True;tail=22+sum(46+len(r['name'].encode('utf-8'))for r in rows);assert 1048576<tail<8388608
  old_p=object.__new__(old.Pipeline);old_p.budget=budget;old_p.a=archive
  def positive():
   before=x.reads;data=prepared(p,plan,bodies);p.write_prepared_role('projectCompiler',data);f0=next(v['file']for v in x.outputs.values()if v['generation']==0);raw,oracle=x.seal_output(f0,160*1024**2);old_p.normalized_verify(raw,rows);p.normalized_verify(raw,plan);oracle_size=len(raw);oracle_hashes={name:hashlib.new(name,raw).hexdigest()for name in('sha512','sha256','sha1','md5')};raw=None;assert x.reads-before==3*oracle_size
   for generation in(0,1):
    record=p.output_sets[generation]['projectCompiler'];r=x.compiler_readbacks[generation];assert record['size']==oracle_size and all(record[name]==value for name,value in oracle_hashes.items())and record['unixMode']==stat.S_IFREG|0o400;assert r['observedOutputBytes']==r['physicalReadbackBytes']==r['hashedBytes']==oracle_size and r['planDerivedTailBytes']==tail and r['rollingPrefixBytesMaximum']==65536;receipts.append({'generation':generation,'record':record,'stream':r})
   assert p.output_sets[0]['projectCompiler']==p.output_sets[1]['projectCompiler']and all('minBytes'not in s for s in p.output_sets)
  def protocol():
   y,a=make_owner(temporary+'/protocol');protocol_bodies={'fixture/':b'','fixture/payload.bin':hashlib.shake_256(b'public-small-protocol-fixture').digest(153600)};sp=public_plan(protocol_bodies);f=y.output_file(0,'projectCompiler.jar');archive.write_archive(f,sp,lambda key:parts(protocol_bodies,key),budget,collect_proofs=False);f.flush();size=f.tell();assert size<=262144;row=y.outputs[id(f)];reader=subject._CompilerReadback(y,row['fd'],size,sp)
   try:
    reader.seek(0);assert len(reader.read(65536))==65536 and len(reader.read(65536))==65536;before=y.reads;reader.seek(0)
    try:reader.read(1)
    except subject.IoRefusal as error:assert error.args==('DISTRIBUTION_PREFIX_REQUEST_OR_BACKWARD_BOUND',)
    else:raise AssertionError('UNCACHED_BACKWARD_ACCEPTED')
    reader.seek(reader.tail_start);assert len(reader.read(22))==22 and y.reads==before
    for offset,whence in((-1,0),(1,2)):
     try:reader.seek(offset,whence)
     except subject.IoRefusal:pass
     else:raise AssertionError('BAD_SEEK_ACCEPTED')
    try:reader.read(True)
    except subject.IoRefusal:pass
    else:raise AssertionError('BOOL_READ_ACCEPTED')
   finally:reader.close()
   try:reader.read(1)
   except subject.IoRefusal:pass
   else:raise AssertionError('CLOSED_READ_ACCEPTED')
   before=y.reads
   for bad in([{'name':True}],[{'name':'x'*65535}]*129):
    try:subject._CompilerReadback(y,row['fd'],size,bad)
    except subject.IoRefusal:pass
    else:raise AssertionError('INVALID_CENTRAL_PLAN_ACCEPTED')
   assert y.reads==before and subject._DistributionReadback.TAIL==1048576;carry(y)
  def gate_failures():
   assert x.reads<=read_seed and x.observations<=obs_seed;x.reads=read_seed;x.observations=obs_seed
   f=next(v['file']for v in x.outputs.values()if v['generation']==0);before=x.reads;before_obs=x.observations;recorded=dict(x.records[0]);proof=wire._PACK_OWN[p]
   def refused(call,expected=subject.IoRefusal):
    try:call()
    except expected:pass
    else:raise AssertionError('BAD_COMPILER_AUTHORITY_ACCEPTED')
    assert x.reads==before and x.observations==before_obs and x.records[0]==recorded
   wrong=object.__new__(provider.Pipeline);wrong.io=object();refused(lambda:x.seal_prepared(f,160*1024**2,plan,wrong))
   prior=p.budget;p.budget=object()
   try:refused(lambda:x.seal_prepared(f,160*1024**2,plan,p))
   finally:p.budget=prior
   foreign=wire._PackedExecutionPlan(plan._names,plan._body,plan._keys,plan._digest,wrong,'projectCompiler',wire._PACK_ISSUER);refused(lambda:x.seal_prepared(f,160*1024**2,foreign,p));wrong_role=wire._PackedExecutionPlan(plan._names,plan._body,plan._keys,plan._digest,p,'kgp',wire._PACK_ISSUER);refused(lambda:x.seal_prepared(f,160*1024**2,wrong_role,p))
   try:
    wire._PACK_OWN[p]={};refused(lambda:x.seal_prepared(f,160*1024**2,plan,p),wire._PackedExecutionRefusal)
   finally:wire._PACK_OWN[p]=proof
   altered=wire._PackedExecutionPlan(plan._names,b'\0'*32+plan._body[32:],plan._keys,plan._digest,p,'projectCompiler',wire._PACK_ISSUER)
   try:
    bind_plan(p,altered);refused(lambda:x.seal_prepared(f,160*1024**2,altered,p))
   finally:wire._PACK_OWN[p]=proof
   refused(lambda:x.seal_prepared(f,160*1024**2,rows,p));prior=p._all_live_preflight;p._all_live_preflight=False
   try:refused(lambda:x.seal_prepared(f,160*1024**2,plan,p))
   finally:p._all_live_preflight=prior
  def crc():
   y,a,f,sp=small(temporary+'/crc');row=y.outputs[id(f)];f.flush();size=f.tell();y.charge(22);tail_bytes=os.pread(row['fd'],22,size-22);assert len(tail_bytes)==22 and tail_bytes[:4]==b'PK\5\6';at=int.from_bytes(tail_bytes[16:20],'little')+16;y.charge(4);old_crc=os.pread(row['fd'],4,at);assert len(old_crc)==4;budget.written(4);written=os.pwrite(row['fd'],(int.from_bytes(old_crc,'little')^1).to_bytes(4,'little'),at);assert written==4
   try:y.seal_prepared(f,160*1024**2,sp,a)
   except zipfile.BadZipFile:pass
   else:raise AssertionError('NATIVE_CRC_NOT_REJECTED')
   assert not y.records[0];carry(y)
  def mutation():
   y,a,f,sp=small(temporary+'/mutation');fd=y.outputs[id(f)]['fd'];original=subject.os;calls=0
   class Proxy:
    def __getattr__(self,name):return getattr(original,name)
    def fstat(self,actual):
     nonlocal calls
     if actual==fd:
      calls+=1
      if calls==2:
       budget.written(1);written=original.pwrite(fd,b'\0',0);assert written==1
     return original.fstat(actual)
   try:
    subject.os=Proxy()
    try:y.seal_prepared(f,160*1024**2,sp,a)
    except subject.IoRefusal as error:assert error.args==('OUTPUT_SAME_FD_FINAL_METADATA',)
    else:raise AssertionError('LATE_MUTATION_NOT_REJECTED')
   finally:subject.os=original
   assert subject.os is original and calls==2 and not y.records[0];carry(y)
  def eof_clock_defaults():
   y,a,f,sp=small(temporary+'/eof');fd=y.outputs[id(f)]['fd'];original=subject.os
   class Proxy:
    def __getattr__(self,name):return getattr(original,name)
    def pread(self,actual,count,offset):return b''if actual==fd else original.pread(actual,count,offset)
   try:
    subject.os=Proxy()
    try:y.seal_prepared(f,160*1024**2,sp,a)
    except subject.IoRefusal as error:assert error.args==('DISTRIBUTION_EARLY_EOF',)
    else:raise AssertionError('EARLY_EOF_ACCEPTED')
   finally:subject.os=original
   assert subject.os is original and not y.records[0];carry(y)
   y,a,f,sp=small(temporary+'/clock');sentinel=RuntimeError('PUBLIC_ORIGINAL_CLOCK_SENTINEL');old_clock=y.clock;had='clock'in vars(y);own=vars(y).get('clock');before=y.reads
   def fail():raise sentinel
   try:
    y.clock=fail
    try:y.seal_prepared(f,160*1024**2,sp,a)
    except RuntimeError as error:assert error is sentinel
    else:raise AssertionError('ORIGINAL_CLOCK_OBJECT_REPLACED')
   finally:
    if had:y.clock=own
    else:del y.clock
   assert y.clock.__self__ is old_clock.__self__ and y.clock.__func__ is old_clock.__func__ and ('clock'in vars(y))is had and y.reads==before;carry(y)
   y,a=make_owner(temporary+'/legacy');small_bodies={'fixture.txt':b'legacy-public'};sp=public_plan(small_bodies)
   for generation,role in((0,'kgp'),(1,'gradleCompilerMin')):
    f=y.output_file(generation,role+'.jar');archive.write_archive(f,sp,lambda key:parts(small_bodies,key),budget,collect_proofs=False);raw,record=y.seal_prepared(f,160*1024**2,sp,a);assert type(raw)is bytes and len(raw)==record['size'];old_p.normalized_verify(raw,sp);a.normalized_verify(raw,sp);assert all(record[name]==hashlib.new(name,raw).hexdigest()for name in('sha512','sha256','sha1','md5'));raw=None
   assert not hasattr(y,'compiler_readbacks');carry(y)
  functions=[lambda:None,positive,protocol,gate_failures,crc,mutation,eof_clock_defaults]
  for name,fn in zip(NATIVE_IDS,functions,strict=True):
   try:fn();results.append({'id':name,'passed':True})
   except BaseException as error:results.append({'id':name,'passed':False,'errorType':type(error).__name__});raise
   if name in(NATIVE_IDS[1],NATIVE_IDS[3]):carry(x)
 except BaseException as error:body_error=error;raise
 finally:
  from contextlib import ExitStack
  cleanup_errors=[]
  def capture(fd=False):
   stack=ExitStack()
   def collect(t,e,b):
    if e is not None:
     cleanup_errors.append(e)
     if fd:all_fds_closed[0]=False
    return True
   stack.push(collect);return stack
  ordinary_close_rows=[];all_fds=[];closed_fd_observations=0;all_fds_closed=[True]
  for owner in owners:
   all_fds.extend(owner.files)
   with capture():ordinary_close_rows.extend(owner.close())
  for fd in set(all_fds):
   with capture(True):
    if obs_seed>=5000:raise AssertionError('PUBLIC_FD_FINAL_OBSERVATION_BOUND')
    obs_seed+=1;closed_fd_observations+=1
    try:os.fstat(fd)
    except OSError as error:
     if error.errno!=errno.EBADF:raise
    else:raise AssertionError('OWNED_FD_NOT_CLOSED_BEFORE_FIXTURE_CLEANUP')
  for owner in packed_owners:
   for table in(wire._PACK_OWN,wire._PACK_ADMITTED,archive._MIN_ORIG):
    with capture():table.pop(owner,None)
  for name in loaded:
   with capture():sys.modules.pop(name,None)
  selected=body_error
  if selected is None and cleanup_errors:selected=cleanup_errors[0]
  if selected is None and(ordinary_close_rows or denials):selected=AssertionError('PUBLIC_SEPARATE_CLEANUP_OR_DENIAL')
  expected=[{'id':name,'passed':True}for name in NATIVE_IDS]
  within=read_seed<=16777216 and obs_seed<=5000 and budget.artifact_written_bytes<=8388608 and budget.decoded_bytes<=16777216
  if selected is None and(results!=expected or not within):selected=AssertionError('PUBLIC_COMPLETE_INVENTORY_AND_BUDGET')
  by_id={r['id']:r for r in results};native=[by_id.get(name,{'id':name,'passed':None,'outcome':'UNOBSERVED'})for name in NATIVE_IDS]
  value={'kind':'ACTUAL_PUBLIC_PROJECT_COMPILER_STREAM_SEVEN','passed':selected is None,'firstASTGate':True,'nativeCases':native,'constructorDenials':denials,'allOwnedFDsEBADFBeforeFixtureCleanup':all_fds_closed[0] if all_fds else None,'fdFinalObservations':closed_fd_observations,'ordinaryCloseRows':ordinary_close_rows,'separateCleanupTypes':[type(e).__name__ for e in cleanup_errors],'primaryType':None if body_error is None else type(body_error).__name__,'readBytes':read_seed if selected is None else None,'lastMergedReadBytes':read_seed,'observations':obs_seed,'counterReconciliation':'MERGED'if selected is None else 'UNVERIFIED','individualObservedOwnerCounters':[{'reads':o.reads,'observations':o.observations}for o in owners],'decodedBytes':budget.decoded_bytes,'writtenBytes':budget.artifact_written_bytes,'runtimeSourceUpper':runtime_source_upper,'twoGenerationReceipts':receipts,'planCentralTailBytes':tail,'realProductionPackedPath':True if len(receipts)==2 else 'UNOBSERVED','syntheticPackedOwnerIssued':packed_path_issued,'packedOwnerWitnessSynthetic':True,'sourceFunctionsUnderTest':['write_prepared_role','source_for','release','write_archive','_pack_frozen_plan','_packed_digest','_CompilerReadback','seal_prepared','normalized_archive_verify','normalized_verify'],'supplierOrPrivateFullSDKAuthority':False,'DReaderUnchanged':True,'fixtureCleanupPendingAtPublication':True}
  with capture():print(json.dumps(value))
  if selected is None and cleanup_errors:selected=cleanup_errors[0]
  if selected is not None:raise selected
