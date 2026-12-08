// @vitest-environment node

import { readFileSync } from "node:fs";
import { URL } from "node:url";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(
  new URL("../../../tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts", import.meta.url), "utf8",
);
const ast = ts.createSourceFile("conversation-pagination.ts", source, ts.ScriptTarget.Latest, true);
const loops = ast.statements.filter(ts.isFunctionDeclaration).flatMap(fn =>
  fn.body?.statements.filter(ts.isForStatement).filter(loop => loop.condition?.getText(ast).includes(".isVisible()"))
    .map(loop => ({ fn, loop })) ?? []);
if (loops.length !== 1) throw new Error("Expected the one actual conversation pagination loop");
const { fn, loop } = loops[0];
const visibility = loop.condition?.getText(ast).match(/await (\w+)\.isVisible\(\)/);
if (!visibility || !fn.body) throw new Error("Missing actual pagination visibility guard");
const declarations = fn.body.statements.filter(statement => ts.isVariableStatement(statement)
  && statement.declarationList.declarations.some(declaration => ts.isIdentifier(declaration.name)
    && [visibility[1], "rows"].includes(declaration.name.text)));
if (declarations.length !== 2) throw new Error("Missing actual pagination locators");
const statements = [...declarations, loop].map(statement => statement.getText(ast)).join("\n");

function fixture(options: { withoutRenderWait?: boolean; status?: number; autoRender?: boolean; pages?: number } = {}) {
  let count = 25;
  let visible = true;
  let pending = false;
  let readsWhilePending = 0;
  const render = () => { count += 6; pending = false; visible = more.click.mock.calls.length < (options.pages ?? 1); };
  const rows = { count: vi.fn(async () => { if (pending) readsWhilePending += 1; return count; }) };
  const more = {
    isVisible: vi.fn(async () => visible),
    click: vi.fn(async () => {
      if (pending) throw new Error("Pagination re-entered before the response rendered");
      pending = true;
      if (options.autoRender) render();
    }),
  };
  const recent = { locator: vi.fn(() => rows), getByRole: vi.fn(() => more) };
  const response = { status: () => options.status ?? 200 };
  const page = { waitForResponse: vi.fn(async () => response) };
  let body = statements;
  if (options.withoutRenderWait) {
    const waits = loop.getText(ast).match(/await expect\.poll[^;]+;/g);
    if (waits?.length !== 1) throw new Error("Missing actual render wait counterfactual");
    body = body.replace(waits[0], "");
  }
  const context = vm.createContext({ recent, list: recent, more: "Show more conversations", page, URL, expect });
  vm.runInContext(ts.transpileModule(`async function run() { ${body} }`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, context);
  return { more, rows, page, render, pendingReads: () => readsWhilePending,
    run: () => (context as unknown as { run: () => Promise<void> }).run() };
}

describe("the dated conversation pagination loop", () => {
  it("waits for rendered rows after HTTP completion before checking the final button again", async () => {
    const f = fixture();
    const result = f.run();
    await vi.waitFor(() => expect(f.pendingReads()).toBeGreaterThan(0));
    expect(f.more.click).toHaveBeenCalledTimes(1);
    f.render();
    await result;
    expect(f.more.click).toHaveBeenCalledTimes(1);
    expect(f.more.isVisible).toHaveBeenCalledTimes(2);
  });

  it("rejects the prior response-only counterfactual before a second render", async () => {
    const f = fixture({ withoutRenderWait: true });
    await expect(f.run()).rejects.toThrow("Pagination re-entered before the response rendered");
    expect(f.more.click).toHaveBeenCalledTimes(2);
  });

  it("still traverses every non-final page", async () => {
    const f = fixture({ autoRender: true, pages: 3 });
    await f.run();
    expect(f.more.click).toHaveBeenCalledTimes(3);
    expect(await f.rows.count()).toBe(43);
  });

  it("keeps a failed page response fatal", async () => {
    const f = fixture({ status: 503 });
    await expect(f.run()).rejects.toThrow();
    expect(f.more.click).toHaveBeenCalledTimes(1);
    expect(f.pendingReads()).toBe(0);
  });
});
