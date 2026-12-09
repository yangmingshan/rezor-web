import { DEV } from './dev.ts'
import { isDead, R, scheduleUpdate, type EffectHook, type Instance } from './instance.ts'

function current(hook: string): Instance {
  const inst = R.cur
  if (!inst) throw new Error(`[rezor] ${hook} can only be called inside a component's render function.`)
  return inst
}

function slot<T>(hook: string, init: () => T): T {
  const inst = current(hook)
  const i = R.idx++
  if (i < inst.h.length) return inst.h[i] as T
  const s = init()
  inst.h.push(s)
  return s
}

function depsChanged(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
  if (!prev || !next || prev.length !== next.length) return true
  for (let i = 0; i < next.length; i++) if (!Object.is(prev[i], next[i])) return true
  return false
}

function assertNotRendering(): void {
  if (R.cur) {
    throw new Error('[rezor] Updating state during render is not supported. Move the update into an event handler or an effect.')
  }
}

// ---------------------------------------------------------------------------

export type SetStateAction<S> = S | ((prev: S) => S)
export type Dispatch<A> = (action: A) => void

interface StateHook<S> {
  v: S
  set: Dispatch<SetStateAction<S>>
}

export function useState<S>(initial: S | (() => S)): [S, Dispatch<SetStateAction<S>>]
export function useState<S = undefined>(): [S | undefined, Dispatch<SetStateAction<S | undefined>>]
export function useState<S>(initial?: S | (() => S)): [S, Dispatch<SetStateAction<S>>] {
  const inst = R.cur
  const h = slot('useState', (): StateHook<S> => {
    const hook: StateHook<S> = {
      v: typeof initial === 'function' ? (initial as () => S)() : (initial as S),
      set: (action) => {
        if (DEV) assertNotRendering()
        if (isDead(inst!)) return
        const v = typeof action === 'function' ? (action as (prev: S) => S)(hook.v) : action
        if (Object.is(v, hook.v)) return
        hook.v = v
        scheduleUpdate(inst!)
      },
    }
    return hook
  })
  return [h.v, h.set]
}

interface ReducerHook<S, A> {
  v: S
  r: (state: S, action: A) => S
  dispatch: Dispatch<A>
}

export function useReducer<S, A>(reducer: (state: S, action: A) => S, initialState: S): [S, Dispatch<A>]
export function useReducer<S, A, I>(reducer: (state: S, action: A) => S, initialArg: I, init: (arg: I) => S): [S, Dispatch<A>]
export function useReducer<S, A, I>(reducer: (state: S, action: A) => S, initialArg: I, init?: (arg: I) => S): [S, Dispatch<A>] {
  const inst = R.cur
  const h = slot('useReducer', (): ReducerHook<S, A> => {
    const hook: ReducerHook<S, A> = {
      v: init ? init(initialArg) : (initialArg as unknown as S),
      r: reducer,
      dispatch: (action) => {
        if (DEV) assertNotRendering()
        if (isDead(inst!)) return
        const v = hook.r(hook.v, action)
        if (Object.is(v, hook.v)) return
        hook.v = v
        scheduleUpdate(inst!)
      },
    }
    return hook
  })
  h.r = reducer
  return [h.v, h.dispatch]
}

export interface RefObject<T> {
  current: T
}

export function useRef<T>(initial: T): RefObject<T>
export function useRef<T>(initial: T | null): RefObject<T | null>
export function useRef<T = undefined>(): RefObject<T | undefined>
export function useRef<T>(initial?: T): RefObject<T | undefined> {
  return slot('useRef', () => ({ current: initial }))
}

interface MemoHook<T> {
  v: T
  deps: readonly unknown[] | undefined
}

export function useMemo<T>(factory: () => T, deps: readonly unknown[] | undefined): T {
  let fresh = false
  const h = slot('useMemo', (): MemoHook<T> => {
    fresh = true
    return { v: factory(), deps }
  })
  if (!fresh && depsChanged(h.deps, deps)) {
    h.v = factory()
    h.deps = deps
  }
  return h.v
}

export function useCallback<F extends (...args: any[]) => any>(fn: F, deps: readonly unknown[] | undefined): F {
  return useMemo(() => fn, deps)
}

function effect(hook: string, fn: () => unknown, deps: readonly unknown[] | undefined, layout: boolean): void {
  const inst = R.cur
  let fresh = false
  const h = slot(hook, (): EffectHook => {
    fresh = true
    const fx: EffectHook = { fn, deps, cleanup: undefined, pending: true, layout }
    inst!.fx.push(fx)
    return fx
  })
  if (!fresh && depsChanged(h.deps, deps)) {
    h.fn = fn
    h.deps = deps
    h.pending = true
  }
}

export type EffectCallback = () => void | (() => void)

export function useEffect(fn: EffectCallback, deps?: readonly unknown[]): void {
  effect('useEffect', fn, deps, false)
}

export function useLayoutEffect(fn: EffectCallback, deps?: readonly unknown[]): void {
  effect('useLayoutEffect', fn, deps, true)
}

/**
 * Returns a new wrapper on every render (deliberately unstable, like React) that
 * calls the latest `fn`. Use it inside effects; don't put it in deps.
 */
export function useEffectEvent<F extends (...args: any[]) => any>(fn: F): F {
  if (!R.cur) {
    if (DEV) console.warn('[rezor] useEffectEvent was called outside render; returning the callback unchanged.')
    return fn
  }
  const h = slot('useEffectEvent', () => ({ fn }))
  h.fn = fn
  return function (this: unknown, ...args: unknown[]) {
    return h.fn.apply(this, args)
  } as F
}
