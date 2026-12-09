import { DEV } from './dev.ts'

/** The mark pure() puts on a function. */
export const PURE = '__r_pure'

export function isPure(v: unknown): boolean {
  return typeof v === 'function' && (v as unknown as Record<string, unknown>)[PURE] === true
}

/**
 * An unmarked function: not callable in render or templates, and free to change on
 * every render (event handlers, callbacks for effects).
 */
export function isHandler(v: unknown): boolean {
  return typeof v === 'function' && (v as unknown as Record<string, unknown>)[PURE] !== true
}

/**
 * Change detection for snapshot fields and props: `Object.is`, except that two
 * unmarked functions count as equal. That is what lets handlers change freely.
 */
export function same(a: unknown, b: unknown): boolean {
  return Object.is(a, b) || (isHandler(a) && isHandler(b))
}

/**
 * Which snapshot keys and props changed in an update: one boolean field for each key
 * and prop the view reads, named by the compiler (`f0`, `f1`, ...; see ComponentDef.F).
 * Each instance has one object, written in full at the start of each of its updates and
 * read while it updates. Loop variables have no fields: a list flags each row's context
 * instead (`Ctx.dv`, `Ctx.di`).
 */
export type Dirty = Record<string, boolean>

/** Flags for code that reads none (a list's first render, root props). */
export const NONE: Dirty = {}

/**
 * What a getter called with the flags returns when nothing it reads changed: compiled
 * as `if (d !== undefined && !(d.f0 || c.dv)) return SKIP`. Called without them (at
 * mount, or to read a prop now), it always evaluates.
 */
export const SKIP: unique symbol = Symbol('skip')

/** Functions already reported: each one is reported once. */
const reported = new WeakSet<object>()

/** Dev only: a template called `label`; it must be pure, or its result would go stale. */
export function checkPure(fn: unknown, label: string): void {
  if (typeof fn !== 'function' || isPure(fn) || reported.has(fn)) return
  reported.add(fn)
  console.error(
    `[rezor] \`${label}\` is called in a template but is not marked with pure(). ` +
      'Unmarked functions are never tracked, so this binding will not update when the function changes. ' +
      'Wrap it in render: useMemo(() => pure(fn), deps).',
  )
}

/**
 * Dev only: `fn`, the stable forwarder of the unmarked prop `name`, was called while
 * `component` renders. Its reference never changes, so the component does not re-render
 * when the function behind it changes, and what render computed from it goes stale.
 */
export function reportRenderCall(fn: object, name: string, component: string): void {
  if (reported.has(fn)) return
  reported.add(fn)
  console.error(
    `[rezor] \`props.${name}\` is called during the render of ${component || 'a component'} but is not marked with pure(). ` +
      'Unmarked functions passed as props never cause a re-render, so what render computes from it will go stale. ' +
      'Mark it where it is created: useMemo(() => pure(fn), deps).',
  )
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

/** Spread sources: plain objects only; null/undefined are empty. */
export function spreadSource(v: unknown): Record<string, unknown> | null {
  if (v == null) return null
  if (isPlainObject(v)) return v
  if (DEV) console.warn('[rezor] Only plain objects can be spread; ignoring', v)
  return null
}
