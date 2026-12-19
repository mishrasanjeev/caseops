import path from "node:path";
import { pathToFileURL } from "node:url";
import "./register-tsx-rn.mjs";

// In-process TSX/RN test runner (no --import CLI flag) so the repository's
// host-node-trust preload remains completely intact.
const targetFile = process.env.CASEOPS_TSX_TEST_FILE;
if (!targetFile) {
  throw new Error("CASEOPS_TSX_TEST_FILE must point to a .test.tsx file.");
}

await import(pathToFileURL(path.resolve(process.cwd(), targetFile)).href);
