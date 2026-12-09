import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, vi } from "vitest";

import { captureWorkerBaseline, restoreWorkerBaseline } from "./lib/vitest-worker-baseline";

// This file runs before every test file, and each worker now runs many files
// (`isolate: false` in vitest.config.ts). Start each one where a new fork did.
// Without the module reset, a component an earlier file imported is still bound
// to that file's vi.mock factories, so this file's mocks never reach it. Only
// Vite-evaluated modules run again; node_modules stay in Node's own cache.
vi.resetModules();

function returnToWorkerBaseline() {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  restoreWorkerBaseline();
}

// Each file hands the worker back after its own hooks have run: Vitest's module
// runner uses globals such as URL to load the next file, before this file runs
// for it. Repeating it here covers a file that stopped before its hooks ran.
afterAll(returnToWorkerBaseline);
returnToWorkerBaseline();

// @testing-library/react registers cleanup and React's act environment in hooks
// it adds when Node first loads it, which in a reused fork is the first file
// only. Register both for every file, as each fork's own import did.
afterEach(() => {
  cleanup();
});

const reactAct = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let previousReactActEnvironment: boolean | undefined;
beforeAll(() => {
  previousReactActEnvironment = reactAct.IS_REACT_ACT_ENVIRONMENT;
  reactAct.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  reactAct.IS_REACT_ACT_ENVIRONMENT = previousReactActEnvironment;
});

// next/navigation is a runtime boundary; stub it so components that call
// useRouter / useParams / useSearchParams don't crash outside of a Next
// request context.
vi.mock("next/navigation", () => {
  const push = vi.fn();
  const replace = vi.fn();
  const refresh = vi.fn();
  const back = vi.fn();
  const forward = vi.fn();
  return {
    useRouter: () => ({ push, replace, refresh, back, forward }),
    useParams: () => ({}),
    useSearchParams: () => new URLSearchParams(),
    usePathname: () => "/",
    redirect: vi.fn(),
  };
});

// Next's font-loader shims: tests don't need real font files.
vi.mock("next/font/google", () => ({
  Atkinson_Hyperlegible: () => ({ variable: "" }),
  Libre_Caslon_Text: () => ({ variable: "" }),
  JetBrains_Mono: () => ({ variable: "" }),
}));

// Keep ResizeObserver + matchMedia available inside jsdom for Radix
// primitives and TanStack Table.
if (typeof window !== "undefined") {
  window.ResizeObserver =
    window.ResizeObserver ||
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };

  if (!window.matchMedia) {
    window.matchMedia = (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
  }

  // Radix Select uses PointerEvent.hasPointerCapture which jsdom hasn't
  // implemented — stub it to keep the Select trigger happy in tests.
  if (typeof Element !== "undefined") {
    Element.prototype.hasPointerCapture =
      Element.prototype.hasPointerCapture || (() => false);
    Element.prototype.releasePointerCapture =
      Element.prototype.releasePointerCapture || (() => {});
    // scrollIntoView is used by Radix focus management; jsdom no-op.
    Element.prototype.scrollIntoView =
      Element.prototype.scrollIntoView || (() => {});
  }
}

// The first file's starting state, polyfills included, is what every later
// file in this worker is returned to.
captureWorkerBaseline();
