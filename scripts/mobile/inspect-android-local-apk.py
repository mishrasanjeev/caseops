"""Bounded local APK contents inspection; runtime admission belongs to its caller."""

import hashlib,json,pathlib,re,sys,zipfile
root,apk=pathlib.Path(sys.argv[1]),pathlib.Path(sys.argv[2])
assert 0 < apk.stat().st_size <= 512*1024*1024, 'APK_FILE_SIZE_BOUND'
plan=json.loads((root/'android-resources.json').read_text())
with zipfile.ZipFile(apk) as source:
    entries=source.infolist();assert 0 < len(entries) <= 30000, 'APK_ZIP_ENTRY_BOUND'
    names=[entry.filename for entry in entries];assert len(set(names))==len(names), 'DUPLICATE_APK_ZIP_ENTRY'
    assert sum(entry.file_size for entry in entries) <= 1024*1024*1024, 'APK_UNCOMPRESSED_SIZE_BOUND'
    for name in names:
        parts=pathlib.PurePosixPath(name).parts
        assert not name.startswith('/') and not any(part in ['.','..'] for part in parts) and not re.search(r'[\\:%\x00-\x1f\x7f]',name), 'UNSAFE_ZIP_PATH'
    libraries=[entry for entry in entries if entry.filename.startswith('lib/') and entry.filename.endswith('.so')]
    assert 0 < len(libraries) <= 256 and all(re.fullmatch(r'lib/[^/]+/[^/]+\.so',entry.filename) for entry in libraries), 'BOUNDED_NATIVE_LIBRARY_INVENTORY_REQUIRED'
    abis=sorted({entry.filename.split('/')[1] for entry in libraries})
    assert abis==['arm64-v8a'], 'ARM64_ONLY_NATIVE_LIBRARIES_REQUIRED'
    for entry in libraries:
        assert 64 <= entry.file_size <= 128*1024*1024, 'NATIVE_LIBRARY_SIZE_BOUND'
        with source.open(entry) as library:header=library.read(20)
        assert header[:6]==b'\x7fELF\x02\x01' and int.from_bytes(header[16:18],'little')==3 and int.from_bytes(header[18:20],'little')==183, 'AARCH64_SHARED_ELF_REQUIRED'
    for name,target,limit in [(plan['ca']['path'],'public-ca-from-apk.pem',16384),('assets/app.config','embedded-config.json',1048576)]:
        entry=source.getinfo(name);assert 0 < entry.file_size <= limit,'BOUNDED_APK_INPUT_REQUIRED'
        with (root/target).open('xb') as output:output.write(source.read(entry))
    with (root/'apk-zip-inventory.json').open('x') as output:json.dump([{'name':e.filename,'length':e.file_size} for e in entries],output)
    with (root/'apk-abi.json').open('x') as output:json.dump({'schemaVersion':1,'abis':abis,'nativeLibraryCount':len(libraries),'elfClass':64,'elfMachine':183},output)
