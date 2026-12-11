"""SOURCE ONLY exact CompatWorker02 binary client; caller owns process and descriptors.
No source paths, target-class loading, new deadlines or artifact writes here.
"""
import hashlib,re,struct
ROLES=('kgp','projectCompiler','gradleCompilerMin')
MAX_FRAME=32*1024**2;MAX_TOTAL=128*1024**2;MAX_BLOB=2*1024**2
class WireRefusal(ValueError):pass
def need(ok,code):
 if not ok:raise WireRefusal(code)
def text(value):
 need(type(value)is str,'WIRE_TEXT_TYPE');raw=value.encode('utf-8','strict');need(len(raw)<=4096,'WIRE_TEXT_BOUND');return struct.pack('>I',len(raw))+raw
def blob(raw):
 need(type(raw)is bytes and len(raw)<=MAX_BLOB,'WIRE_BLOB_BOUND');return struct.pack('>I',len(raw))+raw
def qualified_spec(role):
 need(role in('projectCompiler','gradleCompilerMin'),'SDK_QUALIFIED_ROLE_REQUIRED')
 if role=='projectCompiler':return {'supplierSha256':'038d406cc51d5fe3f6b5a16366a3f083b783bceb9e576e3103e695c3ce04e0fa','projectionSha256':'267817b8205a41c8b6d4a2cacfdec498b6749d5c659085d2b4d34ff61193b6ce','projectionBytes':2940154,'expectedCount':806,'targetSha256':'cf97161430683fb9af96dc6a7017ffae1fe8737b80d12eee11f2fe3e76f8ded8'}
 return {'supplierSha256':'ef19419c765e7ac8404465fa026ca8fc4dbb8a822de0fc79aa53c8dce29f1d02','projectionSha256':'733c1396c56479e97e337c6206a19f4041a71d8690bc216887e21d1c325c2e75','projectionBytes':3250771,'expectedCount':806,'targetSha256':'f5aad693afc7cf4f6b3ac18895d63a1ecba3b3f0d5765b16691be29ea37fe98c'}
def projection_blob(raw):
 need(type(raw)is bytes and 0<len(raw)<=8*1024**2,'SDK_PROJECTION_FIELD_BOUND');return struct.pack('>I',len(raw))+raw
class Fields:
 def __init__(self,raw):self.raw=raw;self.at=0
 def take(self,n):need(0<=n<=len(self.raw)-self.at,'WIRE_FIELD_EXTENT');x=self.raw[self.at:self.at+n];self.at+=n;return x
 def integer(self):return struct.unpack('>I',self.take(4))[0]
 def string(self):
  n=self.integer();need(n<=4096,'WIRE_RESPONSE_TEXT_BOUND');return self.take(n).decode('utf-8','strict')
 def boolean(self):
  n=self.take(1)[0];need(n in(0,1),'WIRE_BOOLEAN');return bool(n)
 def end(self):need(self.at==len(self.raw),'WIRE_RESPONSE_EXTRA_FIELDS')

def terminal_failure(method):
 def guarded(self,*args,**kwargs):
  try:return method(self,*args,**kwargs)
  except BaseException:
   self.refused=True
   raise
 return guarded
class Payload:
 def __init__(self):self.parts=[];self.extent=0
 def add(self,raw):need(type(raw)is bytes and len(raw)<=MAX_FRAME-self.extent,'WIRE_PLAN_PREALLOCATION_BOUND');self.extent+=len(raw);self.parts.append(raw)
 def number(self,n,maximum):need(type(n)is int and 0<=n<=maximum,'WIRE_PLAN_TYPED_COUNT');self.add(struct.pack('>I',n))
 def summary(self,row):
  need(type(row)is dict and set(row)=={'name','sha256','sizeBytes','unixMode'},'WIRE_EXACT_SUMMARY_FIELDS')
  need(type(row['sha256'])is str and re.fullmatch('[0-9a-f]{64}',row['sha256']),'WIRE_SUMMARY_HASH')
  need(type(row['sizeBytes'])is int and 0<=row['sizeBytes']<=192*1024**2 and type(row['unixMode'])is int and 0<=row['unixMode']<=65535,'WIRE_SUMMARY_EXTENT_MODE')
  self.add(text(row['name']));self.add(text(row['sha256']));self.add(struct.pack('>QI',row['sizeBytes'],row['unixMode']))
 def replacement(self,row):need(type(row)is dict and set(row)=={'entry','sourceKey'}and bool(row['sourceKey']),'WIRE_EXACT_REPLACEMENT');self.summary(row['entry']);self.add(text(row['sourceKey']))
 def finish(self):return b''.join(self.parts)

class CompatWireClient:
 def __init__(self,read_exact,write_all,clock):
  self.read_exact=read_exact;self.write_all=write_all;self.clock=clock;self.sequence=1;self.used=0;self.contexts={};self.closed=False;self.refused=False;self.qualified_catalogs={};self._fixture_specs=None;self.planned_roles=set()
 @property
 def fixture_mode(self):return self._fixture_specs is not None
 @classmethod
 def fixture(cls,read_exact,write_all,clock,origin_specs):
  need(type(origin_specs)is dict and set(origin_specs)=={'projectCompiler','gradleCompilerMin'},'EXPLICIT_SYNTHETIC_WIRE_POLICY_REQUIRED');copied={}
  for role,spec in origin_specs.items():
   need(type(spec)is dict and set(spec)=={'supplierSha256','projectionSha256','projectionBytes','expectedCount','targetSha256'},'SYNTHETIC_WIRE_POLICY_FIELDS')
   need(all(type(spec[k])is str and re.fullmatch('[0-9a-f]{64}',spec[k])for k in('supplierSha256','projectionSha256','targetSha256'))and type(spec['projectionBytes'])is int and 0<spec['projectionBytes']<=8*1024**2 and type(spec['expectedCount'])is int and 0<spec['expectedCount']<=100000,'SYNTHETIC_WIRE_POLICY_BOUNDS');copied[role]=dict(spec)
  client=cls(read_exact,write_all,clock);client._fixture_specs=copied;return client
 def spec(self,role):return dict(self._fixture_specs[role])if self.fixture_mode and role in self._fixture_specs else qualified_spec(role)
 def _call(self,op,payload):
  self.clock();need(not self.closed and not self.refused,'WIRE_CLIENT_TERMINAL');need(type(op)is int and op in(0,1,2,3,4,6,7,8,9,10)and type(payload)is bytes and len(payload)<=MAX_FRAME,'WIRE_REQUEST_OPERATION_OR_BOUND')
  request=struct.pack('>IBBII',0x434b4351,2,op,self.sequence,len(payload))+payload
  need(len(request)<=MAX_TOTAL-self.used,'WIRE_REQUEST_TOTAL_PREBOUND');self.used+=len(request)
  self.write_all(request);self.clock();need(15<=MAX_TOTAL-self.used,'WIRE_RESPONSE_HEADER_PREBOUND');header=self.read_exact(15);need(type(header)is bytes and len(header)==15,'WIRE_RESPONSE_HEADER_TRUNCATED');self.used+=15
  magic,version,actual_op,seq,status,n=struct.unpack('>IBBIBI',header)
  need(magic==0x434b4352 and version==2 and actual_op==op and seq==self.sequence and status in(0,1),'WIRE_RESPONSE_HEADER_IDENTITY')
  need(n<=MAX_FRAME and n<=MAX_TOTAL-self.used,'WIRE_DECLARED_RESPONSE_PREBOUND');self.used+=n;result=self.read_exact(n);self.clock();need(type(result)is bytes and len(result)==n,'WIRE_RESPONSE_TRUNCATED')
  if status:
   self.refused=True;need(re.fullmatch(rb'[A-Z0-9_]{1,128}',result)is not None,'WIRE_REFUSAL_LABEL');raise WireRefusal(result.decode('ascii'))
  self.sequence+=1
  if op==0:self.closed=True
  return result
 def call(self,op,payload):
  try:return self._call(op,payload)
  except BaseException:
   self.refused=True
   raise
 @terminal_failure
 def begin(self,role,count,source_sha,old_authority_sha):
  need(role in ROLES and role not in self.contexts and type(count)is int and 0<count<=100000,'EXACT_NEW_COMPONENT')
  need(all(type(x)is str and re.fullmatch('[0-9a-f]{64}',x)for x in(source_sha,old_authority_sha)),'WIRE_SOURCE_SHA')
  if role!='kgp':
   need(role in self.qualified_catalogs,'SDK_QUALIFIED_CONTEXT_REQUIRED');spec=self.spec(role);need(count==spec['expectedCount']and source_sha==spec['targetSha256']and old_authority_sha==spec['projectionSha256'],'SDK_QUALIFIED_AUTHORITY_MISMATCH')
  elif not self.fixture_mode:need(count==2023 and source_sha=='6f49688f2c6715d60f5dc52d4c1ada992ce4bed6053d1bd6e579c9392d7ba0ed','SDK_EXACT_COMPONENT_SCOPE')
  f=Fields(self.call(6,text(role)+struct.pack('>I',count)+text(source_sha)+text(old_authority_sha)));need(f.string()==role and f.integer()==count,'WIRE_BEGIN_ACK');f.end()
  self.contexts[role]={'count':count,'source':source_sha,'oldAuthority':old_authority_sha,'seen':set(),'sealed':False,'proofs':[]}
 @terminal_failure
 def verify_old(self,role,embedded_name,source_name,actual,old):
  need(role=='kgp','SDK_KGP_ONLY_LEGACY_ORIGIN')
  need(role in self.contexts,'WIRE_COMPONENT_NOT_BEGUN');c=self.contexts[role];need(not c['sealed']and embedded_name not in c['seen']and len(c['seen'])<c['count'],'WIRE_DUPLICATE_OR_EXCESS_ORIGIN')
  f=Fields(self.call(2,text(role)+text(embedded_name)+text(source_name)+blob(actual)+blob(old)));name=f.string();embedded=f.string();projected=f.string();canonical=f.string();exact=f.boolean();f.end()
  need(name==embedded_name and embedded==hashlib.sha256(actual).hexdigest()and re.fullmatch('[0-9a-f]{64}',projected)and(canonical==''or re.fullmatch('[0-9a-f]{64}',canonical)),'WIRE_EXACT_ORIGIN_ACK')
  need(exact or canonical!='','WIRE_NO_RAW_OR_CANONICAL_PROOF');c['seen'].add(name);c['proofs'].append({'name':name,'embeddedSha256':embedded,'projectedSha256':projected,'canonicalSha256':canonical,'exactRaw':exact})
  return c['proofs'][-1]
 @terminal_failure
 def seal(self,role):
  need(role in self.contexts,'WIRE_COMPONENT_NOT_BEGUN');c=self.contexts[role];need(not c['sealed']and len(c['seen'])==c['count'],'WIRE_INCOMPLETE_ORIGIN_SCOPE')
  f=Fields(self.call(7,text(role)));need(f.string()==role and f.integer()==c['count']and f.string()==c['source']and f.string()==c['oldAuthority'],'WIRE_EXACT_SEAL_ACK');f.end();c['sealed']=True
 @terminal_failure
 def load_qualified(self,role,raw):
  spec=self.spec(role);need(role not in self.contexts and role not in self.qualified_catalogs,'SDK_QUALIFIED_CATALOG_ALREADY_LOADED');need(type(raw)is bytes and len(raw)==spec['projectionBytes']and hashlib.sha256(raw).hexdigest()==spec['projectionSha256'],'SDK_PINNED_CATALOG_EXTENT_AND_SHA')
  f=Fields(self.call(9,text(role)+projection_blob(raw)));actual_role=f.string();supplier=f.string();projection=f.string();count=f.integer();charged,members=struct.unpack('>QI',f.take(12));f.end()
  need((actual_role,supplier,projection,count,charged,members)==(role,spec['supplierSha256'],spec['projectionSha256'],spec['expectedCount'],len(raw),spec['expectedCount']),'SDK_EXACT_CATALOG_LOAD_ACK');self.qualified_catalogs[role]={'supplierSha256':supplier,'projectionSha256':projection,'expectedCount':count,'chargedBytes':charged,'chargedMembers':members};return dict(self.qualified_catalogs[role])
 @terminal_failure
 def verify_qualified(self,role,embedded_name,actual):
  need(role in('projectCompiler','gradleCompilerMin'),'SDK_QUALIFIED_ROLE_REQUIRED');need(role in self.contexts and role in self.qualified_catalogs,'SDK_QUALIFIED_CONTEXT_REQUIRED');c=self.contexts[role];need(not c['sealed']and embedded_name not in c['seen']and len(c['seen'])<c['count'],'WIRE_DUPLICATE_OR_EXCESS_ORIGIN')
  f=Fields(self.call(10,text(role)+text(embedded_name)+blob(actual)));name=f.string();embedded=f.string();projected=f.string();canonical=f.string();exact=f.boolean();f.end()
  need(name==embedded_name and embedded==hashlib.sha256(actual).hexdigest()and re.fullmatch('[0-9a-f]{64}',projected)and re.fullmatch('[0-9a-f]{64}',canonical),'WIRE_EXACT_ORIGIN_ACK');c['seen'].add(name);c['proofs'].append({'name':name,'embeddedSha256':embedded,'projectedSha256':projected,'canonicalSha256':canonical,'exactRaw':exact});return c['proofs'][-1]
 def require_three_seals(self):
  need(set(self.contexts)==set(ROLES)and all(c['sealed']for c in self.contexts.values())and not self.refused,'ALL_THREE_ACTUAL_WIRE_SEALS_REQUIRED')
  need(set(self.qualified_catalogs)=={'projectCompiler','gradleCompilerMin'}and all(self.qualified_catalogs[role]['projectionSha256']==self.spec(role)['projectionSha256']for role in self.qualified_catalogs),'SDK_FRESH_QUALIFIED_CATALOG_ACKS_REQUIRED')
 @terminal_failure
 def project_class(self,role,name,raw):
  self.require_three_seals();need(role in ROLES,'WIRE_EXACT_PROJECT_ROLE');return self.call(1,text(role)+text(name)+blob(raw))
 @terminal_failure
 def project_resource(self,name,raw):self.require_three_seals();return self.call(3,text(name)+blob(raw))
 @terminal_failure
 def close(self):
  response=self.call(0,b'');need(response==b'','WIRE_EXIT_EXTRA_PAYLOAD')
 @terminal_failure
 def plan(self,role,base,patched,metadata_changes,permitted_new_minimal):
  self.require_three_seals();need(role in ROLES,'WIRE_EXACT_PLAN_ROLE');b=Payload();b.add(text(role));b.add(bytes([1 if role=='gradleCompilerMin'else 0]))
  for rows,replacement in((base,False),(patched,True)):
   need(type(rows)is list,'WIRE_PLAN_LIST');b.number(len(rows),100000)
   for row in rows:
    self.clock()
    if replacement:b.replacement(row)
    else:b.summary(row)
  need(type(metadata_changes)is list,'WIRE_METADATA_LIST');b.number(len(metadata_changes),1024)
  for row in metadata_changes:
   self.clock();need(type(row)is dict and set(row)=={'name','oldSha256','replacement'},'WIRE_METADATA_FIELDS');old=row['oldSha256'];need(old=='ABSENT'or(type(old)is str and re.fullmatch('[0-9a-f]{64}',old)),'WIRE_OLD_METADATA_HASH');b.add(text(row['name']));b.add(text(old));b.add(bytes([row['replacement']is not None]))
   if row['replacement']is not None:b.replacement(row['replacement'])
  need(type(permitted_new_minimal)is list and all(type(x)is str for x in permitted_new_minimal)and len(permitted_new_minimal)==len(set(permitted_new_minimal)),'WIRE_EXACT_MINIMAL_LIST');need(role=='gradleCompilerMin'or not permitted_new_minimal,'WIRE_NONMINIMAL_PERMITTED_SET');b.number(len(permitted_new_minimal),100000)
  for name in permitted_new_minimal:b.add(text(name))
  f=Fields(self.call(8,b.finish()));n=f.integer();need(n<=100000,'WIRE_PLAN_RESPONSE_COUNT');out=[];previous=None
  actions={'KEEP_EXACT','REPLACE_OWNED','REMOVE_OWNED','ADD_PATCHED','CHANGE_EXPLICIT_METADATA','REMOVE_EXPLICIT_METADATA'}
  for _ in range(n):
   self.clock();name=f.string();action=f.string();need(action in actions,'WIRE_PLAN_ACTION');encoded=name.encode('utf-8');need(previous is None or encoded>previous,'WIRE_SORTED_UNIQUE_PLAN_RESPONSE');previous=encoded;present=f.boolean();summary=None
   if present:
    entry=f.string();sha=f.string();size,mode=struct.unpack('>QI',f.take(12));summary={'name':entry,'sha256':sha,'sizeBytes':size,'unixMode':mode};check=Payload();check.summary(summary);need(entry==name,'WIRE_PLAN_OUTPUT_NAME')
   source=f.string();removed=action in{'REMOVE_OWNED','REMOVE_EXPLICIT_METADATA'};need(removed==(not present)and((source=='')if removed else bool(source)),'WIRE_PLAN_ACTION_OUTPUT_SOURCE')
   out.append({'name':name,'action':action,'expectedOutput':summary,'sourceKey':None if removed else source})
  f.end()
  if role=='gradleCompilerMin':need({r['name']for r in out if r['action']=='ADD_PATCHED'and r['name'].endswith('.class')}==set(permitted_new_minimal),'WIRE_MINIMAL_RESPONSE_SET_MISMATCH')
  self.planned_roles.add(role)
  return out
 # Process EOF/wait/cleanup remain canonical parent integration gates.
 # No artifact creation API exists here.

"""Public data-only execution-plan and GENERATED-byte feasibility; no runtime authority."""
import hashlib,io,json,struct,weakref
_PACK_FIELDS=('name','sha256','sizeBytes','unixMode','sourceKey')
_PACK_ROLES=('kgp','projectCompiler','gradleCompilerMin')
_PACK_SOURCES=('oldGuava','oldFailure','patchedGuava','patchedFailure','kgp','projectCompiler','gradleCompilerMin','officialGradleZip')
_PACK_RECORD=struct.Struct('>32sQHI')
_PACK_ISSUER=object();_PACK_OWN=weakref.WeakKeyDictionary()
class _PackedExecutionRefusal(ValueError):pass
class _PackedDeletionRefusal(_PackedExecutionRefusal, AttributeError):
 """Keep immutable refusal compatibility and Python's deletion contract."""
def _pack_need(ok,code):
 if not ok:raise _PackedExecutionRefusal(code)
class _PackedExecutionRow:
 __slots__=('_plan','_at')
 def __init__(self,plan,at,issuer):
  _pack_need(issuer is _PACK_ISSUER and type(plan)is _PackedExecutionPlan and type(at)is int and 0<=at<len(plan._names),'EXACT_PRIVATE_PACKED_ROW');object.__setattr__(self,'_plan',plan);object.__setattr__(self,'_at',at)
 def __setattr__(self,k,v):raise _PackedExecutionRefusal('IMMUTABLE_PACKED_ROW')
 def __delattr__(self,k):raise _PackedDeletionRefusal('IMMUTABLE_PACKED_ROW')
 def _unchecked_original(self):
  p=self._plan;sha,size,mode,code=_PACK_RECORD.unpack_from(p._body,self._at*_PACK_RECORD.size);name=p._names[self._at];key=_PACK_SOURCES[code]+':'+name if code<len(_PACK_SOURCES)else p._keys[code-len(_PACK_SOURCES)]
  return dict(zip(_PACK_FIELDS,(name,sha.hex(),size,mode,key),strict=True))
 def original(self):self._plan.valid();return self._unchecked_original()
 def __getitem__(self,key):
  _pack_need(type(key)is str and key in _PACK_FIELDS,'EXACT_PACKED_EXECUTION_FIELD');p=self._plan;p.valid();at=self._at
  if key=='name':return p._names[at]
  offset=at*_PACK_RECORD.size
  if key=='sha256':return p._body[offset:offset+32].hex()
  if key=='sizeBytes':return struct.unpack_from('>Q',p._body,offset+32)[0]
  if key=='unixMode':return struct.unpack_from('>H',p._body,offset+40)[0]
  code=struct.unpack_from('>I',p._body,offset+42)[0];return _PACK_SOURCES[code]+':'+p._names[at]if code<len(_PACK_SOURCES)else p._keys[code-len(_PACK_SOURCES)]
 def __iter__(self):return iter(_PACK_FIELDS)
 def __len__(self):return len(_PACK_FIELDS)
class _PackedExecutionPlan:
 __slots__=('_names','_body','_keys','_digest','_owner','_role','__weakref__')
 def __init__(self,names,body,keys,digest,owner,role,issuer):
  _pack_need(issuer is _PACK_ISSUER and type(names)is tuple and type(body)is bytes and len(body)==len(names)*_PACK_RECORD.size and type(keys)is tuple and role in _PACK_ROLES,'EXACT_PRIVATE_PACKED_PLAN')
  for k,v in zip(('_names','_body','_keys','_digest','_owner','_role'),(names,body,keys,digest,weakref.ref(owner),role),strict=True):object.__setattr__(self,k,v)
 def __setattr__(self,k,v):raise _PackedExecutionRefusal('IMMUTABLE_PACKED_PLAN')
 def __delattr__(self,k):raise _PackedDeletionRefusal('IMMUTABLE_PACKED_PLAN')
 def valid(self):
  owner=self._owner()
  if owner is not None:_execution_admission(owner)
  binding=_PACK_OWN.get(owner)if owner is not None else None
  _pack_need(binding is not None and self._role in binding,'EXACT_PIPELINE_PACKED_PLAN_OWNER');ref,identity=binding[self._role];_pack_need(ref()is self and identity==tuple(id(getattr(self,k))for k in('_names','_body','_keys','_digest','_owner','_role')),'EXACT_PIPELINE_PACKED_PLAN_IDENTITY')
 def __len__(self):return len(self._names)
 def __iter__(self):
  self.valid()
  for at in range(len(self)):yield _PackedExecutionRow(self,at,_PACK_ISSUER)
 def __getitem__(self,at):
  self.valid();_pack_need(type(at)is int and 0<=at<len(self),'EXACT_PACKED_PLAN_ORDINAL');return _PackedExecutionRow(self,at,_PACK_ISSUER)
 def __eq__(self,other):
  self.valid()
  if type(other)is not list:return NotImplemented
  if len(other)!=len(self):return False
  for at,row in enumerate(other):
   if type(row)is not _PackedExecutionRow or row._plan is not self or row._at!=at:return False
   if row.original()!=_PackedExecutionRow(self,at,_PACK_ISSUER).original():return False
  return True
def _packed_digest(rows,clock,unpublished=False):
 h=hashlib.sha256();h.update(b'[');encoder=json.JSONEncoder(skipkeys=False,ensure_ascii=True,check_circular=True,allow_nan=True,sort_keys=True,indent=None,separators=(',',':'))
 for at,row in enumerate(rows):
  clock()
  if at:h.update(b',')
  for piece in encoder.iterencode(row._unchecked_original()if unpublished else row.original()):clock();_pack_need(type(piece)is str and len(piece)<=65536,'FINITE_CANONICAL_JSON_TOKEN_BOUND');h.update(piece.encode('ascii'))
 h.update(b']\n');return h.hexdigest()
def _pack_frozen_plan(plan,owner,role,mechanics,canonical_keys):
 _pack_need(type(plan)is mechanics._FrozenExecutionPlan and plan._issuer is mechanics._EXECUTION_PLAN_ISSUER,'EXACT_ALREADY_QUALIFIED_FROZEN_PLAN');clock=owner.budget.clock;original=mechanics.execution_plan_sha256(plan,owner.budget)
 _pack_need(original==owner.prepared_plan_hashes[role],'EXACT_ORIGINAL_EXECUTION_DIGEST');names=[];keys=[];indices={};previous=None
 with io.BytesIO()as body:
  for old in plan:
   clock();_pack_need(type(old)is mechanics._FrozenExecutionRow,'EXACT_ALREADY_QUALIFIED_FROZEN_ROW');row=old.original();name,sha,size,mode,key=(row[k]for k in _PACK_FIELDS);encoded=mechanics.entry_name(name)
   _pack_need(previous is None or previous<encoded,'EXACT_SORTED_PACKED_PLAN');previous=encoded
   # Re-run the original exact five-field/type/value admission before encoding.
   checked=mechanics._FrozenExecutionRow(row,mechanics._EXECUTION_PLAN_ISSUER);_pack_need(checked.original()==row,'EXACT_REVERSIBLE_ORIGINAL_ROW');code=None
   for number,source in enumerate(_PACK_SOURCES):
    if key==source+':'+name:code=number;break
   if code is None:
    key=canonical_keys.get(key,key)
    if key not in indices:indices[key]=len(keys);keys.append(key)
    code=len(_PACK_SOURCES)+indices[key]
   names.append(name);_pack_need(body.write(_PACK_RECORD.pack(bytes.fromhex(sha),size,mode,code))==_PACK_RECORD.size,'EXACT_PACKED_RECORD_WRITE')
  raw=body.getvalue()
 packed=_PackedExecutionPlan(tuple(names),raw,tuple(keys),original,owner,role,_PACK_ISSUER)
 _pack_need(_packed_digest((_PackedExecutionRow(packed,i,_PACK_ISSUER)for i in range(len(packed))),clock,True)==original,'REVERSIBLE_CANONICAL_PACKED_EXECUTION_DIGEST');return packed

# Original loaded metadata is witnessed without retaining any original row map.
import types
_PACK_ADMITTED=weakref.WeakKeyDictionary();_PACK_TOMBS=weakref.WeakKeyDictionary()
_PACK_OLD=('oldGuava','oldFailure')
def remember_min_metadata(p):
 _pack_need(p.wire.remember_min_metadata is remember_min_metadata and p not in _PACK_ADMITTED and getattr(p,'_all_live_preflight',False)is False,'EXACT_EARLY_EXECUTION_PIPELINE')
 p.a.remember_min_metadata(p);minimum=p.a._MIN_ORIG.get(p);old={}
 for role in _PACK_OLD:
  p.budget.clock();rows=p.rows[role];sha=p.q['inputs'][role]['sha256'];_pack_need(type(rows)is dict and 0<len(rows)<=100000 and type(sha)is str and re.fullmatch('[0-9a-f]{64}',sha),'EXACT_ORIGINAL_ORIGIN_METADATA')
  old[role]=(id(rows),len(rows),p.budget.canonical_sha256(rows),sha)
 _PACK_ADMITTED[p]=(id(p.a),id(p.wire),minimum,types.MappingProxyType(old))
def _execution_admission(p):
 admitted=_PACK_ADMITTED.get(p);_pack_need(type(admitted)is tuple and admitted[:2]==(id(p.a),id(p.wire))and p.a._MIN_ORIG.get(p)is admitted[2]and p.wire.remember_min_metadata is remember_min_metadata,'EXACT_ORIGINAL_EXECUTION_PIPELINE_WITNESS');return admitted

def finalize_compaction(p,prepared):
 admitted=_execution_admission(p)
 _pack_need(getattr(p,'_all_live_preflight',False)is True and type(prepared)is dict and tuple(prepared)==_PACK_ROLES and p not in _PACK_OWN and p not in _PACK_TOMBS and all(getattr(p.io,k)is True for k in('origins_closed','plans_closed','clean_java_exit')),'ALL_THREE_LIVE_PREFLIGHT_BEFORE_PACKED_EXECUTION')
 # The original MIN witness/fresh-index and original Frozen-plan canonical checks remain unchanged.
 p.a.finalize_compaction(p,prepared);selected={}
 for role in _PACK_ROLES:
  p.budget.clock();current=prepared[role];_pack_need(type(current)is dict and set(current)=={'role','plan','generated','generated_meta'}and current['role']==role and type(current['generated'])is dict,'EXACT_PACKED_ROLE_SCHEMA');selected[role]=_pack_frozen_plan(current['plan'],p,role,p.a,{key:key for key in current['generated']})
 # No old-origin row may become last-use while a canonical plan still reads it.
 for plan in selected.values():
  for at in range(len(plan)):
   p.budget.clock();_pack_need(not _PackedExecutionRow(plan,at,_PACK_ISSUER)._unchecked_original()['sourceKey'].startswith(tuple(role+':'for role in _PACK_OLD)),'ORIGIN_METADATA_LATE_SOURCE_READER_REFUSED')
 tombstones={}
 for role in _PACK_OLD:
  p.budget.clock();rows=p.rows.get(role);old=admitted[3][role];_pack_need(role not in p.cache and type(rows)is dict and id(rows)==old[0]and len(rows)==old[1]and p.budget.canonical_sha256(rows)==old[2]and p.q['inputs'][role]['sha256']==old[3],'EXACT_ORIGINAL_METADATA_WITNESS_AND_RELEASED_ARCHIVE');tombstones[role]=old[1:]
 p.budget.clock();binding={role:(weakref.ref(plan),tuple(id(getattr(plan,k))for k in('_names','_body','_keys','_digest','_owner','_role')))for role,plan in selected.items()};tombstones=types.MappingProxyType(tombstones)
 _PACK_OWN[p]=binding;_PACK_TOMBS[p]=tombstones
 for role in _PACK_ROLES:prepared[role]['plan']=selected[role]
 for role in _PACK_OLD:del p.rows[role]
def require_live_execution_source(p,role):
 _pack_need(role not in _PACK_TOMBS.get(p,()),'RETIRED_ORIGIN_METADATA_NO_REOPEN')


class _RetainedGradleZip:
 def __init__(self,size,segments,sha256):
  self.size,self.segments,self.sha256=size,segments,sha256
  self.starts=tuple(start for start,_ in segments)
  self.position=0
 def seek(self,start,origin=0):
  offset=(0,self.position,self.size)[origin]+start
  need(0<=offset<=self.size,'OFFICIAL_ZIP_RETAINED_SEEK_BOUND')
  self.position=offset
  return offset
 def seekable(self):
  return True
 def tell(self):
  return self.position
 def read(self,n=-1):
  from bisect import bisect_right
  n=self.size-self.position if n<0 else min(n,self.size-self.position)
  need(0<=n<=8388608,'OFFICIAL_ZIP_RETAINED_READ_BOUND')
  if not n:return b''
  cursor=self.position
  end=cursor+n
  at=bisect_right(self.starts,cursor)-1
  pieces=[]
  while cursor<end and 0<=at<len(self.segments):
   start,data=self.segments[at]
   if not start<=cursor<start+len(data):break
   stop=min(end,start+len(data))
   pieces.append(data[cursor-start:stop-start])
   cursor=stop
   at+=1
  if cursor!=end:raise OSError('OFFICIAL_ZIP_REPLACED_MEMBER_READ_REFUSED')
  self.position=end
  return b''.join(pieces)


def open_gradle_zip(provider):
 import os

 role='officialGradleZip'
 require_live_execution_source(provider,role)
 need(role not in provider.cache,'ONE_OFFICIAL_ZIP_ARCHIVE')
 ref=provider.q['inputs'][role]
 expected='b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b'
 need(ref['sha256']==expected and ref['sizeBytes']==135071037,'EXACT_OFFICIAL_GRADLE_9_9_4')
 metered=provider.io
 verified=metered.admit_ref(ref,192*1024**2)
 fd=verified['fd']
 need(ref['sizeBytes']<=metered.read_limit-metered.reads,'FULL_OFFICIAL_ZIP_READ_PREBOUND')
 os.lseek(fd,0,os.SEEK_SET)
 digest=hashlib.sha256()
 offset=0
 segments=[]
 # These two exact local-header-to-next-header ranges contain the compiler
 # and Guava entries replaced by the already verified distribution plan.
 ranges=((7288644,True),(10041418,False),(20623557,True),(63114604,False),(135071037,True))
 for end,keep in ranges:
  while offset<end:
   metered.charge()
   piece=os.read(fd,min(65472,end-offset,metered.read_limit-metered.reads))
   need(bool(piece) and len(piece)<=end-offset,'OFFICIAL_ZIP_INPUT_EXTENT')
   metered.charge(len(piece));digest.update(piece)
   if keep:segments.append((offset,piece))
   offset+=len(piece)
 metered.charge(obs=2)
 def frame(value):
  fields=('dev','ino','mode','uid','gid','nlink','size','mtime_ns','ctime_ns')
  return tuple(getattr(value,'st_'+field)for field in fields)
 need(offset==ref['sizeBytes'] and digest.hexdigest()==expected and
      frame(os.fstat(fd))==verified['frame']==frame(verified['path'].lstat()),
      'OFFICIAL_ZIP_HELD_DESCRIPTOR_AND_DIGEST')
 verified['verified']=True
 reader=_RetainedGradleZip(offset,tuple(segments),expected)
 archive=provider.a.VerifiedArchive(None,expected,provider.budget,held_source=reader)
 try:
  need(set(archive.entries)==set(provider.rows[role]),'EXACT_QUALIFIED_ARCHIVE_MEMBER_SET')
  names=('gradle-9.9.4/lib/guava-33.7.2-jre.jar','gradle-9.9.4/lib/kotlin-compiler-embeddable-2.4.21-min.jar')
  offsets=sorted(info.header_offset for info in archive.entries.values())
  for name,start,end in zip(names,(7288644,20623557),(10041418,63114604),strict=True):
   need(archive.entries[name].header_offset==start and offsets[offsets.index(start)+1]==end,
        'EXACT_REPLACED_OFFICIAL_ZIP_MEMBER_EXTENT')
  provider.cache[role]=archive
 except BaseException:
  archive.close()
  raise
