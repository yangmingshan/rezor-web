import { Fragment, type JSX, type ViewNode } from './jsx-runtime.ts'
import { isPure, PURE } from './runtime/values.ts'
import {
  abandonRoot,
  commitEffects,
  createInstance,
  flushAll,
  flushEffectsReporting,
  mountInstance,
  unmountRoot,
  updateInstance,
  type ComponentDef,
  type RootState,
} from './runtime/instance.ts'
import { RootProps } from './runtime/parts.ts'

export { Fragment, type JSX }
export type { ClassValue, EventHandler, Key, Ref, StyleValue, ViewNode } from './jsx-runtime.ts'
export {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type EffectCallback,
  type RefObject,
  type SetStateAction,
} from './runtime/hooks.ts'

declare const COMPONENT: unique symbol

/** A compiled component. Callable only in the type system, so it can be used as a JSX tag. */
export interface Component<P = {}> {
  (props: P): JSX.Element
  readonly [COMPONENT]: true
}

function notCompiled(what: string): never {
  throw new Error(`[rezor] ${what} was not compiled. Add @rezor/web/vite (or @rezor/web/babel) to your build.`)
}

/**
 * The snapshot type. `{ props?: never }` alone is a weak type (all-optional) and would
 * reject every snapshot that has no key in common with it, so the index signature is needed.
 */
export type SnapshotConstraint = { [key: string]: unknown; props?: never }

/**
 * Define a component from a `render` function (runs hooks, returns a snapshot)
 * and a `view` (a pure function of the snapshot written in JSX, compiled away).
 * The view returns an element, a fragment, a condition (`c ? <A /> : null`) or a
 * list (`xs.map((x) => <li key={x.id} />)`).
 */
export function component<P = {}, S extends SnapshotConstraint = {}>(
  render: (props: P) => S,
  view: ($: S & { props: P }) => ViewNode,
): Component<P> {
  void render
  void view
  return notCompiled('component()')
}

/**
 * Mark a function as pure: it may be called directly in render or in templates, and a
 * change of its reference causes a re-render (bindings that call it are re-evaluated,
 * a component receiving it as a prop re-renders).
 *
 * Unmarked functions may not be called directly in render or templates, and a change
 * of their reference causes no re-render (event handlers, callbacks for effects).
 *
 * Pure per reference: one reference, given the same arguments, always returns the same
 * result. It may read what it closes over, as long as all of it is in the useMemo deps
 * (so the reference changes whenever the result could), and nothing that changes behind
 * a stable reference (`ref.current`, `Date.now()`). Nothing checks this.
 *
 * Returns a marked copy; the original is left untouched. Not a hook: pair it with
 * useMemo for a stable reference.
 */
export function pure<F extends (...args: any[]) => any>(fn: F): F {
  if (isPure(fn)) return fn
  const marked = function (this: unknown, ...args: unknown[]) {
    return fn.apply(this, args)
  }
  Object.defineProperty(marked, PURE, { value: true })
  return marked as unknown as F
}

export { isPure }

export interface Root<P> {
  /**
   * Replace the root props and update synchronously. Props are compared by key, as for
   * any other component: a new unmarked function is not a change (the component keeps
   * a stable forwarder that calls the latest one), a new pure function is.
   */
  update(props: P): void
  unmount(): void
}

/**
 * Mount a component at the end of `container`. Layout effects run before this
 * returns; effects (useEffect) after the browser paints, or in flushSync().
 * `props` must be a plain object, as if spread onto the component.
 */
export function mount<P>(
  comp: Component<P>,
  container: Node,
  ...args: {} extends P ? [props?: P] : [props: P]
): Root<P> {
  flushEffectsReporting() // effects of earlier commits run before anything renders again
  const root: RootState = { i: null, dead: false, parent: container, prev: container.lastChild }
  const inst = createInstance(comp as unknown as ComponentDef, {}, root)
  root.i = inst
  // As if spread onto the component: compared by key, unmarked functions forwarded.
  const rootProps = new RootProps(args[0], { r: inst, p: null, v: undefined, i: -1, dv: false, di: false })
  inst.p = rootProps.out
  // If mounting (or the first commit) throws, nothing stays behind: the caller gets no root.
  try {
    mountInstance(inst, container, null)
    commitEffects()
  } catch (e) {
    abandonRoot(root)
    throw e
  }
  return {
    update(props) {
      if (root.dead) return
      flushEffectsReporting()
      const changed = rootProps.set(props)
      if (!changed) return
      inst.p = rootProps.out
      try {
        updateInstance(inst, changed)
      } catch (e) {
        abandonRoot(root)
        throw e
      }
      commitEffects()
    },
    unmount() {
      if (root.dead) return
      flushEffectsReporting() // a queued effect runs, then its cleanup
      unmountRoot(root)
    },
  }
}

/**
 * Apply pending state updates and run the effects they cause, and the effects
 * still queued from earlier commits, synchronously.
 */
export function flushSync<T = void>(fn?: () => T): T {
  const result = fn ? fn() : (undefined as T)
  flushAll()
  return result
}
