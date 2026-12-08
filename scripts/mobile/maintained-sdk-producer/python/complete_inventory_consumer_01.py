"""Bounded lossless consumer for a separately admitted eight-archive audit.

No archive/source paths, inclusion/removal policy, Java or SDK outputs. Caller
supplies descriptor-verified bytes and the independently received child summary.
"""
import base64,hashlib,json,re,stat,time,zlib
MAX_AUDIT=8*1024**2;MAX_RAW=32*1024**2;MAX_GZIP=((MAX_AUDIT-4096)//4)*3
ROLES=frozenset(('oldGuava','oldFailure','patchedGuava','patchedFailure','kgp','projectCompiler','gradleCompilerMin','officialGradleZip'))
def need(ok,code):
 if not ok:raise ValueError(code)
def integer(value,low,high):return type(value)is int and low<=value<=high
def digest(value):return type(value)is str and re.fullmatch('[0-9a-f]{64}',value)is not None
def pairs(rows):
 result={}
 for key,value in rows:need(key not in result,'DUPLICATE_METADATA_JSON_KEY');result[key]=value
 return result
def strict(raw):return json.loads(raw,object_pairs_hook=pairs)
def entry(name):
 need(type(name)is str and 0<len(name)<=4096,'ENTRY_NAME_BOUND');encoded=name.encode('utf-8','strict')
 need(len(encoded)<=4096 and'\\'not in name and'\x00'not in name and'\n'not in name and'\r'not in name and not name.startswith('/')and':'not in name,'ENTRY_NAME_ENCODING')
 need(all(p not in('','.','..')for p in name.rstrip('/').split('/')),'ENTRY_NAME_COMPONENT');return encoded
def member_kind(name):
    upper = name.upper()
    base = upper.rsplit('/', 1)[-1]
    if name.endswith('/'):
        return 'directory'
    if upper.startswith('META-INF/') and (base.endswith(('.SF', '.RSA', '.DSA', '.EC')) or base.startswith('SIG-')):
        return 'signature-or-integrity'
    if name == 'META-INF/MANIFEST.MF':
        return 'manifest'
    if name.startswith('META-INF/services/'):
        return 'service'
    if name.startswith('META-INF/maven/com.google.guava/'):
        return 'guava-maven-metadata'
    if name.rsplit('/', 1)[-1] == 'module-info.class':
        return 'module-descriptor'
    if name.startswith('META-INF/versions/'):
        return 'multi-release-member'
    if name.endswith('.class'):
        return 'ordinary-class'
    if name.endswith('.kotlin_module'):
        return 'kotlin-module-metadata'
    if any(word in base for word in ('LICENSE', 'NOTICE', 'COPYING')):
        return 'notice-or-license'
    return 'ordinary-resource'
ROOT_POLICY_SHA256='5a68df086a54a700b7d806095da3a6004fbe41a0fceaa8d3531dcb8ed5636bea'
ROOT_POLICY_BYTES=bytes.fromhex('7b0a2020226b696e64223a202266696e6974652d737570706c6965722d6c617267652d72656c6576616e742d626f64792d706f6c6963792d7631222c0a20202273636f7065223a2022446174612d6f6e6c792066756c6c206d656d62657220696e76656e746f727920666f7220746865736520696d6d757461626c6520656967687420737570706c6965722061726368697665733b206e6f20636c6173732d6f726967696e206f722053444b207075626c69636174696f6e20617574686f72697479222c0a2020226261736973223a207b0a202020202263656e7375735175616c696669636174696f6e223a207b0a2020202020202270617468223a20222f55736572732f73616e6a6565766b756d61722f2e63616368652f636173656f70732d6d6f62696c652f6e61746976652d72656c656173652d32303236313131312d5a7a45496f6c34562f73646b2d73656c65637465642d7461736b2d696e7075742d636170747572652d32303236313132342d30312f636173656f70732d6d61696e7461696e65642d73646b2d6f776e65722d30312f726f6f742d63656e7472616c2d7265736f757263652d63656e7375732d30312f61637475616c2d63656e7375732d30312f636f6d706c6574652d63656e7472616c2d63656e7375732d7175616c696669636174696f6e2e6a736f6e222c0a20202020202022736861323536223a202230376637653936616365323531626335663466333135323234343835346461333938616338393139323137303964363636303438343064653835613136356134222c0a2020202020202273697a654279746573223a2031303035310a202020207d2c0a202020202263656e737573456e76656c6f7065223a207b0a2020202020202270617468223a20222f55736572732f73616e6a6565766b756d61722f2e63616368652f636173656f70732d6d6f62696c652f6e61746976652d72656c656173652d32303236313131312d5a7a45496f6c34562f73646b2d73656c65637465642d7461736b2d696e7075742d636170747572652d32303236313132342d30312f636173656f70732d6d61696e7461696e65642d73646b2d6f776e65722d30312f726f6f742d63656e7472616c2d7265736f757263652d63656e7375732d30312f61637475616c2d63656e7375732d30312f63656e7472616c2d6d657461646174612d656e76656c6f70652e6a736f6e222c0a20202020202022736861323536223a202232653533643938666432633064333230636536363662313664326362653933396536303438303136313662643433306231363963373237666631353134393230222c0a2020202020202273697a654279746573223a20323633330a202020207d2c0a202020202263656e7375735465726d696e616c223a207b0a2020202020202270617468223a20222f55736572732f73616e6a6565766b756d61722f2e63616368652f636173656f70732d6d6f62696c652f6e61746976652d72656c656173652d32303236313131312d5a7a45496f6c34562f73646b2d73656c65637465642d7461736b2d696e7075742d636170747572652d32303236313132342d30312f636173656f70732d6d61696e7461696e65642d73646b2d6f776e65722d30312f726f6f742d63656e7472616c2d7265736f757263652d63656e7375732d30312f61637475616c2d63656e7375732d30312f7465726d696e616c2e6a736f6e222c0a20202020202022736861323536223a202236646439643363633834313232643036396466303230356635623836643731396630346565363938613831643465383135326138663431346633383035626637222c0a2020202020202273697a654279746573223a20313339350a202020207d2c0a2020202022696e646570656e64656e74526576696577223a207b0a2020202020202270617468223a20222f55736572732f73616e6a6565766b756d61722f2e63616368652f636173656f70732d6d6f62696c652f6e61746976652d72656c656173652d32303236313131312d5a7a45496f6c34562f72656c656173652d7265766965772d32303236313132392d30312f696e646570656e64656e742d61637475616c2d63656e7472616c2d63656e7375732d7265766965772d726573756d652d30312e6a736f6e222c0a20202020202022736861323536223a202266393064373565383631653832383839666435376137663865333132356362653164633031636539376531653834353934336539386635613063616137306461222c0a2020202020202273697a654279746573223a20343631350a202020207d2c0a2020202022636f6d706c6574654172636869766573223a20382c0a202020202263656e7472616c4d656d62657273223a2037313933392c0a20202020226d657461646174614f62736572766174696f6e73223a203134333837382c0a20202020226f76657273697a656452656c6576616e745265736f7572636573223a20312c0a2020202022626f6479427974657352656164427943656e737573223a20300a20207d2c0a20202264656661756c7452656c6576616e74426f64794c696d6974223a2036353533362c0a202022657863657074696f6e73223a205b0a202020207b0a20202020202022726f6c65223a20226b6770222c0a20202020202022737570706c696572536861323536223a202236663439363838663263363731356436306635646335326434633161646139393263653462656436303533643162643665353739633933393264376261306564222c0a20202020202022737570706c69657253697a654279746573223a2033303637333233362c0a202020202020226d656d626572223a20226472697665722f7061636b6167652f6c69622f7574696c7342756e646c652e6a732e4c4943454e5345222c0a202020202020226b696e64223a20226e6f746963652d6f722d6c6963656e7365222c0a202020202020226465636c6172656453697a654279746573223a203131303431372c0a202020202020226d6178696d756d416e64526571756972656441637475616c4279746573223a203131303431372c0a20202020202022656e636f64696e67223a2022626f64794368756e6b73426173653634222c0a202020202020226d6178696d756d4465636f6465644368756e6b4279746573223a2036353533362c0a2020202020202272657175697265644368756e6b4465636f64656453697a6573223a205b0a202020202020202036353533362c0a202020202020202034343838310a2020202020205d0a202020207d0a20205d2c0a2020227265717569726564477561726473223a205b0a202020202242696e6420696d6d757461626c6520657861637420706f6c69637920627974657320696e20424f54482070726f647563657220616e6420636f6e73756d65723b20646f206e6f742072656f70656e206d757461626c6520706f6c69637920706174686e616d6520647572696e6720636f6c6c656374696f6e222c0a2020202022457861637420726f6c652b737570706c696572686173682b737570706c696572657874656e742b6d656d6265722b6465636c6172656473697a652b6b696e643b20756e6b6e6f776e6368616e6765646f726164646974696f6e616c6f76657273697a65647265736f75726365207374696c6c72656675736573206265666f72656d656d62657273747265616d222c0a2020202022416c6c6f7468657272656c6576616e74626f646965732072657461696e36353533366c696d697420616e646f7264696e617279626f6479426173653634666f726d6174222c0a2020202022457863657074696f6e2070726573657276657320636f6d706c6574653131303431376e6f7469636562797465733b2061637475616c657874656e742f5348413235362f435243206d617463682066756c6c6d656d626572726f773b20646f206e6f747472756e636174652f66696c7465722f6578656375746520636f6e74656e74222c0a202020202245616368206465636f646564626f64796368756e6b203c3d36353533363b2065786163746c7974776f2073697a657336353533362f343438383120616e642073747269637463616e6f6e6963616c4261736536343b206e6f206475706c6963617465626f6479726570726573656e746174696f6e73206f722065787472612f6d697373696e676368756e6b73222c0a20202020225072657365727665204a534f4e69746572656e636f6465207065722d74657874313331303732636170207573696e6720626f756e6465646368756e6b6c6973743b206e6f2067656e657269636368756e6b6361707261697365222c0a20202020224576657279206f74686572206d657461646174616669656c642f6d656d62657220616e6420616c6c37316b726f7773207072657365727665643b206c6f73736c657373636f6d70616374636f6c756d6e20656e636f64696e6720616e642073747265616d696e6720706572617263686976652061726520616c6c6f77656420746f73746179696e73696465206f726967696e616c636170733b2070726f766577686f6c65206e6f726d616c697a65646461746120657175616c697479206f6e6669787475726573222c0a202020202253696e676c6520736861726564206f726967696e616c393020636c6f636b2c31476942706879736963616c2c3247694261637475616c6465636f6465642c3530306b656e74726965732c3530303066696c656f62732c384d694261756469742c33324d69422d3167656e657261746564282b31454f46292c206f62736572766564353132525353222c0a202020202253616d653864657363726970746f727665726966696564737570706c69657262797465732c206f6e65206c697665617263686976656275666665722f6d65746164617461617263686976656174696d65207768656e73747265616d696e673b206e6f20666f7263656447432f68696464656e626f647972656164732f7061746872656f70656e73222c0a2020202022416e792071756f74612f74696d652f5253532f636f646563206661696c7572652072656d61696e73696e636f6d706c6574653b206e6f207375627365742f7061727469616c696e76656e746f727969736163636570746564222c0a20202020224578706c696369742073796e74686574696366697874757265706f6c696379206469666665727366726f6d2061637475616c20706f6c6963793b207265706c61792061637475616c706f6c6963797368612b657861637463656e73757365766964656e636520746f6f3b206e6f20706f6c696379617574686f7269747966726f6d6669787475726573220a20205d2c0a202022736f757263655072657061726174696f6e4f6e6c79223a20747275652c0a20202273646b41727469666163745772697465417574686f72697479223a20300a7d0a')

# Pure data helpers copied byte-exact into producer and consumer. No path IO.
def body_need(ok, code):
    if not ok:
        raise ValueError(code)

def body_integer(value, low, high):
    return type(value) is int and low <= value <= high

def body_pairs(items):
    value = {}
    for key, item in items:
        body_need(key not in value, 'BODY_POLICY_DUPLICATE_KEY')
        value[key] = item
    return value

def policy_context(policy_bytes=None):
    raw = ROOT_POLICY_BYTES if policy_bytes is None else policy_bytes
    body_need(type(raw) is bytes and 0 < len(raw) <= 16384, 'BODY_POLICY_BYTE_BOUND')
    sha = hashlib.sha256(raw).hexdigest()
    policy = json.loads(raw.decode('utf-8', 'strict'), object_pairs_hook=body_pairs)
    body_need(type(policy) is dict, 'BODY_POLICY_OBJECT')
    if sha == ROOT_POLICY_SHA256:
        body_need(raw == ROOT_POLICY_BYTES and policy['kind'] == 'finite-supplier-large-relevant-body-policy-v1',
                  'EXACT_ACTUAL_BODY_POLICY_BYTES')
    else:
        body_need(policy.get('kind') == 'synthetic-large-relevant-body-policy-v1'
                  and type(policy.get('basis')) is dict and policy['basis'].get('synthetic') is True,
                  'EXPLICIT_SYNTHETIC_BODY_POLICY_REQUIRED')
    body_need(type(policy.get('defaultRelevantBodyLimit')) is int
              and policy['defaultRelevantBodyLimit'] == 65536
              and policy.get('sourcePreparationOnly') is True
              and type(policy.get('sdkArtifactWriteAuthority')) is int
              and policy['sdkArtifactWriteAuthority'] == 0, 'BODY_POLICY_NO_ARTIFACT_AUTHORITY')
    rules = policy.get('exceptions')
    body_need(type(rules) is list and len(rules) == 1, 'ONE_FINITE_LARGE_NOTICE_RULE')
    for rule in rules:
        body_need(type(rule) is dict and set(rule) == {
            'role', 'supplierSha256', 'supplierSizeBytes', 'member', 'kind',
            'declaredSizeBytes', 'maximumAndRequiredActualBytes', 'encoding',
            'maximumDecodedChunkBytes', 'requiredChunkDecodedSizes'}, 'EXACT_LARGE_NOTICE_RULE_KEYS')
        body_need(rule['role'] in ROLES
                  and type(rule['supplierSha256']) is str
                  and re.fullmatch('[0-9a-f]{64}', rule['supplierSha256']) is not None
                  and body_integer(rule['supplierSizeBytes'], 1, 192 * 1024**2)
                  and type(rule['member']) is str and 0 < len(rule['member'].encode('utf-8')) <= 4096
                  and rule['kind'] == 'notice-or-license', 'LARGE_NOTICE_SOURCE_IDENTITY')
        size = rule['declaredSizeBytes']
        chunks = rule['requiredChunkDecodedSizes']
        body_need(body_integer(size, 65537, 131072)
                  and type(rule['maximumAndRequiredActualBytes']) is int
                  and rule['maximumAndRequiredActualBytes'] == size
                  and rule['encoding'] == 'bodyChunksBase64'
                  and type(rule['maximumDecodedChunkBytes']) is int
                  and rule['maximumDecodedChunkBytes'] == 65536
                  and type(chunks) is list and len(chunks) == 2
                  and all(body_integer(n, 1, 65536) for n in chunks)
                  and chunks[0] == 65536 and sum(chunks) == size, 'EXACT_LARGE_NOTICE_CHUNK_EXTENTS')
    return policy, sha

def matching_large_rule(policy, role, supplier_sha, supplier_size, name, kind, size):
    for rule in policy['exceptions']:
        if (rule['role'] == role and rule['supplierSha256'] == supplier_sha
                and rule['supplierSizeBytes'] == supplier_size and rule['member'] == name
                and rule['kind'] == kind and rule['declaredSizeBytes'] == size):
            return rule
    return None

MEMBER_COLUMNS = ('name', 'kind', 'sizeBytes', 'sha256', 'unixMode', 'crc32',
                  'compression', 'flags', 'dateTime', 'createSystem', 'externalAttr',
                  'internalAttr', 'extraSha256', 'commentSha256', 'bodyBase64',
                  'bodyChunksBase64')

def b64(value,declared,maximum):
 need(type(value)is str and integer(declared,0,maximum)and len(value)==4*((declared+2)//3),'METADATA_BASE64_PREBOUND')
 raw=base64.b64decode(value.encode('ascii','strict'),validate=True)
 need(len(raw)==declared and base64.b64encode(raw).decode('ascii')==value,'METADATA_CANONICAL_BASE64');return raw

def expand_compact_archives(value, policy_sha, clock):
    need(type(value) is dict and set(value) == {
        'kind', 'archives', 'sdkOutputs', 'inclusionRemovalOrOriginAuthority',
        'bodyPolicySha256', 'memberColumns'}, 'EXACT_COMPACT_DATA_ROOT')
    need(value['kind'] == 'complete-sdk-member-compact-inventory-v2'
         and integer(value['sdkOutputs'], 0, 0)
         and value['inclusionRemovalOrOriginAuthority'] is False
         and value['bodyPolicySha256'] == policy_sha
         and value['memberColumns'] == list(MEMBER_COLUMNS), 'EXACT_COMPACT_COLUMN_CONTRACT')
    archives = value['archives']
    need(type(archives) is list and len(archives) == 8, 'COMPACT_EXACT_EIGHT_ARCHIVES')
    compact_keys = {'role', 'inputSha256', 'inputSizeBytes', 'memberRows', 'memberCount',
                    'kindCounts', 'chargedMemberObservations', 'actualDecodedBytes',
                    'bodyPolicySha256', 'complete', 'inclusionRemovalOrOriginAuthority'}
    visits = 0
    for arc in archives:
        clock()
        need(type(arc) is dict and set(arc) == compact_keys
             and arc['bodyPolicySha256'] == policy_sha, 'EXACT_COMPACT_ARCHIVE_COLUMNS')
        rows = arc.pop('memberRows')
        need(type(rows) is list and integer(arc['memberCount'], 1, 250000)
             and len(rows) == arc['memberCount'], 'COMPACT_COMPLETE_ROW_COUNT')
        for index, row in enumerate(rows):
            clock()
            need(type(row) is list and len(row) == len(MEMBER_COLUMNS), 'EXACT_COMPACT_ROW_WIDTH')
            # None is an absence marker ONLY in the two optional body columns.
            need(all(cell is not None for cell in row[:14]), 'COMPACT_REQUIRED_COLUMN_VALUE')
            rows[index] = {key: cell for key, cell in zip(MEMBER_COLUMNS, row) if cell is not None}
            visits += 1
            need(visits <= 250000, 'COMPLETE_COMPACT_EXPANSION_ROW_BOUND')
        arc['members'] = rows
    return visits


def verify_relevant_capture(row, capture, policy, role, supplier_sha, supplier_size):
    has_small = 'bodyBase64' in row
    has_chunks = 'bodyChunksBase64' in row
    need((has_small or has_chunks) == capture and not (has_small and has_chunks), 'EXACT_RELEVANT_BODY_INVENTORY')
    if not capture:
        return
    rule = matching_large_rule(policy, role, supplier_sha, supplier_size,
                               row['name'], row['kind'], row['sizeBytes'])
    if rule is None:
        need(has_small and not has_chunks, 'ORDINARY_RELEVANT_BODY_RETAINS_64K')
        body = b64(row['bodyBase64'], row['sizeBytes'], 65536)
        need(hashlib.sha256(body).hexdigest() == row['sha256']
             and zlib.crc32(body) & 0xffffffff == row['crc32'], 'FULL_RELEVANT_BODY_HASH_AND_CRC')
        return
    need(has_chunks and not has_small, 'EXACT_LARGE_NOTICE_CHUNK_ENCODING')
    chunks = row['bodyChunksBase64']
    need(type(chunks) is list and len(chunks) == len(rule['requiredChunkDecodedSizes']),
         'EXACT_LARGE_NOTICE_CHUNK_COUNT')
    h = hashlib.sha256()
    crc = extent = 0
    for text, declared in zip(chunks, rule['requiredChunkDecodedSizes']):
        part = b64(text, declared, 65536)
        extent += len(part)
        need(extent <= rule['maximumAndRequiredActualBytes'], 'LARGE_NOTICE_CUMULATIVE_BOUND')
        h.update(part)
        crc = zlib.crc32(part, crc)
    need(extent == row['sizeBytes'] == rule['maximumAndRequiredActualBytes']
         and h.hexdigest() == row['sha256'] and crc & 0xffffffff == row['crc32'],
         'COMPLETE_LARGE_NOTICE_EXTENT_SHA_CRC')


def decode_complete_inventory(encoded,expected_inputs,sealed_summary,deadline,*,max_raw=MAX_RAW,max_audit=MAX_AUDIT,policy_bytes=None):
 """One complete decode; generated JSON plus one EOF lookahead fits32MiB.

 The producer owner uses raw_limit=MAX_RAW-1, explicitly reserving this one
 byte inside the unchanged32MiB metadata bound. No archive decode is relabeled.
 """
 policy,policy_sha=policy_context(policy_bytes)
 def clock():need(time.monotonic()<deadline,'ORIGINAL_SHARED_DATA90_DEADLINE')
 clock();need(type(encoded)is bytes and 0<len(encoded)<=max_audit<=MAX_AUDIT,'AUDIT_PREPARSE_BOUND')
 need(integer(max_raw,1,MAX_RAW)and type(expected_inputs)is dict and set(expected_inputs)==ROLES,'EXACT_EXPECTED_EIGHT_ROLES')
 need(type(sealed_summary)is dict and sealed_summary.get('passed')is True and integer(sealed_summary.get('sdkOutputs'),0,0),'SEALED_ACTUAL_CHILD_SUMMARY')
 need(sealed_summary['envelopeSha256']==hashlib.sha256(encoded).hexdigest()and sealed_summary['envelopeBytes']==len(encoded),'SEALED_ENVELOPE_WHOLE_IDENTITY')
 envelope=strict(encoded)
 keys={'kind','codec','uncompressedBytes','uncompressedSha256','compressedBytes','compressedSha256','archiveCount','memberCount','generatedMetadataBytesCharged','archiveDecodedLedgerChargedSeparately','auditPayloadBase64','sdkOutputs','artifactWriteAuthority','bodyPolicySha256'}
 need(type(envelope)is dict and set(envelope)==keys and envelope['kind']=='caseops-complete-sdk-member-audit-envelope-v2'and envelope['codec']=='gzip+base64'and envelope['bodyPolicySha256']==policy_sha,'EXACT_AUDIT_ENVELOPE')
 n=envelope['uncompressedBytes'];c=envelope['compressedBytes']
 need(integer(n,1,max_raw-1)and integer(c,1,MAX_GZIP)and digest(envelope['uncompressedSha256'])and digest(envelope['compressedSha256']),'GENERATED_AND_GZIP_PREDECODE_BOUNDS')
 need(integer(envelope['archiveCount'],8,8) and integer(envelope['memberCount'],1,250000)and integer(envelope['generatedMetadataBytesCharged'],n,n) and envelope['archiveDecodedLedgerChargedSeparately']is True and integer(envelope['sdkOutputs'],0,0) and envelope['artifactWriteAuthority']is False,'AUDIT_NOT_SDK_AUTHORITY')
 need(integer(sealed_summary['envelopeBytes'],1,MAX_AUDIT),'TYPED_SEALED_ENVELOPE_EXTENT')
 need(integer(sealed_summary['generatedMetadataBytesCharged'],n,n)and integer(sealed_summary['compressedMetadataBytes'],c,c),'SEALED_EXACT_METADATA_LEDGERS')
 for key,maximum in(('memberCount',250000),('memberObservations',500000),('archiveDecodedBytes',2*1024**3),('sharedReadBudgetCharged',1073741824),('childObservedReadBytes',1073741824),('sharedFileObservations',5000),('childFileObservations',5000),('reservedChildArchiveBytes',1073741824)):
  need(integer(sealed_summary[key],0,maximum),'TYPED_SHARED_CHILD_LEDGERS')
 compressed=b64(envelope['auditPayloadBase64'],c,MAX_GZIP);need(hashlib.sha256(compressed).hexdigest()==envelope['compressedSha256'],'COMPRESSED_METADATA_SHA')
 decoder=zlib.decompressobj(31);parts=[];observed=0;h=hashlib.sha256()
 for offset in range(0,len(compressed),65536):
  clock();pending=compressed[offset:offset+65536]
  while pending:
   clock();remaining=n+1-observed;need(remaining>0 and n+1<=max_raw,'METADATA_EOF_LOOKAHEAD_PREBOUND')
   prior=len(pending);part=decoder.decompress(pending,min(65536,remaining));pending=decoder.unconsumed_tail
   observed+=len(part);need(observed<=n,'DECLARED_METADATA_EXPANSION_EXCEEDED');h.update(part);parts.append(part)
   need(not decoder.unused_data,'GZIP_TRAILING_OR_CONCATENATED_MEMBER')
   need(len(pending)<prior or part or decoder.eof,'GZIP_NO_PROGRESS')
 need(decoder.eof and not decoder.unused_data and not decoder.unconsumed_tail and observed==n and h.hexdigest()==envelope['uncompressedSha256'],'COMPLETE_EXACT_GZIP_EOF_AND_SHA')
 raw=b''.join(parts);need(len(raw)==n,'EXACT_LOSSLESS_GENERATED_EXTENT');value=strict(raw.decode('ascii','strict'));parts=None;raw=None;compressed=None
 metadata_expansion_visits=expand_compact_archives(value,policy_sha,clock)
 archives=value['archives'];need(type(archives)is list and len(archives)==8 and[arc.get('role')for arc in archives]==sorted(ROLES),'COMPLETE_UNIQUE_ORDERED_EIGHT_ARCHIVES')
 summaries=sealed_summary['archives'];need(type(summaries)is list and len(summaries)==8 and{item['role']for item in summaries}==ROLES,'EXACT_SEALED_ARCHIVE_SUMMARIES')
 by_role={item['role']:item for item in summaries};total_members=0;total_decoded=0;total_observations=0
 member_keys={'name','kind','sizeBytes','sha256','unixMode','crc32','compression','flags','dateTime','createSystem','externalAttr','internalAttr','extraSha256','commentSha256'}
 archive_keys={'role','inputSha256','inputSizeBytes','members','memberCount','kindCounts','chargedMemberObservations','actualDecodedBytes','complete','inclusionRemovalOrOriginAuthority','bodyPolicySha256'}
 for arc in archives:
  clock();need(type(arc)is dict and set(arc)==archive_keys,'EXACT_ARCHIVE_RECORD');role=arc['role'];ref=expected_inputs[role];summary=by_role[role]
  need(digest(ref['sha256'])and integer(ref['sizeBytes'],1,192*1024**2),'EXPECTED_SUPPLIER_REFERENCE_SCHEMA')
  need(arc['inputSha256']==ref['sha256']and integer(arc['inputSizeBytes'],1,192*1024**2)and arc['inputSizeBytes']==ref['sizeBytes']and arc['bodyPolicySha256']==policy_sha and arc['complete']is True and arc['inclusionRemovalOrOriginAuthority']is False,'EXACT_ADMITTED_ARCHIVE_IDENTITY')
  need({key:arc[key]for key in archive_keys-{'members'}}==summary,'SEALED_COMPLETE_ARCHIVE_COUNTS')
  need(type(arc['kindCounts'])is dict and all(type(key)is str and integer(number,1,250000)for key,number in arc['kindCounts'].items()),'TYPED_KIND_COUNTS')
  rows=arc['members'];need(type(rows)is list and integer(arc['memberCount'],1,250000)and len(rows)==arc['memberCount'],'COMPLETE_NONEMPTY_ARCHIVE_MEMBERS')
  previous=None;counts={};decoded=0
  for row in rows:
   clock();need(type(row)is dict and set(row)in(member_keys,member_keys|{'bodyBase64'},member_keys|{'bodyChunksBase64'}),'EXACT_MEMBER_RECORD')
   name=row['name'];current=entry(name);need(previous is None or current>previous,'COMPLETE_UNIQUE_SORTED_MEMBER_NAMES');previous=current
   kind=member_kind(name);need(row['kind']==kind and digest(row['sha256'])and digest(row['extraSha256'])and digest(row['commentSha256']),'EXACT_MEMBER_KIND_AND_HASHES')
   need(integer(row['sizeBytes'],0,192*1024**2)and integer(row['unixMode'],0,65535)and stat.S_IFMT(row['unixMode'])in(0,stat.S_IFREG,stat.S_IFDIR),'MEMBER_EXTENT_AND_MODE')
   need(integer(row['crc32'],0,0xffffffff)and integer(row['compression'],0,8)and row['compression']in(0,8)and integer(row['flags'],0,65535)and not row['flags']&1 and integer(row['externalAttr'],0,0xffffffff)and row['unixMode']==row['externalAttr']>>16 and integer(row['internalAttr'],0,65535)and integer(row['createSystem'],0,255),'EXACT_ZIP_METADATA')
   need(type(row['dateTime'])is list and len(row['dateTime'])==6 and all(type(x)is int for x in row['dateTime']),'EXACT_ZIP_TIMESTAMP')
   need(not name.endswith('/')or row['sizeBytes']==0,'DIRECTORY_EXTENT')
   notice=name.upper().rsplit('/',1)[-1];capture=kind in{'manifest','service','guava-maven-metadata','notice-or-license'}or(not name.endswith('.class')and any(word in notice for word in('LICENSE','NOTICE','COPYING')))
   verify_relevant_capture(row,capture,policy,role,ref['sha256'],ref['sizeBytes'])
   counts[kind]=counts.get(kind,0)+1;decoded+=row['sizeBytes'];need(decoded<=2*1024**3,'ARCHIVE_REPORTED_DECODE_BOUND')
  need(counts==arc['kindCounts']and integer(arc['actualDecodedBytes'],0,2*1024**3)and decoded==arc['actualDecodedBytes']and integer(arc['chargedMemberObservations'],0,500000)and arc['chargedMemberObservations']==2*len(rows),'COMPLETE_RECONCILED_MEMBER_LEDGER')
  total_members+=len(rows);total_decoded+=decoded;total_observations+=arc['chargedMemberObservations'];need(total_observations<=500000 and total_decoded<=2*1024**3,'ORIGINAL_SHARED_ARCHIVE_BOUNDS')
 need(total_members==envelope['memberCount']==sealed_summary['memberCount']and total_observations==sealed_summary['memberObservations']and total_decoded==sealed_summary['archiveDecodedBytes'],'COMPLETE_EIGHT_ARCHIVE_TOTALS')
 clock();return value,{'complete':True,'archiveCount':8,'memberCount':total_members,'archiveDecodedBytes':total_decoded,'memberObservations':total_observations,'metadataDecodedBytes':observed,'metadataEofLookaheadReservedBytes':1,'generatedMetadataBudgetSeparateFromArchiveDecode':True,'bodyPolicySha256':policy_sha,'losslessCompactRowsExpanded':metadata_expansion_visits,'sdkOutputs':0,'inclusionRemovalOrOriginAuthority':False}
