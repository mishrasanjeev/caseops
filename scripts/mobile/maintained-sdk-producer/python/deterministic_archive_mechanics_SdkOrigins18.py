"""ZIP data mechanics; caller owns all oracles, verified buffers and budgets."""
from dataclasses import dataclass
import hashlib
import bisect,struct,weakref
import io
import json
import re
import stat
import time
import zipfile
from contextlib import ExitStack
BLOCK = 65536
MAX_SINGLE_ENTRY = 192 * 1024**2
MAX_CLASS = 2 * 1024**2
STAMP = (1980, 1, 1, 0, 0, 0)
class Refusal(ValueError):
    pass
class _ImmutableDeletionRefusal(Refusal, AttributeError):
    """Reject deletion through both the immutable and attribute protocols."""
def require(condition, reason):
    if not condition:
     raise Refusal(reason)
def entry_name(name):
    require(type(name) is str and 0 < len(name) <= 4096, 'ENTRY_NAME_BOUND')
    encoded = name.encode('utf-8', 'strict')
    require(len(encoded) <= 4096 and '\\' not in name and '\x00' not in name and '\n' not in name and '\r' not in name
      and not name.startswith('/') and ':' not in name, 'ENTRY_NAME_ENCODING')
    parts = name.rstrip('/').split('/')
    require(all(p not in ('', '.', '..') for p in parts), 'ENTRY_NAME_COMPONENT')
    return encoded
@dataclass
class Budget:
    """One instance for all inputs, three roles, both outputs and distribution."""
    deadline: float
    # Deliberately zero until the separate parent-reviewed binary artifact
    # channel is explicitly bound; the 8 MiB audit channel is not reinterpreted.
    artifact_write_limit: int = 0
    member_observations: int = 0
    decoded_bytes: int = 0
    artifact_written_bytes: int = 0
    def clock(self):
     require(time.monotonic() < self.deadline, 'ORIGINAL_GLOBAL_DEADLINE')
    def canonical_sha256(self, value):
     """Hash the unchanged canonical JSON byte sequence without a whole copy.

        Callers admit finite plan/meta fields first. Their longest escaped
        name/source-key token fits one 64 KiB block; no chunks are retained.
        Encoding defaults deliberately match the existing canonical oracle.
        """
     self.clock()
     digest = hashlib.sha256()
     encoder = json.JSONEncoder(skipkeys=False, ensure_ascii=True,
                check_circular=True, allow_nan=True,
                sort_keys=True, indent=None,
                separators=(',', ':'))
     for chunk in encoder.iterencode(value):
      self.clock()
      require(type(chunk) is str and len(chunk) <= BLOCK,
         'FINITE_CANONICAL_JSON_TOKEN_BOUND')
      digest.update(chunk.encode('ascii'))
     self.clock()
     digest.update(b'\n')
     return digest.hexdigest()
    def member(self):
     self.clock()
     require(self.member_observations < 500000, 'SHARED_MEMBER_BOUND')
     self.member_observations += 1
    def before_decoded_read(self, n):
     """Preflight the full member and each requested decoded read before IO.

        No reservation is spent here: decoded() charges actual returned bytes.
        A one-byte EOF lookahead must fit the unchanged global decoded bound.
        """
     self.clock()
     require(type(n) is int and 0 <= n <= 2 * 1024**3 - self.decoded_bytes,
        'SHARED_DECODE_PREFLIGHT_BOUND')
    def decoded(self, n):
     self.clock()
     require(type(n) is int and 0 <= n <= 2 * 1024**3 - self.decoded_bytes,
        'SHARED_ACTUAL_DECODED_BOUND')
     self.decoded_bytes += n
    def written(self, n):
     self.clock()
     require(type(n) is int and 0 <= n <= self.artifact_write_limit - self.artifact_written_bytes,
        'SEPARATELY_ADMITTED_BINARY_ARTIFACT_BOUND')
     self.artifact_written_bytes += n
def account_failed_decoded_read(budget, request, primary):
    """Reserve requested work after a throwing read; never assert exact decode."""
    receipt={'requestedBytes':request,'conservativelyChargedBytes':0,'exactDecodedBytesKnown':False,'accountingFailure':None}
    def record(t,e,b):
     if e is not None:
      receipt['accountingFailure']={'errorClass':type(e).__name__,'code':str(e)if isinstance(e,Refusal)else'ACCOUNTING_EXCEPTION'}
      primary.caseops_accounting_errors=(*getattr(primary,'caseops_accounting_errors',()),e);primary.add_note('Separate accounting: '+type(e).__name__)
     primary.caseops_decode_failures=[*getattr(primary,'caseops_decode_failures',()),receipt];return True
    with ExitStack()as cleanup:
     cleanup.push(record);budget.decoded(request);receipt['conservativelyChargedBytes']=request
class ChargedOutput:
    def __init__(self, output, budget):
     self.output, self.budget = output, budget
    def write(self, data):
     self.budget.written(len(data))
     n = self.output.write(data)
     require(n == len(data), 'SHORT_ARTIFACT_WRITE')
     return n
    def tell(self):
     return self.output.tell()
    def seek(self, offset, whence=0):
     self.budget.clock()
     return self.output.seek(offset, whence)
    def flush(self):
     self.output.flush()
def active_entry_digest(row):
    scalar=(row.flag_bits,row.compress_type,row.file_size,row.compress_size,row.CRC,
      row.external_attr,row.internal_attr,row.create_system,row.create_version,
      row.extract_version,row.reserved,row.volume,row.header_offset,*row.date_time,
      row._raw_time,row._end_offset)
    h=hashlib.sha256()
    for data in(row.filename.encode('utf-8','strict'),row.orig_filename.encode('utf-8','strict'),
        repr(scalar).encode('ascii'),row.extra,row.comment):
     h.update(len(data).to_bytes(4,'big'));h.update(data)
    return h.digest()
_ACTIVE_NAMES_ISSUER=object()
_ACTIVE_ROW_FIELDS=frozenset(('name','kind','sizeBytes','sha256','unixMode','crc32','compression','flags','externalAttr'))
class QualifiedActiveNames(frozenset):
    __slots__=('_archive','_entries','_digests','_fingerprint','_reopens')
    def __new__(cls,names,archive,issuer):
     require(issuer is _ACTIVE_NAMES_ISSUER,'ACTIVE_SOURCE_NAMES_PRIVATE_ISSUER')
     value=super().__new__(cls,names)
     object.__setattr__(value,'_archive',archive)
     object.__setattr__(value,'_entries',archive.entries)
     object.__setattr__(value,'_digests',archive._retired_index_rows)
     object.__setattr__(value,'_fingerprint',archive.index_fingerprint)
     object.__setattr__(value,'_reopens',archive.index_reopens)
     return value
    def __setattr__(self,name,value):raise Refusal('ACTIVE_SOURCE_NAMES_IMMUTABLE')
    def __delattr__(self,name):raise _ImmutableDeletionRefusal('ACTIVE_SOURCE_NAMES_IMMUTABLE')
def active_source_names(rows,archive,qualified):
    archive.budget.clock()
    require(archive.index_state=='ACTIVE'and archive.active_readers==0
      and type(archive.buffer)is bytes and archive.buffer is archive._verified_buffer,
      'EXACT_ACTIVE_SOURCE_BEFORE_METADATA_RETIREMENT')
    if type(rows)is QualifiedActiveNames:
     require(rows._archive is archive and rows._entries is archive.entries and rows._digests is archive._retired_index_rows and rows._fingerprint==archive.index_fingerprint
        and rows._reopens==archive.index_reopens and len(rows)==len(archive.entries),
        'EXACT_RETIRED_ACTIVE_SOURCE_AUTHORITY')
     return rows
    require(type(rows)is dict and qualified is True and len(rows)==len(archive.entries),
      'EXACT_QUALIFIED_SOURCE_METADATA_REQUIRED')
    for name,row in rows.items():
     archive.budget.clock()
     require(type(name)is str and name in archive.entries and type(row)is dict
        and set(row)==_ACTIVE_ROW_FIELDS and row['name']==name
        and type(row['kind'])is str and type(row['sha256'])is str
        and re.fullmatch('[0-9a-f]{64}',row['sha256'])is not None
        and all(type(row[key])is int for key in('sizeBytes','unixMode','crc32','compression','flags','externalAttr')),
        'EXACT_VALIDATED_SOURCE_ROW_BEFORE_RETIREMENT')
    from types import MappingProxyType
    archive._retired_index_rows=MappingProxyType({name:active_entry_digest(row)for name,row in archive.entries.items()})
    archive.entries=MappingProxyType(archive.entries)
    result=QualifiedActiveNames(rows,archive,_ACTIVE_NAMES_ISSUER)
    archive.budget.clock()
    return result
class VerifiedArchive:
    """Uses a caller's SHA-verified immutable buffer; does not reopen a path."""
    def __init__(self, verified_bytes, expected_sha256, budget, *, held_source=None):
     if held_source is None:
      require(type(verified_bytes) is bytes and 0 < len(verified_bytes) <= 192 * 1024**2,
         'IMMUTABLE_ARCHIVE_BOUND')
      require(hashlib.sha256(verified_bytes).hexdigest() == expected_sha256,
         'ARCHIVE_HASH_BEFORE_PARSE')
     else:
      require(verified_bytes is None and held_source.sha256 == expected_sha256,
         'EXACT_HELD_OFFICIAL_ARCHIVE')
     self.buffer = self._verified_buffer = verified_bytes
     self.expected_sha256, self.budget = expected_sha256, budget
     self.zip, self.entries = None, {}
     self.index_state, self.index_reopens, self.index_fingerprint = 'OPENING', 0, None
     self.active_readers = 0
     self._open_index(held_source)
    def _open_index(self, held_source=None):
     if held_source is None:
      require(self.buffer is self._verified_buffer and type(self.buffer) is bytes
         and hashlib.sha256(self.buffer).hexdigest() == self.expected_sha256,
         'SAME_IMMUTABLE_ARCHIVE_BEFORE_INDEX')
      held_source = io.BytesIO(self.buffer)
     self.zip = zipfile.ZipFile(held_source)
     self.entries = {}
     h = hashlib.sha256()
     try:
      for row in self.zip.infolist():
        self.budget.member()
        entry_name(row.filename)
        require(row.filename not in self.entries, 'DUPLICATE_SOURCE_ENTRY')
        require(not row.flag_bits & 1 and row.compress_type in (0, 8),
          'UNSUPPORTED_ARCHIVE_ENCODING')
        mode = row.external_attr >> 16
        require(stat.S_IFMT(mode) in (0, stat.S_IFREG, stat.S_IFDIR),
          'NONREGULAR_ARCHIVE_ENTRY')
        require(0 <= row.file_size <= MAX_SINGLE_ENTRY,
          'SINGLE_DECODED_ENTRY_BOUND')
        require(not row.is_dir() or row.file_size == 0, 'DIRECTORY_DATA')
        self.entries[row.filename] = row
                # Stream these central-directory fields without a second graph.
                # The unchanged whole SHA binds every raw central-directory byte.
        scalar = (row.flag_bits, row.compress_type, row.file_size,
            row.compress_size, row.CRC, row.external_attr,
            row.internal_attr, row.create_system, row.create_version,
            row.extract_version, row.reserved, row.volume, row.header_offset,
            *row.date_time)
        for data in (row.filename.encode('utf-8', 'strict'),
              row.orig_filename.encode('utf-8', 'strict'),
              repr(scalar).encode('ascii'), row.extra, row.comment):
         h.update(len(data).to_bytes(4, 'big')); h.update(data)
      self.budget.clock()
      fingerprint = h.hexdigest()
      require(self.index_fingerprint is None or fingerprint == self.index_fingerprint,
         'EXACT_COMPLETE_REOPENED_CENTRAL_DIRECTORY')
      self.index_fingerprint = fingerprint
      self.index_state = 'ACTIVE'
     except BaseException:
      self.zip.close(); self.zip = None; self.entries.clear()
      self.index_state = 'REFUSED'
      raise
    def suspend_index(self):
     self.budget.clock()
     require(self.index_state == 'ACTIVE' and self.index_reopens == 0
        and self.active_readers == 0 and type(self.buffer) is bytes and self.buffer is self._verified_buffer
        and not hasattr(self,'_retired_index_rows'),
        'SINGLE_ACTIVE_INDEX_SUSPENSION_REQUIRED')
     self.zip.close(); self.zip = None; self.entries.clear()
     self.index_state = 'SUSPENDED'
    def resume_index(self):
     self.budget.clock()
     if self.index_state == 'ACTIVE':
      return self
     require(self.index_state == 'SUSPENDED' and self.index_reopens == 0,
        'SINGLE_SUSPENDED_INDEX_REOPEN_REQUIRED')
     self.index_reopens = 1
     self.index_state = 'OPENING'
     try:
      self._open_index()
      if hasattr(self,'_packed_min_ref'):_min_activate(self)
     except BaseException:
      self.index_state = 'REFUSED'
      raise
     return self
    def pieces(self, name):
     """CRC validation finishes on EOF; throwing reads reserve requested work."""
     require(self.index_state == 'ACTIVE', 'ARCHIVE_INDEX_NOT_ACTIVE')
     if hasattr(self,'_packed_min_ref'):_min_live(self)
     require(name in self.entries, 'MISSING_SOURCE_ENTRY')
     row = self.entries[name]
     if hasattr(self,'_retired_index_rows'):
      require(type(self._retired_index_rows[name])is bytes and
         active_entry_digest(row)==self._retired_index_rows[name],
         'EXACT_RETIRED_ACTIVE_ENTRY_BEFORE_READ')
     extent = 0
        # Reserve no bytes speculatively; instead refuse the whole known extent
        # plus bounded EOF lookahead before opening the member stream. Actual
        # returned bytes are charged before yielding; throwing reads reserve
        # at most their requested bytes and retain separate accounting refusals.
     self.budget.before_decoded_read(row.file_size + 1)
     self.active_readers += 1
     try:
      with self.zip.open(row) as stream:
        while True:
         require(self.index_state == 'ACTIVE', 'ARCHIVE_INDEX_NOT_ACTIVE')
         request = min(BLOCK, row.file_size - extent + 1)
         self.budget.before_decoded_read(request)
         try:
          part = stream.read(request)
         except BaseException as primary:
          account_failed_decoded_read(self.budget, request, primary)
          raise
         require(type(part) is bytes and len(part) <= request, 'SOURCE_READ_RESULT_BOUND')
         self.budget.decoded(len(part))
         if not part:
          break
         extent += len(part)
         require(extent <= row.file_size, 'SOURCE_ENTRY_EXTENT')
         yield part
     finally:
      self.active_readers -= 1
     require(extent == row.file_size, 'SOURCE_ENTRY_FINAL_EXTENT')
    def close(self):
     if self.zip is not None:
      self.zip.close()
     self.zip = None
     self.entries = {}
     self.__dict__.pop('_retired_index_rows',None);self.__dict__.pop('_packed_min_ref',None)
     self.buffer = self._verified_buffer = None
     self.index_state = 'CLOSED'
_MF=('name','kind','sizeBytes','sha256','unixMode','crc32','compression','flags','externalAttr')
_MIN_CAP=object();_MR=struct.Struct('>32sQHIHHIB')
_MIN_CAP=object();_MR=struct.Struct('>32sQHIHHIB')
class _MinRow:
 __slots__=('_owner','_at')
 def __init__(self,owner,at,issuer):
  require(issuer is _MIN_CAP and type(owner)is _MinRows and 0<=at<len(owner),'PRIVATE_PACKED_ROW');object.__setattr__(self,'_owner',owner);object.__setattr__(self,'_at',at)
 def __setattr__(self,name,value):raise Refusal('IMMUTABLE_MIN_ROW')
 def __delattr__(self,name):raise _ImmutableDeletionRefusal('IMMUTABLE_MIN_ROW')
 def original(self):
  owner=self._owner;sha,size,mode,crc,compression,flags,external,kind=_MR.unpack_from(owner._body,self._at*_MR.size)
  return dict(zip(_MF,(owner._names[self._at],owner._kinds[kind],size,sha.hex(),mode,crc,compression,flags,external),strict=True))
 def __getitem__(self,key):
  if key not in _MF:raise KeyError(key)
  return self.original()[key]
 def __iter__(self):return iter(_MF)
 def __len__(self):return 9
 def keys(self):return _MF
 def items(self):return self.original().items()
 def values(self):return self.original().values()
 def get(self,key,default=None):return self[key]if key in _MF else default
class _MinRows:
 __slots__=('_names','_body','_kinds','_digest','_issuer','_bind','__weakref__')
 def __init__(self,names,body,kinds,digest,issuer):
  require(issuer is _MIN_CAP and type(names)is tuple and type(body)is bytes and len(body)==_MR.size*len(names)and type(kinds)is tuple,'PRIVATE_PACKED_ROWS');object.__setattr__(self,'_names',names);object.__setattr__(self,'_body',body);object.__setattr__(self,'_kinds',kinds);object.__setattr__(self,'_digest',digest);object.__setattr__(self,'_issuer',issuer);object.__setattr__(self,'_bind',None)
 def __setattr__(self,name,value):raise Refusal('IMMUTABLE_MIN_ROWS')
 def __delattr__(self,name):raise _ImmutableDeletionRefusal('IMMUTABLE_MIN_ROWS')
 def __len__(self):return len(self._names)
 def keys(self):return self._names
 def __iter__(self):return iter(self._names)
 def __getitem__(self,name):
  if type(name)is not str:raise KeyError(name)
  at=bisect.bisect_left(self._names,name)
  if at==len(self._names)or self._names[at]!=name:raise KeyError(name)
  return _MinRow(self,at,_MIN_CAP)
 def __contains__(self,name):
  if type(name)is not str:return False
  at=bisect.bisect_left(self._names,name);return at<len(self._names)and self._names[at]==name
 def get(self,name,default=None):return self[name]if name in self else default
 def items(self):return((name,_MinRow(self,i,_MIN_CAP))for i,name in enumerate(self._names))
 def values(self):return(_MinRow(self,i,_MIN_CAP)for i in range(len(self)))
def _min_digest(r,clock):
 clock(); require(type(r)in(dict,_MinRows),'MIN_DIGEST_DICTIONARY');h=hashlib.sha256();encoder=json.JSONEncoder(sort_keys=True,separators=(',',':'),ensure_ascii=True);h.update(b'{');first=True
 for name in sorted(r):
  clock()
  if not first:h.update(b',')
  first=False;h.update(encoder.encode(name).encode('ascii'));h.update(b':');row=r[name];row=row.original()if type(row)is _MinRow else row
  for piece in encoder.iterencode(row):clock();h.update(piece.encode('ascii'))
 h.update(b'}\n');return h.hexdigest()
def _min_pack(r,clock,aliases=()):
 clock(); require(type(r)is dict and 0<len(r)<=100000 and type(aliases)is tuple and len(aliases)<=100000 and all(type(n)is str for n in aliases),'MIN_ROW_DICTIONARY');old=_min_digest(r,clock);pool={name:name for name in aliases};names=[];kinds=[];kind_indices={}
 with io.BytesIO()as data:
  for name in sorted(r):
   clock();row=r[name];require(type(name)is str and type(row)is dict and set(row)==set(_MF)and row['name']==name,'MIN_NINE_FIELD_SCHEMA');entry_name(name);kind=row['kind'];sha=row['sha256'];require(type(kind)is str and 0<len(kind.encode('utf-8','strict'))<=128 and type(sha)is str and re.fullmatch('[0-9a-f]{64}',sha)is not None,'MIN_STRING_FIELDS')
   for field,upper in(('sizeBytes',MAX_SINGLE_ENTRY),('unixMode',65535),('crc32',4294967295),('compression',65535),('flags',65535),('externalAttr',4294967295)):require(type(row[field])is int and 0<=row[field]<=upper,'MIN_NUMERIC_FIELDS')
   if kind not in kind_indices:require(len(kinds)<256,'FINITE_MIN_KIND_TABLE');kind_indices[kind]=len(kinds);kinds.append(kind)
   names.append(pool.get(name,name));record=_MR.pack(bytes.fromhex(sha),row['sizeBytes'],row['unixMode'],row['crc32'],row['compression'],row['flags'],row['externalAttr'],kind_indices[kind]);require(data.write(record)==_MR.size,'PACKED_RECORD_WRITE')
  clock();body=data.getvalue()
 clock();result=_MinRows(tuple(names),body,tuple(kinds),old,_MIN_CAP);require(_min_digest(result,clock)==old,'MIN_CANONICAL_ROUNDTRIP');return result
_MIN_ORIG=weakref.WeakKeyDictionary();_MIN_OWN=weakref.WeakKeyDictionary()
def remember_min_metadata(p):
 p.budget.clock();r=p.rows['gradleCompilerMin'];require(p not in _MIN_ORIG and type(r)is dict and 0<len(r)<=100000,'MIN_INITIAL_WITNESS_ONCE')
 _MIN_ORIG[p]=(id(r),len(r),p.budget.canonical_sha256(r),p.q['inputs']['gradleCompilerMin']['sha256'])
def _min_build(p,prepared):
 p.budget.clock();role='gradleCompilerMin';plan=prepared[role]['plan'];uses=False
 for row in plan:
  p.budget.clock()
  if row['sourceKey'].startswith(role+':'):uses=True;break
 if not uses:return None
 w=_MIN_ORIG.get(p);r=p.rows[role];arc=p.cache.get(role)
 require(getattr(p,'_all_live_preflight',False)is True and all(getattr(p.io,k)is True for k in('origins_closed','plans_closed','clean_java_exit'))and p not in _MIN_OWN,'MIN_ALL_THREE_PREFLIGHT')
 require(type(w)is tuple and type(r)is dict and id(r)==w[0]and len(r)==w[1]and p.budget.canonical_sha256(r)==w[2],'ORIGINAL_MIN_ROW_WITNESS')
 require(type(arc)is VerifiedArchive and arc.index_state=='SUSPENDED'and arc.index_reopens==0 and arc.active_readers==0 and arc.zip is None and not arc.entries and type(arc.buffer)is bytes and arc.buffer is arc._verified_buffer and arc.expected_sha256==w[3]==p.q['inputs'][role]['sha256'],'SUSPENDED_MIN_SOURCE_IDENTITY')
 result=_min_pack(r,p.budget.clock,tuple(row['name']for row in plan));require(result._digest==w[2],'MIN_ORIGINAL_SHA_ROUNDTRIP')
 object.__setattr__(result,'_bind',(weakref.ref(p),arc,w,id(arc.buffer),arc.index_fingerprint,id(result._names),id(result._body),id(result._kinds)));return result
def _min_live(arc):
 reference=getattr(arc,'_packed_min_ref',None);r=reference()if reference is not None else None;require(type(r)is _MinRows and r._issuer is _MIN_CAP and type(r._bind)is tuple and len(r._bind)==8,'EXACT_ISSUED_MIN_METADATA');binding=r._bind;owner=binding[0]()
 require(owner is not None and owner in _MIN_OWN and _MIN_OWN[owner]()is r and _MIN_ORIG.get(owner)is binding[2]and owner.rows['gradleCompilerMin']is r and owner.cache.get('gradleCompilerMin')is arc and binding[1]is arc,'MIN_PIPELINE_ARCHIVE_OWNER')
 require(arc.index_state=='ACTIVE'and arc.index_reopens==1 and arc.buffer is arc._verified_buffer and id(arc.buffer)==binding[3]and arc.expected_sha256==binding[2][3]and arc.index_fingerprint==binding[4]and len(r)==binding[2][1]and r._digest==binding[2][2]and(id(r._names),id(r._body),id(r._kinds))==binding[5:],'MIN_IMMUTABLE_BINDING');return r
def _min_activate(arc):
 try:
  r=_min_live(arc);require(len(r)==len(arc.entries),'COMPLETE_FRESH_MIN_INDEX')
  for name,info in arc.entries.items():
   arc.budget.clock();row=r[name].original();require(info.filename==row['name']and(info.file_size,info.external_attr>>16,info.CRC,info.compress_type,info.flag_bits,info.external_attr)==tuple(row[k]for k in('sizeBytes','unixMode','crc32','compression','flags','externalAttr')),'MIN_FRESH_ZIPINFO_METADATA')
  from types import MappingProxyType
  arc._retired_index_rows=MappingProxyType({name:active_entry_digest(info)for name,info in arc.entries.items()});arc.entries=MappingProxyType(arc.entries)
 except BaseException as primary:
  def record(t,e,b):
   if e is not None:primary.caseops_archive_cleanup_errors=(*getattr(primary,'caseops_archive_cleanup_errors',()),e);primary.add_note('Separate MIN close: '+type(e).__name__)
   return True
  with ExitStack()as cleanup:cleanup.push(record);arc.close()
  raise
def finalize_compaction(p,prepared):
 selected=_min_build(p,prepared);compact_execution_plans(p,prepared)
 if selected is not None:
  _MIN_OWN[p]=weakref.ref(selected);selected._bind[1]._packed_min_ref=weakref.ref(selected);p.rows['gradleCompilerMin']=selected
def provider_release_scope(p):
 """Exact Pipeline cache drain at exit; this grants no resource authority."""
 scope=ExitStack()
 def done(t,primary,b):
  errors=[];roles=[];current=['cache-snapshot'];attempts=[]
  def record(t,e,b):
   if e is not None:errors.append((current[0],e))
   return True
  with ExitStack()as capture:capture.push(record);roles=list(p.cache)
  for role in roles:
   current[0]=role;attempts.append(role)
   with ExitStack()as capture:capture.push(record);p.release(role)
  p._release_attempts=tuple(attempts);p._release_errors=tuple(errors);chosen=primary if primary is not None else(errors[0][1]if errors else None)
  if chosen is not None:
   chosen.caseops_release_errors=tuple(errors)
   for role,e in errors:
    if e is not chosen:chosen.add_note('Separate cache release: '+type(e).__name__)
  if primary is None and chosen is not None:raise chosen
  return False
 scope.push(done);return scope
_EXECUTION_PLAN_ISSUER=object()
_EXECUTION_FIELDS=('name','sha256','sizeBytes','unixMode','sourceKey')
_EXECUTION_SOURCES=('oldGuava','oldFailure','patchedGuava','patchedFailure','kgp','projectCompiler','gradleCompilerMin','officialGradleZip')
_EXECUTION_ROLES=('kgp','projectCompiler','gradleCompilerMin')
class _FrozenExecutionRow(tuple):
    __slots__=()
    def __new__(cls,row,issuer):
     require(issuer is _EXECUTION_PLAN_ISSUER and type(row)is dict
        and set(row)==set(_EXECUTION_FIELDS),'EXACT_PRIVATE_EXECUTION_ROW')
     name,sha,size,mode,key=(row[k]for k in _EXECUTION_FIELDS)
     entry_name(name)
     require(type(sha)is str and re.fullmatch('[0-9a-f]{64}',sha)is not None
        and type(size)is int and 0<=size<=MAX_SINGLE_ENTRY
        and type(mode)is int and 0<=mode<=65535
        and stat.S_IFMT(mode)in(0,stat.S_IFREG,stat.S_IFDIR)
        and(not name.endswith('/')or size==0),'EXACT_EXECUTION_ROW_VALUES')
     require(type(key)is str and 0<len(key.encode('utf-8','strict'))<=4096,
        'EXACT_EXECUTION_SOURCE_KEY')
     encoded=key
     for number,role in enumerate(_EXECUTION_SOURCES):
      if key==role+':'+name:encoded=number;break
     return tuple.__new__(cls,(name,sha,size,mode,encoded))
    def __getitem__(self,key):
     require(type(key)is str and key in _EXECUTION_FIELDS,'EXACT_EXECUTION_FIELD')
     at=_EXECUTION_FIELDS.index(key);value=tuple.__getitem__(self,at)
     return _EXECUTION_SOURCES[value]+':'+tuple.__getitem__(self,0)if at==4 and type(value)is int else value
    def __iter__(self):return iter(_EXECUTION_FIELDS)
    def __eq__(self,other):
     if type(other)is _FrozenExecutionRow:return tuple.__eq__(self,other)
     if type(other)is dict:return self.original()==other
     return NotImplemented
    __hash__=tuple.__hash__
    def original(self):return {key:self[key]for key in _EXECUTION_FIELDS}
class _FrozenExecutionPlan:
    __slots__=('_rows','_digest','_issuer')
    def __init__(self,rows,digest,issuer):
     require(issuer is _EXECUTION_PLAN_ISSUER and type(rows)is tuple
        and all(type(row)is _FrozenExecutionRow for row in rows),
        'EXACT_PRIVATE_EXECUTION_PLAN')
     object.__setattr__(self,'_rows',rows);object.__setattr__(self,'_digest',digest);object.__setattr__(self,'_issuer',issuer)
    def __setattr__(self,key,value):raise Refusal('IMMUTABLE_EXECUTION_PLAN')
    def __delattr__(self,key):raise _ImmutableDeletionRefusal('IMMUTABLE_EXECUTION_PLAN')
    def __len__(self):return len(self._rows)
    def __iter__(self):return iter(self._rows)
    def __getitem__(self,key):return self._rows[key]
    def __eq__(self,other):
     if type(other)not in(list,_FrozenExecutionPlan):return NotImplemented
     return len(self)==len(other)and all(left==right for left,right in zip(self,other,strict=True))
def execution_plan_sha256(plan,budget):
    require(type(plan)is _FrozenExecutionPlan,'PRIVATE_EXECUTION_PLAN_DIGEST')
    budget.clock();digest=hashlib.sha256();digest.update(b'[')
    encoder=json.JSONEncoder(skipkeys=False,ensure_ascii=True,check_circular=True,
             allow_nan=True,sort_keys=True,indent=None,separators=(',',':'))
    for index,row in enumerate(plan):
     budget.clock()
     if index:digest.update(b',')
     for chunk in encoder.iterencode(row.original()):
      budget.clock();require(type(chunk)is str and len(chunk)<=BLOCK,
                'FINITE_CANONICAL_JSON_TOKEN_BOUND')
      digest.update(chunk.encode('ascii'))
    digest.update(b']\n');budget.clock();return digest.hexdigest()
def compact_execution_plans(pipeline,prepared):
    require(getattr(pipeline,'_all_live_preflight',False)is True
      and type(prepared)is dict and tuple(prepared)==_EXECUTION_ROLES,
      'ALL_THREE_LIVE_PREFLIGHT_BEFORE_COMPACT_PLANS')
    selected={}
    for role in _EXECUTION_ROLES:
     pipeline.budget.clock();plan=prepared[role]['plan']
     require(type(plan)is list and 0<len(plan)<=100000,'EXACT_ORIGINAL_EXECUTION_PLAN')
     rows=[];previous=None
     for row in plan:
      pipeline.budget.clock();frozen=_FrozenExecutionRow(row,_EXECUTION_PLAN_ISSUER)
      name=entry_name(frozen['name']);require(previous is None or name>previous,
                  'SORTED_UNIQUE_COMPACT_PLAN')
      previous=name;rows.append(frozen)
     compact=_FrozenExecutionPlan(tuple(rows),pipeline.prepared_plan_hashes[role],_EXECUTION_PLAN_ISSUER)
     require(execution_plan_sha256(compact,pipeline.budget)==pipeline.prepared_plan_hashes[role],
        'REVERSIBLE_EXACT_CANONICAL_EXECUTION_PLAN_DIGEST')
     selected[role]=compact
    pipeline.budget.clock()
    for role in _EXECUTION_ROLES:prepared[role]['plan']=selected[role]
def retire_min_source(pipeline,role,generation,plan):
    if role!='gradleCompilerMin'or type(generation)is not int or generation!=1:return
    uses_source=False
    for row in plan:
     pipeline.budget.clock()
     if row['sourceKey'].startswith(role+':'):uses_source=True;break
    if not uses_source:return
    archive=pipeline.cache.get(role);expected=pipeline.q['inputs'][role]['sha256']
    require(type(archive)is VerifiedArchive and archive.index_state=='ACTIVE'
      and archive.active_readers==0 and type(archive.buffer)is bytes
      and archive.buffer is archive._verified_buffer
      and archive.expected_sha256==expected,'FINAL_MIN_SOURCE_READER_AND_IDENTITY')
    pipeline.budget.clock()
    require(hashlib.sha256(archive.buffer).hexdigest()==expected,
      'FINAL_MIN_IMMUTABLE_INPUT_SHA')
    archive.close()
    require(archive.index_state=='CLOSED'and archive.buffer is None
      and archive._verified_buffer is None and archive.zip is None
      and not archive.entries and pipeline.cache.get(role)is archive,
      'FINAL_MIN_SOURCE_CLOSE_ACKNOWLEDGEMENT')
    del pipeline.cache[role]
def write_archive(output_file, plan, source_for, budget, *, collect_proofs=True):
    """Stream an independently qualified exact plan to an owned open descriptor.

    Plan row keys are name/sha256/sizeBytes/unixMode/sourceKey. `source_for` returns
    bounded chunks for the qualified kept or projected entry. No unknown member
    or synthesized metadata is admitted here. The owner owns descriptor/path
    final reconciliation and must never treat this mechanical result as that
    qualification. Binary artifact output limits require explicit owner binding.
    """
    require(type(collect_proofs)is bool,'EXACT_PROOF_COLLECTION_FLAG')
    require(output_file.tell() == 0 and output_file.seekable(), 'EMPTY_OWNED_OUTPUT')
    if type(plan)is _FrozenExecutionPlan:
     require(plan._issuer is _EXECUTION_PLAN_ISSUER,'EXACT_ISSUED_COMPACT_PLAN')
     previous=None;count=0
     for row in plan:
      budget.clock();require(type(row)is _FrozenExecutionRow,'EXACT_ISSUED_COMPACT_ROW')
      name=entry_name(row['name'])
      require(previous is None or name>previous,'EXACT_SORTED_UNIQUE_PLAN')
      previous=name;count+=1
     require(count==len(plan),'EXACT_SORTED_UNIQUE_PLAN')
    else:
     ordered = sorted(plan, key=lambda row: entry_name(row['name']))
     require(plan == ordered and len({r['name'] for r in plan}) == len(plan),
        'EXACT_SORTED_UNIQUE_PLAN')
    proofs = [] if collect_proofs else None
    with zipfile.ZipFile(ChargedOutput(output_file, budget), 'w', compression=zipfile.ZIP_DEFLATED,
           compresslevel=9, allowZip64=False, strict_timestamps=True) as z:
     for row in plan:
      budget.member()
      name = row['name']
      require(re.fullmatch('[0-9a-f]{64}', row['sha256']) is not None
         and type(row['sizeBytes']) is int
         and 0 <= row['sizeBytes'] <= MAX_SINGLE_ENTRY, 'EXPECTED_ENTRY_IDENTITY')
      mode = row['unixMode']
      require(type(mode) is int and 0 <= mode <= 0xffff
         and stat.S_IFMT(mode) in (0, stat.S_IFREG, stat.S_IFDIR), 'EXPECTED_ENTRY_MODE')
      require(not name.endswith('/') or row['sizeBytes'] == 0, 'EXPECTED_DIRECTORY_EXTENT')
      info = zipfile.ZipInfo(name, date_time=STAMP)
      info.create_system = 3
      info.external_attr = (mode << 16) | (0x10 if name.endswith('/') else 0)
      info.compress_type = zipfile.ZIP_DEFLATED
      info.compress_level = 9
      info.extra = b''
      info.comment = b''
      h = hashlib.sha256()
      extent = 0
      with z.open(info, 'w', force_zip64=False) as target:
                # zipfile supplies 0600 when this is zero. Restore the admitted
                # mode before the central record is emitted, including mode0.
        info.external_attr = (mode << 16) | (0x10 if name.endswith('/') else 0)
        for part in source_for(row['sourceKey']):
         budget.clock()
         require(type(part) is bytes and 0 < len(part) <= BLOCK, 'SOURCE_CHUNK_BOUND')
         require(len(part) <= row['sizeBytes'] - extent, 'OUTPUT_ENTRY_EXTENT')
         target.write(part)
         h.update(part)
         extent += len(part)
      require(extent == row['sizeBytes'] and h.hexdigest() == row['sha256'],
         'OUTPUT_ENTRY_HASH_OR_EXTENT')
      if collect_proofs:
        proofs.append({'name': name, 'sha256': h.hexdigest(), 'sizeBytes': extent,
               'unixMode': mode, 'sourceKey': row['sourceKey']})
    budget.clock()
    return proofs
