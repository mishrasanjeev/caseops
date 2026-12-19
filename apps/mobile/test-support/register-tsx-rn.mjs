import { createRequire, register } from "node:module";
import { getPackageMock } from "./rn-mocks.mjs";

if (typeof globalThis.__DEV__ === "undefined") {
  globalThis.__DEV__ = true;
}

const nodeRequire = createRequire(import.meta.url);
if (typeof globalThis.require !== "function") {
  globalThis.require = (id) => {
    if (/\.(ttf|otf|png|jpe?g|gif|webp|svg|woff2?)(\?.*)?$/i.test(id)) {
      return 1;
    }
    const mocked = getPackageMock(id, /* optional */ true);
    if (mocked) return mocked;
    return nodeRequire(id);
  };
}

register(new URL("./tsx-rn-loader.mjs", import.meta.url));
