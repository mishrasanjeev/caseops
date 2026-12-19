import React from "react";

const INTERNALS =
  React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
const FRAGMENT = Symbol.for("react.fragment");
const MEMO = Symbol.for("react.memo");
const FORWARD_REF = Symbol.for("react.forward_ref");
const CONTEXT = Symbol.for("react.context");
const PROVIDER = Symbol.for("react.provider");

function depsEqual(prev, next) {
  if (!prev || !next || prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return false;
  }
  return true;
}

/**
 * Lightweight zero-dependency React 19 synchronous hook/class tree renderer.
 * Supports full React 19 hook lifecycles, ErrorBoundary class components,
 * Context, Fragment, memo, forwardRef, and interactive press/changeText testing.
 */
export function renderTree(initialElement) {
  let rootElement = initialElement;
  let rootNode = null;
  let isUnmounted = false;
  let dirty = false;
  let renderInProgress = false;
  let idCounter = 0;

  // Map pathKey -> component instance state ({ type, hooks, effects, layoutEffects, classInst, errorState })
  const instances = new Map();
  let activePaths = new Set();
  const pendingLayoutEffects = [];
  const pendingEffects = [];
  const contextStack = new Map(); // contextObj -> stack of values

  function getContextValue(ctx) {
    const stack = contextStack.get(ctx);
    if (stack && stack.length > 0) return stack[stack.length - 1];
    return ctx._currentValue;
  }

  function scheduleRender() {
    if (isUnmounted) return;
    dirty = true;
    if (!renderInProgress) {
      renderNow();
    }
  }

  function renderFunction(type, props, pathKey, forwardRefArg) {
    activePaths.add(pathKey);
    let inst = instances.get(pathKey);
    if (!inst || inst.type !== type) {
      if (inst) cleanupInstance(inst);
      inst = {
        type,
        hooks: [],
        effects: [],
        layoutEffects: [],
      };
      instances.set(pathKey, inst);
    }

    let hookIndex = 0;
    const nextHook = (create) => {
      const idx = hookIndex++;
      if (idx >= inst.hooks.length) {
        inst.hooks.push(create());
      }
      return inst.hooks[idx];
    };

    const dispatcher = {
      useState(initial) {
        const slot = nextHook(() => ({
          value: typeof initial === "function" ? initial() : initial,
          setState: null,
        }));
        if (!slot.setState) {
          slot.setState = (next) => {
            const resolved = typeof next === "function" ? next(slot.value) : next;
            if (!Object.is(slot.value, resolved)) {
              slot.value = resolved;
              scheduleRender();
            }
          };
        }
        return [slot.value, slot.setState];
      },
      useReducer(reducer, initialArg, init) {
        const slot = nextHook(() => ({
          value: init ? init(initialArg) : initialArg,
          reducer,
          dispatch: null,
        }));
        slot.reducer = reducer;
        if (!slot.dispatch) {
          slot.dispatch = (action) => {
            const resolved = slot.reducer(slot.value, action);
            if (!Object.is(slot.value, resolved)) {
              slot.value = resolved;
              scheduleRender();
            }
          };
        }
        return [slot.value, slot.dispatch];
      },
      useRef(initial) {
        return nextHook(() => ({ current: initial }));
      },
      useMemo(factory, deps) {
        const slot = nextHook(() => ({ value: undefined, deps: null, initialized: false }));
        if (!slot.initialized || !deps || !depsEqual(slot.deps, deps)) {
          slot.value = factory();
          slot.deps = deps ?? null;
          slot.initialized = true;
        }
        return slot.value;
      },
      useCallback(fn, deps) {
        return dispatcher.useMemo(() => fn, deps);
      },
      useEffect(create, deps) {
        const slot = nextHook(() => ({ deps: undefined, cleanup: null, hasRun: false }));
        if (!slot.hasRun || !deps || !depsEqual(slot.deps, deps)) {
          pendingEffects.push({ inst, slot, create, deps });
        }
      },
      useLayoutEffect(create, deps) {
        const slot = nextHook(() => ({ deps: undefined, cleanup: null, hasRun: false }));
        if (!slot.hasRun || !deps || !depsEqual(slot.deps, deps)) {
          pendingLayoutEffects.push({ inst, slot, create, deps });
        }
      },
      useInsertionEffect(create, deps) {
        dispatcher.useLayoutEffect(create, deps);
      },
      useContext(ctx) {
        return getContextValue(ctx);
      },
      useId() {
        return nextHook(() => `:r${++idCounter}:`);
      },
      useTransition() {
        return [false, (fn) => fn()];
      },
      useDeferredValue(value) {
        return value;
      },
      useSyncExternalStore(subscribe, getSnapshot) {
        const slot = nextHook(() => ({
          subscribe: null,
          unsubscribe: null,
          getSnapshot,
        }));
        slot.getSnapshot = getSnapshot;
        if (slot.subscribe !== subscribe) {
          if (typeof slot.unsubscribe === "function") {
            try {
              slot.unsubscribe();
            } catch {
              // ignore
            }
          }
          slot.subscribe = subscribe;
          let lastValue = getSnapshot();
          slot.unsubscribe = subscribe(() => {
            const nextValue = slot.getSnapshot();
            if (!Object.is(lastValue, nextValue)) {
              lastValue = nextValue;
              scheduleRender();
            }
          });
          slot.cleanup = () => {
            if (typeof slot.unsubscribe === "function") {
              slot.unsubscribe();
              slot.unsubscribe = null;
            }
          };
        }
        return getSnapshot();
      },
      useImperativeHandle(ref, create, deps) {
        dispatcher.useLayoutEffect(() => {
          const val = create();
          if (typeof ref === "function") ref(val);
          else if (ref && typeof ref === "object") ref.current = val;
          return () => {
            if (typeof ref === "function") ref(null);
            else if (ref && typeof ref === "object") ref.current = null;
          };
        }, deps);
      },
      useDebugValue() {},
      useEffectEvent(fn) {
        const ref = dispatcher.useRef(fn);
        ref.current = fn;
        return dispatcher.useCallback((...args) => ref.current(...args), []);
      },
      useOptimistic(passthrough) {
        return [passthrough, () => {}];
      },
      use(usable) {
        if (usable && usable.$$typeof === CONTEXT) return getContextValue(usable);
        throw new Error("Unsupported use() value in test renderer");
      },
    };

    const prevH = INTERNALS.H;
    INTERNALS.H = dispatcher;
    let rendered;
    try {
      rendered = forwardRefArg !== undefined ? type(props, forwardRefArg) : type(props);
    } finally {
      INTERNALS.H = prevH;
    }
    return renderElement(rendered, `${pathKey}>0`);
  }

  function renderClass(Type, props, pathKey) {
    activePaths.add(pathKey);
    let inst = instances.get(pathKey);
    let prevProps = null;
    if (!inst || inst.type !== Type) {
      if (inst) cleanupInstance(inst);
      const classInst = new Type(props);
      classInst.props = props;
      classInst.setState = (updater) => {
        const patch = typeof updater === "function" ? updater(classInst.state, classInst.props) : updater;
        classInst.state = { ...classInst.state, ...patch };
        scheduleRender();
      };
      inst = { type: Type, classInst, mounted: false, hooks: [] };
      instances.set(pathKey, inst);
    } else {
      prevProps = inst.classInst.props;
      inst.classInst.props = props;
    }

    const classInst = inst.classInst;
    if (!inst.mounted) {
      inst.mounted = true;
      if (typeof classInst.componentDidMount === "function") {
        pendingLayoutEffects.push({
          inst,
          slot: { cleanup: null, hasRun: false },
          create: () => {
            classInst.componentDidMount();
            return () => classInst.componentWillUnmount?.();
          },
          deps: [],
        });
      }
    } else if (prevProps && typeof classInst.componentDidUpdate === "function") {
      const capturedPrev = prevProps;
      pendingLayoutEffects.push({
        inst,
        slot: { cleanup: null, hasRun: false },
        create: () => {
          classInst.componentDidUpdate(capturedPrev, classInst.state);
          return null;
        },
        deps: undefined,
      });
    }

    try {
      const rendered = classInst.render();
      return renderElement(rendered, `${pathKey}>c`);
    } catch (error) {
      if (typeof Type.getDerivedStateFromError === "function" || typeof classInst.componentDidCatch === "function") {
        if (typeof Type.getDerivedStateFromError === "function") {
          const patch = Type.getDerivedStateFromError(error);
          classInst.state = { ...classInst.state, ...patch };
        }
        classInst.componentDidCatch?.(error, { componentStack: pathKey });
        const fallback = classInst.render();
        return renderElement(fallback, `${pathKey}>err`);
      }
      throw error;
    }
  }

  function renderElement(el, pathKey) {
    if (el === null || el === undefined || typeof el === "boolean") {
      return null;
    }
    if (typeof el === "string" || typeof el === "number") {
      return String(el);
    }
    if (Array.isArray(el)) {
      return el.map((child, idx) => {
        const k = child && typeof child === "object" && child.key != null ? `k:${child.key}` : `i:${idx}`;
        return renderElement(child, `${pathKey}/${k}`);
      });
    }
    if (typeof el !== "object") return null;

    const { type, props = {}, key } = el;
    const nodePath = key != null ? `${pathKey}#${String(key)}` : pathKey;

    if (type === FRAGMENT) {
      return renderElement(props.children, `${nodePath}>f`);
    }
    if (typeof type === "string") {
      const children = renderElement(props.children, `${nodePath}>${type}`);
      const flatChildren = flattenNodes(children);
      return { type, props, children: flatChildren };
    }
    if (typeof type === "function") {
      if (type.prototype && type.prototype.isReactComponent) {
        return renderClass(type, props, nodePath);
      }
      return renderFunction(type, props, nodePath);
    }
    if (type && typeof type === "object") {
      if (type.$$typeof === MEMO) {
        return renderElement(React.createElement(type.type, props), `${nodePath}>m`);
      }
      if (type.$$typeof === FORWARD_REF) {
        return renderFunction(type.render, props, nodePath, props.ref ?? null);
      }
      if (type.$$typeof === CONTEXT || type.$$typeof === PROVIDER) {
        const ctx = type.$$typeof === PROVIDER ? type._context : type;
        const stack = contextStack.get(ctx) ?? [];
        stack.push(props.value);
        contextStack.set(ctx, stack);
        try {
          return renderElement(props.children, `${nodePath}>ctx`);
        } finally {
          stack.pop();
        }
      }
    }
    return null;
  }

  function flattenNodes(input) {
    const out = [];
    const visit = (item) => {
      if (item === null || item === undefined) return;
      if (Array.isArray(item)) item.forEach(visit);
      else out.push(item);
    };
    visit(input);
    return out;
  }

  function cleanupInstance(inst) {
    if (inst.hooks) {
      for (const h of inst.hooks) {
        if (h && typeof h.cleanup === "function") {
          try {
            h.cleanup();
          } catch {
            // Best-effort cleanup
          }
          h.cleanup = null;
        }
      }
    }
    if (inst.classInst && typeof inst.classInst.componentWillUnmount === "function") {
      try {
        inst.classInst.componentWillUnmount();
      } catch {
        // Best-effort cleanup
      }
    }
  }

  function runEffectQueue(queue) {
    while (queue.length > 0) {
      const item = queue.shift();
      if (typeof item.slot.cleanup === "function") {
        try {
          item.slot.cleanup();
        } catch {
          // Best-effort cleanup
        }
        item.slot.cleanup = null;
      }
      item.slot.deps = item.deps;
      item.slot.hasRun = true;
      const cleanup = item.create();
      item.slot.cleanup = typeof cleanup === "function" ? cleanup : null;
    }
  }

  function renderNow() {
    if (isUnmounted) return;
    let passes = 0;
    renderInProgress = true;
    try {
      do {
        dirty = false;
        activePaths = new Set();
        rootNode = {
          type: "ROOT",
          props: {},
          children: flattenNodes(renderElement(rootElement, "root")),
        };
        for (const [key, inst] of [...instances.entries()]) {
          if (!activePaths.has(key)) {
            cleanupInstance(inst);
            instances.delete(key);
          }
        }
        runEffectQueue(pendingLayoutEffects);
        runEffectQueue(pendingEffects);
        passes += 1;
      } while (dirty && passes < 40);
    } finally {
      renderInProgress = false;
    }
  }

  renderNow();

  function walk(node, predicate, out = []) {
    if (!node || typeof node !== "object") return out;
    if (node.type !== "ROOT" && predicate(node)) out.push(node);
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child, predicate, out);
    }
    return out;
  }

  function getText(node = rootNode) {
    if (node === null || node === undefined) return "";
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(getText).join("");
    if (typeof node === "object" && Array.isArray(node.children)) {
      return node.children.map(getText).join(" ").replace(/\s+/g, " ").trim();
    }
    return "";
  }

  async function flush(ticks = 6) {
    for (let i = 0; i < ticks; i++) {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (dirty) renderNow();
    }
  }

  return {
    get root() {
      return rootNode;
    },
    textContent(node = rootNode) {
      return getText(node);
    },
    findAll(predicate) {
      return walk(rootNode, predicate);
    },
    findAllByType(type) {
      return walk(rootNode, (n) => n.type === type);
    },
    findAllByTestId(testID) {
      return walk(rootNode, (n) => n.props?.testID === testID);
    },
    queryByTestId(testID) {
      return walk(rootNode, (n) => n.props?.testID === testID)[0] ?? null;
    },
    findByTestId(testID) {
      const found = walk(rootNode, (n) => n.props?.testID === testID)[0];
      if (!found) {
        throw new Error(`Unable to find element with testID="${testID}". Rendered text: ${getText().slice(0, 300)}`);
      }
      return found;
    },
    findAllByText(matcher) {
      const match =
        matcher instanceof RegExp
          ? (s) => matcher.test(s)
          : (s) => s.includes(String(matcher));
      return walk(rootNode, (n) => {
        if (n.type !== "Text" && n.type !== "ComposeText" && n.type !== "SwiftUIText") return false;
        return match(getText(n));
      });
    },
    queryByText(matcher) {
      return this.findAllByText(matcher)[0] ?? null;
    },
    findByText(matcher) {
      const found = this.findAllByText(matcher)[0];
      if (!found) {
        throw new Error(`Unable to find text matching ${String(matcher)}. Rendered text: ${getText().slice(0, 300)}`);
      }
      return found;
    },
    findPressableByLabel(matcher) {
      const match =
        matcher instanceof RegExp
          ? (s) => matcher.test(s)
          : (s) => s.includes(String(matcher));
      return (
        walk(rootNode, (n) => {
          const clickable =
            typeof n.props?.onPress === "function" && !n.props?.disabled;
          if (!clickable) return false;
          const label = String(n.props?.accessibilityLabel ?? "") + " " + getText(n);
          return match(label);
        })[0] ?? null
      );
    },
    async press(nodeOrTestId) {
      const node =
        typeof nodeOrTestId === "string"
          ? this.findByTestId(nodeOrTestId)
          : nodeOrTestId;
      if (!node || typeof node.props?.onPress !== "function") {
        throw new Error(`Node has no onPress handler: ${typeof nodeOrTestId === "string" ? nodeOrTestId : node?.type}`);
      }
      renderInProgress = true;
      let res;
      try {
        res = node.props.onPress({ stopPropagation() {}, preventDefault() {} });
      } finally {
        renderInProgress = false;
      }
      if (dirty) renderNow();
      if (res && typeof res.then === "function") await res;
      await flush(3);
    },
    async changeText(nodeOrTestId, value) {
      const node =
        typeof nodeOrTestId === "string"
          ? this.findByTestId(nodeOrTestId)
          : nodeOrTestId;
      if (!node || typeof node.props?.onChangeText !== "function") {
        throw new Error(`Node has no onChangeText handler: ${typeof nodeOrTestId === "string" ? nodeOrTestId : node?.type}`);
      }
      node.props.onChangeText(value);
      await flush(2);
    },
    rerender(nextElement) {
      rootElement = nextElement;
      renderNow();
    },
    flush,
    unmount() {
      isUnmounted = true;
      for (const inst of instances.values()) cleanupInstance(inst);
      instances.clear();
      rootNode = null;
    },
  };
}
