import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

// Aishwarya 2026-12-03 row 3: Delete on a team removed it at once. Nothing
// required a confirmation, so each surface decided for itself. This audit
// derives every destructive client function from lib/api/*.ts (a DELETE
// request, or a name that deletes, removes, revokes, archives, voids, cancels,
// retires, withdraws, disables, rejects, resets or releases) and fails when a
// component reaches one by any path other than the `onConfirm` of the shared
// <ConfirmDialog>. Reviewed exceptions below say why each is safe.

const webRoot = path.resolve(__dirname, "..");

const DESTRUCTIVE_NAME =
  /^(delete|remove|archive|revoke|void|cancel|retire|withdraw|disable|deactivate|dispose|purge|destroy|erase|discard|disconnect|unassign|unlink|detach|terminate|suspend|reject|reset|release)[A-Z]/;

/** Destructive although the name does not say so. */
const ALSO_DESTRUCTIVE: Record<string, string> = {
  commitEmployeeOffboarding:
    "Ends an employee's access and moves their open work; the preview step is the confirmation.",
  approveHoldRelease:
    "Lifts a legal hold, after which the held records follow normal retention and may be destroyed.",
};

/** Reviewed: the name matches a destructive verb but the call destroys nothing the user cannot restore. */
const NOT_DESTRUCTIVE: Record<string, string> = {
  resetEmployeePassword:
    "Issues a password reset link only; the employee's current password and sessions keep working until the link is used.",
  rejectContractTermSuggestion:
    "Records a review decision on a suggested contract term; the contract text is unchanged and the term can still be entered by hand.",
  rejectClientKyc:
    "Records a KYC review verdict with a typed reason; every document stays on file and the pack can be resubmitted for review.",
};

type Exception = {
  /** Why this path is safe without the shared dialog. */
  reason: string;
  /** Text that must stay in the file, so the exception dies with the control it relies on. */
  evidence: string;
  /** Unconfirmed paths this exception covers; a new one in the same file fails until reviewed. */
  paths: number;
};

/**
 * Reviewed call sites that may reach a destructive function without <ConfirmDialog>.
 * Key: `<file>::<api function>`. Every entry must still match a real call site.
 */
const ALLOWED: Record<string, Exception> = {
  // Row 6 (2026-12-03): matter document deletion owns a richer confirmation.
  "components/document/DeleteDocumentDialog.tsx::deleteMatterDocument": {
    reason: "Delete is the confirm button of the Delete document dialog, which lists every linked record and blocker from a fresh preview and stays disabled until a reason is typed; the document is retained, not destroyed.",
    evidence: "trimmedReason.length >= MIN_DELETE_REASON_LENGTH",
    paths: 1,
  },
  // Already confirmed by a bespoke step that states the consequence.
  "app/app/admin/employees/page.tsx::commitEmployeeOffboarding": {
    reason: "Commit is the second step of the Offboard employee dialog and stays disabled until a preview listing every reassigned and blocked record was generated for the chosen replacement.",
    evidence: "preview?.reassign_to?.membership_id === replacementId",
    paths: 1,
  },
  "app/app/clients/[id]/page.tsx::unassignClientFromMatter": {
    reason: "Unlink only opens an inline confirmation that states the consequence, with Keep linked and Unlink matter buttons.",
    evidence: "Keep linked",
    paths: 1,
  },
  "app/app/matters/[id]/billing/page.tsx::voidMatterInvoiceDraft": {
    reason: "Void draft opens an inline note saying the draft is kept as void and its time can be billed again, with Confirm void and Keep draft.",
    evidence: "Confirm void",
    paths: 1,
  },
  "components/app/MatterEthicalWallsCard.tsx::removeMatterEthicalWall": {
    reason: "Lift opens an inline group naming who regains access to which matter, with Confirm lift and Keep wall buttons.",
    evidence: "Keep wall",
    paths: 1,
  },
  "components/assistant/WorkspaceAssistant.tsx::deleteAssistantSession": {
    reason: "Confirmed by the Delete this conversation? dialog (Ram 2026-12-02 Bug-006), which states the retention copy; it closes at once and the header reports the outcome.",
    evidence: "Delete this conversation?",
    paths: 1,
  },
  "components/ip/IpDocumentWorkspace.tsx::retireIpDocument": {
    reason: "Retirement is its own panel: it lists every record relying on the document, blocks while any does, and needs a reason of 10+ characters; the file, versions and audit trail are kept.",
    evidence: "Reason for retiring",
    paths: 1,
  },
  "components/ip/IpMatterLinksPanel.tsx::retireIpDocketMatterLink": {
    reason: "Retire opens an inline reason field (8+ characters, audited) with Retire and Cancel buttons before anything is sent.",
    evidence: "At least 8 characters. Recorded in the audit trail.",
    paths: 1,
  },
  "components/matters/ManageTagsDialog.tsx::deleteMatterTag": {
    reason: "Delete opens an inline question saying the tag is removed from every matter that has it, with Delete tag and a cancel button.",
    evidence: "It is removed from every matter that has it.",
    paths: 1,
  },
  "components/matters/MatterClientsCard.tsx::unassignClientFromMatter": {
    reason: "Unlink opens an inline question naming the client and matter, with Keep linked and Unlink client buttons.",
    evidence: "Keep linked",
    paths: 1,
  },
  "components/teams/TeamMembersDialog.tsx::removeTeamMember": {
    reason: "One `change` mutation serves add, lead and remove (3 paths); only remove is destructive, and Remove first opens an inline question naming the member and the team, with Remove member and a cancel button.",
    evidence: "Remove member",
    paths: 3,
  },
  // A deliberate typed-input form is the confirmation.
  "app/account/security/page.tsx::disableMfa": {
    reason: "Disable MFA stays disabled until the user types a current authenticator or recovery code and an audit reason of 8+ characters; MFA can be enrolled again on the same page.",
    evidence: "disableReason.trim().length < 8",
    paths: 1,
  },
  "app/app/ip/page.tsx::releaseIpIncidentKillSwitch": {
    reason: "Release stays disabled until the incident is resolved and a release reason and evidence reference are typed; it lifts an automation stop with an audited reason and deletes nothing.",
    evidence: "releaseReason.trim().length >= 5",
    paths: 1,
  },
  "components/ip/IpDeadlineGovernanceCard.tsx::withdrawIpWorkingCalendar": {
    reason: "Withdraw stays disabled until a 5+ character reason is typed, and the hint beside it says the version is kept as withdrawn evidence and can no longer be activated.",
    evidence: "can no longer be activated",
    paths: 1,
  },
  "components/ip/SpecialistWorkflows.tsx::voidContractCost": {
    reason: "Voiding is a deliberate form: switch the action to void, pick the cost record, type a void reason and cite source evidence; the void is an append-only record.",
    evidence: "Void cost evidence",
    paths: 1,
  },
  // Reversible in place: the same surface puts it back with one action.
  "app/app/admin/billing/page.tsx::cancelBillingSubscription": {
    reason: "Cancels at the end of the paid period only; the same button becomes Reactivate at once and restores the subscription before the period ends.",
    evidence: "Reactivate",
    paths: 1,
  },
  "app/app/admin/employees/page.tsx::cancelEmployeeImport": {
    reason: "Discards an import preview that was never committed; no employee record was written and the same file can be uploaded again in the dialog.",
    evidence: "job.status === \"previewed\" && !commitResult",
    paths: 1,
  },
  "app/app/matters/imports/page.tsx::cancelMatterImport": {
    reason: "Cancels a validated import that was never committed; no matter was written and the file can be uploaded again on the same page.",
    evidence: "job.status === \"validated\"",
    paths: 1,
  },
  "app/app/admin/employees/page.tsx::revokeMatterAccess": {
    reason: "A per-matter Grant/Revoke toggle in the employee's access list; the same row offers Grant again at once and the revoked grant stays in the audit history.",
    evidence: "onGrant={() => grantMutation.mutate(row.matter_id)}",
    paths: 1,
  },
  "app/app/clients/[id]/page.tsx::archiveClient": {
    reason: "The same header button becomes Restore (unarchiveClient) at once, and the client's matters and records are untouched by archiving.",
    evidence: "client-unarchive",
    paths: 1,
  },
  "components/assistant/WorkspaceAssistant.tsx::archiveAssistantSession": {
    reason: "Clear scope archives and closes the conversation; it moves to Earlier conversations, where it can still be read, downloaded and continued as a new conversation with the same records, so nothing is lost.",
    evidence: "Clear scope",
    paths: 1,
  },
  "components/matters/MatterTagsSection.tsx::removeMatterTag": {
    reason: "Removes one tag chip from one matter; the tag picker beside it adds the same tag back and the tag itself is not deleted.",
    evidence: "assignMutation.mutate(value)",
    paths: 1,
  },
};

type ApiFunction = { name: string; file: string; reason: string };

function shippedSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return shippedSources(full);
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")
      ? [full]
      : [];
  });
}

function relative(file: string): string {
  return path.relative(webRoot, file).split(path.sep).join("/");
}

function parse(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/** Exported functions of one lib/api module that destroy, revoke or archive something. */
function destructiveApiFunctions(file: string, text: string): ApiFunction[] {
  const source = parse(file, text);
  const found: ApiFunction[] = [];
  const consider = (name: string, body: ts.Node | undefined) => {
    if (name in NOT_DESTRUCTIVE) return;
    const bodyText = body?.getText(source) ?? "";
    const reason = /method:\s*["']DELETE["']/.test(bodyText)
      ? "sends DELETE"
      : DESTRUCTIVE_NAME.test(name)
        ? "destructive verb"
        : ALSO_DESTRUCTIVE[name] ? "reviewed as destructive" : null;
    if (reason) found.push({ name, file, reason });
  };
  for (const statement of source.statements) {
    const exported = ts.canHaveModifiers(statement)
      && ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      consider(statement.name.text, statement.body);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer
          && (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))) {
          consider(declaration.name.text, declaration.initializer.body);
        }
      }
    }
  }
  return found;
}

type Finding = { api: string; line: number; via: string };

function isConfirmAttribute(node: ts.Node): boolean {
  if (!ts.isJsxAttribute(node) || node.name.getText() !== "onConfirm") return false;
  const element = node.parent.parent;
  return (ts.isJsxOpeningElement(element) || ts.isJsxSelfClosingElement(element))
    && element.tagName.getText() === "ConfirmDialog";
}

/** The name a function-like node is bound to, if it is a named helper or component. */
function boundName(node: ts.Node): string | null {
  if (ts.isFunctionDeclaration(node)) return node.name?.text ?? null;
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return null;
  let holder: ts.Node = node.parent;
  // const remove = useCallback(async () => ..., [deps])
  if (ts.isCallExpression(holder) && holder.expression.getText() === "useCallback") holder = holder.parent;
  if (ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name)) return holder.name.text;
  return null;
}

/** The function (or file) whose body can see a declaration made at `node`. */
function enclosingScope(node: ts.Node): ts.Node {
  let current = node.parent;
  while (current && !ts.isSourceFile(current) && !ts.isFunctionLike(current)) current = current.parent;
  return current ?? node.getSourceFile();
}

function isValueReference(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)) return false;
  if ((ts.isPropertyAccessExpression(parent) && parent.name === node)
    || (ts.isPropertyAssignment(parent) && parent.name === node)
    || (ts.isVariableDeclaration(parent) && parent.name === node)
    || (ts.isFunctionDeclaration(parent) && parent.name === node)
    || (ts.isParameter(parent) && parent.name === node)
    || (ts.isBindingElement(parent) && parent.name === node)
    || ts.isJsxAttribute(parent)
    || ts.isTypeReferenceNode(parent)
    || ts.isTypeQueryNode(parent)
    || ts.isQualifiedName(parent)) return false;
  return true;
}

/**
 * Every path from a component to a destructive API function that does not
 * pass through <ConfirmDialog onConfirm>. Follows the function into
 * useMutation results (only `.mutate`/`.mutateAsync` trigger them),
 * useCallback and named helpers; a component boundary or module scope with no
 * onConfirm on the way is a finding.
 */
function unconfirmedDestructiveCalls(file: string, text: string, destructive: Set<string>): Finding[] {
  const source = parse(file, text);
  const findings: Finding[] = [];
  const imported = new Map<string, string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (!statement.moduleSpecifier.text.startsWith("@/lib/api/")) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      const exportedName = (element.propertyName ?? element.name).text;
      if (destructive.has(exportedName)) imported.set(element.name.text, exportedName);
    }
  }
  if (imported.size === 0) return findings;

  const identifiers: ts.Identifier[] = [];
  const collect = (node: ts.Node) => {
    if (ts.isIdentifier(node)) identifiers.push(node);
    ts.forEachChild(node, collect);
  };
  collect(source);

  for (const [local, api] of imported) {
    // A carrier is visible only inside the function that declares it, so two
    // components that both name a mutation `remove` are followed separately.
    const queue: Array<{ name: string; kind: "function" | "mutation"; via: string; scope: ts.Node }> = [
      { name: local, kind: "function", via: api, scope: source },
    ];
    const seen = new Set<string>();
    while (queue.length > 0) {
      const carrier = queue.shift()!;
      const carrierKey = `${carrier.name}@${carrier.scope.pos}`;
      if (seen.has(carrierKey)) continue;
      seen.add(carrierKey);
      for (const identifier of identifiers) {
        if (identifier.text !== carrier.name || !isValueReference(identifier)) continue;
        if (identifier.pos < carrier.scope.pos || identifier.end > carrier.scope.end) continue;
        let trigger: ts.Node = identifier;
        if (carrier.kind === "mutation") {
          const access = identifier.parent;
          if (ts.isPropertyAccessExpression(access) && access.expression === identifier) {
            // State reads (isPending, variables, error, reset) are not triggers.
            if (!["mutate", "mutateAsync"].includes(access.name.text)) continue;
            trigger = access;
          }
          // Any other use (passed as a prop, destructured, aliased) lets the
          // mutation escape this file's view: it must happen inside onConfirm.
        }
        let node: ts.Node = trigger.parent;
        let resolved = false;
        while (!resolved) {
          if (ts.isSourceFile(node)) {
            findings.push({ api, line: source.getLineAndCharacterOfPosition(trigger.getStart()).line + 1, via: carrier.via });
            resolved = true;
          } else if (isConfirmAttribute(node)) {
            resolved = true;
          } else if (ts.isCallExpression(node) && node.expression.getText() === "useMutation"
            && ts.isVariableDeclaration(node.parent)) {
            const holder = node.parent.name;
            if (ts.isIdentifier(holder)) {
              queue.push({ name: holder.text, kind: "mutation", via: `${carrier.via} -> ${holder.text}`, scope: enclosingScope(node.parent) });
            } else if (ts.isObjectBindingPattern(holder)) {
              for (const element of holder.elements) {
                if (ts.isIdentifier(element.name)) {
                  queue.push({ name: element.name.text, kind: "function", via: `${carrier.via} -> ${element.name.text}`, scope: enclosingScope(node.parent) });
                }
              }
            }
            resolved = true;
          } else {
            const name = boundName(node);
            if (name !== null) {
              if (/^[A-Z]/.test(name)) {
                // A component rendered the trigger outside any confirmation.
                findings.push({ api, line: source.getLineAndCharacterOfPosition(trigger.getStart()).line + 1, via: carrier.via });
              } else {
                queue.push({ name, kind: "function", via: `${carrier.via} -> ${name}()`, scope: enclosingScope(node) });
              }
              resolved = true;
            } else {
              node = node.parent;
            }
          }
        }
      }
    }
  }
  return findings;
}

const apiFiles = readdirSync(path.join(webRoot, "lib/api"))
  .filter((name) => /\.ts$/.test(name) && !/\.test\.ts$/.test(name) && name !== "openapi-types.ts")
  .map((name) => `lib/api/${name}`);
const destructiveFunctions = apiFiles.flatMap((file) =>
  destructiveApiFunctions(file, readFileSync(path.join(webRoot, file), "utf8")));
const destructiveNames = new Set(destructiveFunctions.map((fn) => fn.name));

const callerSources = ["app", "components"]
  .flatMap((dir) => shippedSources(path.join(webRoot, dir)))
  .map((file) => ({ file: relative(file), text: readFileSync(file, "utf8") }));

const findings = callerSources.flatMap(({ file, text }) =>
  unconfirmedDestructiveCalls(file, text, destructiveNames).map((finding) => ({ file, ...finding })));
const findingKeys = [...new Set(findings.map((finding) => `${finding.file}::${finding.api}`))].sort();
const findingCounts = new Map<string, number>();
for (const finding of findings) {
  const key = `${finding.file}::${finding.api}`;
  findingCounts.set(key, (findingCounts.get(key) ?? 0) + 1);
}

const destructiveFixture = new Set(["deleteWidget", "revokeWidget"]);
const fixture = (body: string) =>
  `import { deleteWidget, revokeWidget as revoke } from "@/lib/api/endpoints";\n${body}`;

describe("destructive action audit (Aishwarya 2026-12-03)", () => {
  it("derives destructive client functions from DELETE requests and destructive names", () => {
    const derived = destructiveApiFunctions("lib/api/example.ts", [
      `export async function deleteThing(id: string) { await apiRequest(\`/api/things/\${id}\`, { method: "DELETE" }); }`,
      `export async function dropFromList(id: string) { await apiRequest(\`/api/l/\${id}\`, { method: "DELETE" }); }`,
      `export async function archiveThing(id: string) { return apiRequest(\`/api/things/\${id}/archive\`, { method: "POST" }); }`,
      `export const voidThing = (id: string) => apiRequest(\`/api/things/\${id}/void\`, { method: "POST" });`,
      `export async function updateThing(id: string) { return apiRequest(\`/api/things/\${id}\`, { method: "PATCH" }); }`,
      `async function deletePrivate() {}`,
    ].join("\n"));
    expect(derived.map((fn) => fn.name)).toEqual(["deleteThing", "dropFromList", "archiveThing", "voidThing"]);
    for (const name of ["deleteTeam", "removeTeamMember", "revokeMatterAccess", "voidMatterInvoiceDraft",
      "archiveClient", "removeMatterEthicalWall", "deleteAssistantSession", "commitEmployeeOffboarding"]) {
      expect(destructiveNames, name).toContain(name);
    }
    expect(destructiveNames.size).toBeGreaterThan(35);
  });

  it("flags every unconfirmed path and accepts the shared dialog's onConfirm", () => {
    const flagged = (body: string) =>
      unconfirmedDestructiveCalls("components/Fixture.tsx", fixture(body), destructiveFixture).map((f) => f.api);
    // The pre-fix Teams page: the row button fired the mutation.
    expect(flagged(`export function Page() {
      const deleteMutation = useMutation({ mutationFn: (id: string) => deleteWidget(id) });
      return <Row onDelete={() => deleteMutation.mutate("w1")} />;
    }`)).toEqual(["deleteWidget"]);
    // A direct call in an inline handler, under an alias.
    expect(flagged(`export function Page() { return <button onClick={() => void revoke("w1")}>Revoke</button>; }`))
      .toEqual(["revokeWidget"]);
    // A named helper reached from a click, and a passed-through mutationFn.
    expect(flagged(`export function Page() {
      async function removeIt() { await deleteWidget("w1"); }
      const m = useMutation({ mutationFn: revoke });
      return <><button onClick={removeIt}>Remove</button><button onClick={() => m.mutateAsync("w")}>R</button></>;
    }`)).toEqual(["deleteWidget", "revokeWidget"]);
    // useCallback and destructured mutate are followed too.
    expect(flagged(`export function Page() {
      const run = useCallback(async () => { await deleteWidget("w1"); }, []);
      const { mutate } = useMutation({ mutationFn: revoke });
      return <><button onClick={run}>Remove</button><button onClick={() => mutate("w")}>R</button></>;
    }`)).toEqual(["deleteWidget", "revokeWidget"]);
    // A dialog that is not the shared confirmation does not count.
    expect(flagged(`export function Page() {
      const m = useMutation({ mutationFn: deleteWidget });
      return <Dialog><DialogFooter><Button onClick={() => m.mutate("w")}>Delete</Button></DialogFooter></Dialog>;
    }`)).toEqual(["deleteWidget"]);
    // A mutation passed on as a prop or destructured escapes the audit's view: flagged.
    expect(flagged(`export function Page() {
      const m = useMutation({ mutationFn: deleteWidget });
      return <Row remover={m} />;
    }`)).toEqual(["deleteWidget"]);
    expect(flagged(`export function Page() {
      const m = useMutation({ mutationFn: revoke });
      const { mutate } = m;
      return <button onClick={() => mutate("w")}>Revoke</button>;
    }`)).toEqual(["revokeWidget"]);
    // A type query is not a call.
    expect(flagged(`type Remover = typeof deleteWidget; export function Page() { return null; }`)).toEqual([]);
    // Confirmed: through onConfirm, directly or via a helper; state reads are not triggers.
    expect(flagged(`export function Page() {
      const m = useMutation({ mutationFn: (id: string) => deleteWidget(id) });
      const revokeIt = () => revoke("w1");
      return <>
        <span>{m.isPending ? "Deleting" : ""}</span>
        <ConfirmDialog open title="t" description="d" confirmLabel="Delete widget" errorFallback="e"
          onConfirm={() => m.mutateAsync("w1")} onOpenChange={() => undefined} />
        <ConfirmDialog open title="t" description="d" confirmLabel="Revoke" errorFallback="e"
          onConfirm={revokeIt} onOpenChange={() => undefined} />
      </>;
    }`)).toEqual([]);
  });

  it("walks the shipped web source", () => {
    expect(callerSources.length).toBeGreaterThan(300);
    expect(callerSources.some((source) => source.file === "app/app/admin/teams/page.tsx")).toBe(true);
    expect(callerSources.some((source) => /\.test\.tsx?$/.test(source.file))).toBe(false);
  });

  it("reaches every destructive API function only through the shared confirmation or a reviewed exception", () => {
    expect(findingKeys.filter((key) => !(key in ALLOWED))).toEqual([]);
  });

  it("keeps each reviewed exception to the number of paths it was reviewed for", () => {
    const changed = Object.entries(ALLOWED)
      .filter(([key, { paths }]) => findingCounts.get(key) !== paths)
      .map(([key, { paths }]) => `${key}: reviewed ${paths}, found ${findingCounts.get(key) ?? 0}`);
    expect(changed, "a new unconfirmed path joined a reviewed exception; review it").toEqual([]);
  });

  it("keeps every reviewed exception live and justified", () => {
    for (const [key, { reason, evidence }] of Object.entries(ALLOWED)) {
      expect(reason.length, key).toBeGreaterThan(40);
      expect(findingKeys, `${key} no longer needs an exception; remove it`).toContain(key);
      const file = key.split("::")[0];
      const text = callerSources.find((source) => source.file === file)?.text ?? "";
      expect(text.includes(evidence), `${key} lost the control its exception relies on: ${evidence}`).toBe(true);
    }
    for (const [name, reason] of Object.entries({ ...ALSO_DESTRUCTIVE, ...NOT_DESTRUCTIVE })) {
      expect(reason.length, name).toBeGreaterThan(40);
      expect(apiFiles.some((file) => readFileSync(path.join(webRoot, file), "utf8").includes(`function ${name}(`)),
        `${name} no longer exists`).toBe(true);
    }
  });
});
