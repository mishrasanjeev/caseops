"""Finite SDK300 Node/Python duration handoff; no supplier or output role."""
import hashlib,json,os,stat,sys,time,types
from contextlib import ExitStack
_NS=1000000000
_BODY=300*_NS
_ISSUER=object()
_SOURCE_WITNESS=globals().get("SDK300_FD4_SOURCE_WITNESS")
_INSTALLED=False
_F=('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns')
def _need(ok,code):
 if not ok:raise RuntimeError(code)
def _frame(s):return tuple(str(getattr(s,k))for k in _F)
def _ns(text):
 _need(type(text)is str and text.isascii()and text.isdecimal()and text[0]!='0'and len(text)<=19,'SDK_CLOCK_TYPED_NS');n=int(text);_need(0<n<=9223372036854775807,'SDK_CLOCK_TYPED_NS');return n
def _seconds(n):
 value=n/_NS;a,b=value.as_integer_ratio()
 if a*_NS>n*b:value-=2.0**(int(value.hex().split('p')[1])-52)
 return value
def _descriptor(value):return json.dumps(value,sort_keys=True,separators=(',',':'))
class _ClockLease:
 __slots__=('_boot','_node','_start','_end','_bridge','_source','_refs','_used','_proof','_issuer','_snapshot')
 def __init__(self,issuer,boot,node,proof):
  _need(issuer is _ISSUER,'SDK_CLOCK_PRIVATE_ISSUER')
  for k,v in {'_issuer':issuer,'_snapshot':_descriptor(boot),'_boot':boot,'_node':node,'_start':boot['start'],'_end':boot['end'],'_bridge':_descriptor(boot['clockBridge']),'_source':_descriptor(boot['clockSource']),'_refs':{role:dict(boot[key])for role,key in(('sdk300-owner','ownerBindingRef'),('sdk300-worker','workerBindingTemplateRef'))},'_used':set(),'_proof':proof}.items():object.__setattr__(self,k,v)
 def __setattr__(self,k,v):raise RuntimeError('SDK_CLOCK_LEASE_IMMUTABLE')
 def map_binding(self,raw,boot,role):
  _need(type(self)is _ClockLease and self._issuer is _ISSUER and boot is self._boot and role in self._refs and role not in self._used,'SDK_CLOCK_BINDING_ISSUER_ONCE')
  _need(_descriptor(boot)==self._snapshot and boot['start']==self._start and boot['end']==self._end and _descriptor(boot['clockBridge'])==self._bridge and _descriptor(boot['clockSource'])==self._source,'SDK_CLOCK_ANCHOR_OR_ID_DRIFT')
  ref=self._refs[role];_need(type(raw)is bytes and len(raw)==ref['sizeBytes']and hashlib.sha256(raw).hexdigest()==ref['sha256'],'SDK_CLOCK_EXACT_BINDING_BYTES');value=json.loads(raw)
  _need(type(value)is dict and value['diagnosticRole']==role and type(value['originalStart'])is type(self._node[0])and type(value['absoluteBodyEnd'])is type(self._node[1])and value['originalStart']==self._node[0]and value['absoluteBodyEnd']==self._node[1],'SDK_CLOCK_ORIGINAL_NODE_BINDING')
  result={**value,'originalStart':self._start,'absoluteBodyEnd':self._end};_need({k:v for k,v in result.items()if k not in('originalStart','absoluteBodyEnd')}=={k:v for k,v in value.items()if k not in('originalStart','absoluteBodyEnd')},'SDK_CLOCK_ONLY_TWO_FIELDS');self._used.add(role);return result
 def proof(self,cleanup=None):
  end=None
  if cleanup is not None:
   _need(type(cleanup)is float and cleanup>0,'SDK_CLOCK_CLEANUP_DOMAIN');n,d=cleanup.as_integer_ratio();end=str(n*_NS//d)
  return {**self._proof,'mappedBindingRoles':sorted(self._used),'cleanupEndNs':end}
def install_sdk300_clock(boot,receipt):
 global _INSTALLED
 _need(not _INSTALLED and type(receipt)is types.MappingProxyType and _SOURCE_WITNESS is not None and receipt['witness']is _SOURCE_WITNESS and receipt['sourceFdClosed']is True and receipt['EOF']is True,'SDK_CLOCK_VERIFIED_FD4_ISSUER');_INSTALLED=True
 errors=[];report={'kind':'SDK300_ACK_CLOCK_PROOF','ipcClosed':False,'ipcNativeEBADF':False};closed=False;before=None
 def attempt():
  stack=ExitStack();stack.push(lambda t,e,b:e is None or(errors.append(e),True)[1]);return stack
 def close(t,primary,b):
  nonlocal closed
  with attempt():
   after=_frame(os.fstat(3))[:6];report['ipcAfter']=after;_need(before is not None,'SDK_CLOCK_INITIAL_IDENTITY_UNOBSERVED');expected=before
   if sys.platform=='darwin'and report.get('GOEOF')is True and before[2]=='49590':expected=before[:2]+('49298',)+before[3:]
   _need(after==before or after==expected,'SDK_CLOCK_IPC_IDENTITY')
  with attempt():os.close(3);closed=True;report['ipcClosed']=True
  with attempt():
   try:os.fstat(3)
   except OSError as error:_need(error.errno==9,'SDK_CLOCK_IPC_EBADF');report['ipcNativeEBADF']=True
   else:raise RuntimeError('SDK_CLOCK_IPC_EBADF')
  if primary is not None:
   for error in errors:primary.add_note('Separate SDK clock IPC: '+type(error).__name__)
  elif errors:raise errors[0]
  return False
 with ExitStack()as cleanup:
  cleanup.push(close)
  _need(type(boot)is dict and receipt['source']==boot['clockSource'],'SDK_CLOCK_FD4_SOURCE_BINDING')
  original=(boot['start'],boot['end']);_need(type(original[0])in(int,float)and type(original[1])in(int,float)and original[1]==original[0]+300,'SDK_CLOCK_ORIGINAL300');binding=boot['clockBridge'];_need(type(binding)is dict and set(binding)=={'bridgeId','nodePid','nodeStartNs','nodeBodyEndNs','sourceReservationBytes','metadataReservation'}and binding['sourceReservationBytes']==4096 and binding['metadataReservation']==80 and type(binding['nodePid'])is int and os.getppid()==binding['nodePid']and type(binding['bridgeId'])is str and len(binding['bridgeId'])==64 and all(c in'0123456789abcdef'for c in binding['bridgeId']),'SDK_CLOCK_FIXED_PARENT');_need(_ns(binding['nodeBodyEndNs'])-_ns(binding['nodeStartNs'])==_BODY,'SDK_CLOCK_NODE300')
  a=os.fstat(3);_need((stat.S_ISFIFO(a.st_mode)or stat.S_ISSOCK(a.st_mode))and a.st_uid==os.getuid(),'SDK_CLOCK_OWNED_IPC');before=_frame(a)[:6];anchor=time.monotonic_ns();
  _need(receipt['nativeControls']['passed']is True and len(receipt['nativeControls']['checks'])==9 and len(receipt['modelControls'])==11 and receipt['controlSourceLeaseClosed']is True,'SDK_CLOCK_PREOWNER_NATIVE_CONTROLS')
  report.update({'nativeCleanupControls':receipt['nativeControls'],'privateBindingControls':receipt['modelControls'],'controlSourceLeaseClosed':True,'kind':'SDK300_ACK_CLOCK_PROOF','nodeOriginalStart':original[0],'nodeOriginalEnd':original[1],'pythonAnchorNs':str(anchor),'bridgeId':binding['bridgeId'],'sourceFd4VerifiedClosed':True,'sourceRef':boot['clockSource']['ref'],'sourceFrame9':boot['clockSource']['frame9'],'ipcBefore':before,'ipcClosed':False,'ipcNativeEBADF':False})
  ack=(json.dumps({'kind':'SDK300_CLOCK_ACK_V1','domain':'PYTHON_MONOTONIC_NS','bridgeId':binding['bridgeId'],'pythonAnchorNs':str(anchor)},separators=(',',':'))+'\n').encode();_need(len(ack)<=1024,'SDK_CLOCK_ACK_BOUND');at=0
  while at<len(ack):n=os.write(3,memoryview(ack)[at:]);_need(n>0,'SDK_CLOCK_ACK_COMPLETE');at+=n
  raw=b''
  while b'\n'not in raw:
   chunk=os.read(3,1025-len(raw));_need(bool(chunk),'SDK_CLOCK_LOST_GO');raw+=chunk;_need(len(raw)<=1024,'SDK_CLOCK_GO_BOUND')
  _need(raw.endswith(b'\n')and raw.count(b'\n')==1,'SDK_CLOCK_ONE_GO');text=raw.decode('utf-8','strict');_need(text.encode()==raw,'SDK_CLOCK_UTF8');go=json.loads(text);_need(type(go)is dict and set(go)=={'kind','domain','bridgeId','pythonAnchorNs','remainingNs','nodeBodyEndNs'}and go['kind']=='SDK300_CLOCK_GO_V1'and go['domain']=='DURATION_NS'and go['bridgeId']==binding['bridgeId']and go['pythonAnchorNs']==str(anchor)and go['nodeBodyEndNs']==binding['nodeBodyEndNs'],'SDK_CLOCK_GO_BINDING');remaining=_ns(go['remainingNs']);_need(remaining<=_BODY,'SDK_CLOCK_REMAINING_BOUND');end=_seconds(anchor+remaining);start=end-300;now=time.monotonic();_need(start<=now<end and end==start+300,'SDK_CLOCK_EXPIRED_GO');wait=end-now;ready=__import__('select').select([3],[],[],wait)[0];_need(ready==[3]and os.read(3,1)==b'','SDK_CLOCK_EXACT_GO_EOF');_need(time.monotonic()<end,'SDK_CLOCK_EOF_DEADLINE');boot['start']=start;boot['end']=end;report.update(GOEOF=True,remainingNs=str(remaining),mappedStart=start,mappedEnd=end,ackBytes=len(ack),goBytes=len(raw),wireSourcePrepaidUsed=2*(len(ack)+len(raw))+1)
 _need(closed and not errors and report['wireSourcePrepaidUsed']<=4096,'SDK_CLOCK_FDS_AND_WIRE_FINAL');return _ClockLease(_ISSUER,boot,original,report)

def clock_model_controls():
 ids=[]
 def denied(fn,code):
  error=None
  try:fn()
  except RuntimeError as actual:error=actual
  _need(error is not None and error.args==(code,),'SDK_CLOCK_MODEL_REFUSAL')
 def model(original=1.25):
  raws={role:json.dumps({'diagnosticRole':role,'originalStart':original,'absoluteBodyEnd':301.25,'unchanged':{'false':False,'zero':0}},separators=(',',':')).encode()for role in('sdk300-owner','sdk300-worker')}
  refs={role:{'path':'/PUBLIC_'+role,'sha256':hashlib.sha256(raw).hexdigest(),'sizeBytes':len(raw)}for role,raw in raws.items()};b={'start':10.0,'end':310.0,'clockBridge':{'bridgeId':'0'*64},'clockSource':{'ref':{'sha256':'0'*64}},'ownerBindingRef':refs['sdk300-owner'],'workerBindingTemplateRef':refs['sdk300-worker']};return _ClockLease(_ISSUER,b,(1.25,301.25),{}),b,raws
 denied(lambda:install_sdk300_clock({},{}),'SDK_CLOCK_VERIFIED_FD4_ISSUER');ids.append('plain-json-no-fd4-issuer')
 lease,b,raw=model();denied(lambda:_ClockLease.map_binding(object(),raw['sdk300-owner'],b,'sdk300-owner'),'SDK_CLOCK_BINDING_ISSUER_ONCE');ids.append('wrong-receiver')
 denied(lambda:lease.map_binding(raw['sdk300-owner'],dict(b),'sdk300-owner'),'SDK_CLOCK_BINDING_ISSUER_ONCE');ids.append('copied-boot-denied')
 denied(lambda:lease.map_binding(raw['sdk300-owner']+b'X',b,'sdk300-owner'),'SDK_CLOCK_EXACT_BINDING_BYTES');ids.append('changed-binding-body-denied')
 b['clockBridge']['bridgeId']='1'*64;denied(lambda:lease.map_binding(raw['sdk300-owner'],b,'sdk300-owner'),'SDK_CLOCK_ANCHOR_OR_ID_DRIFT');ids.append('changed-nonce-denied')
 lease,b,raw=model();b['start']=11.0;denied(lambda:lease.map_binding(raw['sdk300-owner'],b,'sdk300-owner'),'SDK_CLOCK_ANCHOR_OR_ID_DRIFT');ids.append('changed-python-anchor-denied')
 lease,b,raw=model(2.25);denied(lambda:lease.map_binding(raw['sdk300-owner'],b,'sdk300-owner'),'SDK_CLOCK_ORIGINAL_NODE_BINDING');ids.append('wrong-original-node-clock-denied')
 lease,b,raw=model();value=lease.map_binding(raw['sdk300-owner'],b,'sdk300-owner');_need(value['originalStart']==10.0 and value['absoluteBodyEnd']==310.0 and value['unchanged']=={'false':False,'zero':0},'SDK_CLOCK_MODEL_TWO_FIELD_MAP');ids.append('only-two-fields-translated-falsy-data-retained')
 denied(lambda:lease.map_binding(raw['sdk300-owner'],b,'sdk300-owner'),'SDK_CLOCK_BINDING_ISSUER_ONCE');ids.append('owner-replay-denied');lease.map_binding(raw['sdk300-worker'],b,'sdk300-worker');_need(lease.proof()['mappedBindingRoles']==['sdk300-owner','sdk300-worker'],'SDK_CLOCK_MODEL_TWO_ROLES');ids.append('fixed-owner-worker-once')
 denied(lambda:setattr(lease,'_start',0.0),'SDK_CLOCK_LEASE_IMMUTABLE');ids.append('lease-immutable');return ids

def native_cleanup_controls(reader,precheck,source_fd,ci,source_raw):
 global _INSTALLED
 ids=[];original_installed=_INSTALLED
 def closed(fd):
  try:os.fstat(fd)
  except OSError as error:_need(error.errno==9,'SDK_CLOCK_CONTROL_EBADF');return True
  raise RuntimeError('SDK_CLOCK_CONTROL_FD_OPEN')
 def copy_ci():return {'ref':dict(ci['ref']),'frame9':list(ci['frame9'])}
 def call_error(fn):
  actual=None
  try:fn()
  except (RuntimeError,OSError)as error:actual=error
  _need(actual is not None,'SDK_CLOCK_CONTROL_REFUSAL');return actual
 bad=copy_ci();bad['ref']['sha256']='0'*64;os.dup2(source_fd,4)
 try:
  old=call_error(lambda:precheck(bad));_need(old.args==('CLOCK4_FIXED_SOURCE_REF',),'SDK_CLOCK_OLD_EXACT_REFUSAL');os.fstat(4);ids.append('old-admission-before-owner-cleanup-real-fd4-leaks-red')
 finally:os.close(4)
 closed(4)
 for mode in('shape','hash','frame'):
  bad=copy_ci()
  if mode=='shape':bad['ref']['extra']=True
  elif mode=='hash':bad['ref']['sha256']='0'*64
  else:bad['frame9'][0]=str(int(bad['frame9'][0])+1)
  os.dup2(source_fd,4);actual=call_error(lambda:reader(bad));closed(4);_need(type(actual)is RuntimeError,'SDK_CLOCK_CONTROL_ERROR_TYPE');ids.append('new-'+mode+'-refusal-drains-real-fd4')
 os.dup2(source_fd,4);real_stat=os.fstat;sentinel=OSError(9,'PUBLIC_INITIAL_FSTAT');calls=0
 def initial_stat(fd):
  nonlocal calls
  if fd==4:
   calls+=1
   if calls==1:raise sentinel
  return real_stat(fd)
 try:
  os.fstat=initial_stat;actual=call_error(lambda:reader(copy_ci()))
 finally:os.fstat=real_stat
 _need(actual is sentinel,'SDK_CLOCK_CONTROL_PRIMARY_IDENTITY');closed(4);ids.append('new-initial-fstat-failure-keeps-primary-drains-real-fd4')
 os.dup2(source_fd,4);value,extra=reader(copy_ci());_need(value==source_raw and extra is None,'SDK_CLOCK_CONTROL_SOURCE_BUFFER');closed(4);ids.append('new-positive-held-source-read-and-explicit-close')
 saved=os.dup(3);read_end,write_end=os.pipe()
 with ExitStack()as cleanup:
  def close_known(fd):
   os.close(fd);closed(fd)
  cleanup.callback(close_known,saved);cleanup.callback(close_known,read_end);cleanup.callback(close_known,write_end)
  os.dup2(write_end,3)
  try:
   before=_frame(os.fstat(3));actual=call_error(lambda:install_sdk300_clock({},{}));_need(actual.args==('SDK_CLOCK_VERIFIED_FD4_ISSUER',)and _frame(os.fstat(3))==before,'SDK_CLOCK_CONTROL_BORROWED_PIPE');ids.append('plain-json-no-private-issuer-leaves-real-ipc3-open')
   boot={'clockSource':ci,'start':1.0,'end':2.0};receipt=types.MappingProxyType({'witness':_SOURCE_WITNESS,'source':ci,'sourceFdClosed':True,'EOF':True});actual=call_error(lambda:install_sdk300_clock(boot,receipt));_need(actual.args==('SDK_CLOCK_ORIGINAL300',),'SDK_CLOCK_CONTROL_ADMITTED_BOOT_REFUSAL');closed(3);ids.append('verified-issuer-boot-refusal-explicitly-drains-real-ipc3')
  finally:
   _INSTALLED=original_installed;os.dup2(saved,3)
  _need(_frame(os.fstat(3))==_frame(os.fstat(saved)),'SDK_CLOCK_CONTROL_PIPE_RESTORE');ids.append('original-ipc3-open-description-restored')
 return {'passed':True,'checks':ids,'oldRealFd4LeakObserved':True,'newFD4BranchesExplicitlyClosed':True,'plainIssuerDidNotAdopt3':True,'verifiedIssuerFailureClosed3':True,'originalIPC3Restored':True}
