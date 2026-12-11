"""Source guards for the 2026-12-05 CodeQL code-scanning repairs (#947-#970)."""

from __future__ import annotations

import ast
import unittest
from collections import defaultdict
from pathlib import Path

SRC_ROOT = Path(__file__).resolve().parents[1] / "src"
PKG_ROOT = SRC_ROOT / "caseops_api"

ACYCLIC_MODULES = frozenset(
    {
        "caseops_api.db.models",
        "caseops_api.db.matter_document_visibility",
        "caseops_api.services.matters",
        "caseops_api.services.matter_document_removal",
        "caseops_api.services.compliance_extraction",
        "caseops_api.services.workspace_assistant",
        "caseops_api.services.workspace_assistant_matter_modules",
    }
)


def _import_sccs() -> list[list[str]]:
    modules: dict[str, Path] = {}
    for path in PKG_ROOT.rglob("*.py"):
        if "__pycache__" in path.parts:
            continue
        module = path.relative_to(SRC_ROOT).with_suffix("").as_posix().replace("/", ".")
        if module.endswith(".__init__"):
            module = module[: -len(".__init__")]
        modules[module] = path

    edges: dict[str, set[str]] = defaultdict(set)
    for module, path in modules.items():
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name in modules and alias.name != module:
                        edges[module].add(alias.name)
            elif isinstance(node, ast.ImportFrom):
                base = node.module or ""
                if node.level > 0:
                    parts = module.split(".")
                    if path.name != "__init__.py":
                        parts = parts[:-1]
                    if node.level > 1:
                        parts = parts[: -(node.level - 1)]
                    base = ".".join(parts + ([base] if base else []))
                if base in modules and base != module:
                    edges[module].add(base)
                for alias in node.names:
                    child = f"{base}.{alias.name}" if base else alias.name
                    if child in modules and child != module:
                        edges[module].add(child)

    counter = 0
    stack: list[str] = []
    on_stack: set[str] = set()
    index: dict[str, int] = {}
    lowlink: dict[str, int] = {}
    sccs: list[list[str]] = []

    def strongconnect(vertex: str) -> None:
        nonlocal counter
        index[vertex] = counter
        lowlink[vertex] = counter
        counter += 1
        stack.append(vertex)
        on_stack.add(vertex)
        for neighbor in sorted(edges.get(vertex, ())):
            if neighbor not in index:
                strongconnect(neighbor)
                lowlink[vertex] = min(lowlink[vertex], lowlink[neighbor])
            elif neighbor in on_stack:
                lowlink[vertex] = min(lowlink[vertex], index[neighbor])
        if lowlink[vertex] == index[vertex]:
            component: list[str] = []
            while True:
                member = stack.pop()
                on_stack.remove(member)
                component.append(member)
                if member == vertex:
                    break
            if len(component) > 1:
                sccs.append(sorted(component))

    for name in sorted(modules):
        if name not in index:
            strongconnect(name)
    return sccs


class TestCodeScanningRegressions20261205(unittest.TestCase):
    def test_repaired_modules_do_not_participate_in_import_cycles(self) -> None:
        offending = [scc for scc in _import_sccs() if ACYCLIC_MODULES & set(scc)]
        self.assertEqual(offending, [])

    def test_models_uses_document_visibility_installer(self) -> None:
        hooks_tree = ast.parse(
            (PKG_ROOT / "db" / "models" / "_hooks.py").read_text(encoding="utf-8")
        )
        hooks_used_names = {
            node.id
            for node in ast.walk(hooks_tree)
            if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)
        }
        self.assertIn("_document_visibility", hooks_used_names)

        init_tree = ast.parse(
            (PKG_ROOT / "db" / "models" / "__init__.py").read_text(encoding="utf-8")
        )
        init_used_names = {
            node.id
            for node in ast.walk(init_tree)
            if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)
        }
        self.assertIn("install_model_hooks", init_used_names)

    def test_matter_document_removal_exports_citing_inventories(self) -> None:
        tree = ast.parse(
            (PKG_ROOT / "services" / "matter_document_removal.py").read_text(encoding="utf-8")
        )
        exported: set[str] = set()
        for node in tree.body:
            if (
                isinstance(node, ast.Assign)
                and any(isinstance(t, ast.Name) and t.id == "__all__" for t in node.targets)
                and isinstance(node.value, (ast.List, ast.Tuple))
            ):
                exported.update(
                    elt.value
                    for elt in node.value.elts
                    if isinstance(elt, ast.Constant) and isinstance(elt.value, str)
                )
        self.assertIn("CITING_FOREIGN_KEYS", exported)
        self.assertIn("CITING_ID_REFERENCES", exported)

    def test_research_answers_does_not_assign_dead_default_focus(self) -> None:
        tree = ast.parse(
            (PKG_ROOT / "services" / "research_answers.py").read_text(encoding="utf-8")
        )
        dead_focus_assigns = [
            node.lineno
            for node in ast.walk(tree)
            if isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and node.targets[0].id == "focus"
            and isinstance(node.value, ast.Call)
            and isinstance(node.value.func, ast.Name)
            and node.value.func.id == "_Focus"
            and not node.value.args
            and not node.value.keywords
        ]
        self.assertEqual(dead_focus_assigns, [])


if __name__ == "__main__":
    unittest.main()
