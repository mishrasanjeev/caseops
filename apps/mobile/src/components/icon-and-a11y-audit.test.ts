import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "..");
const MOBILE_ROOT = path.resolve(SRC_ROOT, "..");
const BOUND_REGISTER_PATH = path.join(SRC_ROOT, "components", "BoundRegister.tsx");
const SCREENS_ROOT = path.join(SRC_ROOT, "application", "screens");

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Skip vendored multi-megabyte generated pdfjs asset bundles.
      if (entry.name === "generated") continue;
      walkSourceFiles(full, out);
    } else if (
      entry.isFile() &&
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.test\.(ts|tsx)$/.test(entry.name)
    ) {
      out.push(full);
    }
  }
  return out.sort();
}

function parseSource(filePath: string): ts.SourceFile {
  const text = fs.readFileSync(filePath, "utf8");
  return ts.createSourceFile(
    filePath,
    text,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function relFromMobile(filePath: string): string {
  return path.relative(MOBILE_ROOT, filePath).split(path.sep).join("/");
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function extractIconMap(sf: ts.SourceFile): Map<string, { family: string; name: string }> {
  const entries = new Map<string, { family: string; name: string }>();
  function visit(node: ts.Node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "ICON_MAP" &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const prop of node.initializer.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const key = ts.isStringLiteral(prop.name)
          ? prop.name.text
          : ts.isIdentifier(prop.name)
            ? prop.name.text
            : null;
        if (!key || !ts.isObjectLiteralExpression(prop.initializer)) continue;
        let family = "";
        let name = "";
        for (const inner of prop.initializer.properties) {
          if (!ts.isPropertyAssignment(inner) || !ts.isStringLiteral(inner.initializer)) continue;
          const innerKey = ts.isIdentifier(inner.name)
            ? inner.name.text
            : ts.isStringLiteral(inner.name)
              ? inner.name.text
              : "";
          if (innerKey === "family") family = inner.initializer.text;
          if (innerKey === "name") name = inner.initializer.text;
        }
        entries.set(key, { family, name });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return entries;
}

function collectStringLiterals(
  expr: ts.Expression,
  sf: ts.SourceFile,
  onLiteral: (value: string, node: ts.Node) => void,
): void {
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    onLiteral(expr.text, expr);
  } else if (ts.isConditionalExpression(expr)) {
    collectStringLiterals(expr.whenTrue, sf, onLiteral);
    collectStringLiterals(expr.whenFalse, sf, onLiteral);
  } else if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr)) {
    collectStringLiterals(expr.expression, sf, onLiteral);
  } else if (ts.isBinaryExpression(expr)) {
    if (
      expr.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
      expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      collectStringLiterals(expr.left, sf, onLiteral);
      collectStringLiterals(expr.right, sf, onLiteral);
    }
  }
}

test("every ChamberIcon / icon / leadingIcon / activeIcon string literal across apps/mobile/src resolves in ICON_MAP", () => {
  const brSf = parseSource(BOUND_REGISTER_PATH);
  const iconMap = extractIconMap(brSf);
  assert.ok(
    iconMap.size >= 100,
    `Expected complete ICON_MAP in BoundRegister.tsx, found only ${iconMap.size} entries`,
  );

  // Verify every ICON_MAP target glyph exists in its installed @expo/vector-icons glyphmap.
  const glyphDir = path.join(
    MOBILE_ROOT,
    "node_modules",
    "@expo",
    "vector-icons",
    "build",
    "vendor",
    "react-native-vector-icons",
    "glyphmaps",
  );
  if (fs.existsSync(glyphDir)) {
    const featherGlyphs = JSON.parse(
      fs.readFileSync(path.join(glyphDir, "Feather.json"), "utf8"),
    ) as Record<string, number>;
    const mciGlyphs = JSON.parse(
      fs.readFileSync(path.join(glyphDir, "MaterialCommunityIcons.json"), "utf8"),
    ) as Record<string, number>;
    const invalidTargets: string[] = [];
    for (const [key, glyph] of iconMap.entries()) {
      const ok =
        glyph.family === "feather"
          ? Object.hasOwn(featherGlyphs, glyph.name)
          : glyph.family === "mci"
            ? Object.hasOwn(mciGlyphs, glyph.name)
            : false;
      if (!ok) {
        invalidTargets.push(`${key} -> ${glyph.family}:${glyph.name}`);
      }
    }
    assert.deepEqual(
      invalidTargets,
      [],
      `Invalid target glyph names in ICON_MAP:\n${invalidTargets.join("\n")}`,
    );
  }

  const files = walkSourceFiles(SRC_ROOT);
  const missing: string[] = [];
  let checkedLiterals = 0;

  for (const filePath of files) {
    const sf = parseSource(filePath);
    const rel = relFromMobile(filePath);
    const recordIcon = (value: string, node: ts.Node) => {
      checkedLiterals += 1;
      if (!iconMap.has(value)) {
        missing.push(`${rel}:${lineOf(sf, node)} -> "${value}"`);
      }
    };

    function visit(node: ts.Node) {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(sf);
        for (const attr of node.attributes.properties) {
          if (!ts.isJsxAttribute(attr) || !attr.initializer) continue;
          const propName = attr.name.getText(sf);
          const isIconProp =
            ((tag === "ChamberIcon" || tag === "Ionicons") && propName === "name") ||
            propName === "icon" ||
            propName === "leadingIcon" ||
            propName === "activeIcon";
          if (!isIconProp) continue;
          if (ts.isStringLiteral(attr.initializer)) {
            recordIcon(attr.initializer.text, attr.initializer);
          } else if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
            collectStringLiterals(attr.initializer.expression, sf, recordIcon);
          }
        }
      }

      if (ts.isPropertyAssignment(node)) {
        const propName = ts.isIdentifier(node.name)
          ? node.name.text
          : ts.isStringLiteral(node.name)
            ? node.name.text
            : "";
        if (propName === "icon" || propName === "leadingIcon" || propName === "activeIcon") {
          collectStringLiterals(node.initializer, sf, recordIcon);
        }
      }

      // Also check functions explicitly annotated as returning IconName and Record<..., IconName> maps.
      if (
        ts.isFunctionDeclaration(node) &&
        node.type?.getText(sf) === "IconName" &&
        node.body
      ) {
        const visitReturn = (inner: ts.Node) => {
          if (ts.isReturnStatement(inner) && inner.expression) {
            collectStringLiterals(inner.expression, sf, recordIcon);
          }
          ts.forEachChild(inner, visitReturn);
        };
        visitReturn(node.body);
      }

      if (
        ts.isVariableDeclaration(node) &&
        node.type?.getText(sf).includes("IconName") &&
        node.initializer &&
        ts.isObjectLiteralExpression(node.initializer)
      ) {
        for (const prop of node.initializer.properties) {
          if (ts.isPropertyAssignment(prop)) {
            collectStringLiterals(prop.initializer, sf, recordIcon);
          }
        }
      }

      ts.forEachChild(node, visit);
    }

    visit(sf);
  }

  assert.ok(checkedLiterals > 50, `Expected icon scan to inspect >50 icon literals, saw ${checkedLiterals}`);
  assert.deepEqual(
    missing,
    [],
    `Unmapped mobile icon literals found (add to ICON_MAP in BoundRegister.tsx):\n${missing.join("\n")}`,
  );
});

test("every <Switch> JSX element across apps/mobile/src/**/*.tsx includes accessibilityLabel and accessibilityState", () => {
  const tsxFiles = walkSourceFiles(SRC_ROOT).filter((f) => f.endsWith(".tsx"));
  const violations: string[] = [];
  let switchCount = 0;

  for (const filePath of tsxFiles) {
    const sf = parseSource(filePath);
    const rel = relFromMobile(filePath);

    function visit(node: ts.Node) {
      if (
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        node.tagName.getText(sf) === "Switch"
      ) {
        switchCount += 1;
        let hasLabel = false;
        let hasState = false;
        for (const prop of node.attributes.properties) {
          if (!ts.isJsxAttribute(prop)) continue;
          const attrName = prop.name.getText(sf);
          if (attrName === "accessibilityLabel" && prop.initializer) {
            hasLabel = true;
          }
          if (attrName === "accessibilityState" && prop.initializer) {
            hasState = true;
          }
        }
        if (!hasLabel || !hasState) {
          const missingAttrs = [
            !hasLabel ? "accessibilityLabel" : null,
            !hasState ? "accessibilityState" : null,
          ]
            .filter(Boolean)
            .join(", ");
          violations.push(`${rel}:${lineOf(sf, node)} <Switch> missing ${missingAttrs}`);
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(sf);
  }

  assert.ok(switchCount >= 8, `Expected to audit at least 8 <Switch> elements, found ${switchCount}`);
  assert.deepEqual(
    violations,
    [],
    `Switch elements missing accessibility attributes:\n${violations.join("\n")}`,
  );
});

test("zero banned pipeline jargon strings appear in user-facing copy across apps/mobile/src/application/screens/", () => {
  const BANNED_JARGON = [
    "Partner HITL",
    "Runs & HITL",
    "DAG nodes",
    "Custom DAG",
    "automated DAG",
    "Workflow Steps (DAG)",
    "Map-Reduce",
  ];
  const screenFiles = walkSourceFiles(SCREENS_ROOT).filter((f) => f.endsWith(".tsx"));
  const violations: string[] = [];

  const checkCopy = (text: string, rel: string, sf: ts.SourceFile, node: ts.Node) => {
    for (const term of BANNED_JARGON) {
      if (text.includes(term)) {
        violations.push(`${rel}:${lineOf(sf, node)} contains banned jargon "${term}"`);
      }
    }
  };

  const USER_FACING_PROPS = new Set([
    "label",
    "title",
    "subtitle",
    "placeholder",
    "message",
    "eyebrow",
    "accessibilityLabel",
    "confirmLabel",
    "cancelLabel",
    "noteLabel",
    "notePlaceholder",
  ]);

  for (const filePath of screenFiles) {
    const sf = parseSource(filePath);
    const rel = relFromMobile(filePath);

    function visit(node: ts.Node) {
      if (ts.isJsxText(node)) {
        checkCopy(node.getText(sf), rel, sf, node);
      } else if (ts.isJsxAttribute(node) && node.initializer) {
        const attrName = node.name.getText(sf);
        if (attrName !== "testID") {
          if (ts.isStringLiteral(node.initializer)) {
            checkCopy(node.initializer.text, rel, sf, node.initializer);
          } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
            const visitExpr = (inner: ts.Node) => {
              if (
                ts.isStringLiteral(inner) ||
                ts.isNoSubstitutionTemplateLiteral(inner) ||
                ts.isTemplateHead(inner) ||
                ts.isTemplateMiddle(inner) ||
                ts.isTemplateTail(inner)
              ) {
                checkCopy(inner.text, rel, sf, inner);
              }
              ts.forEachChild(inner, visitExpr);
            };
            visitExpr(node.initializer.expression);
          }
        }
      } else if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
        if (
          ts.isStringLiteral(node.expression) ||
          ts.isNoSubstitutionTemplateLiteral(node.expression)
        ) {
          checkCopy(node.expression.text, rel, sf, node.expression);
        }
      } else if (ts.isPropertyAssignment(node)) {
        const propName = ts.isIdentifier(node.name)
          ? node.name.text
          : ts.isStringLiteral(node.name)
            ? node.name.text
            : "";
        if (USER_FACING_PROPS.has(propName)) {
          collectStringLiterals(node.initializer, sf, (text, litNode) => {
            checkCopy(text, rel, sf, litNode);
          });
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(sf);
  }

  assert.ok(screenFiles.length >= 15, `Expected to audit mobile screen files, found ${screenFiles.length}`);
  assert.deepEqual(
    violations,
    [],
    `User-facing pipeline jargon found in mobile screens:\n${violations.join("\n")}`,
  );
});
