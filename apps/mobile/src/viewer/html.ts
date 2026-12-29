import { pdfjsAssets, pdfjsVersion } from "./generated/pdfjs-assets.ts";
import { decodeBase64 } from "./encoding.ts";
import { VIEWER_LIMITS } from "./contracts.ts";
import { rendererRuntimeSource } from "./generated/renderer-runtime-source.ts";

let cachedPdfWorker: string | null = null;
let cachedPdfLib: string | null = null;
let cachedPublicData: Readonly<Record<string, string>> | null = null;

function decodedPdfAsset(path: "legacy/build/pdf.worker.mjs" | "legacy/build/pdf.mjs"): string {
  if (path === "legacy/build/pdf.worker.mjs") {
    if (cachedPdfWorker === null) {
      cachedPdfWorker = new TextDecoder("utf-8", { fatal: true }).decode(
        decodeBase64(pdfjsAssets[path]),
      );
    }
    return cachedPdfWorker;
  }
  if (cachedPdfLib === null) {
    cachedPdfLib = new TextDecoder("utf-8", { fatal: true }).decode(
      decodeBase64(pdfjsAssets[path]),
    );
  }
  return cachedPdfLib;
}

function pdfPublicData(): Readonly<Record<string, string>> {
  if (!cachedPublicData) {
    cachedPublicData = Object.freeze(
      Object.fromEntries(
        Object.entries(pdfjsAssets).filter(
          ([path]) =>
            path.endsWith(".bcmap") ||
            /standard_fonts\/.*\.(?:pfb|ttf)$/.test(path),
        ),
      ),
    );
  }
  return cachedPublicData;
}

export function createViewerHtml(
  id: string,
  kind: "pdf" | "image" = "pdf",
): string {
  if (!/^[a-f0-9]{32}$/.test(id) || pdfjsVersion !== "6.4.299")
    throw new Error("Invalid viewer admission");
  const script = (code: string) => {
    if (/<\/script/i.test(code)) throw new Error("Unsafe renderer asset");
    return `<script type="module" nonce="${id}">${code}</script>`;
  };
  const includePdf = kind === "pdf";
  const config = JSON.stringify({
    id,
    limits: VIEWER_LIMITS,
    assets: includePdf ? pdfPublicData() : {},
  });
  const pdfScripts = includePdf
    ? `${script(decodedPdfAsset("legacy/build/pdf.worker.mjs"))}\n${script(decodedPdfAsset("legacy/build/pdf.mjs"))}\n`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${id}'; style-src 'nonce-${id}'; connect-src 'none'; img-src blob: data:; font-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; media-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Private document</title><style nonce="${id}">
html,body{margin:0;padding:0;background:#f7f8fa;color:#272934;font:16px/1.5 system-ui;letter-spacing:0}body{padding:12px}#content{position:relative;width:max-content;min-width:100%;}canvas{display:block;background:white}#page-text{position:absolute;top:0;left:0;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0;}#status{margin:12px}*[hidden]{display:none!important}
</style></head><body><p id="status" role="status">Opening private document</p><main id="content" hidden aria-label="Document page"><canvas id="page" role="img"></canvas><section id="page-text" aria-label="Embedded page text"></section></main>
${pdfScripts}${script(`(${rendererRuntimeSource})(${config});`)}
</body></html>`;
}
