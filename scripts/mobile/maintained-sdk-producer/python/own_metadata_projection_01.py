"""Finite pure-data metadata projection. Does not qualify, read or publish artifacts."""
import copy
import hashlib
import json
import re
import xml.etree.ElementTree as ET

GROUP = 'com.caseops.compat.kotlin'
VERSION = '2.4.20'
ARTIFACTS = {
    'kgp': 'kotlin-gradle-plugin-caseops-guava33_8-r1',
    'compiler': 'kotlin-compiler-embeddable-caseops-guava33_8-r1',
}
UPSTREAM = {'kgp': 'kotlin-gradle-plugin', 'compiler': 'kotlin-compiler-embeddable'}
INPUT_SHA256 = {
    'kgp_pom': '934dba7a977a17c008dac6c8670c8c86519a91cedb759b9a8f77040005e95dc5',
    'compiler_pom': '269d98cc4c68670c11e4aeb404e1c7c6f31b782321908d7268ba25cd236d59b2',
    'kgp_module': '8a88cf52de5fb9c829730b0f5aec1fcd35633e697871e256230f09903c74dd43',
}
NAMESPACE = 'http://maven.apache.org/POM/4.0.0'
NS = '{' + NAMESPACE + '}'
ET.register_namespace('', NAMESPACE)
ET.register_namespace('xsi', 'http://www.w3.org/2001/XMLSchema-instance')
SHA = re.compile(r'[a-f0-9]{64}')


def require(condition, code):
    if not condition:
        raise ValueError(code)


def _pinned_bytes(kind, data):
    require(type(data) is bytes and len(data) <= 262144, 'METADATA_BOUNDED_BYTES_REQUIRED')
    require(hashlib.sha256(data).hexdigest() == INPUT_SHA256[kind], 'METADATA_PINNED_UPSTREAM_REQUIRED')
    return data


def artifact_record(role, data):
    require(role in ARTIFACTS, 'METADATA_FINITE_ROLE_REQUIRED')
    require(type(data) is bytes and 0 < len(data) <= 160 * 1024 * 1024, 'METADATA_ARTIFACT_EXTENT_REQUIRED')
    # Reads an already admitted buffer; does not reopen a pathname or assert supplier authority.
    result = {'name': f'{ARTIFACTS[role]}-{VERSION}.jar', 'size': len(data)}
    result['url'] = result['name']
    for name in ('sha512', 'sha256', 'sha1', 'md5'):
        result[name] = hashlib.new(name, data).hexdigest()
    return result


def _record(role, value):
    require(type(value) is dict and set(value) == {'name', 'url', 'size', 'sha512', 'sha256', 'sha1', 'md5'}, 'METADATA_EXACT_ARTIFACT_FIELDS_REQUIRED')
    name = f'{ARTIFACTS[role]}-{VERSION}.jar'
    require(value['name'] == value['url'] == name, 'METADATA_OWN_FILENAME_REQUIRED')
    require(type(value['size']) is int and 0 < value['size'] <= 160 * 1024 * 1024, 'METADATA_ARTIFACT_EXTENT_REQUIRED')
    for key, length in [('sha512', 128), ('sha256', 64), ('sha1', 40), ('md5', 32)]:
        require(type(value[key]) is str and re.fullmatch('[a-f0-9]{' + str(length) + '}', value[key]) is not None, 'METADATA_DIGEST_REQUIRED')


def project_kgp_module(data, record):
    _record('kgp', record)
    original = json.loads(_pinned_bytes('kgp_module', data))
    require(set(original) == {'formatVersion', 'component', 'createdBy', 'variants'}, 'METADATA_ROOT_CONTRACT_CHANGED')
    require(original['formatVersion'] == '1.1', 'METADATA_FORMAT_CHANGED')
    require(original['component'] == {'group': 'org.jetbrains.kotlin', 'module': UPSTREAM['kgp'], 'version': VERSION, 'attributes': {'org.gradle.status': 'release'}}, 'METADATA_COMPONENT_CHANGED')
    require(len(original['variants']) == 40 and len({v['name'] for v in original['variants']}) == 40, 'METADATA_VARIANT_INVENTORY_CHANGED')
    output = {'formatVersion': '1.1', 'component': {'group': GROUP, 'module': ARTIFACTS['kgp'], 'version': VERSION, 'attributes': copy.deepcopy(original['component']['attributes'])}, 'createdBy': {'caseops': {'version': 'guava33_8-r1'}}, 'variants': []}
    for name in ['gradle96ApiElements', 'gradle96RuntimeElements']:
        selected = next(v for v in original['variants'] if v['name'] == name)
        require(set(selected) == {'name', 'attributes', 'dependencies', 'files', 'capabilities'}, 'METADATA_SELECTED_VARIANT_CHANGED')
        require(selected['capabilities'] == [{'group': 'org.jetbrains.kotlin', 'name': UPSTREAM['kgp'], 'version': VERSION}], 'METADATA_CAPABILITY_CHANGED')
        require(len(selected['files']) == 1 and selected['files'][0]['name'] == selected['files'][0]['url'] == 'kotlin-gradle-plugin-2.4.20-gradle96.jar', 'METADATA_SELECTED_FILE_CHANGED')
        require(selected['files'][0]['sha256'] == '6f49688f2c6715d60f5dc52d4c1ada992ce4bed6053d1bd6e579c9392d7ba0ed', 'METADATA_SELECTED_SUPPLIER_CHANGED')
        value = copy.deepcopy(selected)
        value['files'] = [copy.deepcopy(record)]
        value['capabilities'] = [{'group': GROUP, 'name': ARTIFACTS['kgp'], 'version': VERSION}]
        require(value['dependencies'] == selected['dependencies'] and value['attributes'] == selected['attributes'], 'METADATA_DEPENDENCY_DRIFT')
        output['variants'].append(value)
    return (json.dumps(output, indent=2, ensure_ascii=True) + '\n').encode('utf-8')


def _tree(data):
    require(b'<!DOCTYPE' not in data.upper() and b'<!ENTITY' not in data.upper(), 'METADATA_XML_DECLARATION_REFUSED')
    parser = ET.XMLParser(target=ET.TreeBuilder(insert_comments=True))
    return ET.fromstring(data, parser=parser)


def project_pom(role, data, derivation_sha256):
    require(role in ARTIFACTS, 'METADATA_FINITE_ROLE_REQUIRED')
    require(type(derivation_sha256) is str and SHA.fullmatch(derivation_sha256) is not None, 'METADATA_DERIVATION_BINDING_REQUIRED')
    original = _tree(_pinned_bytes(role + '_pom', data))
    require(original.tag == NS + 'project', 'METADATA_POM_ROOT_REQUIRED')
    root = copy.deepcopy(original)
    def one(tag):
        values = root.findall(NS + tag)
        require(len(values) == 1, 'METADATA_EXACT_POM_FIELD_REQUIRED')
        return values[0]
    require(one('modelVersion').text == '4.0.0' and one('groupId').text == 'org.jetbrains.kotlin' and one('artifactId').text == UPSTREAM[role] and one('version').text == VERSION, 'METADATA_POM_IDENTITY_CHANGED')
    require(root.find(NS + 'properties') is None, 'METADATA_UNEXPECTED_PROPERTIES')
    unchanged_names = ['modelVersion', 'version', 'licenses', 'dependencyManagement', 'dependencies']
    unchanged = {name: [ET.tostring(e) for e in original.findall(NS + name)] for name in unchanged_names}
    one('groupId').text = GROUP
    one('artifactId').text = ARTIFACTS[role]
    one('name').text = 'CaseOps-maintained ' + UPSTREAM[role] + ' guava33_8-r1'
    one('description').text = 'CaseOps-derived Kotlin ' + VERSION + '; embedded Guava 33.8.0-jre and failureaccess 1.0.3. Not an upstream JetBrains publication.'
    one('url').text = 'https://orchestrum.in'
    # These descriptive fields refer to this derived publication. Original supplier attribution is retained separately in full notices and properties.
    developers = one('developers')
    developers.clear()
    developer = ET.SubElement(developers, NS + 'developer')
    ET.SubElement(developer, NS + 'organization').text = 'Orchestrum Technologies LLP'
    ET.SubElement(developer, NS + 'organizationUrl').text = 'https://orchestrum.in'
    scm = one('scm')
    scm.clear()
    ET.SubElement(scm, NS + 'url').text = 'https://github.com/mishrasanjeev/caseops'
    props = ET.SubElement(root, NS + 'properties')
    properties = {
        'caseops.compatibility.revision': 'guava33_8-r1',
        'caseops.derivation.sha256': derivation_sha256,
        'caseops.upstream.coordinates': f'org.jetbrains.kotlin:{UPSTREAM[role]}:{VERSION}',
        'caseops.upstream.pom.sha256': INPUT_SHA256[role + '_pom'],
        'caseops.upstream.source': 'https://github.com/JetBrains/kotlin',
        'caseops.upstream.author': 'Kotlin Team / JetBrains',
        'caseops.original.classifier': 'gradle96' if role == 'kgp' else 'none',
    }
    for key, value in properties.items():
        ET.SubElement(props, NS + key).text = value
    for name in unchanged_names:
        require([ET.tostring(e) for e in root.findall(NS + name)] == unchanged[name], 'METADATA_POM_DEPENDENCY_DRIFT')
    encoded = ET.tostring(root, encoding='utf-8', xml_declaration=True) + b'\n'
    reparsed = _tree(encoded)
    for name in unchanged_names:
        require([ET.tostring(e) for e in reparsed.findall(NS + name)] == unchanged[name], 'METADATA_POM_SERIALIZATION_DRIFT')
    return encoded
