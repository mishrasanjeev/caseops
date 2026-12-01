"""Pure exact-preimage manifest identity insertion; no IO or runtime header rewrite."""
import base64,hashlib,re
PREIMAGES={"kgp":{"sha256":"ba9cf1fafc35c65106b2c34c9a25c02b1f916409b28797fbe7937808bf924bfa","sizeBytes":135,"base64":"TWFuaWZlc3QtVmVyc2lvbjogMS4wDQpJbXBsZW1lbnRhdGlvbi1WZW5kb3I6IEpldEJyYWlucw0KSW1wbGVtZW50YXRpb24tVGl0bGU6IGtvdGxpbi1ncmFkbGUtcGx1Z2luDQpJbXBsZW1lbnRhdGlvbi1WZXJzaW9uOiAyLjQuMjANCg0K","supplierSha256":"6f49688f2c6715d60f5dc52d4c1ada992ce4bed6053d1bd6e579c9392d7ba0ed"},"projectCompiler":{"sha256":"bc280751c6eb88526e029d85af7bb49ddd73a4d5bef54db8d9dc218600bd54e4","sizeBytes":141,"base64":"TWFuaWZlc3QtVmVyc2lvbjogMS4wDQpJbXBsZW1lbnRhdGlvbi1WZW5kb3I6IEpldEJyYWlucw0KSW1wbGVtZW50YXRpb24tVGl0bGU6IGtvdGxpbi1jb21waWxlci1lbWJlZGRhYmxlDQpJbXBsZW1lbnRhdGlvbi1WZXJzaW9uOiAyLjQuMjANCg0K","supplierSha256":"cf97161430683fb9af96dc6a7017ffae1fe8737b80d12eee11f2fe3e76f8ded8"},"gradleCompilerMin":{"sha256":"586e30da65d2fe2eaefcee3b5ef8a0320003dae7e7bd39e6eb51b07e901c722f","sizeBytes":141,"base64":"TWFuaWZlc3QtVmVyc2lvbjogMS4wDQpJbXBsZW1lbnRhdGlvbi1WZW5kb3I6IEpldEJyYWlucw0KSW1wbGVtZW50YXRpb24tVGl0bGU6IGtvdGxpbi1jb21waWxlci1lbWJlZGRhYmxlDQpJbXBsZW1lbnRhdGlvbi1WZXJzaW9uOiAyLjQuMjENCg0K","supplierSha256":"a1ec6f59c95c319d6a0e531c6d67afcd4b782c5108e8b8d0b21cc871e834bcca"}}
class PolicyRefusal(ValueError):pass
def need(ok,code):
 if not ok:raise PolicyRefusal(code)
def fold_header(name,value):
 need(re.fullmatch(rb'[A-Za-z][A-Za-z0-9-]*',name)is not None and value and all(32<=x<127 for x in value),'ASCII_OWN_HEADER')
 line=name+b': '+value;parts=[]
 while len(line)>72:parts.append(line[:72]+b'\r\n');line=b' '+line[72:]
 return b''.join(parts)+line+b'\r\n'
def add_caseops_identity(role,raw):
 need(role in PREIMAGES and type(raw)is bytes,'EXACT_ROLE_AND_IMMUTABLE_MANIFEST')
 ref=PREIMAGES[role];need(len(raw)==ref['sizeBytes']and hashlib.sha256(raw).hexdigest()==ref['sha256']and raw==base64.b64decode(ref['base64'],validate=True),'EXACT_REVIEWED_MANIFEST_PREIMAGE')
 need(raw.endswith(b'\r\n\r\n')and raw.count(b'\r\n\r\n')==1,'EXACT_SINGLE_MAIN_SECTION')
 rows=raw[:-4].split(b'\r\n');need(all(b': 'in row and not row.startswith(b' ')for row in rows),'EXACT_SIMPLE_PREIMAGE_HEADERS')
 keys=[r.split(b':',1)[0].lower()for r in rows];need(len(keys)==len(set(keys))and all(not k.startswith(b'caseops-')for k in keys),'NO_DUPLICATE_OR_EXISTING_OWN_HEADER')
 additions=[(b'CaseOps-Maintained-SDK',b'r1'),(b'CaseOps-Source-SHA256',ref['supplierSha256'].encode('ascii')),(b'CaseOps-Guava-Version',b'33.8.0-jre'),(b'CaseOps-Failureaccess-Version',b'1.0.3')]
 inserted=b''.join(fold_header(k,v)for k,v in additions)
 result=raw[:-2]+inserted+b'\r\n'
 need(result[:len(raw)-2]==raw[:-2]and result[len(raw)-2:]==inserted+b'\r\n','RAW_RUNTIME_HEADER_PRESERVATION')
 return result
