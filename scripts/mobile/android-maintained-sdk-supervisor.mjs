// Task-owned Python 3.13.18 startup role. No filesystem I/O until verifyStartup.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
const BINDING = {
  "runtimePrefix": "/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/host-python31318-source-only-20261130-01/installed-01/python",
  "python": {
    "path": "/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/host-python31318-source-only-20261130-01/installed-01/python/bin/python3.13",
    "sha256": "03b0fbf79cf2902541a10fadbc9afbda5244a0b8c8e3a0659aad633123282f01",
    "sizeBytes": 18124552
  },
  "runtimeInputs": {
    "rootRoleAcceptance": {
      "path": "/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/release-review-20261129-01/root-cache-free-python31318-qualification-role-acceptance-01.json",
      "sha256": "2a87793efd09d44ce7db8773854e708d606beb98e028b6085cbb9a8ff3701903",
      "sizeBytes": 5898
    },
    "metadataSnapshot": {
      "path": "/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/release-review-20261129-01/qualified-cache-free-python-prefix-metadata-01.json",
      "sha256": "dff1ecb7b4ada6edbc33198f175d6970c52a23fc54f63092885c139310c0c0cd",
      "sizeBytes": 403683
    },
    "runtimeFileHashes": {
      "path": "/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/release-review-20261129-01/qualified-cache-free-python-prefix-file-hashes-01.json",
      "sha256": "9edf390091a25019029ab241d674a4946326fedd0e5dffced45ede6f26cc4e6a",
      "sizeBytes": 269024
    },
    "identity": {
      "path": "/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/host-python31318-source-only-20261130-01/qualification-owner-07/actual-native-identities.json",
      "sha256": "88fd5a4c30169c8538511a5f90c4bb5042e3c20bdc34c5e4497876c3e101b393",
      "sizeBytes": 96293
    },
    "nativeStaticClosure": {
      "path": "/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/host-python31318-source-only-20261130-01/qualification-owner-07/native-loader-closure.json",
      "sha256": "4c986da9da00ff1836da2f992c0b80aa1d0f527d658b35c0550e3bbdbe62a1b6",
      "sizeBytes": 46447
    }
  }
};
const FIELDS = ['dev','ino','mode','uid','gid','nlink','size','mtimeNs','ctimeNs'];
const frame = value => FIELDS.map(key => String(value[key]));
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const ROOT = "/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V";
const S_STATE = { leaseRoot:path.join(ROOT,'android-sdk-supervisor-'+randomUUID()), used:false, lastReport:null, label:'S' };
const B_STATE = { leaseRoot:path.join(ROOT,'android-platform-probe-'+randomUUID()), used:false, lastReport:null, label:'B' };
const PROFILES = new WeakMap();
const LIMIT = Object.freeze({ readBytes:134217728, observations:50000, entries:10000, descriptors:641, rssBytes:536870912 });

function ends(value, now = process.hrtime.bigint()) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === 'hardEndNs,workEndNs', 'SDK_STARTUP_EXACT_END_FIELDS');
  const { workEndNs, hardEndNs } = value;
  assert.ok(typeof workEndNs === 'bigint' && typeof hardEndNs === 'bigint'
    && workEndNs > now && workEndNs - now <= 1800n * 1000000000n
    && hardEndNs - workEndNs === 30n * 1000000000n, 'SDK_STARTUP_ORIGINAL_ENDS');
  return { workEndNs, hardEndNs, dataEndNs: now + 20n * 1000000000n < workEndNs ? now + 20n * 1000000000n : workEndNs };
}
function charge(c, bytes=0, observations=0, entries=0) {
  assert.ok(process.hrtime.bigint() < c.endNs, 'SDK_STARTUP_ORIGINAL_DEADLINE');
  assert.ok(process.memoryUsage().rss <= LIMIT.rssBytes, 'SDK_STARTUP_RSS512');
  assert.ok(Number.isSafeInteger(bytes) && bytes>=0 && bytes<=LIMIT.readBytes-c.readBytes
    && Number.isSafeInteger(observations) && observations>=0 && observations<=LIMIT.observations-c.observations
    && Number.isSafeInteger(entries) && entries>=0 && entries<=LIMIT.entries-c.entries, 'SDK_STARTUP_ORIGINAL_DATA_LIMITS');
  c.readBytes+=bytes; c.observations+=observations; c.entries+=entries;
}
function stat(c, file) { charge(c,0,1); return fs.lstatSync(file,{bigint:true}); }
function parents(c,file) {
  assert.ok(typeof file==='string' && path.isAbsolute(file) && path.resolve(file)===file && !/[\0\r\n]/.test(file), 'SDK_STARTUP_CANONICAL_PATH');
  for(let p=path.dirname(file);;p=path.dirname(p)) {
    const s=stat(c,p), f=frame(s).slice(0,5);
    assert.ok(s.isDirectory()&&!s.isSymbolicLink(), 'SDK_STARTUP_PARENT_NO_SYMLINK');
    if(c.parents.has(p)) assert.ok(same(c.parents.get(p),f),'SDK_STARTUP_PARENT_IDENTITY'); else c.parents.set(p,f);
    if(p===path.dirname(p))break;
  }
}
function refShape(ref, maximum, empty=false) {
  assert.ok(ref && typeof ref==='object' && Object.keys(ref).sort().join(',')==='path,sha256,sizeBytes'
    && typeof ref.path==='string' && /^[a-f0-9]{64}$/.test(ref.sha256)
    && Number.isSafeInteger(ref.sizeBytes) && ref.sizeBytes>=(empty?0:1) && ref.sizeBytes<=maximum, 'SDK_STARTUP_REFERENCE');
}
function read(c,ref,{maximum=1048576,retain=true,empty=false,expected=null}={}) {
  refShape(ref,maximum,empty); parents(c,ref.path);
  assert.ok(ref.sizeBytes<=LIMIT.readBytes-c.readBytes,'SDK_STARTUP_READ_PREBOUND');
  charge(c,0,2); const fd=fs.openSync(ref.path,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  const row={fd,path:ref.path,frame:null}; c.held.push(row);
  assert.ok(c.held.length<=LIMIT.descriptors,'SDK_STARTUP_FD641');
  charge(c,0,2); const s=fs.fstatSync(fd,{bigint:true}), f=frame(s);
  assert.ok(s.isFile() && s.uid===BigInt(process.getuid()) && s.nlink===1n && s.size===BigInt(ref.sizeBytes)
    && same(f,frame(stat(c,ref.path))) && (!expected||same(f,expected)), 'SDK_STARTUP_HELD_FILE9');
  row.frame=f; const hash=createHash('sha256'), buffer=Buffer.alloc(65536), parts=[];
  try {
    let offset=0;
    while(offset<ref.sizeBytes) {
      const width=Math.min(buffer.length,ref.sizeBytes-offset);charge(c,width);
      const count=fs.readSync(fd,buffer,0,width,offset);assert.ok(count>0,'SDK_STARTUP_EOF');
      hash.update(buffer.subarray(0,count));if(retain)parts.push(Buffer.from(buffer.subarray(0,count)));offset+=count;
    }
    charge(c,0,2);
    assert.ok(hash.digest('hex')===ref.sha256 && same(f,frame(fs.fstatSync(fd,{bigint:true})))
      && same(f,frame(stat(c,ref.path))),'SDK_STARTUP_SAME_FD_HASH_FINAL');
    return { bytes:retain?Buffer.concat(parts):null,row };
  } finally { buffer.fill(0); for(const part of parts)part.fill(0); }
}
function expectedPaths(metadata,prefix) {
  assert.ok(metadata.root===prefix && metadata.completeEntries===1846,'SDK_STARTUP_PREFIX1846');
  const expected=new Map();
  for(const [kind,table]of [['file',metadata.files],['directory',metadata.directories],['link',metadata.links]]) {
    for(const[name,v]of Object.entries(table)) {
      assert.ok((name==='.'||name.split('/').every(part=>part&&part!=='.'&&part!=='..'))&&!name.startsWith('/')&&!expected.has(name),'SDK_STARTUP_UNIQUE_RUNTIME_NAME');
      const f=kind==='link'?v.frame:v;
      assert.ok(Array.isArray(f)&&f.length===9&&f.every(value=>typeof value==='string'&&/^-?\d+$/.test(value)),'SDK_STARTUP_DECIMAL_FRAME9');
      expected.set(name,{kind,frame:f,target:kind==='link'?v.target:undefined});
    }
  }
  assert.ok(expected.size===1846&&expected.get('.')?.kind==='directory','SDK_STARTUP_ROOT_PRESENT');return expected;
}
function census(c) {
  const seen=new Set(),pending=['.'];
  while(pending.length) {
    const rel=pending.pop();charge(c,0,0,1);
    assert.ok(!seen.has(rel)&&c.expected.has(rel),'SDK_STARTUP_RUNTIME_MEMBERSHIP');seen.add(rel);
    const p=rel==='.'?BINDING.runtimePrefix:path.join(BINDING.runtimePrefix,rel),row=c.expected.get(rel),s=stat(c,p);
    assert.ok(same(frame(s),row.frame),'SDK_STARTUP_RUNTIME_FRAME9');
    if(row.kind==='directory') {
      assert.ok(s.isDirectory()&&!s.isSymbolicLink(),'SDK_STARTUP_RUNTIME_DIRECTORY');charge(c,0,1);
      const d=fs.opendirSync(p); let primary,hasPrimary=false;
      try { for(;;){charge(c,0,1);const item=d.readSync();if(!item)break;const next=rel==='.'?item.name:rel+'/'+item.name;assert.ok(c.expected.has(next),'SDK_STARTUP_NO_EXTRA_RUNTIME_MEMBER');pending.push(next);} }
      catch(error){primary=error;hasPrimary=true;throw error;}
      finally { try{d.closeSync();}catch(error){c.report.separate.push({phase:'runtime-directory-close',type:error?.constructor?.name??'Error'});if(!hasPrimary)throw error;} }
    } else if(row.kind==='link') {charge(c,0,1);assert.ok(s.isSymbolicLink()&&fs.readlinkSync(p)===row.target,'SDK_STARTUP_RUNTIME_LINK');}
    else assert.ok(s.isFile(),'SDK_STARTUP_RUNTIME_FILE');
  }
  assert.equal(seen.size,1846);return {complete:true,entries:seen.size};
}
function globalFrames(c) {
  for(const[rel,row]of c.expected) {charge(c,0,0,1);assert.ok(same(frame(stat(c,rel==='.'?BINDING.runtimePrefix:path.join(BINDING.runtimePrefix,rel))),row.frame),'SDK_STARTUP_GLOBAL_RUNTIME9');}
}
function runtimeNames(hashes) {
  const names=Object.keys(hashes).filter(n=>n.startsWith('lib/python3.13/')&&n.endsWith('.py')&&!n.includes('/site-packages/')&&!n.includes('/__pycache__/')).concat(['bin/python3.13','lib/libpython3.13.dylib']).sort();
  assert.equal(names.length,635,'SDK_STARTUP635FILES');return names;
}
function authority(input) {
  const a=input.rootRoleAcceptance;
  assert.ok(a.passed===true&&a.generalRuntimeClearance===false
    && ['metadataSnapshot','runtimeFileHashes','identity','nativeStaticClosure'].every(key=>same(a[key],BINDING.runtimeInputs[key])),'SDK_STARTUP_EXACT_ROOT_ACCEPTANCE');
}
function cacheEmpty(c) {
  charge(c,0,1);const d=fs.opendirSync(c.cache);let hasPrimary=false;
  try {charge(c,0,1);assert.equal(d.readSync(),null,'SDK_STARTUP_CACHE_EMPTY');}
  catch(error){hasPrimary=true;throw error;}
  finally{try{d.closeSync();}catch(error){c.report.separate.push({phase:'cache-close',type:error?.constructor?.name??'Error'});if(!hasPrimary)throw error;}}
}
function localFrames(c) {
  for(const[p,before]of c.local) {const s=stat(c,p);assert.ok(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===BigInt(process.getuid())&&same(frame(s),before),'SDK_STARTUP_LOCAL_NAMESPACE9');}
}
function heldFrames(c) {
  for(const row of c.held) {charge(c,0,2);assert.ok(row.frame&&same(row.frame,frame(fs.fstatSync(row.fd,{bigint:true})))&&same(row.frame,frame(stat(c,row.path))),'SDK_STARTUP_FINAL_HELD9');}
}
function closeAll(c) {
  assert.ok(!c.closeAttempted,'SDK_STARTUP_NO_CLOSE_RETRY');c.closeAttempted=true;let closed=0;
  for(const row of c.held) {try{fs.closeSync(row.fd);closed++;}catch(error){c.report.separate.push({phase:'held-close',type:error?.constructor?.name??'Error'});}}
  c.report.closeAttempts=c.held.length;c.report.closedDescriptors=closed;c.closed=closed===c.held.length;c.report.closed=c.closed;
}
function reconcile(c) {
  assert.ok(!c.closed&&!c.reconciled,'SDK_STARTUP_ONE_FINAL_RECONCILIATION');
  c.endNs=c.hardEndNs;
  let primary,hasPrimary=false;
  const attempt=(phase,body)=>{try{body();}catch(error){c.report.separate.push({phase,type:error?.constructor?.name??'Error'});if(!hasPrimary){primary=error;hasPrimary=true;}}};
  // Walks happen before final namespace/FD observations. No walks follow globalFrames.
  attempt('cache-walk',()=>cacheEmpty(c));
  attempt('prefix-final-census',()=>{c.report.after=census(c);});
  attempt('parent-final',()=>{for(const[p,before]of c.parents){const s=stat(c,p);assert.ok(s.isDirectory()&&!s.isSymbolicLink()&&same(frame(s).slice(0,5),before),'SDK_STARTUP_FINAL_PARENT5');}});
  attempt('held-final',()=>heldFrames(c));
  attempt('prefix-global-final',()=>{globalFrames(c);c.report.globalEveryRuntimePath=true;});
  attempt('cache-lease-final',()=>localFrames(c));
  c.reconciled=true;c.report.reconciled=!hasPrimary;
  Object.assign(c.report,{readBytes:c.readBytes,observations:c.observations,entries:c.entries});
  if(hasPrimary)throw primary;
  return c.report;
}
function verifyStartup(value) {
  const profile=PROFILES.get(this);assert.ok(profile&&(this===ANDROID_SDK_SUPERVISOR_ROLE||this===ANDROID_PLATFORM_PROBE_PYTHON_ROLE),'SDK_STARTUP_EXACT_RECEIVER');
  assert.equal(profile.used,false,'SDK_STARTUP_ONE_USE_ROLE');profile.used=true;
  const LEASE_ROOT=profile.leaseRoot,CACHE=path.join(LEASE_ROOT,'cache');
  const deadlines=ends(value),c={...deadlines,cache:CACHE,endNs:deadlines.dataEndNs,readBytes:0,observations:0,entries:0,held:[],parents:new Map(),local:new Map(),expected:null,closed:false,reconciled:false,
    report:{kind:'CASEOPS_PYTHON31318_SUPERVISOR_STARTUP_LEASE_V1',before:null,after:null,globalEveryRuntimePath:false,reconciled:false,closedDescriptors:0,separate:[],limits:LIMIT,workEndNs:String(deadlines.workEndNs),hardEndNs:String(deadlines.hardEndNs),dataEndNs:String(deadlines.dataEndNs)}};
  profile.lastReport=c.report;c.report.profile=profile.label;
  try {
    parents(c,LEASE_ROOT);const base=stat(c,ROOT);assert.ok(base.isDirectory()&&!base.isSymbolicLink()&&base.uid===BigInt(process.getuid())&&(base.mode&0o022n)===0n,'SDK_STARTUP_OWNED_PARENT_NAMESPACE');
    charge(c,0,1);fs.mkdirSync(LEASE_ROOT,{mode:0o700});
    charge(c,0,1);fs.mkdirSync(CACHE,{mode:0o500});
    for(const p of[LEASE_ROOT,CACHE]){const s=stat(c,p);assert.ok(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===BigInt(process.getuid())&&s.nlink>=1n&&(s.mode&0o777n)===(p===CACHE?0o500n:0o700n),'SDK_STARTUP_EXCLUSIVE_NAMESPACE');c.local.set(p,frame(s));}
    const input={};for(const[key,ref]of Object.entries(BINDING.runtimeInputs))input[key]=JSON.parse(read(c,ref).bytes);authority(input);
    c.expected=expectedPaths(input.metadataSnapshot,BINDING.runtimePrefix);c.report.before=census(c);
    const files=[];for(const name of runtimeNames(input.runtimeFileHashes)) {const ref={path:BINDING.runtimePrefix+'/'+name,...input.runtimeFileHashes[name]};const v=read(c,ref,{maximum:33554432,retain:false,empty:ref.sizeBytes===0,expected:input.metadataSnapshot.files[name]});files.push({...ref,frame:v.row.frame});}
    assert.equal(files.reduce((sum,row)=>sum+row.sizeBytes,0),47689478,'SDK_STARTUP_EXACT_RUNTIME_BYTES');
    assert.ok(files.some(ref=>same({path:ref.path,sha256:ref.sha256,sizeBytes:ref.sizeBytes},BINDING.python)),'SDK_STARTUP_EXACT_PYTHON');
    const receipt={kind:'OFFLINE_STDLIB_PARENT_RUNTIME_DATA_ADMISSION',passed:true,runtimePrefix:BINDING.runtimePrefix,rootRoleAcceptance:BINDING.runtimeInputs.rootRoleAcceptance,heldThroughConstructorAndFinal:true,parentFinalQualificationRequired:true,wholePrefixBeforeReconciled:true,wholePrefixFinalReconciliationRequired:true,completePrefixEntries:1846,runtimeFiles:files};
    const raw=Buffer.from(JSON.stringify(receipt)+'\n');assert.ok(raw.length<=1048576,'SDK_STARTUP_RECEIPT_BOUND');parents(c,path.join(LEASE_ROOT,'parent-data-admission.json'));charge(c,raw.length,2);
    const file=path.join(LEASE_ROOT,'parent-data-admission.json'),fd=fs.openSync(file,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_RDWR|fs.constants.O_NOFOLLOW,0o400);const row={fd,path:file,frame:null};c.held.push(row);
    fs.writeFileSync(fd,raw);charge(c,0,2);const before=frame(fs.fstatSync(fd,{bigint:true}));charge(c,raw.length);const got=Buffer.alloc(raw.length);let offset=0;while(offset<got.length){const n=fs.readSync(fd,got,offset,got.length-offset,offset);assert.ok(n>0,'SDK_STARTUP_RECEIPT_EOF');offset+=n;}
    charge(c,0,2);assert.ok(got.equals(raw)&&same(before,frame(fs.fstatSync(fd,{bigint:true})))&&same(before,frame(stat(c,file))),'SDK_STARTUP_RECEIPT_SAME_FD9');row.frame=before;got.fill(0);
    assert.equal(c.held.length,641,'SDK_STARTUP_EXACT641');
    // Receipt creation changes its owned parent; capture final admitted parent frame now.
    c.local.set(LEASE_ROOT,frame(stat(c,LEASE_ROOT)));cacheEmpty(c);localFrames(c);heldFrames(c);globalFrames(c);
    c.report.heldDescriptors=c.held.length;c.report.parentDataReceipt={path:file,sha256:digest(raw),sizeBytes:raw.length};
    c.report.readBytes=c.readBytes;c.report.observations=c.observations;c.report.entries=c.entries;
    return Object.freeze({report:c.report,reconcile:()=>reconcile(c),close:()=>{
      if(c.closeAttempted){if(!c.closed)throw new Error('SDK_STARTUP_CLOSE_UNVERIFIED');return c.report;}let primary,hasPrimary=false;
      try{if(!c.reconciled)reconcile(c);}catch(error){primary=error;hasPrimary=true;}
      closeAll(c);c.report.closed=c.closed;
      if(hasPrimary)throw primary;if(c.report.separate.length)throw new Error('SDK_STARTUP_FINAL_CLOSURE');return c.report;
    }});
  } catch(primary) {
    // Keep the original object, including falsy thrown values; never replace it with close failure.
    closeAll(c);if(primary&&(typeof primary==='object'||typeof primary==='function'))try{primary.startupReport=c.report;}catch{}
    throw primary;
  }
}
export const ANDROID_SDK_SUPERVISOR_ROLE=Object.freeze({python:Object.freeze(BINDING.python),flags:Object.freeze(['-I','-B','-S','-X','pycache_prefix='+path.join(S_STATE.leaseRoot,'cache')]),verifyStartup,get report(){return S_STATE.lastReport;}});
export const ANDROID_PLATFORM_PROBE_PYTHON_ROLE=Object.freeze({python:Object.freeze(BINDING.python),flags:Object.freeze(['-I','-B','-S','-X','pycache_prefix='+path.join(B_STATE.leaseRoot,'cache')]),verifyStartup,get report(){return B_STATE.lastReport;}});
PROFILES.set(ANDROID_SDK_SUPERVISOR_ROLE,S_STATE);PROFILES.set(ANDROID_PLATFORM_PROBE_PYTHON_ROLE,B_STATE);
