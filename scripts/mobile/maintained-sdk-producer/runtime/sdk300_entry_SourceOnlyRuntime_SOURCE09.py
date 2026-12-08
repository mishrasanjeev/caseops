"""SOURCE ONLY SDK300 child entry. Executes only hash-bound supplied source descriptors.
Every passed descriptor remains owned by this entry through final reconciliation.
"""
import hashlib,json,os,re,stat,sys,time,types
F=('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns')
def frame(s):return tuple(getattr(s,k)for k in F)
def need(ok,code):
 if not ok:raise ValueError(code)
def run():
 start=SDK300_ENTRY_LIFE['start'];end=start;boot_read=0;boot_obs=0;read_limit=0;obs_limit=0
 all_fds=[];held=[];io=None;result=None;failure=None;close_errors=[];primary=None;runtime_report=None;runtime_errors=[];late_output=None;input_rows=[];late_inputs=None;input_finalizer=None
 def own_fd(fd):
  need(type(fd)is int and fd>=0,'TYPED_INHERITED_DESCRIPTOR')
  if fd not in all_fds:all_fds.append(fd)
 def boot_charge(n=0,obs=0):
  nonlocal boot_read,boot_obs
  need(time.monotonic()<end and type(n)is int and 0<=n<=read_limit-boot_read and type(obs)is int and 0<=obs<=obs_limit-boot_obs,'BOOTSTRAP_SHARED_READ_OBSERVATION_BOUND');boot_read+=n;boot_obs+=obs
 def read_fd(fd,ref,maximum):
  nonlocal boot_read,boot_obs
  boot_charge(obs=2);s=os.fstat(fd);need(stat.S_ISREG(s.st_mode)and s.st_uid==os.getuid()and s.st_nlink==1 and 0<s.st_size==ref['sizeBytes']<=maximum,'EXACT_INHERITED_SOURCE');os.lseek(fd,0,os.SEEK_SET);need(s.st_size+1<=read_limit-boot_read,'BOOTSTRAP_READ_PREFLIGHT');raw=os.read(fd,s.st_size+1);boot_charge(len(raw));need(len(raw)==s.st_size and hashlib.sha256(raw).hexdigest()==ref['sha256']and frame(s)==frame(os.fstat(fd)),'SAME_FD_SOURCE_SHA');held.append((fd,ref.get('path'),frame(s)));return raw
 try:
  need(len(sys.argv)==7,'EXACT_REQUEST_MANIFEST_ARGUMENTS');qfd=int(sys.argv[1]);own_fd(qfd);mfd=int(sys.argv[4]);own_fd(mfd);need(qfd!=mfd,'UNIQUE_STARTUP_DESCRIPTORS')
  end=float(os.environ['CASEOPS_SDK300_END_MONOTONIC']);need(start<end<=start+300,'SAME_PARENT_SDK300_DEADLINE');need(os.environ.get('CASEOPS_SDK300_CHILD_GO')=='ROOT_REVIEWED_SDK300_ONCE','EXPLICIT_PARENT_GO')
  read_limit=int(os.environ['CASEOPS_SDK300_CHILD_READ_LIMIT']);obs_limit=int(os.environ['CASEOPS_SDK300_CHILD_OBS_LIMIT']);boot_read=int(os.environ['CASEOPS_SDK300_PARENT_READ']);boot_obs=int(os.environ['CASEOPS_SDK300_PARENT_OBS']);need(0<=boot_read<=read_limit<=1073741824 and 0<=boot_obs<=obs_limit<=5000,'EXACT_PARENT_LEDGER_SEEDS')
  q=json.loads(read_fd(qfd,{'sha256':sys.argv[2],'sizeBytes':int(sys.argv[3])},1048576));manifest=json.loads(read_fd(mfd,{'sha256':sys.argv[5],'sizeBytes':int(sys.argv[6])},1048576))
  SDK300_ENTRY_LIFE['install_entry'](q,boot_charge,lambda:(boot_read,boot_obs),read_limit,obs_limit)
  sources=manifest['modules'];inputs=manifest['inputs'];need(type(sources)is list and type(inputs)is list and all(type(row)is dict for row in sources+inputs),'TYPED_INHERITED_MANIFEST_ROWS')
  fds=[row.get('fd')for row in sources+inputs];startup={qfd,mfd}
  for fd in fds:
   if type(fd)is int and fd>=0:own_fd(fd)
  need(all(type(fd)is int and fd>=0 for fd in fds)and len(fds)==len(set(fds))and not set(fds)&startup,'UNIQUE_ALL_INHERITED_FDS');modules={}
  need(type(q['childPhysicalReadLimitBytes'])is int and type(q['childFilesystemObservationLimit'])is int and q['childPhysicalReadLimitBytes']==read_limit and q['childFilesystemObservationLimit']==obs_limit,'EXACT_PARENT_CHILD_LEDGER_CEILINGS')
  need(q['kind']=='caseops-sdk300-complete-assembly-request-v1'and q['ready']is True and q['maximumSeconds']==300 and 0<q['artifactWriteLimit']<=1073741824,'EXACT_READY_SDK300_REQUEST');need(manifest['kind']=='caseops-sdk300-owned-inherited-fds-v1','EXACT_FD_MANIFEST')
  need([r['role']for r in sources]==['io','provider','archive','wire','manifest','metadata','consumer'],'EXACT_RUNTIME_SOURCE_MODULES')
  for row in sources:
   need(row['ref']==q['modules'][row['role']],'EXACT_SOURCE_MODULE_REFERENCE');raw=read_fd(row['fd'],row['ref'],32768);m=SDK300_ENTRY_LIFE['execute_module'](row['ref'],raw,'sdk300_'+row['role']);modules[row['role']]=m
  expected={**q['inputs'],**{'origin:'+key:ref for key,ref in q['originInputs'].items()},**{'metadata:'+key:ref for key,ref in q['metadataInputs'].items()}};need(len(inputs)==len(expected)==13 and len({r['role']for r in inputs})==len(inputs)and set(r['role']for r in inputs)==set(expected),'COMPLETE_UNIQUE_EIGHT_INPUT_TWO_ORIGIN_PLUS_METADATA_FD_SET');inherited={}
  for row in inputs:
   need(row['ref']==expected[row['role']],'EXACT_SUPPLIER_REFERENCE');fd=row['fd'];need(type(row['metadata'])is list and len(row['metadata'])==9 and all(type(value)is int for value in row['metadata']),'TYPED_ADMITTED_INPUT_DESCRIPTOR_FRAME');before=tuple(row['metadata']);inherited[row['ref']['path']]={'ref':row['ref'],'fd':fd,'metadata':before};input_rows.append((fd,row['ref']['path'],before))
  q['inheritedInputs']=inherited;q['parentReadBytes']=boot_read;q['parentFileObservations']=boot_obs;io=modules['io'].OwnedIO(q,end);input_finalizer=io.defer_input_finals(tuple(input_rows),tuple(held));SDK300_ENTRY_LIFE['bind_io'](io,boot_read,boot_obs,modules);client=io.spawn_java(q,modules['wire']);pipeline=modules['provider'].Pipeline(q,io,modules['archive'],modules['wire'],modules['manifest'],modules['metadata'],modules['consumer']);result=pipeline.run(client)
 except BaseException as e:
  primary=e;failure={'type':type(e).__name__,'message':str(e),'decodeAccountingFailures':[]}
  receipts=getattr(e,'caseops_decode_failures',[])
  valid=type(receipts)is list and len(receipts)<=8
  if valid:
   for row in receipts:
    valid=valid and type(row)is dict and set(row)=={'requestedBytes','conservativelyChargedBytes','exactDecodedBytesKnown','accountingFailure'}
    if not valid:break
    valid=type(row['requestedBytes'])is int and 0<=row['requestedBytes']<=65536 and type(row['conservativelyChargedBytes'])is int and 0<=row['conservativelyChargedBytes']<=row['requestedBytes']and row['exactDecodedBytesKnown']is False
    account=row['accountingFailure']
    if account is not None:valid=valid and type(account)is dict and set(account)=={'errorClass','code'}and type(account['errorClass'])is str and re.fullmatch('[A-Za-z_][A-Za-z0-9_]{0,127}',account['errorClass'])and type(account['code'])is str and re.fullmatch('[A-Z][A-Z0-9_]{0,127}',account['code'])
    if not valid:break
  if valid:failure['decodeAccountingFailures']=receipts
  else:failure['decodeAccountingReceiptRefused']=True
  raise
 finally:
  pending=[];current=sys.exception()
  if primary is not None and current is not None and current is not primary:pending.append(('entry-body-reporting',current))
  class EntryCleanupCapture:
   # Entry-only recording, not a resource/permission API. The chosen actual
   # object is re-raised after EVERY remaining close and final publication.
   def __init__(self,phase):self.phase=phase
   def __enter__(self):return self
   def __exit__(self,t,e,b):
    nonlocal failure
    if e is not None:
     pending.append((self.phase,e));row={'phase':self.phase,'type':type(e).__name__}
     if self.phase in('owned-io-cleanup','inherited-fd-close'):close_errors.append(row)
     else:runtime_errors.append(row)
     if failure is None:failure={'type':{'runtime-final':'SDK300RuntimeFinalRefused','late-input-identities':'SDK300LateInputIdentityRefused','late-output-directories':'SDK300LateOutputNamespaceRefused','entry-publication':'SDK300EntryPublicationRefused'}.get(self.phase,'OwnedDescriptorCloseFailure')}
    return e is not None
  with EntryCleanupCapture('runtime-final'):
   runtime_report=SDK300_ENTRY_LIFE['finalize_entry'](primary)
   if type(runtime_report)is not dict or runtime_report.get('passed')is not True or runtime_report.get('constructorDenials'):
    if failure is None:failure={'type':'SDK300RuntimeFinalRefused'}
  with EntryCleanupCapture('late-input-identities'):
   if input_finalizer is not None:late_inputs=input_finalizer()
   else:
    for fd,path,before in tuple(held)+tuple(input_rows):
     (io.charge if io is not None else boot_charge)(obs=2 if path else 1);need(frame(os.fstat(fd))==before,'FINAL_HELD_DESCRIPTOR_FRAME')
     if path:need(frame(os.lstat(path))==before,'FINAL_HELD_NAMED_FRAME')
    late_inputs={'complete':True,'uniqueDescriptors':len(held)+len(input_rows)}
  if io is not None and result is not None:
   with EntryCleanupCapture('late-output-directories'):late_output=io.reconcile_final_output_directories()
  if io is not None:
   with EntryCleanupCapture('owned-io-cleanup'):close_errors.extend(io.close())
  for fd in all_fds:
   with EntryCleanupCapture('inherited-fd-close'):os.close(fd)
  if close_errors and failure is None:failure={'type':'OwnedDescriptorCloseFailure','message':'Separate close errors retained'}
  if primary is not None and failure is None:failure={'type':type(primary).__name__}
  with EntryCleanupCapture('entry-publication'):
   if result is None:result={'kind':'caseops-sdk300-incomplete-v1','sdkArtifactsAccepted':False}
   result.update(runtimeReport=runtime_report,runtimeErrors=runtime_errors,lateOutputDirectoryMetadata=late_output,lateInputMetadata=late_inputs,distributionReadPrebounds={}if io is None else getattr(io,'distribution_read_prebounds',{}),passed=failure is None and primary is None and not pending,failure=failure,closeErrors=close_errors,seconds=time.monotonic()-start,sharedReadBytes=None if io is None else io.reads,sharedFileObservations=None if io is None else io.observations,nativeAcceptance=False,canonicalConsumptionVerified=False,freshSecurityAuditVerified=False)
   raw=(json.dumps(result,indent=2)+'\n').encode();need(len(raw)<=8388608,'ORIGINAL_EIGHT_MIB_AUDIT');print(json.dumps(result,separators=(',',':')))
  selected=primary if primary is not None else(pending[0][1]if pending else None)
  if selected is not None:
   selected.caseops_entry_cleanup_errors=tuple(pending)
   for phase,e in pending:
    if e is not selected:selected.add_note('Separate entry cleanup: '+type(e).__name__)
   raise selected
 if failure:raise SystemExit(1)
if __name__=='__main__':run()
