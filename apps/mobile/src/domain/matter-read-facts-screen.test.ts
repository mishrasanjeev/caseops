import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import * as contracts from "./contracts.ts";
import { formatEnumLabel } from "./display-labels.ts";
import { createNoteSubmission, createRepository, readFailure } from "./repository.ts";
import { matterFixture, noteFixture, workspaceFixture } from "./test-fixtures.ts";

// Compose the real screen, resource hook, repository and DTO decoder. Replacing
// native primitives is source-level rendering evidence, never Appium or layout.
function screen(respond: () => unknown) {
  type Node = { type: any; props: any };
  const slots: any[] = [], effects: (() => void)[] = [];
  let index = 0, nodes: Node[] = [], visible = "", resource: any;
  const same = (a: unknown[], b: unknown[]) =>
    a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const react = {
    useState(initial: any) {
      const i = index++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], (value: any) => {
        slots[i] = typeof value === "function" ? value(slots[i]) : value;
      }];
    },
    useRef(initial: unknown) {
      const i = index++;
      return slots[i] ??= { current: initial };
    },
    useCallback(value: unknown, deps: unknown[]) {
      const i = index++, old = slots[i];
      if (!old || !same(old.deps, deps)) slots[i] = { deps, value };
      return slots[i].value;
    },
    useEffect(setup: () => (() => void) | undefined, deps: unknown[]) {
      const i = index++, old = slots[i];
      if (old && same(old.deps, deps)) return;
      slots[i] = { deps };
      effects.push(() => {
        old?.cleanup?.();
        slots[i].cleanup = setup();
      });
    },
  };
  const jsx = (type: any, props: any): Node => ({ type, props });
  const common = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": {
      ScrollView: "ScrollView",
      RefreshControl: "RefreshControl",
      Text: "Text",
      View: "View",
      Pressable: "Pressable",
    },
  };
  const controls = { NativeButton: "NativeButton", NativeSegments: "NativeSegments", NativeProgress: "NativeProgress" };
  const theme = {
    styles: {},
    colors: {},
    fonts: {},
    radii: {},
    cardShadow: {},
    target: 44,
  };
  const boundRegister = {
    RegisterHeader: ({ title, eyebrow, action }: any) => ({
      type: "View",
      props: {
        children: [
          eyebrow ? { type: "Text", props: { children: eyebrow } } : null,
          { type: "Text", props: { accessibilityRole: "header", children: title } },
          action ?? null,
        ],
      },
    }),
    SurfaceCard: ({ children, testID }: any) => ({ type: "View", props: { testID, children } }),
    SectionRule: ({ title }: any) => ({ type: "Text", props: { accessibilityRole: "header", children: title } }),
    StatusMarker: ({ status, label }: any) => ({ type: "Text", props: { children: label ?? status ?? "" } }),
    ActionChip: "ActionChip",
    FilterChipRow: "FilterChipRow",
    HorizontalTabStrip: "HorizontalTabStrip",
    ChamberIcon: "ChamberIcon",
    SkeletonRows: "SkeletonRows",
    SheetModal: ({ visible, children }: any) => (visible ? { type: "View", props: { children } } : null),
    eventKindColor: () => "#000",
    formatEnumLabel,
  };
  function load(relative: string, bindings: Record<string, any>) {
    const code = ts.transpileModule(readFileSync(new URL(relative, import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const mod = { exports: {} as any };
    new Function("require", "module", "exports", code)((name: string) => {
      assert.ok(Object.hasOwn(bindings, name), "Unexpected real screen dependency: " + name);
      return bindings[name];
    }, mod, mod.exports);
    return mod.exports;
  }
  const content = load("../components/Content.tsx", {
    ...common, "@expo/vector-icons/Ionicons": "Icon",
    "./NativeControls": controls, "./BoundRegister": boundRegister, "./theme": theme,
  });
  const realResource = load("../application/useResource.ts", {
    react, "../domain/repository": { readFailure },
  });
  const component = load("../application/screens/MatterScreen.tsx", {
    ...common, "../../components/NativeControls": controls,
    "../../components/Content": content,
    "../../components/BoundRegister": boundRegister,
    "../../components/theme": theme,
    "../../domain/contracts": contracts,
    "../../domain/quick-work": { quickEditable: () => assert.fail("Summary must not edit quick work") },
    "../../domain/repository": { mutationFailureMessage: () => "Failed" },
    "../useResource": {
      useResource(...args: unknown[]) {
        resource = realResource.useResource(...args);
        return resource; // Preserve the real hook's object and promises.
      },
    },
    "../types": {
      normalizeMatterSection: (section: string) =>
        section === "Summary"
          ? "Overview"
          : section === "Files"
            ? "Documents"
            : section === "Work"
              ? "Tasks"
              : section,
    },
    "./CourtIntelScreens": { HearingVcLinkPanel: () => null },
    "./FilesScreen": { FilesScreen: () => assert.fail("Summary must not enter file work") },
    "./MatterExtendedTabs": {
      MatterBillingPanel: () => assert.fail("Summary must not enter billing"),
      MatterCommsPanel: () => assert.fail("Summary must not enter comms"),
      MatterNoticesInline: () => assert.fail("Summary must not enter notices"),
      MatterStatutesPanel: () => assert.fail("Summary must not enter statutes"),
      MatterStrategyAiPanel: () => assert.fail("Summary must not enter strategy"),
      MatterTimelinePanel: () => assert.fail("Summary must not enter timeline"),
    },
  }).MatterScreen;
  const calls: { path: string; method?: string }[] = [];
  const repository = createRepository(async <T>(path: string, init?: RequestInit) => {
    calls.push({ path, method: init?.method });
    assert.equal(path, "/api/matters/matter-test/workspace");
    assert.equal(init?.method, undefined);
    assert.ok(init?.signal instanceof AbortSignal);
    return respond() as T;
  });
  function visit(value: any): void {
    if (Array.isArray(value)) return value.forEach(visit);
    if (typeof value === "string" || typeof value === "number") visible += String(value);
    else if (value && typeof value === "object") {
      if (typeof value.type === "function") visit(value.type(value.props));
      else { nodes.push(value); visit(value.props?.children); }
    }
  }
  function render() {
    index = 0; nodes = []; visible = "";
    visit(component({
      repository, matterId: "matter-test", initialSection: "Summary",
      canWrite: false, files: {},
      addNote: () => assert.fail("No editor action was admitted"),
      openDraft: () => assert.fail("No draft action was admitted"),
      openQuickWork: () => assert.fail("No quick work was admitted"),
      openCounsel: () => {}, openRecommendations: () => {}, openHearingPack: () => {},
      onSectionChange: () => {},
    }));
    for (const effect of effects.splice(0)) effect();
  }
  return {
    render,
    async settle() { render(); await new Promise<void>(resolve => setImmediate(resolve)); render(); },
    text: () => visible,
    textNodes: () => nodes.filter(node => node.type === "Text"
      && typeof node.props.children === "string").map(node => node.props.children as string),
    fact(id: string) {
      const node = nodes.find(node => node.props?.testID === id);
      assert.ok(node, id);
      return node.props.children as string;
    },
    reload() { resource.reload(); },
    calls,
    unmount() { for (const slot of slots) slot?.cleanup?.(); },
  };
}

function facts(overrides: Record<string, unknown> = {}) {
  return matterFixture({
    company_id: "company-test", claim_amount_minor: 12345,
    claim_currency: "INR", claim_amount_notes: "Recorded financial context",
    tags: [{ id: "tag-current", company_id: "company-test", name: "Current tag" }],
    ...overrides,
  });
}

test("Matter Summary displays every bounded tag and exact currency minor units without invented precision", async t => {
  const tags = Array.from({ length: 1000 }, (_, i) => ({
    id: "tag-" + i, company_id: "company-test", name: "न्याय tag " + i,
  }));
  const view = screen(() => workspaceFixture({ matter: facts({
    claim_amount_minor: Number.MAX_SAFE_INTEGER, claim_currency: "KWD", tags,
  }) }));
  t.after(() => view.unmount());
  await view.settle();
  assert.equal(view.fact("matter-claim-amount"), "KWD 9007199254740991 minor units");
  assert.equal(view.fact("matter-claim-notes"), "Recorded financial context");
  assert.deepEqual(view.textNodes().filter(text => text.startsWith("न्याय tag ")),
    tags.map(tag => tag.name));
  assert.equal(view.calls.length, 1);
  assert.ok(view.calls.every(call => call.method === undefined));
});

test("Matter Summary distinguishes unavailable null zero and empty tags across a real resource reload", async t => {
  let matter = matterFixture();
  const view = screen(() => workspaceFixture({ matter }));
  t.after(() => view.unmount());
  await view.settle();
  assert.equal(view.fact("matter-claim-amount"), "Not available from this service");
  assert.match(view.text(), /TagsNot available from this service/);
  matter = facts({ claim_amount_minor: null, claim_amount_notes: null, tags: [] });
  view.reload(); view.render();
  assert.ok(!view.text().includes("Not available from this service"));
  await view.settle();
  assert.equal(view.fact("matter-claim-amount"), "Not recorded");
  assert.match(view.text(), /TagsNo tags/);
  matter = facts({ claim_amount_minor: 0, claim_currency: "JPY" });
  view.reload(); await view.settle();
  assert.equal(view.fact("matter-claim-amount"), "JPY 0 minor units");
  assert.match(view.text(), /Current tag/);
  assert.equal(view.calls.length, 3);
});

test("Matter Summary drops earlier tags and claims on denied or malformed reloads", async t => {
  let mode: "ready" | "denied" | "malformed" = "ready";
  const view = screen(() => {
    if (mode === "denied") throw { status: 403 };
    return workspaceFixture({ matter: facts(mode === "malformed" ? {
      claim_amount_minor: "invalid",
    } : {}) });
  });
  t.after(() => view.unmount());
  await view.settle();
  assert.match(view.text(), /Current tag/);
  for (const next of ["denied", "malformed"] as const) {
    mode = next; view.reload(); view.render();
    assert.ok(!view.text().includes("Current tag"));
    assert.ok(!view.text().includes("12345 minor units"));
    await view.settle();
    assert.ok(!view.text().includes("Current tag"));
    assert.match(view.text(), next === "denied" ? /Not available to this account/ : /Response could not be verified/);
  }
  assert.equal(view.calls.length, 3);
});

test("One actual note submission keeps its narrow request and reloaded web-managed facts", async () => {
  const matter = facts(), before = structuredClone(matter);
  const note = noteFixture({ body: "A single acknowledged note" });
  const calls: { path: string; init?: RequestInit }[] = [];
  const repository = createRepository(async <T>(path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (path.endsWith("/notes")) {
      assert.equal(init?.method, "POST");
      assert.deepEqual(JSON.parse(String(init.body)), {
        body: note.body, expected_lifecycle_version: 4,
      });
      return note as T;
    }
    assert.equal(init?.method, undefined);
    return (path.endsWith("/workspace")
      ? workspaceFixture({ matter, notes: [note] }) : matter) as T;
  });
  const operation = createNoteSubmission(repository, contracts.decodeMatter(matter), note.body);
  const result = await operation.save();
  assert.equal(result.state, "confirmed");
  if (result.state !== "confirmed") assert.fail("Expected actual confirmed result");
  assert.deepEqual(result.workspace.matter.claim, contracts.decodeMatter(before).claim);
  assert.deepEqual(result.workspace.matter.tags, contracts.decodeMatter(before).tags);
  assert.deepEqual(matter, before);
  assert.equal((await operation.save()).state, "unknown");
  assert.equal(calls.filter(call => call.init?.method === "POST").length, 1);
  assert.equal(calls.length, 3);
});

