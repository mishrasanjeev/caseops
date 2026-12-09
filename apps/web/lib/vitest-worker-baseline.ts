// One Vitest worker runs many test files (`isolate: false` in vitest.config.ts
// reuses each fork). A new fork used to give every file the same starting
// state; vitest.setup.ts calls restoreWorkerBaseline() after each file's own
// hooks, and again as the next file starts, so a reused worker still does. The
// baseline is the worker's state when its first file started, after
// vitest.setup.ts installed its polyfills.
//
// Restored: every own global property except Vitest's per-file `__vitest*`
// state, including values replaced through jsdom's global setters; the host
// objects test files patch with defineProperty or assignment (URL statics,
// Element and HTMLElement prototypes, navigator); cookies, storage, the page
// URL and the document apart from library styles. Timers and animation frames a
// file leaves pending are cancelled. Vitest itself restores spies after each
// file; vitest.setup.ts resets the module graph, fake timers and vi.stub* stubs.

const BASELINE = Symbol.for("caseops.vitest.workerBaseline");
const PENDING_CALLBACKS = Symbol.for("caseops.vitest.pendingCallbacks");

type GlobalEntry = { descriptor: PropertyDescriptor; value?: unknown; hasValue: boolean };
type ObjectSnapshot = { target: object; properties: Map<PropertyKey, PropertyDescriptor> };
type Baseline = {
  globals: Map<string, GlobalEntry>;
  objects: ObjectSnapshot[];
  href: string | null;
};
type JsdomInstance = { window: object; cookieJar: { removeAllCookiesSync(): void } };
type Timer = ReturnType<typeof setTimeout>;
type PendingCallbacks = { timers: Set<Timer>; clear: (timer: Timer) => void; lastFrame: number };
type TimerFunction = (...args: unknown[]) => unknown;
type FrameWindow = { requestAnimationFrame?: (callback: () => void) => number; cancelAnimationFrame?: (handle: number) => void };

const host = globalThis as typeof globalThis & {
  [BASELINE]?: Baseline;
  [PENDING_CALLBACKS]?: PendingCallbacks;
  jsdom?: JsdomInstance;
};

function isVitestState(key: string): boolean {
  return key.startsWith("__vitest");
}

function sameDescriptor(left: PropertyDescriptor, right: PropertyDescriptor): boolean {
  return left.get === right.get && left.set === right.set && Object.is(left.value, right.value)
    && left.writable === right.writable && left.enumerable === right.enumerable
    && left.configurable === right.configurable;
}

function patchedHostObjects(): object[] {
  const objects: object[] = [];
  if (typeof URL === "function") objects.push(URL);
  if (typeof Element === "function") objects.push(Element.prototype);
  if (typeof HTMLElement === "function") objects.push(HTMLElement.prototype);
  if (typeof navigator === "object" && navigator !== null) objects.push(navigator);
  return objects;
}

function snapshotObject(target: object): ObjectSnapshot {
  const properties = new Map<PropertyKey, PropertyDescriptor>();
  for (const key of Reflect.ownKeys(target)) {
    const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
    if (descriptor) properties.set(key, descriptor);
  }
  return { target, properties };
}

function restoreObject({ target, properties }: ObjectSnapshot): void {
  for (const key of Reflect.ownKeys(target)) {
    if (properties.has(key)) continue;
    const added = Reflect.getOwnPropertyDescriptor(target, key);
    if (added?.configurable) Reflect.deleteProperty(target, key);
  }
  for (const [key, descriptor] of properties) {
    const current = Reflect.getOwnPropertyDescriptor(target, key);
    if (current && sameDescriptor(current, descriptor)) continue;
    if (!current || current.configurable) Reflect.defineProperty(target, key, descriptor);
  }
}

// jsdom's window properties are accessors on the global whose setter keeps an
// override (`window.open = vi.fn()` leaves the descriptor unchanged), so their
// values are compared too. Other accessors are left unread: reading one of
// Node's lazy globals would load it.
function jsdomWindow(): object | null {
  const window = host.jsdom?.window;
  return typeof window === "object" && window !== null ? window : null;
}

function captureGlobals(): Map<string, GlobalEntry> {
  const globals = new Map<string, GlobalEntry>();
  const window = jsdomWindow();
  for (const key of Object.getOwnPropertyNames(globalThis)) {
    if (isVitestState(key)) continue;
    const descriptor = Reflect.getOwnPropertyDescriptor(globalThis, key);
    if (!descriptor) continue;
    const entry: GlobalEntry = { descriptor, hasValue: false };
    if (descriptor.get && descriptor.set && window && key in window) {
      try {
        entry.value = Reflect.get(globalThis, key);
        entry.hasValue = true;
      } catch {
        // A getter that throws has no value to restore; its descriptor still is.
      }
    }
    globals.set(key, entry);
  }
  return globals;
}

function restoreGlobals(globals: Map<string, GlobalEntry>): void {
  for (const [key, { descriptor, value, hasValue }] of globals) {
    const current = Reflect.getOwnPropertyDescriptor(globalThis, key);
    if (!current || !sameDescriptor(current, descriptor)) {
      if (!current || current.configurable) Reflect.defineProperty(globalThis, key, descriptor);
      else if (current.writable && "value" in descriptor) Reflect.set(globalThis, key, descriptor.value);
    }
    if (!hasValue) continue;
    let currentValue: unknown;
    try {
      currentValue = Reflect.get(globalThis, key);
    } catch {
      continue;
    }
    if (!Object.is(currentValue, value)) Reflect.set(globalThis, key, value);
  }
}

function resetDocument(href: string | null): void {
  if (typeof document === "undefined") return;
  host.jsdom?.cookieJar.removeAllCookiesSync();
  window.localStorage.clear();
  window.sessionStorage.clear();
  if (href !== null && window.location.href !== href) window.history.replaceState(null, "", href);
  // node_modules load once per worker, so a library's import-time <style> (sonner
  // adds one) is not added again for the next file; a new fork's import had it.
  for (const node of [...document.head.childNodes]) {
    if (node.nodeName !== "STYLE") node.remove();
  }
  document.body.replaceChildren();
  for (const element of [document.documentElement, document.head, document.body]) {
    for (const name of element.getAttributeNames()) element.removeAttribute(name);
  }
}

// A new fork ends with its file, so a timer still waiting then never ran in
// another file. In a reused fork it would fire later, during another file and
// against that file's mocks: lib/download.ts revokes a download's object URL
// 30 s after the click. The global timer functions are wrapped once, before the
// baseline is captured, so the baseline and Vitest's fake timers both restore
// the wrappers. Vitest's runner keeps the timers it saved before any setup file
// ran, so its own timeouts are not tracked. Unref'd timers are left running:
// they are process housekeeping Node does not wait for, and Node's own fetch
// (undici) keeps one for the whole process as its connection-timeout clock;
// cancelling it would stop fetch timeouts in every later file. A new fork made
// that clock again; a reused fork must keep it. A full run on 2026-12-06 cancelled 6,854
// timers, every one started by the file that had just ended (TanStack Query
// cache timers, download revokes, unanswered request deadlines, jsdom events),
// and found no unref'd timer other than undici's.
function trackPendingTimers(): PendingCallbacks {
  const timers = new Set<Timer>();
  const original = {
    setTimeout: globalThis.setTimeout as unknown as TimerFunction,
    setInterval: globalThis.setInterval as unknown as TimerFunction,
    clearTimeout: globalThis.clearTimeout as unknown as TimerFunction,
    clearInterval: globalThis.clearInterval as unknown as TimerFunction,
  };
  const schedule = (start: TimerFunction, repeats: boolean): TimerFunction => (callback, ...rest) => {
    if (typeof callback !== "function") return start(callback, ...rest);
    const timer = start(function (this: unknown, ...args: unknown[]) {
      if (!repeats) timers.delete(timer);
      return Reflect.apply(callback, this, args);
    }, ...rest) as Timer;
    timers.add(timer);
    return timer;
  };
  const cancel = (stop: TimerFunction): TimerFunction => (timer) => {
    timers.delete(timer as Timer);
    return stop(timer);
  };
  const wrappers: Record<keyof typeof original, TimerFunction> = {
    setTimeout: schedule(original.setTimeout, false),
    setInterval: schedule(original.setInterval, true),
    clearTimeout: cancel(original.clearTimeout),
    clearInterval: cancel(original.clearInterval),
  };
  for (const name of Object.keys(original) as (keyof typeof original)[]) {
    // Keep the originals' own properties, such as util.promisify.custom.
    for (const key of Reflect.ownKeys(original[name])) {
      const descriptor = Reflect.getOwnPropertyDescriptor(original[name], key);
      if (descriptor && key !== "length" && key !== "prototype") Reflect.defineProperty(wrappers[name], key, descriptor);
    }
    Reflect.set(globalThis, name, wrappers[name]);
  }
  return { timers, clear: (timer) => original.clearTimeout(timer), lastFrame: 0 };
}

// jsdom numbers animation frames in order and runs them from one interval that
// it stops only when no frame is waiting, so every frame requested since the
// last reset is cancelled, before that interval's timer is cleared.
function cancelPendingCallbacks(pending: PendingCallbacks): void {
  const window = jsdomWindow() as FrameWindow | null;
  if (typeof window?.requestAnimationFrame === "function" && typeof window.cancelAnimationFrame === "function") {
    const latest = window.requestAnimationFrame(() => undefined);
    for (let handle = pending.lastFrame + 1; handle <= latest; handle += 1) window.cancelAnimationFrame(handle);
    pending.lastFrame = latest;
  }
  for (const timer of pending.timers) {
    if (typeof timer.hasRef !== "function" || timer.hasRef()) pending.clear(timer);
  }
  pending.timers.clear();
}

/** Records the worker's starting state; later calls keep the first record. */
export function captureWorkerBaseline(): void {
  if (host[BASELINE]) return;
  const pending = trackPendingTimers();
  Object.defineProperty(host, PENDING_CALLBACKS, { value: pending, configurable: false, enumerable: false, writable: false });
  const baseline: Baseline = {
    globals: captureGlobals(),
    objects: patchedHostObjects().map(snapshotObject),
    href: typeof window === "undefined" ? null : window.location.href,
  };
  Object.defineProperty(host, BASELINE, { value: baseline, configurable: false, enumerable: false, writable: false });
}

/** Returns the worker to its recorded starting state; a no-op before capture. */
export function restoreWorkerBaseline(): boolean {
  const baseline = host[BASELINE];
  if (!baseline) return false;
  restoreGlobals(baseline.globals);
  // After the globals: jsdom starts and stops its frame interval through them.
  const pending = host[PENDING_CALLBACKS];
  if (pending) cancelPendingCallbacks(pending);
  for (const snapshot of baseline.objects) restoreObject(snapshot);
  resetDocument(baseline.href);
  return true;
}
