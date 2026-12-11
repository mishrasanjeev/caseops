#!/usr/bin/env python3
"""Run only the ten public SDK cleanup oracles; no Java, network or SDK execution."""
import argparse
from contextlib import ExitStack,contextmanager
import ast
import hashlib
import json
import os
from pathlib import Path
import stat
import tempfile
import time
import unittest

CATALOGUE_SHA = '532aad72f8b0504bd9bac24df1d416814152066b3b2394263a6fc01b7d918e47'
CATALOGUE_SIZE = 119980
FIXTURE_NAME = 'fixtures/runtime_cleanup_controls_test.py'
FIXTURE_SHA = 'afd9a30be9dbacab080a08c8d44be8f723d69e89cc8b5609aa4e3d3a9a5a1734'
FIXTURE_SIZE = 27306
SOURCE_PATHS = {
    "owner": "runtime/sdk300_owner_SourceOnlyRuntime_SOURCE17.py",
    "lifecycle": "runtime/sdk300_runtime_lifecycle_SOURCE17.py",
    "old_lifecycle": "fixtures/sdk300_runtime_lifecycle_SOURCE10.py",
    "guard": "runtime/offline_stdlib_guard_SOURCE05.py",
    "old_io": "fixtures/sdk300_owned_io_SdkOrigins10.py",
    "namespace": "fixtures/sdk_namespace_global_controls_SOURCE11.py",
    "distribution": "fixtures/sdk_distribution_stream_controls_SOURCE05.py",
    "project": "fixtures/sdk_project_compiler_stream_controls_SOURCE06.py",
    "producer_io": "python/sdk300_owned_io_SdkOrigins21.py",
    "additional_9": "python/sdk300_provider_SdkOrigins26.py",
    "additional_10": "python/deterministic_archive_mechanics_SdkOrigins18.py",
    "additional_11": "python/compat_wire_client_SdkOrigins04.py",
    "additional_12": "python/finite_manifest_identity_01.py",
    "additional_13": "python/own_metadata_projection_01.py",
    "additional_14": "python/complete_inventory_consumer_01.py",
    "additional_15": "runtime/sdk300_entry_SourceOnlyRuntime_SOURCE09.py",
    "additional_16": "runtime/sdk300_runtime_guard_SOURCE03.py",
    "clock_bridge": "runtime/sdk300_clock_bridge_SOURCE01.py"
}
EXPECTED = ("test_owner_close_preserves_rows_and_all_closes",
            "test_owner_terminal_attempts_preserve_pending_object",
            "test_runtime_input_finalizer_controls",
            "test_fixture_input_finalizer_controls",
            "test_guard_restores_objects_and_closes_after_control",
            "test_old_io_close_preserves_ordinary_contract_and_controls",
            "test_namespace_fd_cleanup_preserves_pending_body",
            "test_distribution_fixture_primary_and_cleanup_selection",
            "test_project_fixture_primary_and_cleanup_selection",
            "test_complete_sources_compile_and_selected_contracts",)
FIELDS = ('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns')

def require(value, code):
    if not value:
        raise RuntimeError(code)

def frame(value):
    return tuple(getattr(value, field) for field in FIELDS)


@contextmanager
def registered_source(file,flags,held):
    fd,row=None,None
    try:
        fd=os.open(file,flags)
        row=(fd,file,None)
        yield row
    except BaseException as primary:
        if fd is not None and(row is None or not any(value is row for value in held)):
            try:os.close(fd)
            except BaseException as separate:primary.add_note('Separate source registration cleanup: '+type(separate).__name__)
        raise

def drain(errors):
    stack = ExitStack()
    def observe(_kind, error, _traceback):
        if error is not None:
            errors.append(error)
            return True
        return False
    stack.push(observe)
    return stack

def selected_error(*groups):
    for errors in groups:
        if len(errors):
            return errors[0]
    return None

def finalize_sources(held, result_class, tempdir, temporary, check):
    errors = []
    with drain(errors):
        unittest.TextTestRunner.resultclass = result_class
    with drain(errors):
        tempfile.tempdir = tempdir
    if temporary is not None:
        with drain(errors):
            temporary.cleanup()
    for fd,file,before in held:
        with drain(errors):
            require(before is not None and before == frame(os.fstat(fd)) == frame(file.lstat()), 'SDK_CLEANUP_GLOBAL_FINAL_SOURCE9')
    for fd,_file,_before in held:
        with drain(errors):
            os.close(fd)
    with drain(errors):
        check()
    return errors

def publish_result(report, evidence, bill):
    errors, fd, reference = [], None, None
    with drain(errors):
        payload = dict(report)
        payload['matrixPassed'] = payload.pop('passed')
        payload['publisherCompletionRequired'] = True
        encoded = (json.dumps(payload,sort_keys=True)+'\n').encode()
        require(len(encoded) <= 1048576, 'SDK_CLEANUP_REPORT_BOUND')
        output = evidence/'results.json'
        bill(0,1)
        fd = os.open(output,os.O_RDWR|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        at = 0
        while at < len(encoded):
            bill(0,1)
            count = os.write(fd,encoded[at:])
            require(count > 0,'SDK_CLEANUP_REPORT_WRITE')
            at += count
        bill(0,1)
        before = frame(os.fstat(fd))
        bill(0,3)
        require(os.pread(fd,len(encoded),0) == encoded and before == frame(os.fstat(fd)) == frame(output.lstat()), 'SDK_CLEANUP_REPORT_SAME_FD9')
        reference = {'artifact':str(output),'sha256':hashlib.sha256(encoded).hexdigest(),'sizeBytes':len(encoded)}
    if fd is not None:
        with drain(errors):
            bill(0,1)
        with drain(errors):
            os.close(fd)
    return errors, reference

def emit_summary(report, reference, publication_errors, bill):
    errors = []
    summary = {'passed':report['passed'] and not publication_errors,'expected':10,'testsRun':report.get('testsRun'),
               'publicationErrors':[{'type':type(error).__name__} for error in publication_errors],
               'failures':report.get('failures'),'errors':report.get('errors'),'skipped':report.get('skipped'),
               'cancelled':report.get('cancelled'),'unexecuted':report.get('unexecuted'),
               'started':report.get('started'),'ended':report.get('ended'),'successes':report.get('successes'),
               'postPublicationCounters':report.get('postPublicationCounters'),'result':reference}
    with drain(errors):
        bill()
        print(json.dumps(summary),flush=True)
    return errors

def run(evidence_directory):
    original_end = time.monotonic() + 20
    root = Path(__file__).resolve().parent / 'maintained-sdk-producer'
    require(os.name == 'posix' and hasattr(os, 'pread'), 'SDK_CLEANUP_POSIX_RUNTIME_REQUIRED')
    held, sources, native_results = [], {}, []
    # Fixed public matrix:198 files/66 families; reserve all fixture operations once.
    reads, observations, entries = 0, 20000, 1000
    report = {'kind':'caseops-maintained-sdk-cleanup10-v1','passed':False,'expected':list(EXPECTED),
              'started':[],'ended':[],'successes':[],'unexecuted':list(EXPECTED),'cancelled':None,
              'sourceOnly':True,'sdkProducerQualified':False,'native83Credit':False}
    original_result_class = unittest.TextTestRunner.resultclass
    original_tempdir = tempfile.tempdir
    body_errors, final_errors = [], []
    public_temporary = None
    evidence = Path(evidence_directory)
    require(evidence.is_absolute() and evidence.resolve() == evidence and not evidence.is_relative_to(root), 'SDK_CLEANUP_OWNED_EVIDENCE_PATH')
    evidence.mkdir(mode=0o700)

    def check():
        require(time.monotonic() < original_end, 'SDK_CLEANUP_ORIGINAL20_DEADLINE')
        require(reads <= 8388608 and observations <= 50000 and entries <= 10000, 'SDK_CLEANUP_ORIGINAL_READ_METADATA_BOUNDS')

    def read(reference, maximum):
        nonlocal reads, observations
        check()
        file = root / reference['name']
        require(not Path(reference['name']).is_absolute() and all(p not in ('','..','.') for p in reference['name'].split('/')), 'SDK_CLEANUP_FIXED_SOURCE_PATH')
        observations += 3
        with registered_source(file, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,held) as row:
            held.append(row)
        fd=row[0]
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == os.getuid() and before.st_nlink == 1
                and 0 < before.st_size == reference['sizeBytes'] <= maximum
                and frame(before) == frame(file.lstat()), 'SDK_CLEANUP_OWNED_SOURCE_DESCRIPTOR')
        require(before.st_size + 1 <= 8388608 - reads, 'SDK_CLEANUP_SOURCE_READ_PREBOUND')
        reads += before.st_size + 1
        raw = os.pread(fd, before.st_size, 0)
        require(len(raw) == before.st_size and os.pread(fd,1,before.st_size) == b'', 'SDK_CLEANUP_SOURCE_EOF')
        observations += 2
        require(hashlib.sha256(raw).hexdigest() == reference['sha256']
                and frame(before) == frame(os.fstat(fd)) == frame(file.lstat()), 'SDK_CLEANUP_SAME_FD_SOURCE_SHA9')
        held[-1] = (fd,file,frame(before))
        return raw

    class NativeResult(original_result_class):
        def __init__(self,*args,**kwargs):
            super().__init__(*args,**kwargs)
            native_results.append(self)
        def identity(self,test):
            require(type(test).__name__ == 'CleanupControls', 'SDK_CLEANUP_NATIVE_CLASS')
            name = test._testMethodName
            require(name in EXPECTED, 'SDK_CLEANUP_NATIVE_ID')
            return name
        def startTest(self,test):
            value = super().startTest(test)
            report['started'].append(self.identity(test))
            return value
        def stopTest(self,test):
            value = super().stopTest(test)
            report['ended'].append(self.identity(test))
            return value
        def addSuccess(self,test):
            value = super().addSuccess(test)
            report['successes'].append(self.identity(test))
            return value

    try:
        with drain(body_errors):
            catalogue = json.loads(read({'name':'source-catalogue.json','sha256':CATALOGUE_SHA,'sizeBytes':CATALOGUE_SIZE},131072))
            rows = catalogue['files']
            require(type(rows) is list and len({row['name'] for row in rows}) == len(rows), 'SDK_CLEANUP_UNIQUE_CATALOGUE')
            by_name = {row['name']:row for row in rows}
            require(len(SOURCE_PATHS) == 18 and len(set(SOURCE_PATHS.values())) == 18, 'SDK_CLEANUP_EXACT18_PATHS')
            for key,name in SOURCE_PATHS.items():
                row = by_name[name]
                require(type(row['sizeBytes']) is int and 0 < row['sizeBytes'] <= 32768
                        and type(row['sha256']) is str and len(row['sha256']) == 64, 'SDK_CLEANUP_CATALOGUE_REFERENCE')
                sources[key] = {'path':str(root/name),'sha256':row['sha256'],'sizeBytes':row['sizeBytes']}
            fixture_row = by_name[FIXTURE_NAME]
            require(fixture_row['sha256'] == FIXTURE_SHA and fixture_row['sizeBytes'] == FIXTURE_SIZE, 'SDK_CLEANUP_EXACT_FIXTURE')
            raw = read(fixture_row,32768)
            tree = ast.parse(raw, str(root/FIXTURE_NAME))
            assignments = [node for node in tree.body if type(node) is ast.Assign and any(type(t) is ast.Name and t.id == 'NATIVE_IDS' for t in node.targets)]
            classes = [node for node in tree.body if type(node) is ast.ClassDef and node.name == 'CleanupControls']
            require(len(assignments) == len(classes) == 1, 'SDK_CLEANUP_UNIQUE_NATIVE_INVENTORY')
            literal_ids = ast.literal_eval(assignments[0].value)
            methods = [node.name for node in classes[0].body if type(node) is ast.FunctionDef and node.name.startswith('test_')]
            require(tuple(literal_ids) == EXPECTED and len(methods) == len(set(methods)) == 10 and set(methods) == set(EXPECTED), 'SDK_CLEANUP_EXACT10_SOURCE_IDS')
            scope = {'__name__':'caseops_cleanup10_fixture','__file__':str(root/FIXTURE_NAME)}
            exec(compile(raw,str(root/FIXTURE_NAME),'exec'),scope)
            public_temporary = tempfile.TemporaryDirectory(prefix='public-',dir=evidence)
            tempfile.tempdir = public_temporary.name
            unittest.TextTestRunner.resultclass = NativeResult
            native = scope['run_preflight']({'sourceRoot':str(root),'sources':sources},original_end)
            report['matrix'] = native
            require(len(native_results) == 1, 'SDK_CLEANUP_ONE_NATIVE_RESULT')
            result = native_results[0]
            report.update(testsRun=result.testsRun,failures=len(result.failures),errors=len(result.errors),skipped=len(result.skipped),
                          expectedFailures=len(result.expectedFailures),unexpectedSuccesses=len(result.unexpectedSuccesses),
                          unexecuted=sorted(set(EXPECTED)-set(report['started'])))
            complete = report['started'] == report['ended'] == report['successes'] == list(EXPECTED)
            report['cancelled'] = 0 if complete else None
            require(complete and result.testsRun == 10 and not result.failures and not result.errors and not result.skipped
                    and not result.expectedFailures and not result.unexpectedSuccesses and native['passed'] is True
                    and native['checks'] == [{'id':name,'passed':True} for name in EXPECTED], 'SDK_CLEANUP_COMPLETE_NATIVE10_REQUIRED')
            reads += native['readBytes']
            observations += native['metadataObservations']
            check()
            report['passed'] = True
    finally:
        observations += 3 * len(held)
        with drain(final_errors):
            check()
        drained = finalize_sources(held,original_result_class,original_tempdir,public_temporary,check)
        final_errors.extend(drained)
    has_primary = len(body_errors) != 0
    if has_primary:
        report['failure'] = {'type':type(body_errors[0]).__name__}
    if len(native_results) == 1:
        observed = native_results[0]
        complete_ends = report['started'] == report['ended'] == list(EXPECTED)
        report.update(testsRun=observed.testsRun,failures=len(observed.failures),errors=len(observed.errors),
                      skipped=len(observed.skipped),expectedFailures=len(observed.expectedFailures),unexpectedSuccesses=len(observed.unexpectedSuccesses),
                      unexecuted=sorted(set(EXPECTED)-set(report['started'])),cancelled=0 if complete_ends else None)
    # Prepay the complete artifact/readback slot before publication, without refund.
    reads += 1048576
    with drain(final_errors):
        check()
    report.update(readBytes=reads,metadataObservations=observations,entries=entries,publicFixtureMetadataReservation=20000,sourceDescriptors=len(held),
                  finalErrors=[{'type':type(error).__name__} for error in final_errors],sourceCatalogueSha256=CATALOGUE_SHA,
                  completeFixtureSourceIds=list(EXPECTED),originalBodySeconds=20)
    report['passed'] = report['passed'] and not has_primary and not final_errors
    def bill(byte_count=0, metadata_count=0):
        nonlocal reads, observations
        reads += byte_count
        observations += metadata_count
        check()
    publication_errors, reference = publish_result(report,evidence,bill)
    report['postPublicationCounters'] = {'readBytes':reads,'metadataObservations':observations,'entries':entries}
    stdout_errors = emit_summary(report,reference,publication_errors,bill)
    pending = selected_error(body_errors,final_errors,publication_errors,stdout_errors)
    if pending is not None:
        raise pending
    require(report['passed'],'SDK_CLEANUP_NOT_COMPLETE')
    return report

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--evidence-directory',required=True)
    args = parser.parse_args()
    run(args.evidence_directory)
