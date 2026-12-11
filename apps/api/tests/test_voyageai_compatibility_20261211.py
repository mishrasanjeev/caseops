"""Bind the local VoyageAI wheel and exercise its ordinary client without network."""

import base64
import hashlib
import json
import struct
import sys
import tomllib
from importlib.metadata import distribution
from pathlib import Path
from types import ModuleType, SimpleNamespace
from zipfile import ZipFile

import pytest
import requests
from huggingface_hub import constants as hub_constants
from packaging.requirements import Requirement
from tokenizers import Tokenizer, models, pre_tokenizers

from tests.test_fpdf2_packaging_20261027 import ignored

API_ROOT = Path(__file__).resolve().parents[1]
VENDOR = API_ROOT / "vendor"
MANIFEST = VENDOR / "voyageai-0.3.7-1caseops1.json"


def test_runtime_wheel_is_pinned_and_has_no_required_contextualized_chunking_dependencies():
    lock = tomllib.loads((API_ROOT / "uv.lock").read_text(encoding="utf-8"))
    packages = {package["name"]: package for package in lock["package"]}
    absent = {"orjson", "langsmith", "langchain-core", "langchain-text-splitters"}
    assert absent.isdisjoint(packages)
    provenance = json.loads(MANIFEST.read_text(encoding="utf-8"))
    artifact = provenance["rebuilt"]
    assert packages["voyageai"]["source"] == {"path": f"vendor/{artifact['filename']}"}
    wheel = VENDOR / artifact["filename"]
    payload = wheel.read_bytes()
    assert (len(payload), hashlib.sha256(payload).hexdigest()) == (
        artifact["bytes"], artifact["sha256"],
    )

    installed = distribution("voyageai")
    assert installed.version == packages["voyageai"]["version"] == "0.3.7"
    chunking_requirements = [
        requirement for value in installed.requires or () if
        (requirement := Requirement(value)).name == "langchain-text-splitters"
    ]
    assert chunking_requirements == [
        Requirement('langchain-text-splitters>=0.3.8; extra == "contextualized-chunking"'),
    ]
    expected = provenance["unchanged_members"] | {
        name: change["rebuilt_sha256"] for name, change in provenance["changed_members"].items()
    }
    with ZipFile(wheel) as archive:
        assert len(archive.namelist()) == len(expected)
        assert set(archive.namelist()) == set(expected)
        for name, digest in expected.items():
            assert hashlib.sha256(archive.read(name)).hexdigest() == digest
            if name.endswith("/RECORD"):
                continue  # Wheel installation rewrites RECORD for generated metadata and bytecode.
            assert hashlib.sha256(installed.locate_file(name).read_bytes()).hexdigest() == digest
    license_info = provenance["license"]
    assert license_info["spdx"] == "MIT"
    assert expected[license_info["path"]] == license_info["sha256"]


def test_wheel_and_mit_notice_reach_the_reviewed_api_image_context():
    root = API_ROOT.parents[1]
    provenance = json.loads(MANIFEST.read_text(encoding="utf-8"))
    names = (MANIFEST.name, provenance["rebuilt"]["filename"])
    for context in (".dockerignore", ".gcloudignore"):
        rules = (API_ROOT / context).read_text(encoding="utf-8")
        for name in names:
            source = f"vendor/{name}"
            assert not ignored(source, rules)
            assert ignored(source, rules + "\nvendor/\n")
    deploy = (root / "scripts/deploy-prod.sh").read_text(encoding="utf-8")
    assert "API_SOURCE_DIR=apps/api" in deploy
    assert "git status --porcelain --untracked-files=all --" in deploy
    assert '"${API_SOURCE_DIR}" "apps/web" package.json package-lock.json' in deploy
    attributes = (root / ".gitattributes").read_text(encoding="utf-8").splitlines()
    assert f"apps/api/vendor/{names[0]} text eol=lf" in attributes
    assert f"apps/api/vendor/{names[1]} -text" in attributes


def test_real_sdk_preserves_embedding_and_tokenization_without_chunking(monkeypatch, tmp_path):
    import voyageai

    requests_seen = []

    def synthetic_embedding_request(_session, method, url, **options):
        assert method == "post"
        assert url == "https://voyage-contract.invalid/v1/embeddings"
        assert options["headers"]["Authorization"] == "Bearer caseops-offline-fixture"
        assert options["timeout"] == 1.25
        requests_seen.append(json.loads(options["data"]))
        response = requests.Response()
        response.status_code = 200
        response.headers["Content-Type"] = "application/json"
        response._content = json.dumps({
            "object": "list",
            "data": [{
                "object": "embedding",
                "index": 0,
                "embedding": base64.b64encode(struct.pack("<ff", 0.25, 0.75)).decode(),
            }],
            "model": "voyage-4-large",
            "usage": {"total_tokens": 2},
        }).encode()
        return response

    monkeypatch.setitem(sys.modules, "langchain_text_splitters", None)
    monkeypatch.setattr(requests.Session, "request", synthetic_embedding_request)
    client = voyageai.Client(
        api_key="caseops-offline-fixture", base_url="https://voyage-contract.invalid/v1",
        max_retries=0, timeout=1.25,
    )
    result = client.embed(
        ["isolated example"], model="voyage-4-large", input_type="document", output_dimension=2,
    )
    assert result.embeddings == [[0.25, 0.75]]
    assert result.total_tokens == 2
    assert requests_seen == [{
        "input": ["isolated example"], "model": "voyage-4-large", "input_type": "document",
        "truncation": True, "output_dtype": None, "output_dimension": 2,
        "encoding_format": "base64",
    }]

    words = {"[UNK]": 0, "isolated": 1, "example": 2}
    local_tokenizer = Tokenizer(models.WordLevel(words, "[UNK]"))
    local_tokenizer.pre_tokenizer = pre_tokenizers.Whitespace()
    cache = tmp_path / "models--voyageai--voyage-4-large"
    revision = "a" * 40
    snapshot = cache / "snapshots" / revision
    snapshot.mkdir(parents=True)
    (cache / "refs").mkdir()
    (cache / "refs" / "main").write_text(revision, encoding="utf-8")
    local_tokenizer.save(str(snapshot / "tokenizer.json"))
    monkeypatch.setattr(hub_constants, "HF_HUB_CACHE", str(tmp_path))
    monkeypatch.setattr(hub_constants, "HF_HUB_OFFLINE", True)
    assert [item.ids for item in client.tokenize(["isolated example"], model="voyage-4-large")] == [
        [1, 2],
    ]
    assert len(requests_seen) == 1


def test_default_contextualized_chunker_loads_the_extra_only_when_used(monkeypatch):
    from voyageai.chunking import DEFAULT_CHUNK_SIZE, SEPARATORS, apply_chunking, default_chunk_fn

    monkeypatch.setitem(sys.modules, "langchain_text_splitters", None)
    assert apply_chunking([["before after"]], str.split) == [["before", "after"]]
    with pytest.raises(ImportError, match=r"voyageai\[contextualized-chunking\]"):
        default_chunk_fn()

    args_seen = []

    class SyntheticSplitter:
        def __init__(self, **options):
            args_seen.append(options)

        def create_documents(self, items):
            return [SimpleNamespace(page_content=item.upper()) for item in items]

    optional = ModuleType("langchain_text_splitters")
    optional.RecursiveCharacterTextSplitter = SyntheticSplitter
    monkeypatch.setitem(sys.modules, optional.__name__, optional)
    assert default_chunk_fn()("with the extra") == ["WITH THE EXTRA"]
    assert args_seen == [{
        "separators": SEPARATORS, "keep_separator": "end", "strip_whitespace": False,
        "chunk_size": DEFAULT_CHUNK_SIZE, "chunk_overlap": 0,
    }]
