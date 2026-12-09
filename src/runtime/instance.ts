import { DEV } from './dev.ts'
import { removeRange, setBeforeHandlersHook, setFlushHook } from './dom.ts'
import type { Block, BlockDef, Ctx } from './types.ts'
import { same, type Dirty } from './values.ts'

export type Props = Record<string, unknown>
export type Snapshot = Record<string, unknown>

/** What `component(render, view)` compiles to. */
export interface ComponentDef {
  r: (props: any) => Snapshot
  v: BlockDef
  n: string
  /** snapshot keys read by the view's bindings and their flags: [key, field, key, field, ...] */
  k: readonly string[]
  /** flags of the props read by the view; `*` is the flag of bindings that read `$.props` whole */
  pk: ReadonlyMap<string, string>
  /**
   * The view's flags (see Dirty), compiled as `function F() { this.f0 = false; ... }`:
   * `new F()` creates an instance's flags, all of one shape; `F.call(flags)` clears them.
   */
  F: { new (): Dirty; call(flags: Dirty): void }
}

export interface EffectHook {
  fn: () => unknown
  deps: readonly unknown[] | undefined
  cleanup: (() => void) | undefined
  pending: boolean
  layout: boolean
}

/**
 * A mounted root. An error while rendering or updating any component of the root
 * unmounts the whole root (as React does without error boundaries).
 */
export interface RootState {
  i: Instance | null
  dead: boolean
  /** container, and its last child before mounting (to remove a failed mount) */
  parent: Node
  prev: Node | null
}

export class Instance {
  /** definition */
  d: ComponentDef
  /** current props */
  p: Props
  /** current snapshot (render's return value) */
  s: Snapshot = {}
  /** hook slots */
  h: unknown[] = []
  /** effect hooks, in call order */
  fx: EffectHook[] = []
  /** root block of the view */
  b: Block | null = null
  /** flags of the update in progress, cleared and rewritten by each update (see Dirty) */
  f: Dirty
  depth: number
  root: RootState
  dirty = false
  dead = false

  constructor(d: ComponentDef, p: Props, depth: number, root: RootState) {
    this.d = d
    this.p = p
    this.f = new d.F()
    this.depth = depth
    this.root = root
  }
}

/** Unmounted, or part of a root that was torn down (possibly before it was reachable). */
export function isDead(inst: Instance): boolean {
  return inst.dead || inst.root.dead
}

// ---------------------------------------------------------------------------
// Render

/** Render state read by hooks. */
export const R: { cur: Instance | null; idx: number } = { cur: null, idx: 0 }

export function isComponentDef(x: unknown): x is ComponentDef {
  return x != null && typeof (x as ComponentDef).r === 'function' && typeof (x as ComponentDef).v === 'object'
}

/** A child of `owner`, or the root instance of `root`. */
export function createInstance(def: ComponentDef, props: Props, owner: Instance | RootState): Instance {
  if (DEV && !isComponentDef(def)) {
    throw new Error(`[rezor] ${describe(def)} is not a component created with component(render, view).`)
  }
  return owner instanceof Instance ? new Instance(def, props, owner.depth + 1, owner.root) : new Instance(def, props, 0, owner)
}

function describe(x: unknown): string {
  if (typeof x === 'function') return x.name ? `\`${x.name}\`` : 'An anonymous function'
  return String(x)
}

function render(inst: Instance): void {
  const prevCur = R.cur
  const prevIdx = R.idx
  R.cur = inst
  R.idx = 0
  try {
    const s = inst.d.r(inst.p)
    if (DEV) {
      if (s === null || typeof s !== 'object') {
        throw new Error(`[rezor] render of ${inst.d.n || 'a component'} must return an object, got ${s === null ? 'null' : typeof s}.`)
      }
      if (Object.prototype.hasOwnProperty.call(s, 'props')) {
        throw new Error(
          `[rezor] render of ${inst.d.n || 'a component'} returned a \`props\` key. ` +
            '`props` is reserved: the view reads the current props through `$.props`. Rename the key.',
        )
      }
    }
    inst.s = s
  } finally {
    R.cur = prevCur
    R.idx = prevIdx
  }
}

function rootCtx(inst: Instance): Ctx {
  return { r: inst, p: null, v: undefined, i: -1, dv: false, di: false }
}

export function mountInstance(inst: Instance, parent: Node, before: Node | null): void {
  render(inst)
  inst.b = inst.d.v.mount(rootCtx(inst), parent, before)
  commitQueue.push(inst)
}

/**
 * Re-run render, then update the view once. Props must already be on `inst.p`;
 * `props` names the props that changed. The view is updated with what changed, set
 * on the instance's flags: the snapshot keys that differ (two unmarked functions
 * count as equal; a render that returns the same object skips the comparison) and
 * the changed props. Nothing the view reads changed: no update.
 *
 * The flags are reused: an instance never updates inside its own update, since
 * updates are synchronous and depth-first (the same assumption as the row flags).
 */
export function updateInstance(inst: Instance, props?: ReadonlySet<string>): void {
  if (isDead(inst)) return
  inst.dirty = false
  const def = inst.d
  const prev = inst.s
  render(inst)
  const f = inst.f
  def.F.call(f)
  let dirty = false
  if (props) {
    // Props the view does not read have no flag; they still re-ran render.
    const pk = def.pk
    for (const k of props) {
      const field = pk.get(k)
      if (field !== undefined) dirty = f[field] = true
    }
    const all = pk.get('*')
    if (all !== undefined) dirty = f[all] = true
  }
  const next = inst.s
  if (next !== prev) {
    const k = def.k
    for (let i = 0; i < k.length; i += 2) if (!same(prev[k[i]], next[k[i]])) dirty = f[k[i + 1]] = true
  }
  if (dirty) updateBlock(def.v, inst.b!, f)
  commitQueue.push(inst)
}

// ---------------------------------------------------------------------------
// Teardown: an error in a cleanup or a disposal does not stop the teardown;
// the first error is thrown once everything has been torn down.

const NO_ERROR = Symbol()

interface Errors {
  e: unknown
}

function record(errors: Errors, e: unknown): void {
  if (errors.e === NO_ERROR) errors.e = e
}

let sink: Errors | null = null

/** Run `fn`; inside a teardown, an error is recorded and the teardown goes on. */
export function guarded(fn: () => void): void {
  if (!sink) return fn()
  try {
    fn()
  } catch (e) {
    record(sink, e)
  }
}

/** `guarded(() => fn(arg))` without the closure. */
export function guardedCall<A>(fn: (arg: A) => void, arg: A): void {
  if (!sink) return fn(arg)
  try {
    fn(arg)
  } catch (e) {
    record(sink, e)
  }
}

/** `teardown(() => fn(arg))` without the closure. */
export function teardownCall<A>(fn: (arg: A) => void, arg: A): void {
  if (sink) return guardedCall(fn, arg)
  const errors: Errors = (sink = { e: NO_ERROR })
  try {
    fn(arg)
  } catch (e) {
    record(errors, e)
  } finally {
    sink = null
  }
  if (errors.e !== NO_ERROR) throw errors.e
}

/**
 * Update a block: its owner was updated because something the block or the owner
 * depends on may have changed. The compiled update checks each binding.
 */
export function updateBlock(def: BlockDef, b: Block, dirty: Dirty): void {
  if (def.update !== null) def.update(b, dirty)
}

/** Dispose a block; an error does not stop the rest of the disposal (see teardown). */
export function disposeBlock(def: BlockDef, b: Block): void {
  if (def.dispose !== null) teardownCall(def.dispose, b)
}

/** Run a teardown to completion, then throw its first error. Nested teardowns share it. */
export function teardown(fn: () => void): void {
  if (sink) return guarded(fn)
  const errors: Errors = (sink = { e: NO_ERROR })
  try {
    fn()
  } catch (e) {
    record(errors, e)
  } finally {
    sink = null
  }
  if (errors.e !== NO_ERROR) throw errors.e
}

/** Run cleanups for this instance and its whole subtree. Does not touch the DOM. */
export function unmountInstance(inst: Instance): void {
  if (inst.dead) return
  teardown(() => {
    inst.dead = true
    inst.dirty = false
    for (const layout of [true, false]) {
      for (const fx of inst.fx) {
        if (fx.layout !== layout || !fx.cleanup) continue
        const cleanup = fx.cleanup
        fx.cleanup = undefined
        guarded(cleanup)
      }
    }
    if (inst.b) disposeBlock(inst.d.v, inst.b)
  })
}

/** Unmount a root and remove its DOM. Throws the first cleanup error, after the DOM is gone. */
export function unmountRoot(root: RootState): void {
  if (root.dead) return
  root.dead = true
  const inst = root.i!
  try {
    unmountInstance(inst)
  } finally {
    if (inst.b) {
      removeRange(inst.b.s, inst.b.e)
    } else {
      // The first mount failed part way: remove whatever it inserted.
      let n = root.prev ? root.prev.nextSibling : root.parent.firstChild
      while (n) {
        const next: ChildNode | null = n.nextSibling
        root.parent.removeChild(n)
        n = next
      }
    }
  }
}

/** After an error in render or update: tear the root down; errors from its cleanups are secondary. */
export function abandonRoot(root: RootState): void {
  try {
    unmountRoot(root)
  } catch (e) {
    console.error('[rezor] Error in a cleanup while unmounting a root after an error:', e)
  }
}

// ---------------------------------------------------------------------------
// Commit: refs first (the DOM is in the document now), then layout effects,
// synchronously. Effects (useEffect) are queued and run after the browser paints,
// or earlier when something needs them to have run: before anything renders again,
// before the handlers of a discrete event, in flushSync. Within one run, children's
// effects run before their ancestors' (sorted by depth), and as in React all
// cleanups of the effects that re-run go first, then all setups.

let commitQueue: Instance[] = []
let refQueue: Array<() => void> = []

/** Attach a ref at the next commit. */
export function queueRef(attach: () => void): void {
  refQueue.push(attach)
}

/** Run the cleanups, then the setups, of the pending layout effects or effects of `list`. */
function runEffects(list: Instance[], layout: boolean, run: (fn: () => void) => void): void {
  for (const inst of list) {
    for (const fx of inst.fx) {
      if (isDead(inst)) break
      if (fx.layout !== layout || !fx.pending || !fx.cleanup) continue
      const cleanup = fx.cleanup
      fx.cleanup = undefined
      run(cleanup)
    }
  }
  for (const inst of list) {
    for (const fx of inst.fx) {
      if (isDead(inst)) break
      if (fx.layout !== layout || !fx.pending) continue
      fx.pending = false
      run(() => {
        const result = fx.fn()
        if (typeof result === 'function') fx.cleanup = result as () => void
      })
    }
  }
}

function hasPendingEffect(inst: Instance): boolean {
  for (const fx of inst.fx) if (!fx.layout && fx.pending) return true
  return false
}

export function commitEffects(): void {
  const errors: Errors = { e: NO_ERROR }
  const run = (fn: () => void) => {
    try {
      fn()
    } catch (e) {
      record(errors, e)
    }
  }
  while (commitQueue.length || refQueue.length) {
    const refs = refQueue
    refQueue = []
    for (const attach of refs) run(attach)
    const list = commitQueue
    commitQueue = []
    list.sort((a, b) => b.depth - a.depth) // stable: siblings keep their order
    runEffects(list, true, run)
    for (const inst of list) if (!isDead(inst) && hasPendingEffect(inst)) effectQueue.push(inst)
  }
  if (effectQueue.length) scheduleEffects()
  if (errors.e !== NO_ERROR) throw errors.e
}

// ---------------------------------------------------------------------------
// Effects (useEffect), after paint

let effectQueue: Instance[] = []
/** The scheduled run of the queued effects (0: none), so that a stale timer does nothing. */
let effectTask = 0
let effectTasks = 0
let effectTimer: ReturnType<typeof setTimeout> | undefined
/** Effects are running (see flush: updates they cause, outside a flush, are counted). */
let runningEffects = false

function scheduleEffects(): void {
  if (effectTask) return
  const task = (effectTask = ++effectTasks)
  const go = () => {
    if (effectTask === task) flushEffects()
  }
  // A rAF callback runs just before the frame is painted; a task posted from it runs after.
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(go, 0))
  // rAF does not fire in background tabs: run them anyway.
  effectTimer = setTimeout(go, 100)
}

/**
 * Run the queued effects now: children first, all cleanups of the effects that
 * re-run, then all setups. An effect that throws does not stop the others; the
 * first error is thrown at the end.
 */
export function flushEffects(): void {
  if (!effectQueue.length || R.cur) return
  effectTask = 0
  clearTimeout(effectTimer)
  const list = effectQueue
  effectQueue = []
  list.sort((a, b) => b.depth - a.depth) // stable: siblings keep their order
  const errors: Errors = { e: NO_ERROR }
  const prev = runningEffects
  runningEffects = true
  try {
    runEffects(list, false, (fn) => {
      try {
        fn()
      } catch (e) {
        record(errors, e)
      }
    })
  } finally {
    runningEffects = prev
  }
  if (errors.e !== NO_ERROR) throw errors.e
}

/**
 * flushEffects where the effects only have to run first (an event, mount): their
 * errors are reported as uncaught, as if they had run in their own task.
 */
export function flushEffectsReporting(): void {
  try {
    flushEffects()
  } catch (e) {
    if (typeof reportError === 'function') reportError(e)
    else
      queueMicrotask(() => {
        throw e
      })
  }
}

// ---------------------------------------------------------------------------
// Scheduler

const dirtySet = new Set<Instance>()
let scheduled = false
let flushing = false
/** Updates set by effects outside a flush are waiting, and the consecutive flushes they caused. */
let effectUpdate = false
let effectRounds = 0
const MAX_ROUNDS = 100

export function scheduleUpdate(inst: Instance): void {
  if (isDead(inst)) return
  inst.dirty = true
  dirtySet.add(inst)
  if (runningEffects && !flushing) effectUpdate = true
  if (!scheduled && !flushing) {
    scheduled = true
    queueMicrotask(flush)
  }
}

function tooManyUpdates(): never {
  for (const inst of dirtySet) inst.dirty = false
  dirtySet.clear()
  throw new Error('[rezor] Too many consecutive updates. An effect probably sets state on every run.')
}

/**
 * Process dirty instances parent-first, then run layout effects; repeat while they
 * schedule more work. Effects still queued from an earlier commit run before each
 * round, so that none is skipped. Re-entrant: flushSync inside an effect applies its
 * updates immediately. An error while updating a component unmounts its root; other
 * roots keep updating, and the first error is rethrown at the end.
 *
 * An effect that sets state on every run loops one frame per round instead of
 * within one flush: consecutive flushes of updates set by effects are counted too.
 */
export function flush(): void {
  if (R.cur) throw new Error('[rezor] flushSync cannot be called during render.')
  scheduled = false
  if (!dirtySet.size) return
  const outer = !flushing
  if (outer) {
    const fromEffects = effectUpdate
    effectUpdate = false
    effectRounds = fromEffects ? effectRounds + 1 : 0
    if (effectRounds > MAX_ROUNDS) {
      effectRounds = 0
      tooManyUpdates()
    }
  }
  flushing = true
  const errors: Errors = { e: NO_ERROR }
  try {
    let rounds = 0
    while (dirtySet.size) {
      if (++rounds > MAX_ROUNDS) tooManyUpdates()
      try {
        flushEffects()
      } catch (e) {
        record(errors, e)
      }
      const list = [...dirtySet].sort((a, b) => a.depth - b.depth)
      for (const inst of list) {
        dirtySet.delete(inst)
        if (!inst.dirty || isDead(inst)) continue
        try {
          updateInstance(inst)
        } catch (e) {
          record(errors, e)
          abandonRoot(inst.root)
        }
      }
      try {
        commitEffects()
      } catch (e) {
        record(errors, e)
      }
    }
  } finally {
    if (outer) flushing = false
  }
  if (errors.e !== NO_ERROR) throw errors.e
}

/**
 * flushSync: apply the pending updates, run the effects they cause, and repeat
 * until nothing is left. Errors do not stop it; the first one is thrown at the end.
 */
export function flushAll(): void {
  if (R.cur) throw new Error('[rezor] flushSync cannot be called during render.')
  const errors: Errors = { e: NO_ERROR }
  let rounds = 0
  do {
    if (++rounds > MAX_ROUNDS) {
      try {
        tooManyUpdates()
      } catch (e) {
        record(errors, e)
      }
      break
    }
    try {
      flush()
    } catch (e) {
      record(errors, e)
    }
    try {
      flushEffects()
    } catch (e) {
      record(errors, e)
    }
  } while (dirtySet.size)
  if (errors.e !== NO_ERROR) throw errors.e
}

setFlushHook(flush)
setBeforeHandlersHook(flushEffectsReporting)
