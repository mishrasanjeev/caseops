import hashlib,json,stat,zlib
ROLES=('kgp','projectCompiler','gradleCompilerMin')
TARGET_PREFIX='org/jetbrains/kotlin/'
class ProviderRefusal(ValueError):pass
def need(ok,code):
 if not ok:raise ProviderRefusal(code)
def canonical(value):return(json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True)+'\n').encode('ascii')
def owned(name):return name.endswith('.class')and(name.startswith(TARGET_PREFIX+'com/google/common/')or name.startswith(TARGET_PREFIX+'com/google/thirdparty/'))
def source_owned(name):return name.endswith('.class')and(name.startswith('com/google/common/')or name.startswith('com/google/thirdparty/'))
def summary(row):return{k:row[k]for k in('name','sha256','sizeBytes','unixMode')}
PROVIDER_ROW_FIELDS=('name','kind','sizeBytes','sha256','unixMode','crc32','compression','flags','externalAttr')
def provider_rows(value,clock):
 result={}
 for arc in value['archives']:
  rows={}
  for row in arc['members']:
   clock();rows[row['name']]={key:row[key]for key in PROVIDER_ROW_FIELDS}
  result[arc['role']]=rows
 return result
def portable_inputs(inputs):return{role:{k:ref[k]for k in('sha256','sizeBytes')}for role,ref in inputs.items()}
def portable_record(record):return{k:record[k]for k in('size','sha256','sha512','sha1','md5')}
import hashlib,os,stat,struct,zipfile
DIRECT_GUAVA_POLICY={'kind':'caseops-direct-gradle-guava-r1','zipSha256':'971fcd7150ca4ba04852c0b2ca0d2d0ab9468e14b03473eab19528809914c76b','archiveEntries':727,'oldJar':{'name':'gradle-9.9.2/lib/guava-33.7.2-jre.jar','sha256':'b530942257fb935f8b2cfaa5f8eb5bd59c555fd8e8d01b8ce98912e077ea606c','sizeBytes':3057659,'unixMode':33188},'properties':{'name':'gradle-9.9.2/lib/guava.properties','sha256':'6369c621664c9086ca47e8324b749e682644caf42495339a214df335704cbb3a','sizeBytes':127,'unixMode':33188},'newJar':{'name':'gradle-9.9.2/lib/guava-33.8.0-jre.jar','sha256':'97b79ec3f2c0a6313a0c2df51ce1abdf8907e6531803467b81efcaaf99b35161','sizeBytes':3070217,'unixMode':33188},'oldVersion':'33.7.2-jre','newVersion':'33.8.0-jre','oldPropertiesUtf8':'alias.group=com.google.guava\nalias.name=guava\nalias.version=33.7.2-jre\ndependencies=failureaccess\njarFile=guava-33.7.2-jre.jar\n'}
def direct_frame(s):return tuple(getattr(s,key)for key in('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns'))
def direct_guava_rows(rows,properties,patched,policy):
 need(type(policy)is dict and set(policy)==set(DIRECT_GUAVA_POLICY)and policy['kind']=='caseops-direct-gradle-guava-r1','EXACT_DIRECT_GUAVA_POLICY_SCHEMA')
 old,prop,new=policy['oldJar'],policy['properties'],policy['newJar']
 need(type(rows)is dict and len(rows)==policy['archiveEntries']and all(x['name']in rows and summary(rows[x['name']])==x for x in(old,prop)),'EXACT_DIRECT_GUAVA_PREIMAGE_ROWS')
 prefix=old['name'].rsplit('/',1)[0]+'/guava-';need([name for name in rows if name.startswith(prefix)and name.endswith('.jar')]==[old['name']]and new['name']not in rows,'EXACT_SINGLE_DIRECT_GUAVA_AND_NEW_NAME_ABSENT')
 need(type(properties)is bytes and properties==policy['oldPropertiesUtf8'].encode('utf-8')and len(properties)==prop['sizeBytes']and hashlib.sha256(properties).hexdigest()==prop['sha256'],'EXACT_DIRECT_GUAVA_PROPERTIES_BYTES')
 need(type(patched)is bytes and len(patched)==new['sizeBytes']and hashlib.sha256(patched).hexdigest()==new['sha256'],'EXACT_OFFICIAL_PATCHED_GUAVA_WHOLE_BUFFER')
 old_version=policy['oldVersion'].encode('ascii');new_version=policy['newVersion'].encode('ascii');need(properties.count(old_version)==2,'EXACT_TWO_DIRECT_GUAVA_PROPERTY_VALUES')
 output_properties=properties.replace(old_version,new_version)
 return{'removeName':old['name'],'replacements':{new['name']:{**new,'raw':patched},prop['name']:{**prop,'raw':output_properties,'sha256':hashlib.sha256(output_properties).hexdigest(),'sizeBytes':len(output_properties)}}}
def direct_guava_fingerprint(plan):
 need(type(plan)is dict and set(plan)=={'removeName','replacements'}and type(plan['replacements'])is dict and len(plan['replacements'])==2,'EXACT_DIRECT_GUAVA_PLAN')
 portable={}
 for name,row in plan['replacements'].items():
  need(type(row)is dict and set(row)=={'name','sha256','sizeBytes','unixMode','raw'}and row['name']==name and type(row['raw'])is bytes and len(row['raw'])==row['sizeBytes']and hashlib.sha256(row['raw']).hexdigest()==row['sha256'],'DIRECT_GUAVA_PLAN_BUFFER_CHANGED');portable[name]={k:row[k]for k in('name','sha256','sizeBytes','unixMode')}
 return hashlib.sha256(canonical({'removeName':plan['removeName'],'replacements':portable})).hexdigest()
def direct_guava_override(plan,policy):
 props=plan['replacements'][policy['properties']['name']]
 return{'kind':'caseops-exact-distribution-direct-guava-override-v1','sourceRole':'officialGradleZip','sourceZipSha256':policy['zipSha256'],'changes':[{'action':'REMOVE_EXACT','preimage':dict(policy['oldJar']),'expectedOutput':None,'replacementSourceRole':None},{'action':'ADD_EXACT_PATCHED','preimage':None,'expectedOutput':dict(policy['newJar']),'replacementSourceRole':'patchedGuava'},{'action':'REPLACE_TWO_PROPERTY_VALUES','preimage':dict(policy['properties']),'expectedOutput':summary(props),'replacementSourceRole':'fixed-original-properties-version-values'}],'allOtherMemberPayloadsKeepExact':True}
def validate_direct_guava_override(plan,policy,provided):
 need(type(provided)is dict and canonical(provided)==canonical(direct_guava_override(plan,policy)),'EXACT_HELD_FINITE_DIRECT_GUAVA_OVERRIDE_REQUIRED')
def direct_guava_preflight(io,row,rows,patched,policy,budget,mechanics):
 need(row['ref']['sha256']==policy['zipSha256'],'EXACT_DIRECT_GUAVA_OFFICIAL_ZIP_PIN');fd=row['fd'];io.charge(obs=2);need(row['frame']==direct_frame(os.fstat(fd))==direct_frame(row['path'].lstat()),'DIRECT_GUAVA_HELD_ZIP_IDENTITY')
 size=row['ref']['sizeBytes']
 class Reader:
  def tell(self):return os.lseek(fd,0,os.SEEK_CUR)
  def seek(self,offset,whence=0):
   io.clock();position=os.lseek(fd,offset,whence);need(0<=position<=size,'DIRECT_ZIP_SEEK_BOUND');return position
  def seekable(self):return True
  def read(self,n=-1):
   io.clock();n=size-self.tell()if n<0 else n;need(type(n)is int and 0<=n<=8388608 and n<=io.read_limit-io.reads,'DIRECT_ZIP_READ_PREBOUND');parts=[];total=0
   while total<n:
    io.clock();request=min(65536,n-total,io.read_limit-io.reads);need(request>0,'DIRECT_ZIP_READ_REMAINING');part=os.read(fd,request);io.charge(len(part))
    if not part:break
    parts.append(part);total+=len(part)
   return b''.join(parts)
 source=Reader();source.seek(max(0,size-65557));tail=source.read();at=tail.rfind(b'PK\x05\x06');need(at>=0 and len(tail)-at>=22,'DIRECT_ZIP_EOCD_REQUIRED');fields=struct.unpack_from('<4sHHHHIIH',tail,at);_,disk,start_disk,disk_count,total_count,central_size,central_offset,comment_size=fields;eocd=size-len(tail)+at
 need(disk==start_disk==0 and disk_count==total_count==policy['archiveEntries']and total_count<65535 and central_offset+central_size==eocd and at+22+comment_size==len(tail),'DIRECT_ZIP_COMPLETE_EOCD_EXTENT')
 properties=None
 with zipfile.ZipFile(source)as archive:
  infos=archive.infolist();need(len(infos)==len({x.filename for x in infos})==policy['archiveEntries']and{x.filename for x in infos}==set(rows)and archive.start_dir==central_offset,'DIRECT_ZIP_COMPLETE_UNIQUE_CENTRAL_INVENTORY')
  offsets=set()
  for info in infos:
   budget.member();need(0<=info.header_offset<central_offset and info.header_offset not in offsets,'DIRECT_ZIP_UNIQUE_LOCAL_OFFSETS');offsets.add(info.header_offset)
   if info.filename not in(policy['oldJar']['name'],policy['properties']['name']):continue
   expected=rows[info.filename];need(info.file_size==expected['sizeBytes']and info.CRC==expected['crc32']and info.flag_bits==expected['flags']and info.compress_type==expected['compression']and info.external_attr==expected['externalAttr'],'DIRECT_GUAVA_TARGET_CENTRAL_METADATA')
   budget.member();budget.before_decoded_read(info.file_size+1);h=hashlib.sha256();n=0;parts=[]
   with archive.open(info)as stream:
    while True:
     request=min(65536,info.file_size-n+1);budget.before_decoded_read(request)
     try:part=stream.read(request)
     except BaseException as primary:mechanics.account_failed_decoded_read(budget,request,primary);raise
     need(type(part)is bytes and len(part)<=request,'DIRECT_GUAVA_DECODE_RESULT_BOUND');budget.decoded(len(part))
     if not part:break
     n+=len(part);need(n<=info.file_size,'DIRECT_GUAVA_DECODE_EXTENT');h.update(part)
     if info.filename==policy['properties']['name']:parts.append(part)
   need(n==expected['sizeBytes']and h.hexdigest()==expected['sha256'],'DIRECT_GUAVA_TARGET_HASH_CRC_EOF')
   if info.filename==policy['properties']['name']:properties=b''.join(parts)
 need(properties is not None,'DIRECT_GUAVA_PROPERTIES_REQUIRED');io.charge(obs=2);need(row['frame']==direct_frame(os.fstat(fd))==direct_frame(row['path'].lstat()),'FINAL_DIRECT_GUAVA_HELD_ZIP_IDENTITY');return direct_guava_rows(rows,properties,patched,policy)
class Pipeline:
 def __init__(self,q,io,mechanics,wire,manifest,metadata,consumer):
  self.q=q;self.io=io;self.a=mechanics;self.wire=wire;self.manifest=manifest;self.metadata=metadata;self.consumer=consumer;self.cache={};self.original_manifests={};self.generated={};self.generated_meta={};self.runtime=[];self.output_sets=[{},{}]
  self.budget=mechanics.Budget(io.end,artifact_write_limit=q['artifactWriteLimit']);io.bind_budget(self.budget)
 def load_inventory(self):
  envelope=self.io.read_ref(self.q['inventoryEnvelope'],8388608);qualification=json.loads(self.io.read_ref(self.q['inventoryQualification'],1048576))
  need(qualification['envelope']==self.q['inventoryEnvelope']and qualification['allEightArchiveInputDescriptorsHeldThroughFinalChecks']is True,'EXACT_QUALIFIED_INPUT_INVENTORY')
  value,proof=self.consumer.decode_complete_inventory(envelope,self.q['inputs'],qualification['childSummary'],self.io.end)
  need(proof['complete']is True and proof['memberCount']==71939,'FULL_EIGHT_INVENTORY_REQUIRED')
  self.rows=provider_rows(value,self.io.clock)
  need(set(self.rows)==set(self.q['inputs']),'EXACT_EIGHT_INPUT_ROLES');(self.wire or self.a).remember_min_metadata(self)
 def archive(self,role):
  if self.wire:self.wire.require_live_execution_source(self,role)
  qualified=False
  if role not in self.cache:
   need(role in self.rows and type(self.rows[role])is dict,'SOURCE_INDEX_REOPEN_AFTER_METADATA_RETIREMENT_REFUSED')
   ref=self.q['inputs'][role];raw=self.io.read_ref(ref,192*1024**2);self.cache[role]=self.a.VerifiedArchive(raw,ref['sha256'],self.budget)
   need(set(self.cache[role].entries)==set(self.rows[role]),'EXACT_QUALIFIED_ARCHIVE_MEMBER_SET');qualified=True
  archive=self.cache[role]
  if archive.index_state=='SUSPENDED':
   archive.resume_index();need(set(archive.entries)==set(self.rows[role]),'EXACT_REOPENED_ARCHIVE_MEMBER_SET');qualified=True
  need(archive.index_state=='ACTIVE','ACTIVE_ARCHIVE_INDEX_REQUIRED')
  if role in('kgp','projectCompiler')and getattr(self,'_all_live_preflight',False):self.rows[role]=self.a.active_source_names(self.rows[role],archive,qualified)
  return archive
 def release(self,role):
  a=self.cache.pop(role,None)
  if a is not None:a.close()
 def member(self,role,name,maximum=2*1024**2):
  self.budget.member();row=self.rows[role][name];need(row['sizeBytes']<=maximum,'FINITE_MEMBER_BUFFER_BOUND');parts=list(self.archive(role).pieces(name));raw=b''.join(parts)
  need(len(raw)==row['sizeBytes']and hashlib.sha256(raw).hexdigest()==row['sha256']and zlib.crc32(raw)&0xffffffff==row['crc32'],'EXACT_SUPPLIER_MEMBER_BEFORE_USE');return raw
 def source_for(self,key):
  if key.startswith('generated:'):
   raw=self.generated[key]
   for at in range(0,len(raw),65536):yield raw[at:at+65536]
   return
  role,name=key.split(':',1)
  for part in self.archive(role).pieces(name):yield part
 def generated_entry(self,name,raw,mode,key):
  need(type(raw)is bytes and key.startswith('generated:')and key not in self.generated,'UNIQUE_OWNED_GENERATED_BYTES');self.generated[key]=raw;self.generated_meta[key]={'name':name,'sha256':hashlib.sha256(raw).hexdigest(),'sizeBytes':len(raw),'unixMode':mode}
  return{'entry':{'name':name,'sha256':hashlib.sha256(raw).hexdigest(),'sizeBytes':len(raw),'unixMode':mode},'sourceKey':key}
 def old_source(self,name):
  plain=name.removeprefix(TARGET_PREFIX);roles=[r for r in('oldGuava','oldFailure')if plain in self.rows[r]]
  need(len(roles)==1,'UNIQUE_EXACT_OLD_SOURCE_MEMBERSHIP');return roles[0],plain
 def seal_actual_origins(self,client):
  authority=hashlib.sha256(canonical({r:self.q['inputs'][r]for r in('oldGuava','oldFailure')})).hexdigest()
  for role in ROLES:
   scope=[name for name in self.rows[role]if owned(name)or(role=='kgp'and self.rows[role][name]['kind']=='guava-maven-metadata')]
   expected={'kgp':2023,'projectCompiler':806,'gradleCompilerMin':806}[role];need(len(scope)==expected,'COMPLETE_EXACT_ORIGIN_INVENTORY')
   old_authority=authority
   if role!='kgp':
    ref=self.q['originInputs'][role];spec=self.wire.qualified_spec(role);need(ref['sha256']==spec['projectionSha256']and ref['sizeBytes']==spec['projectionBytes'],'EXACT_QUALIFIED_ORIGIN_INPUT');raw=self.io.read_ref(ref,8*1024**2)
    self.budget.before_decoded_read(len(raw));self.budget.decoded(len(raw))
    for _ in range(expected):self.budget.member()
    ack=client.load_qualified(role,raw);need(ack['chargedBytes']==len(raw)and ack['chargedMembers']==expected,'EXACT_PRECHARGED_CATALOG_ACK');old_authority=ref['sha256'];raw=None
   client.begin(role,expected,self.q['inputs'][role]['sha256'],old_authority)
   for name in sorted(scope,key=lambda n:n.encode('utf-8')):
    if role=='kgp':
     old_role,old_name=self.old_source(name);client.verify_old(role,name,old_name,self.member(role,name),self.member(old_role,old_name))
    else:client.verify_qualified(role,name,self.member(role,name))
   client.seal(role)
   need(role not in self.original_manifests,'UNIQUE_POST_SEAL_MANIFEST_CAPTURE');self.original_manifests[role]=self.member(role,'META-INF/MANIFEST.MF',65536);self.cache[role].suspend_index()
  client.require_three_seals();self.origin_seals={}
  for role in ROLES:
   context=client.contexts[role];proofs=context['proofs'];need(context['sealed']and len(proofs)==context['count']and len({row['name']for row in proofs})==context['count'],'FRESH_COMPLETE_ORIGIN_PROOF_INVENTORY')
   self.origin_seals[role]={'entries':context['count'],'verifiedEntries':len(proofs),'classes':sum(row['name'].endswith('.class')for row in proofs),'exactRawEntries':sum(row['exactRaw']is True for row in proofs),'inputSha256':context['source'],'authoritySha256':context['oldAuthority'],'completeProofInventorySha256':hashlib.sha256(canonical(proofs)).hexdigest(),'sealed':True}
  self.io.mark_three_origin_seals(client);self.release('oldGuava');self.release('oldFailure')
 def project_class(self,client,role,source_role,name):
  fields=self.wire.Fields(client.project_class(role,name,self.member(source_role,name)));input_name=fields.string();output_name=fields.string();changed=fields.boolean();mapped=fields.integer();n=fields.integer();need(n<=2*1024**2,'PROJECTED_CLASS_BOUND');raw=fields.take(n);fields.end()
  need(input_name==name and output_name==TARGET_PREFIX+name and changed is True and mapped>0,'EXACT_PROJECTED_CLASS_NAMESPACE')
  key='generated:'+role+':'+output_name
  return self.generated_entry(output_name,raw,self.rows[source_role][name]['unixMode'],key)
 def finite_metadata(self,role):
  changes=[];mf='META-INF/MANIFEST.MF';old=self.rows[role][mf];need(set(self.original_manifests)==set(ROLES),'ALL_POST_SEAL_MANIFESTS_REQUIRED');original=self.original_manifests[role];need(type(original)is bytes and len(original)==old['sizeBytes']and hashlib.sha256(original).hexdigest()==old['sha256'],'EXACT_RETAINED_ORIGINAL_MANIFEST');raw=self.manifest.add_caseops_identity(role,original);rep=self.generated_entry(mf,raw,old['unixMode'],'generated:'+role+':manifest');changes.append({'name':mf,'oldSha256':old['sha256'],'replacement':rep})
  for source_role,version in(('patchedGuava','33.8.0-jre'),('patchedFailure','1.0.3')):
   label='guava'if source_role=='patchedGuava'else'failureaccess';name='META-INF/caseops/notices/'+label+'-'+version+'-LICENSE';need(name not in self.rows[role],'OWN_NOTICE_COLLISION');raw=self.member(source_role,'META-INF/LICENSE',65536);rep=self.generated_entry(name,raw,stat.S_IFREG|0o644,'generated:'+role+':notice:'+label);changes.append({'name':name,'oldSha256':'ABSENT','replacement':rep})
  if role=='kgp':
   for old_role,new_role,artifact in(('oldGuava','patchedGuava','guava'),('oldFailure','patchedFailure','failureaccess')):
    for suffix in('pom.properties','pom.xml'):
     name='META-INF/maven/com.google.guava/'+artifact+'/'+suffix;row=self.rows[new_role][name];rep={'entry':summary(row),'sourceKey':new_role+':'+name};changes.append({'name':name,'oldSha256':self.rows[role][name]['sha256'],'replacement':rep})
   for rule in self.q['proguardRules']:
    name=rule['name'];need(self.rows[role][name]['sha256']==rule['oldSha256'],'EXACT_PROGUARD_PREIMAGE');new=self.rows['patchedGuava'].get(name);rep=None if new is None else{'entry':summary(new),'sourceKey':'patchedGuava:'+name};changes.append({'name':name,'oldSha256':rule['oldSha256'],'replacement':rep})
  else:need(not any(name.startswith('META-INF/proguard/')or row['kind']=='guava-maven-metadata'for name,row in self.rows[role].items()),'COMPILER_METADATA_ABSENCE_REQUIRED')
  return changes
 def preflight_sources(self,plan,distribution_root=None):
  need(plan and len({r['name']for r in plan})==len(plan),'COMPLETE_UNIQUE_OUTPUT_PLAN');need(plan==sorted(plan,key=lambda r:r['name'].encode('utf-8')),'SORTED_FINITE_OUTPUT_PLAN')
  for row in plan:
   self.budget.clock();self.a.entry_name(row['name']);key=row['sourceKey']
   if key.startswith('generated:'):
    need(key in self.generated and self.generated_meta[key]=={k:row[k]for k in('name','sha256','sizeBytes','unixMode')},'EXACT_GENERATED_PLAN_SOURCE')
   else:
    role,name=key.split(':',1);need(role in self.rows and name in self.rows[role],'EXACT_INPUT_PLAN_SOURCE');expected=summary(self.rows[role][name])
    if distribution_root is not None:
     need(role=='officialGradleZip'and name.startswith('gradle-9.9.2/'),'EXACT_DISTRIBUTION_KEEP_SOURCE');expected['name']=distribution_root+name[len('gradle-9.9.2'):]
    need(expected=={k:row[k]for k in('name','sha256','sizeBytes','unixMode')},'EXACT_APPROVED_PAYLOAD_AND_MODE')
 def normalized_verify(self,raw,plan):
  import io
  need(type(raw)is bytes and 0<len(raw)<=192*1024**2,'OUTPUT_IMMUTABLE_BUFFER_BOUND')
  with zipfile.ZipFile(io.BytesIO(raw))as z:self.normalized_archive_verify(z,plan)
 def normalized_archive_verify(self,archive,plan):
  infos=archive.infolist();need(len(infos)==len(plan)and archive.comment==b'','EXACT_COMPLETE_OUTPUT_ENTRY_COUNT')
  for info,row in zip(infos,plan,strict=True):
   self.budget.member();name=row['name'];self.a.entry_name(name);need(info.filename==name,'EXACT_SORTED_UNIQUE_OUTPUT_NAMES')
   expected_external=(row['unixMode']<<16)|(0x10 if name.endswith('/')else 0)
   need(info.date_time==(1980,1,1,0,0,0)and info.create_system==3 and info.compress_type==8 and info.flag_bits==0 and info.extra==info.comment==b''and info.internal_attr==0 and info.external_attr==expected_external,'EXACT_NORMALIZED_OUTPUT_METADATA')
   need(info.file_size==row['sizeBytes']<=192*1024**2 and stat.S_IFMT(row['unixMode'])in(0,stat.S_IFREG,stat.S_IFDIR)and(not name.endswith('/')or row['sizeBytes']==0),'EXACT_OUTPUT_EXTENT_MODE')
   self.budget.before_decoded_read(info.file_size+1);h=hashlib.sha256();crc=0;size=0
   with archive.open(info)as stream:
    while True:
     request=min(65536,info.file_size-size+1);self.budget.before_decoded_read(request)
     try:part=stream.read(request)
     except BaseException as primary:
      self.a.account_failed_decoded_read(self.budget,request,primary);raise
     need(type(part)is bytes and len(part)<=request,'OUTPUT_READ_REQUEST_BOUND');self.budget.decoded(len(part))
     if not part:break
     size+=len(part);need(size<=row['sizeBytes'],'OUTPUT_DECODED_EXTENT');h.update(part);crc=zlib.crc32(part,crc)
   need(size==row['sizeBytes']and h.hexdigest()==row['sha256']and crc&0xffffffff==info.CRC,'EXACT_OUTPUT_PAYLOAD_HASH_CRC_MODE')
 def prepare_role_plan(self,client,role):
  self.generated={};self.generated_meta={};patched=[]
  for source_role in('patchedGuava','patchedFailure'):
   for name in sorted(self.rows[source_role]):
    if source_owned(name):patched.append(self.project_class(client,role,source_role,name))
  need(len(patched)==1974,'FULL_FINITE_PATCHED_DEPENDENCY_SET')
  additions=sorted({p['entry']['name']for p in patched}-set(self.rows[role]),key=lambda n:n.encode('utf-8'))if role=='gradleCompilerMin'else[]
  need(role!='gradleCompilerMin'or self.q['minClassPolicy']=='full-official-patched-1974-finite-class-set','EXPLICIT_FULL_PATCHED_MIN_POLICY_REQUIRED')
  actions=client.plan(role,[summary(r)for r in self.rows[role].values()],patched,self.finite_metadata(role),additions);plan=[]
  for action in actions:
   if action['expectedOutput']is not None:
    key=action['sourceKey'];key=role+':'+action['name']if key=='base:'+action['name']else key;plan.append({**action['expectedOutput'],'sourceKey':key})
  self.preflight_sources(plan)
  return{'role':role,'plan':plan,'generated':dict(self.generated),'generated_meta':dict(self.generated_meta)}
 def prepare_direct_gradle_guava(self):
  policy=DIRECT_GUAVA_POLICY;ref=self.q['inputs']['officialGradleZip'];need(ref['sha256']==policy['zipSha256'],'EXACT_DIRECT_GUAVA_OFFICIAL_ZIP_PIN')
  patched=self.archive('patchedGuava').buffer;row=self.io.admit_ref(ref,192*1024**2)
  self.direct_guava=direct_guava_preflight(self.io,row,self.rows['officialGradleZip'],patched,policy,self.budget,self.a)
  validate_direct_guava_override(self.direct_guava,policy,self.q.get('directDistributionOverride'));self.direct_guava_seal=direct_guava_fingerprint(self.direct_guava);self.direct_guava_buffers={key:value['raw']for key,value in self.direct_guava['replacements'].items()}
 def validate_direct_gradle_guava(self):
  need(hasattr(self,'direct_guava')and direct_guava_fingerprint(self.direct_guava)==self.direct_guava_seal and set(self.direct_guava_buffers)==set(self.direct_guava['replacements'])and all(row['raw']is self.direct_guava_buffers[name]for name,row in self.direct_guava['replacements'].items()),'EXACT_PREPARED_DIRECT_GUAVA_BUFFERS_REQUIRED')
  validate_direct_guava_override(self.direct_guava,DIRECT_GUAVA_POLICY,self.q.get('directDistributionOverride'))
 def prepare_all(self,client):
  self.load_inventory();self.seal_actual_origins(client);self.prepare_direct_gradle_guava();prepared={}
  for role in ROLES:prepared[role]=self.prepare_role_plan(client,role)
  plans={role:prepared[role]['plan']for role in ROLES}
  client.close();self.io.finish_java();self.io.mark_three_plans_closed(plans);self.io.mark_clean_java_exit()
  self.prepared_plan_hashes={role:self.budget.canonical_sha256(plans[role])for role in ROLES}
  self.prepared_meta_hashes={role:self.budget.canonical_sha256(prepared[role]['generated_meta'])for role in ROLES}
  self.prepared_buffers={role:dict(prepared[role]['generated'])for role in ROLES};self.generated={};self.generated_meta={}
  return prepared
 def assemble_all(self,prepared):
  self._all_live_preflight=False
  need(type(prepared)is dict and tuple(prepared)==ROLES and set(getattr(self,'prepared_plan_hashes',{}))==set(ROLES),'EXACT_PREPARED_THREE_ROLE_PLANS')
  for role in ROLES:
   current=prepared[role];need(type(current)is dict and set(current)=={'role','plan','generated','generated_meta'}and current['role']==role,'EXACT_PREPARED_ROLE_SCHEMA')
   need(self.budget.canonical_sha256(current['plan'])==self.prepared_plan_hashes[role]and self.budget.canonical_sha256(current['generated_meta'])==self.prepared_meta_hashes[role],'PREPARED_PLAN_OR_METADATA_CHANGED')
   need(type(current['generated'])is dict and set(current['generated'])==set(self.prepared_buffers[role])and all(type(raw)is bytes and raw is self.prepared_buffers[role][key]for key,raw in current['generated'].items()),'PREPARED_VERIFIED_BUFFER_CHANGED')
  self.validate_direct_gradle_guava();self._all_live_preflight=True;(self.wire or self.a).finalize_compaction(self,prepared)
  for role in ROLES:self.write_prepared_role(role,prepared[role])
 def write_prepared_role(self,role,prepared):
  plan=prepared['plan'];self.generated=prepared['generated'];self.generated_meta=prepared['generated_meta'];seals=[]
  for generation in(0,1):
   output=self.io.output_file(generation,role+'.jar');self.a.write_archive(output,plan,self.source_for,self.budget,collect_proofs=False);self.a.retire_min_source(self,role,generation,plan);raw,record=self.io.seal_prepared(output,160*1024**2,plan,self)
   if raw is not None:self.normalized_verify(raw,plan)
   self.output_sets[generation][role]=record
   if role=='gradleCompilerMin':self.output_sets[generation]['minBytes']=raw
   seals.append(record['sha256']);raw=None
  need(seals[0]==seals[1],'TWO_ROLE_ARCHIVES_NOT_IDENTICAL')
  if role=='gradleCompilerMin':
   a,b=self.output_sets;need(a['minBytes']==b['minBytes'],'EXACT_MIN_PAIR_BYTES');b['minBytes']=a['minBytes']
  self.release(role);self.generated={};self.generated_meta={};self.prepared_buffers[role].clear();prepared['generated'].clear()
  if role in('kgp','projectCompiler'):
   prepared['plan']=[];prepared['generated_meta'].clear();del self.rows[role]
 def distribution(self):
  self.validate_direct_gradle_guava();self.archive('officialGradleZip')
  old_root='gradle-9.9.2';new_root='caseops-gradle-9.9.2-guava33.8.0-r1';target=old_root+'/lib/kotlin-compiler-embeddable-2.4.21-min.jar'
  need(self.rows['officialGradleZip'][target]['sha256']==self.q['inputs']['gradleCompilerMin']['sha256'],'EXACT_OFFICIAL_DISTRIBUTION_TARGET')
  records=[];pending=[]
  for generation in(0,1):
   self.generated={};min_bytes=self.output_sets[generation]['minBytes'];replacement=self.generated_entry(new_root+'/lib/kotlin-compiler-embeddable-2.4.21-min.jar',min_bytes,self.rows['officialGradleZip'][target]['unixMode'],'generated:distribution:min');plan=[]
   for name,row in self.rows['officialGradleZip'].items():
    need(name==old_root+'/'or name.startswith(old_root+'/'),'EXACT_DISTRIBUTION_SINGLE_ROOT');new_name=new_root+name[len(old_root):]
    if name==self.direct_guava['removeName']:continue
    if name==target:plan.append({**replacement['entry'],'sourceKey':replacement['sourceKey']})
    elif name in self.direct_guava['replacements']:
     direct=self.direct_guava['replacements'][name];rep=self.generated_entry(new_name,direct['raw'],direct['unixMode'],'generated:distribution:direct:'+name);plan.append({**rep['entry'],'sourceKey':rep['sourceKey']})
    else:plan.append({**summary(row),'name':new_name,'sourceKey':'officialGradleZip:'+name})
   for name,direct in self.direct_guava['replacements'].items():
    if name not in self.rows['officialGradleZip']:
     new_name=new_root+name[len(old_root):];rep=self.generated_entry(new_name,direct['raw'],direct['unixMode'],'generated:distribution:direct:'+name);plan.append({**rep['entry'],'sourceKey':rep['sourceKey']})
   direct_identity={'removedOriginalJar':self.direct_guava['removeName'],'addedOwnJar':new_root+DIRECT_GUAVA_POLICY['newJar']['name'][len(old_root):],'wholeOfficialPatchedJarSha256':DIRECT_GUAVA_POLICY['newJar']['sha256'],'propertiesSha256':self.direct_guava['replacements'][DIRECT_GUAVA_POLICY['properties']['name']]['sha256'],'changedMembers':3,'originalVersion':DIRECT_GUAVA_POLICY['oldVersion'],'newVersion':DIRECT_GUAVA_POLICY['newVersion']};provenance=canonical({'kind':'caseops-maintained-sdk-r1','guava':'33.8.0-jre','failureaccess':'1.0.3','minDependencyPolicy':self.q['minClassPolicy'],'directGradleGuava':direct_identity,'directDistributionOverride':self.q['directDistributionOverride'],'officialGradleSource':portable_inputs(self.q['inputs'])['officialGradleZip'],'originInputs':portable_inputs(self.q['originInputs']),'originSuppliers':self.q['originSuppliers'],'compilerMin':portable_record(self.output_sets[generation]['gradleCompilerMin']),'notAnUpstreamDistribution':True});notice=b'CaseOps-maintained Gradle SDK r1.\nDirect Gradle Guava and shaded compiler dependencies use official Guava33.8.0-jre and failureaccess1.0.3. Official Apache2.0 notices follow.\n'+self.member('patchedGuava','META-INF/LICENSE',65536)+b'\nFailureaccess1.0.3\n'+self.member('patchedFailure','META-INF/LICENSE',65536)
   for name,body in((new_root+'/CASEOPS-MAINTAINED-SDK.json',provenance),(new_root+'/CASEOPS-NOTICES.txt',notice)):
    rep=self.generated_entry(name,body,stat.S_IFREG|0o644,'generated:distribution:'+name);plan.append({**rep['entry'],'sourceKey':rep['sourceKey']})
   plan.sort(key=lambda r:r['name'].encode('utf-8'));self.preflight_sources(plan,new_root);output=self.io.output_file(generation,new_root+'.zip');self.a.write_archive(output,plan,self.source_for,self.budget,collect_proofs=False);pending.append((generation,output,plan));self.generated={}
  self.release('officialGradleZip');del min_bytes
  for generation in(0,1):del self.output_sets[generation]['minBytes']
  for generation,output,plan in pending:
   record=self.io.seal_zip(output,192*1024**2,plan,self.normalized_archive_verify);self.output_sets[generation]['distribution']=record;records.append(record['sha256'])
  need(records[0]==records[1],'TWO_DERIVED_DISTRIBUTIONS_NOT_IDENTICAL')
 def publication(self):
  pom_inputs=self.q['metadataInputs'];descriptor={k:self.io.read_ref(v,262144)for k,v in pom_inputs.items()}
  derivation=hashlib.sha256(canonical({'sources':self.q['portableSourceClosureSha256'],'inputs':portable_inputs(self.q['inputs']),'originInputs':portable_inputs(self.q['originInputs']),'originSuppliers':self.q['originSuppliers'],'policy':self.q['portablePolicySha256']})).hexdigest()
  for generation in(0,1):
   for role,metadata_role in(('kgp','kgp'),('projectCompiler','compiler')):
    artifact=self.metadata.ARTIFACTS[metadata_role];version=self.metadata.VERSION;root='maven/com/caseops/compat/kotlin/'+artifact+'/'+version;jar_record=self.output_sets[generation][role];record={k:jar_record[k]for k in('size','sha512','sha256','sha1','md5')};record['name']=record['url']=artifact+'-'+version+'.jar';self.metadata._record(metadata_role,record)
    self.io.publish_existing(generation,role+'.jar',root+'/'+record['name'],jar_record);pom=self.metadata.project_pom(metadata_role,descriptor[metadata_role+'_pom'],derivation);self.io.write_metadata(generation,root+'/'+artifact+'-'+version+'.pom',pom)
    if role=='kgp':self.io.write_metadata(generation,root+'/'+artifact+'-'+version+'.module',self.metadata.project_kgp_module(descriptor['kgp_module'],record))
   self.io.write_metadata(generation,'SDK-SOURCE-PROVENANCE.json',canonical({'kind':'caseops-sdk-r1','derivationSha256':derivation,'inputs':portable_inputs(self.q['inputs']),'originInputs':portable_inputs(self.q['originInputs']),'originSuppliers':self.q['originSuppliers'],'policy':self.q['portablePolicySha256'],'directDistributionOverride':self.q['directDistributionOverride'],'fullFinitePatchedMinDependencySet':1974,'upstreamRuntimeVersionsRetainedButOwnPublisherIdentity':True}))
 def run(self,client):
  result=None
  with self.a.provider_release_scope(self):
   prepared=self.prepare_all(client);self.assemble_all(prepared);self.distribution()
   for role in list(self.cache):self.release(role)
   self.publication();self.io.reconcile_two_sets(self.output_sets)
   result={'kind':'caseops-sdk-two-full-assembly-sets-v1','passed':True,'allThreeOriginsPassed':True,'freshOriginSeals':self.origin_seals,'qualifiedCatalogReservations':dict(client.qualified_catalogs),'allThreePlansClosed':self.io.plans_closed,'cleanJavaExit':self.io.clean_java_exit,'finitePlanSha256':dict(self.io.plan_seals),'wireBytesCharged':client.used,'directGradleGuava':{'oldJarRemoved':self.direct_guava['removeName'],'newJar':DIRECT_GUAVA_POLICY['newJar'],'propertiesSha256':self.direct_guava['replacements'][DIRECT_GUAVA_POLICY['properties']['name']]['sha256'],'changedMembers':3,'wholeOfficialZipVerifiedBeforeDistribution':self.io.inputs[self.q['inputs']['officialGradleZip']['path']]['verified']is True},'completeOutputNamespace':self.io.output_namespace_proof,'outputs':[{k:v for k,v in value.items()if k!='minBytes'}for value in self.output_sets],'artifactBytesCharged':self.budget.artifact_written_bytes,'decodedBytesCharged':self.budget.decoded_bytes,'memberObservations':self.budget.member_observations,'canonicalConsumptionVerified':False,'freshSecurityAuditVerified':False,'nativeAcceptance':False}
  need(result is not None,'RELEASE_SCOPE_SUPPRESSION_REFUSED');return result
