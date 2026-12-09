"""SOURCE ONLY descriptor IO and exact single trusted Java process for SDK300.
Parent canonical owner supervises this Python worker's private process group.
"""
import hashlib,io,os,resource,select,stat,subprocess,time
from pathlib import Path
from contextlib import contextmanager
FIELDS=('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns')
def frame(s):return tuple(getattr(s,k)for k in FIELDS)
class IoRefusal(ValueError):pass
def need(ok,code):
 if not ok:raise IoRefusal(code)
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
class OwnedIO:
 def __init__(self,q,end):
  self.q=q;self.end=end;self.reads=q['parentReadBytes'];self.observations=q['parentFileObservations'];self.inputs={};self.outputs={};self.records=[{},{}];self.files=[];self.dirs={};self.close_errors=[];self.java=None;self.client=None;self.origins_closed=False;self.plans_closed=False;self.clean_java_exit=False;self._java_exit_verified=False;self.plan_seals={};self.budget=None
  self.read_limit=q['childPhysicalReadLimitBytes'];self.observation_limit=q['childFilesystemObservationLimit'];need(type(self.read_limit)is int and type(self.observation_limit)is int and type(self.reads)is int and type(self.observations)is int and 0<=self.reads<=self.read_limit<=1073741824 and 0<=self.observations<=self.observation_limit<=5000,'EXACT_RESERVED_CHILD_LEDGER_CEILINGS')
  self.root=Path(q['artifactOutput']);self.charge(obs=1);self.root.mkdir(mode=0o700);self.dirs[self.root]=self.root.lstat()
 def clock(self):
  need(time.monotonic()<self.end and resource.getrusage(resource.RUSAGE_SELF).ru_maxrss<=536870912,'SDK300_ORIGINAL_CLOCK_OBSERVED_RSS')
 def charge(self,n=0,obs=0):
  self.clock();need(type(n)is int and 0<=n<=self.read_limit-self.reads and type(obs)is int and 0<=obs<=self.observation_limit-self.observations,'SDK300_SHARED_READ_OBSERVATION_BOUND');self.reads+=n;self.observations+=obs
 def path(self,name):
  need(type(name)is str and name and not name.startswith('/')and all(p not in('','..','.')for p in name.split('/'))and'\\'not in name and':'not in name,'OWNED_RELATIVE_NAME');return self.root/name
 def parents(self,path):
  for parent in reversed(path.parents):
   if parent==self.root or self.root in parent.parents:
    if parent not in self.dirs:
     self.charge(obs=1)
     try:parent.mkdir(mode=0o700)
     except FileExistsError:raise IoRefusal('UNOWNED_OUTPUT_DIRECTORY_COLLISION')
     self.dirs[parent]=parent.lstat()
    before=self.dirs[parent];self.charge(obs=1);actual=parent.lstat();need(stat.S_ISDIR(actual.st_mode)and actual.st_uid==os.getuid()and actual.st_ino==before.st_ino and actual.st_dev==before.st_dev and actual.st_mode==before.st_mode and actual.st_gid==before.st_gid,'OWNED_OUTPUT_DIRECTORY_CHANGED')
 def admit_ref(self,ref,maximum):
  path=Path(ref['path']);need(path.is_absolute()and os.path.normpath(str(path))==str(path),'CANONICAL_INPUT_PATH');key=str(path)
  if key not in self.inputs:
   for parent in reversed(path.parents):self.charge(obs=1);need(stat.S_ISDIR(parent.lstat().st_mode),'NO_INPUT_ANCESTOR_SYMLINK')
   inherited=self.q.get('inheritedInputs',{}).get(key)
   if inherited is not None:
    need(inherited['ref']==ref,'EXACT_INHERITED_INPUT_REFERENCE');fd=inherited['fd']
   else:
    with registered_fd(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,0o400,self.files)as fd:self.files.append(fd)
   self.charge(obs=2);s=os.fstat(fd);need(stat.S_ISREG(s.st_mode)and s.st_uid==os.getuid()and s.st_nlink==1 and 0<s.st_size==ref['sizeBytes']<=maximum and frame(s)==frame(path.lstat()),'EXACT_INPUT_DESCRIPTOR');self.inputs[key]={'fd':fd,'path':path,'frame':frame(s),'ref':ref,'verified':False}
  row=self.inputs[key];need(row['ref']==ref,'INPUT_REFERENCE_CHANGED');return row
 def read_ref(self,ref,maximum):
  row=self.admit_ref(ref,maximum);fd=row['fd'];need(ref['sizeBytes']<=self.read_limit-self.reads,'FULL_INPUT_READ_PREBOUND');os.lseek(fd,0,os.SEEK_SET);size=0;h=hashlib.sha256()
  # Exact preallocated backing has one owner before writes; no parts+full join.
  # getvalue returns immutable bytes only after hash and same-FD reconciliation.
  self.clock()
  with io.BytesIO(b'\0'*ref['sizeBytes'])as buffer:
   while size<ref['sizeBytes']:
    self.charge();part=os.read(fd,min(65536,ref['sizeBytes']-size,self.read_limit-self.reads));need(bool(part),'INPUT_EARLY_EOF');self.charge(len(part));size+=len(part);h.update(part);need(buffer.write(part)==len(part),'INPUT_BUFFER_SHORT_WRITE')
   self.charge(obs=2);need(h.hexdigest()==ref['sha256']and frame(os.fstat(fd))==row['frame']==frame(row['path'].lstat()),'INPUT_SHA_AND_FINAL_METADATA');row['verified']=True;return buffer.getvalue()
 def bind_budget(self,budget):self.budget=budget
 def mapped_name(self,name):
  base='com/caseops/compat/kotlin/'
  if name=='kgp.jar':return'maven/'+base+'kotlin-gradle-plugin-caseops-guava33_8-r1/2.4.20/kotlin-gradle-plugin-caseops-guava33_8-r1-2.4.20.jar'
  if name=='projectCompiler.jar':return'maven/'+base+'kotlin-compiler-embeddable-caseops-guava33_8-r1/2.4.20/kotlin-compiler-embeddable-caseops-guava33_8-r1-2.4.20.jar'
  return'artifacts/'+name
 def output_file(self,generation,name,metadata=False):
  self.clock();need(self.origins_closed and self.q['ready']is True and self.q['artifactWriteLimit']>0 and generation in(0,1),'ALL_THREE_ORIGINS_BEFORE_OUTPUT_FACTORY');need(self.plans_closed and self.clean_java_exit,'ALL_THREE_PLANS_AND_CLEAN_JAVA_EXIT_BEFORE_OUTPUT_FACTORY');relative=name if metadata else self.mapped_name(name);p=self.path('set-'+str(generation)+'/'+relative);self.parents(p);self.charge(obs=2)
  with registered_fd(p,os.O_RDWR|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o400,self.files)as fd:
   self.files.append(fd);s=os.fstat(fd);need(s.st_size==0 and s.st_uid==os.getuid()and s.st_nlink==1 and frame(s)==frame(p.lstat()),'EMPTY_EXCLUSIVE_ARTIFACT_FD');f=os.fdopen(fd,'r+b',closefd=False);self.outputs[id(f)]={'file':f,'fd':fd,'path':p,'relative':relative,'generation':generation};return f
 def seal_output(self,f,maximum):
  row=self.outputs[id(f)];f.flush();os.fsync(row['fd']);self.charge(obs=2);s=os.fstat(row['fd']);need(0<s.st_size<=maximum and s.st_uid==os.getuid()and s.st_nlink==1 and frame(s)==frame(row['path'].lstat()),'OWNED_OUTPUT_METADATA');need(s.st_size<=self.read_limit-self.reads,'OUTPUT_READ_PREBOUND');os.lseek(row['fd'],0,os.SEEK_SET);n=0
  self.clock()
  with io.BytesIO(b'\0'*s.st_size)as buffer:
   while n<s.st_size:
    self.charge();piece=os.read(row['fd'],min(65536,s.st_size-n,self.read_limit-self.reads));need(bool(piece),'OUTPUT_EARLY_EOF');self.charge(len(piece));need(buffer.write(piece)==len(piece),'OUTPUT_BUFFER_SHORT_WRITE');n+=len(piece)
   raw=buffer.getvalue()
  record={'name':row['relative'],'size':len(raw),'unixMode':s.st_mode&0xffff}
  for algorithm in('sha512','sha256','sha1','md5'):record[algorithm]=hashlib.new(algorithm,raw).hexdigest()
  self.charge(obs=2);need(frame(s)==frame(os.fstat(row['fd']))==frame(row['path'].lstat()),'OUTPUT_SAME_FD_FINAL_METADATA');row['frame']=frame(s);row['record']=record;self.records[row['generation']][row['relative']]=record;return raw,record
 def publish_existing(self,generation,source_name,destination,record):
  need(self.mapped_name(source_name)==destination and self.records[generation].get(destination)==record,'EXACT_ALREADY_FINAL_MAVEN_PATH_NO_COPY')
 def write_metadata(self,generation,name,raw):
  need(type(raw)is bytes and 0<len(raw)<=1048576 and self.budget is not None,'FINITE_OWN_METADATA');f=self.output_file(generation,name,metadata=True);self.budget.written(len(raw));n=f.write(raw);need(n==len(raw),'METADATA_SHORT_WRITE');self.seal_output(f,1048576)
 def spawn_java(self,q,wire_module):
  need(self.java is None and self.client is None,'SINGLE_RUNTIME_WORKER');self.java_end=min(self.end,time.monotonic()+90);java=q['java'];self.read_ref(java,1048576)
  need(len(q['asm'])==3 and{r['relativeName']:r['ref']['sha256']for r in q['asm']}==q['trustedAsmSha256'],'ASM_SOURCE_IDENTITY')
  for item in q['asm']:self.read_ref(item['ref'],1048576)
  cp=os.pathsep.join([q['compiledClasses'],*[item['ref']['path']for item in q['asm']]])
  err_path=self.path('java-stderr.log')
  with registered_fd(err_path,os.O_RDWR|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o400,self.files)as fd:self.files.append(fd)
  self.java_stderr=(fd,err_path)
  argv=[java['path'],'-Xmx192m','-cp',cp,'ai.caseops.compat.CompatWorker','--caseops-bounded-wire-v2'];self.java=subprocess.Popen(argv,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=fd,cwd=self.root,env={'PATH':'/usr/bin:/bin','HOME':q['home'],'LANG':'C','LC_ALL':'C'},start_new_session=False)
  need(os.getpgid(self.java.pid)==os.getpgrp(),'JAVA_IN_ACTUAL_OUTER_OWNED_SESSION');os.set_blocking(self.java.stdout.fileno(),False);os.set_blocking(self.java.stdin.fileno(),False)
  def read_exact(n):
   need(type(n)is int and 0<=n<=32*1024**2,'WIRE_READ_EXTENT');need(n<=self.read_limit-self.reads,'FULL_WIRE_READ_PREBOUND');parts=[];size=0
   while size<n:
    self.java_clock();ready=select.select([self.java.stdout],[],[],min(.05,max(0,self.java_end-time.monotonic())))[0]
    if not ready:continue
    request=min(65536,n-size,self.read_limit-self.reads);need(request>0,'WIRE_READ_REMAINING_PREBOUND');part=os.read(self.java.stdout.fileno(),request);self.charge(len(part));need(bool(part),'WIRE_WORKER_EOF');parts.append(part);size+=len(part)
   return b''.join(parts)
  def write_all(raw):
   at=0
   while at<len(raw):
    self.java_clock();ready=select.select([],[self.java.stdin],[],min(.05,max(0,self.java_end-time.monotonic())))[1]
    if not ready:continue
    n=os.write(self.java.stdin.fileno(),memoryview(raw)[at:at+65536]);need(n>0,'WIRE_REQUEST_SHORT_WRITE');at+=n
  self.client=wire_module.CompatWireClient(read_exact,write_all,self.java_clock);return self.client
 def java_clock(self):
  self.clock();need(time.monotonic()<self.java_end,'SDK_ORIGINAL_WORKER_90_SECOND_BOUND')
 def mark_three_origin_seals(self,client):
  need(self.client is client and self.java is not None and self.java.poll()is None,'ACTUAL_SINGLE_RUNTIME_CLIENT_REQUIRED');need(getattr(client,'fixture_mode',True)is False,'SYNTHETIC_WIRE_CLIENT_CANNOT_ADMIT_SDK_OUTPUT');client.require_three_seals();need(not client.refused and len(client.contexts)==3,'ACTUAL_ALL_THREE_RUNTIME_ACKS');self.origins_closed=True
 def mark_three_plans_closed(self,plans):
  self.clock();roles=('kgp','projectCompiler','gradleCompilerMin');need(self.origins_closed and self.client is not None and self.client.closed and not self.client.refused and getattr(self.client,'fixture_mode',True)is False and self.client.planned_roles==set(roles),'ACTUAL_ALL_THREE_FINITE_PLANS_REQUIRED')
  need(type(plans)is dict and tuple(plans)==roles and all(type(plan)is list and plan and len({row['name']for row in plan})==len(plan)for plan in plans.values()),'EXACT_ALL_THREE_PLAN_INVENTORY')
  self.plan_seals={role:self.budget.canonical_sha256(plans[role])for role in roles};self.plans_closed=True
 def mark_clean_java_exit(self):
  self.clock();need(self._java_exit_verified and self.java is not None and self.java.returncode==0 and self.client is not None and self.client.closed and not self.client.refused and getattr(self.client,'fixture_mode',True)is False,'ACTUAL_CLEAN_JAVA_EXIT_REQUIRED');self.clean_java_exit=True
 def finish_java(self):
  self.java_clock();need(self.client is not None and self.client.closed and not self.client.refused,'ACKNOWLEDGED_WORKER_EXIT_REQUIRED');self.java.stdin.close()
  while self.java.poll()is None:self.java_clock();time.sleep(.01)
  need(self.java.returncode==0,'ACTUAL_JAVA_EXIT_NOT_ZERO');need(1<=self.read_limit-self.reads,'WORKER_EOF_READ_PREBOUND');ready=select.select([self.java.stdout],[],[],min(.1,max(0,self.end-time.monotonic())))[0];need(bool(ready),'WORKER_STDOUT_EOF_REQUIRED');extra=os.read(self.java.stdout.fileno(),1);self.charge(len(extra));need(extra==b'','WORKER_EXTRA_AFTER_EXIT');self.java.stdout.close();self.java.wait(timeout=.1)
  fd,path=self.java_stderr;self.charge(obs=2);s=os.fstat(fd);need(s.st_size<=1048576 and frame(s)==frame(path.lstat()),'BOUNDED_WORKER_STDERR');need(s.st_size==0,'WORKER_UNEXPECTED_STDERR');self.java_stderr_frame=frame(s);self._java_exit_verified=True
 def reconcile_output_namespace(self):
  # Two complete root-present namespace observations; every opened scandir is bounded/closed.
  expected_handles={row['path']:(row['fd'],row['frame'])for row in self.outputs.values()};expected_dirs=set(self.dirs)
  if hasattr(self,'java_stderr'):
   need(hasattr(self,'java_stderr_frame'),'ACKNOWLEDGED_STDERR_FRAME_REQUIRED');expected_handles[self.java_stderr[1]]=(self.java_stderr[0],self.java_stderr_frame)
  expected_files=set(expected_handles)
  need(len(expected_files)==len(self.outputs)+(1 if hasattr(self,'java_stderr')else 0),'UNIQUE_TRACKED_OUTPUT_NAMESPACE')
  expected_children={path:set()for path in expected_dirs}
  for path in expected_files|expected_dirs:
   if path!=self.root:
    need(path.parent in expected_children,'COMPLETE_TRACKED_OUTPUT_PARENT');expected_children[path.parent].add(path.name)
  def stderr_identity():
   if hasattr(self,'java_stderr'):
    fd,path=self.java_stderr;self.charge(obs=2);need(hasattr(self,'java_stderr_frame')and self.java_stderr_frame==frame(os.fstat(fd))==frame(path.lstat()),'FINAL_HELD_STDERR_IDENTITY')
  stderr_identity();snapshots={};file_frames={}
  def observe(final):
   current_dirs=set();current_files=set();pending=[self.root]
   while pending:
    parent=pending.pop();need(parent in expected_dirs and parent not in current_dirs,'UNIQUE_OWNED_OUTPUT_DIRECTORY');current_dirs.add(parent)
    self.charge(obs=1);st=parent.lstat();need(stat.S_ISDIR(st.st_mode)and st.st_uid==os.getuid(),'OWNED_OUTPUT_DIRECTORY_METADATA');need(tuple(getattr(st,k)for k in('st_dev','st_ino','st_mode','st_uid','st_gid'))==tuple(getattr(self.dirs[parent],k)for k in('st_dev','st_ino','st_mode','st_uid','st_gid')),'ORIGINAL_OWNED_OUTPUT_DIRECTORY_IDENTITY');before=frame(st);names=set()
    with os.scandir(parent)as entries:
     while True:
      self.charge(obs=1)
      try:entry=next(entries)
      except StopIteration:break
      need(entry.name in expected_children[parent]and entry.name not in names,'UNEXPLAINED_OUTPUT_NAMESPACE_ENTRY');names.add(entry.name);path=parent/entry.name;self.charge(obs=1);value=path.lstat()
      need(value.st_uid==os.getuid()and not stat.S_ISLNK(value.st_mode),'OWNED_OUTPUT_ENTRY_METADATA')
      if path in expected_dirs:need(stat.S_ISDIR(value.st_mode),'OWNED_OUTPUT_DIRECTORY_TYPE');pending.append(path)
      else:
       need(path in expected_files and stat.S_ISREG(value.st_mode)and value.st_nlink==1,'OWNED_OUTPUT_FILE_TYPE');self.charge(obs=1);need(expected_handles[path][1]==frame(value)==frame(os.fstat(expected_handles[path][0])),'ACKNOWLEDGED_OUTPUT_DESCRIPTOR_FRAME');current_files.add(path)
       if final:need(file_frames.get(path)==frame(value),'FINAL_OUTPUT_FILE_METADATA_CHANGED')
       else:file_frames[path]=frame(value)
    need(names==expected_children[parent],'MISSING_OUTPUT_NAMESPACE_ENTRY');self.charge(obs=1);need(frame(parent.lstat())==before,'OUTPUT_DIRECTORY_CHANGED_DURING_INVENTORY')
    if final:need(snapshots.get(parent)==(before,names),'FINAL_OUTPUT_DIRECTORY_OR_NAMESPACE_CHANGED')
    else:snapshots[parent]=(before,names)
   need(current_dirs==expected_dirs and current_files==expected_files,'COMPLETE_ROOT_PRESENT_OUTPUT_NAMESPACE')
  observe(False);observe(True);stderr_identity()
  for path,(fd,before)in expected_handles.items():self.charge(obs=2);need(before==frame(os.fstat(fd))==frame(path.lstat()),'FINAL_ACKNOWLEDGED_OUTPUT_DESCRIPTOR_FRAME')
  return {'complete':True,'uniqueFiles':len(expected_files),'uniqueDirectories':len(expected_dirs),'bothNamespaceAndFinalMetadataObservationsPassed':True}
 def reconcile_two_sets(self,output_sets):
  need(self.records[0]==self.records[1],'WHOLE_TWO_SETS_FILE_HASH_SIZE_MODE_EQUAL')
  for row in self.inputs.values():
   self.charge(obs=2);need(row['verified']and frame(os.fstat(row['fd']))==row['frame']==frame(row['path'].lstat()),'FINAL_HELD_INPUT_IDENTITY')
  for row in self.outputs.values():self.charge(obs=2);need(row.get('frame')==frame(os.fstat(row['fd']))==frame(row['path'].lstat()),'FINAL_EXCLUSIVE_OUTPUT_IDENTITY')
  self.output_namespace_proof=self.reconcile_output_namespace()
 def close(self):
  # contextlib is already loaded by the required archive/zipfile module before
  # canonical IO construction. No new module/metadata allowance is granted.
  from contextlib import ExitStack
  errors=[]
  def capture(label):
   def record(t,e,b):
    if e is not None:
     phase=label[0]if type(label)is list else label;errors.append((phase,e));self.close_errors.append({'phase':phase,'type':type(e).__name__})
    return True
   return record
  def action_exit(label,action):
   def run(t,primary,b):
    with ExitStack()as attempt:attempt.push(capture(label));action()
    return False
   return run
  def choose(t,primary,b):
   self._close_actual_errors=tuple(errors);selected=primary
   if selected is None:selected=next((e for phase,e in errors if not isinstance(e,Exception)),None)
   if selected is not None:
    selected.caseops_io_cleanup_errors=tuple(errors)
    for phase,e in errors:
     if e is not selected:selected.add_note('Separate owned close: '+type(e).__name__)
   if primary is None and selected is not None:raise selected
   return False
  def stream_close(stream):
   if not stream.closed:stream.close()
  actions=[]
  if self.java is not None:
   for stream in(self.java.stdin,self.java.stdout):
    if stream is not None:actions.append(('java-pipe-close',lambda stream=stream:stream_close(stream)))
  for row in self.outputs.values():actions.append(('artifact-stream-close',row['file'].close))
  for fd in self.files:actions.append(('descriptor-close',lambda fd=fd:os.close(fd)))
  with ExitStack()as cleanup:
   cleanup.push(choose)
   for label,action in reversed(actions):cleanup.push(action_exit(label,action))
   if self.java is not None and self.java.poll()is None:
    phase=['known-java-cleanup']
    with ExitStack()as attempt:
     attempt.push(capture(phase))
     try:self.java.terminate();self.java.wait(timeout=2)
     except subprocess.TimeoutExpired:phase[0]='known-java-kill-wait';self.java.kill();self.java.wait(timeout=2)
  return self.close_errors
