import { isEventName, parseEventName, VALUE_PROPS } from '../shared.ts'
import { DEV } from './dev.ts'
import {
  controlled,
  hasHandler,
  isFormControl,
  moveRange,
  normalizeName,
  off,
  on,
  removeRange,
  setClass,
  setProp,
  setRef,
  setStyleProp,
  toText,
} from './dom.ts'
import {
  createInstance,
  disposeBlock,
  guardedCall,
  isDead,
  mountInstance,
  queueRef,
  R,
  teardownCall,
  unmountInstance,
  updateBlock,
  updateInstance,
  type ComponentDef,
  type Instance,
  type Props,
} from './instance.ts'
import type { Block, BlockDef, Ctx, Getter, Part, Region } from './types.ts'
import { isHandler, NONE, reportRenderCall, same, SKIP, spreadSource, type Dirty } from './values.ts'

// ---------------------------------------------------------------------------
// Blocks: compiled mount / update / dispose. The update function checks each
// binding's dependencies itself: the flags of snapshot keys and props on `d`
// (`d.f0`), loop variables on the flags of the row that holds them (`c.dv`, `c.p.di`).
// Compiled code also decides whether a part is updated at all. The parts below hold
// no dependencies: a getter they pass the flags to checks its own and returns SKIP
// when none changed (see Getter); a list gets `force` from its caller.

export function block(mount: BlockDef['mount'], update: BlockDef['update'], dispose: BlockDef['dispose']): BlockDef {
  return { mount, update, dispose }
}

/**
 * A template: static HTML parsed once (lazily), then cloned. flags: 1 = several
 * root nodes (clone a fragment), 2 = SVG roots outside <svg> (parse inside <svg>).
 */
export function tpl(html: string, flags: number): () => Node {
  let node: Node | null = null
  return () => {
    if (node === null) {
      const t = document.createElement('template')
      t.innerHTML = flags & 2 ? `<svg>${html}</svg>` : html
      let content: Node = t.content
      if (flags & 2) {
        const frag = document.createDocumentFragment()
        const svg = t.content.firstChild!
        while (svg.firstChild) frag.appendChild(svg.firstChild)
        content = frag
      }
      node = flags & 1 ? content : content.firstChild!
    }
    return node.cloneNode(true)
  }
}

/** Replace a `<!>` placeholder with an empty text node (dynamic text next to other text). */
export function ph(placeholder: Node): Text {
  const text = document.createTextNode('')
  placeholder.parentNode!.replaceChild(text, placeholder)
  return text
}

/** Dispose a part kept on a block (null: nothing to dispose). */
export function d(part: Part | null): void {
  if (part !== null) guardedCall(disposePart, part)
}

const disposePart = (part: Part) => part.d()

/** `class` on an HTML element: strings take the fast path. */
export function cls(el: Element, v: unknown): void {
  if (typeof v === 'string') (el as HTMLElement).className = v
  else setClass(el, v)
}

/** Any other attribute or property (see dom.ts setProp). */
export { setProp as set }

/** One property of a `style={{ ... }}` literal, compiled as its own binding. */
export function sp(el: Element, key: string, v: unknown): void {
  setStyleProp((el as HTMLElement).style, key, v)
}

/** One key of a `class={{ ... }}` literal, compiled as its own binding (a key may hold several names). */
export function ct(el: Element, names: string, v: unknown): void {
  const list = el.classList
  if (names.includes(' ')) {
    for (const name of names.split(' ')) if (name) list.toggle(name, !!v)
  } else {
    list.toggle(names, !!v)
  }
}

// ---------------------------------------------------------------------------
// Attributes

class AttrPart implements Part {
  el: Element
  n: string
  g: Getter
  c: Ctx
  v: unknown = undefined
  /** <select value>: re-applied when its options change, so compare with the DOM, not `v` */
  live: boolean

  constructor(el: Element, name: string, g: Getter, c: Ctx) {
    this.el = el
    this.n = name
    this.g = g
    this.c = c
    this.live = name === 'value' && el.localName === 'select'
    this.set(g(c))
    // Controlled form value: written back after input/change events. null/undefined is uncontrolled.
    if ((name === 'value' || name === 'checked') && isFormControl(el)) {
      controlled(el, () => {
        if (this.v != null) setProp(this.el, this.n, this.v, this.v)
      })
    }
  }

  set(v: unknown): void {
    if (Object.is(v, this.v) && !this.live) return
    const prev = this.v
    this.v = v
    // A live <select value> is re-applied only while it is controlled (not null/undefined).
    if (this.live && v == null) return
    setProp(this.el, this.n, v, prev)
  }

  /** Called only when the value may have changed (compiled code checks), so it does not pass the flags. */
  u(): void {
    this.set(this.g(this.c))
  }

  d(): void {}
}

export function attr(el: Element, name: string, g: Getter, c: Ctx): Part {
  return new AttrPart(el, name, g, c)
}

/** A static attribute that may be a property (`name in el`); decided at runtime. */
export function prop(el: Element, name: string, value: unknown): void {
  setProp(el, name, value, undefined)
}

/** Compiled event: `f(c, e)` evaluates the handler expression when the event fires. */
export { on }

/**
 * Refs are attached at commit, once the element is in the document (before layout
 * effects). Object refs are read once and cleared on dispose only if they still point
 * at this element. Callback refs are like event handlers: the ref expression is
 * evaluated when attaching and again at dispose, so the latest callback is called.
 */
class RefPart implements Part {
  el: Element
  g: Getter
  c: Ctx
  r: unknown = undefined
  attached = false
  disposed = false

  constructor(el: Element, g: Getter, c: Ctx) {
    this.el = el
    this.g = g
    this.c = c
    queueRef(() => this.attach())
  }

  attach(): void {
    if (this.disposed || isDead(this.c.r)) return
    this.r = this.g(this.c)
    this.attached = true
    setRef(this.r, this.el)
  }

  u(): void {}

  d(): void {
    this.disposed = true
    if (!this.attached) return
    const r = typeof this.r === 'function' ? this.g(this.c) : this.r
    if (typeof r === 'function') r(null)
    else if (r != null && typeof r === 'object' && (r as { current: unknown }).current === this.el) setRef(r, null)
  }
}

export function ref(el: Element, g: Getter, c: Ctx): Part {
  return new RefPart(el, g, c)
}

// ---------------------------------------------------------------------------
// Merged attribute lists: element spreads and component props.
// Entries are merged in source order (later wins). Each dynamic entry is its own
// binding with its own dependencies and is compared with its own previous value.

/** One attribute as emitted by the compiler. `k: null` is a spread. */
export interface Entry {
  k: string | null
  /** getter of a dynamic entry (returns SKIP when called with the flags and nothing it reads changed) */
  g?: Getter
  /** static value */
  v?: unknown
  /** slot index */
  s?: number
}

class Merged {
  e: readonly Entry[]
  c: Ctx
  slots: readonly Slot[] | null
  /** element attributes (normalize names) or component props (forward handlers) */
  element: boolean
  raw: unknown[]
  out: Record<string, unknown>
  fw: Map<string, (...args: unknown[]) => unknown> | null = null

  constructor(entries: readonly Entry[], c: Ctx, slots: readonly Slot[] | null, element: boolean) {
    this.e = entries
    this.c = c
    this.slots = slots
    this.element = element
    this.raw = entries.map((x) => (x.g ? x.g(c) : undefined))
    this.out = this.build()
  }

  value(i: number, raw: readonly unknown[]): unknown {
    const x = this.e[i]
    return x.s !== undefined ? this.slots![x.s] : x.g ? raw[i] : x.v
  }

  /**
   * Merge in source order; a later entry wins. On elements, `className`/`htmlFor`
   * are the same key as `class`/`for`, and `children`/`ref`/`key` are dropped.
   */
  build(): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    const put = (k: string, v: unknown) => {
      if (!this.element) {
        out[k] = isHandler(v) ? this.forwarder(k) : v
      } else if (k !== 'children' && k !== 'ref' && k !== 'key') {
        out[normalizeName(k)] = v
      }
    }
    for (let i = 0; i < this.e.length; i++) {
      const k = this.e[i].k
      const v = this.value(i, this.raw)
      if (k !== null) {
        put(k, v)
      } else {
        const src = spreadSource(v)
        if (src) for (const key in src) put(key, src[key])
      }
    }
    return out
  }

  /**
   * The current value of `k`, evaluated now. Only the entries that can supply `k`
   * are evaluated (the last explicit `k`, and spreads after it), never the others:
   * a handler may be called from a cleanup, when other props no longer make sense.
   */
  read(k: string): unknown {
    for (let i = this.e.length - 1; i >= 0; i--) {
      const x = this.e[i]
      if (x.k === k) return x.g ? x.g(this.c) : this.value(i, this.raw)
      if (x.k === null) {
        const src = spreadSource(x.g!(this.c))
        if (src && k in src) return src[k]
      }
    }
    return undefined
  }

  /**
   * A stable function for the unmarked prop `k`: when called it reads the current
   * function and calls it. The child never re-runs because the function changed, and
   * always calls the latest one. So it must not be called during render (dev check).
   */
  forwarder(k: string): (...args: unknown[]) => unknown {
    let f = this.fw?.get(k)
    if (!f) {
      const self = this
      const fw = function (this: unknown, ...args: unknown[]) {
        if (DEV && R.cur) reportRenderCall(fw, k, R.cur.d.n)
        const h = self.read(k)
        return typeof h === 'function' ? h.apply(this, args) : undefined
      }
      ;(this.fw ??= new Map()).set(k, (f = fw))
    }
    return f
  }

  /** Re-evaluate the entries whose dependencies changed; true if `out` was rebuilt. */
  update(dirty: Dirty): boolean {
    let changed = false
    for (let i = 0; i < this.e.length; i++) {
      const g = this.e[i].g
      if (!g) continue
      const v = g(this.c, dirty)
      if (v === SKIP) continue
      if (!same(v, this.raw[i])) changed = true
      this.raw[i] = v
    }
    if (changed) this.out = this.build()
    return changed
  }
}

/** Keys whose values differ (unmarked functions count as equal), or null. */
function diffKeys(prev: Record<string, unknown>, next: Record<string, unknown>): Set<string> | null {
  let changed: Set<string> | null = null
  for (const k in prev) if (!(k in next)) (changed ??= new Set()).add(k)
  for (const k in next) if (!(k in prev) || !same(prev[k], next[k])) (changed ??= new Set()).add(k)
  return changed
}

// ---------------------------------------------------------------------------
// Element spread

/** Spread event: read the current handler for key `k` when the event fires. */
function spreadEvent(d: { m: Merged; k: string }, e: Event): void {
  const h = d.m.read(d.k)
  if (typeof h === 'function') h(e)
}

class SpreadPart implements Part {
  el: Element
  l: Merged
  v: Record<string, unknown> = {}
  /** <select>: its value is re-applied after its options change (compiled code updates it then) */
  live: boolean

  constructor(el: Element, entries: readonly Entry[], c: Ctx) {
    this.el = el
    this.live = el.localName === 'select'
    this.l = new Merged(entries, c, null, true)
    this.apply(this.l.out)
    if (isFormControl(el)) {
      controlled(el, () => {
        for (const k of ['value', 'checked']) if (this.v[k] != null) setProp(this.el, k, this.v[k], this.v[k])
      })
    }
  }

  u(dirty: Dirty): void {
    if (this.l.update(dirty)) this.apply(this.l.out)
    // setProp compares with the DOM's current value: a no-op unless the options reset it.
    if (this.live && this.v.value != null) setProp(this.el, 'value', this.v.value, this.v.value)
  }

  apply(next: Record<string, unknown>): void {
    const prev = this.v
    this.v = next
    for (const k in prev) if (!(k in next)) this.set(k, undefined, prev[k])
    let late: string[] | null = null
    for (const k in next) {
      if (k in prev && same(next[k], prev[k])) continue
      if (VALUE_PROPS.has(k)) (late ??= []).push(k)
      else this.set(k, next[k], prev[k])
    }
    if (late) for (const k of late) this.set(k, next[k], prev[k])
  }

  set(key: string, v: unknown, prev: unknown): void {
    if (isEventName(key)) {
      const { type, capture } = parseEventName(key)
      if (typeof v === 'function') {
        if (!hasHandler(this.el, type, capture)) on(this.el, type, spreadEvent, { m: this.l, k: key }, capture)
      } else if (hasHandler(this.el, type, capture)) {
        off(this.el, type, capture)
      }
      return
    }
    setProp(this.el, key, v, prev)
  }

  d(): void {}
}

export function spread(el: Element, entries: readonly Entry[], c: Ctx): Part {
  return new SpreadPart(el, entries, c)
}

// ---------------------------------------------------------------------------
// Slots: JSX passed to a component. Compiled in the parent's scope, created once
// when the parent mounts, and updated by the parent: wherever a slot is mounted,
// its block is registered here and the owning CompPart updates it.

export class Slot {
  d: BlockDef
  c: Ctx
  /** mounted instances */
  b = new Set<Block>()
  constructor(d: BlockDef, c: Ctx) {
    this.d = d
    this.c = c
  }
}

// ---------------------------------------------------------------------------
// Dynamic child `{expr}`: a text node, written directly. When the value is a slot,
// a ChildPart is created on demand; the text node stays (empty) as its anchor.

class ChildPart implements Part {
  t: Text
  v: unknown = undefined
  b: Block | null = null

  constructor(t: Text) {
    this.t = t
  }

  set(v: unknown): void {
    if (Object.is(v, this.v)) return // includes the same slot: its owner updates it
    this.clear()
    this.v = v
    if (v instanceof Slot) {
      this.t.data = ''
      this.b = v.d.mount(v.c, this.t.parentNode!, this.t)
      v.b.add(this.b)
    } else {
      this.t.data = toText(v)
    }
  }

  clear(): void {
    const b = this.b
    if (!b) return
    this.b = null
    const slot = this.v as Slot
    slot.b.delete(b)
    try {
      disposeBlock(slot.d, b)
    } finally {
      removeRange(b.s, b.e)
    }
  }

  u(): void {}

  d(): void {
    const b = this.b
    if (!b) return
    this.b = null
    const slot = this.v as Slot
    slot.b.delete(b)
    disposeBlock(slot.d, b)
  }
}

/**
 * Write a dynamic child. Returns the ChildPart once the value has been a slot
 * (kept on the block and passed back), null while it has only been text.
 */
export function text(node: Text, part: ChildPart | null, v: unknown): ChildPart | null {
  if (part === null) {
    if (!(v instanceof Slot)) {
      node.data = toText(v)
      return null
    }
    part = new ChildPart(node)
  }
  part.set(v)
  return part
}

// ---------------------------------------------------------------------------
// Condition `a ? <A /> : b ? <B /> : null`: one region for the whole else-if
// chain. `g` returns the index of the branch to show; a null branch renders
// nothing. The same branch is updated in place; a new branch replaces the old.

class CondPart implements Region {
  a: Comment
  g: Getter<number>
  defs: readonly (BlockDef | null)[]
  c: Ctx
  k = -1
  b: Block | null = null

  constructor(anchor: Comment, g: Getter<number>, defs: readonly (BlockDef | null)[], c: Ctx) {
    this.a = anchor
    this.g = g
    this.defs = defs
    this.c = c
    this.show(g(c))
  }

  u(dirty: Dirty): void {
    const k = this.g(this.c, dirty)
    if (k === SKIP || k === this.k) {
      if (this.b) updateBlock(this.defs[this.k]!, this.b, dirty)
      return
    }
    this.show(k)
  }

  show(k: number): void {
    const b = this.b
    if (b) {
      this.b = null
      try {
        disposeBlock(this.defs[this.k]!, b)
      } finally {
        removeRange(b.s, b.e)
      }
    }
    this.k = k
    const def = this.defs[k]
    if (def) this.b = def.mount(this.c, this.a.parentNode!, this.a)
  }

  d(): void {
    const b = this.b
    this.b = null
    if (b) disposeBlock(this.defs[this.k]!, b)
  }
}

export function cond(anchor: Comment, g: Getter<number>, defs: readonly (BlockDef | null)[], c: Ctx): Region {
  return new CondPart(anchor, g, defs, c)
}

// ---------------------------------------------------------------------------
// `key={expr}` on an element, component or <Fragment> outside a list row: when
// the key changes, the subtree is torn down and mounted again.

class KeyPart implements Region {
  a: Comment
  g: Getter
  def: BlockDef
  c: Ctx
  v: unknown
  b: Block | null

  constructor(anchor: Comment, g: Getter, def: BlockDef, c: Ctx) {
    this.a = anchor
    this.g = g
    this.def = def
    this.c = c
    this.v = g(c)
    this.b = def.mount(c, anchor.parentNode!, anchor)
  }

  u(dirty: Dirty): void {
    const v = this.g(this.c, dirty)
    if (v !== SKIP && !Object.is(v, this.v)) {
      this.v = v
      return this.remount()
    }
    if (this.b) updateBlock(this.def, this.b, dirty)
  }

  remount(): void {
    const b = this.b
    this.b = null
    if (b) {
      try {
        disposeBlock(this.def, b)
      } finally {
        removeRange(b.s, b.e)
      }
    }
    this.b = this.def.mount(this.c, this.a.parentNode!, this.a)
  }

  d(): void {
    const b = this.b
    this.b = null
    if (b) disposeBlock(this.def, b)
  }
}

export function keyed(anchor: Comment, g: Getter, def: BlockDef, c: Ctx): Region {
  return new KeyPart(anchor, g, def, c)
}

// ---------------------------------------------------------------------------
// List `source.map((item, index) => <row key={...} />)`. The source is re-read
// only when its expression may have changed (its getter checks). A null source is an error, or an
// empty list for `source?.map(...)`.
//
// Without a key, rows are reused by position: row i shows item i. With a key
// function (compiled from the row's `key`, it reads only the item), a keyed
// diff, taking the cheapest path that applies:
// 1. common prefix and suffix (updates, appends, removals at the end)
// 2. empty list: when the list is the parent's only content, one `textContent = ''`
// 3. nothing kept (first render, or all replaced): create in a fragment, insert once
// 4. otherwise: remove stale rows, keep the longest increasing subsequence of old
//    positions in place, move only the other rows, then mount new rows in order.
// Stale rows are removed before anything new mounts (refs and effects clean up
// first). Rows already in place are never moved (moving blurs focused inputs).
//
// A row is updated when its item or index changed, or when `force` is set: the
// caller's compiled code computes it from what rows read besides their own item and
// index (flags of snapshot keys and props, outer loop variables). Before a row updates, the list writes
// whether its item and index changed into the row's context (`dv`, `di`): true or
// false, on every path, so the flags never need clearing. Rows nested in it read
// them through `c.p` during the same update.

interface Row {
  k: unknown
  c: Ctx
  b: Block
}

type KeyFn = (item: unknown) => unknown

const EMPTY: readonly unknown[] = []

class ListPart implements Region {
  a: Comment
  g: Getter
  key: KeyFn | null
  row: BlockDef
  /** `source?.map(...)`: a null source is an empty list */
  opt: boolean
  c: Ctx
  items: readonly unknown[] = EMPTY
  rows: Row[] = []

  constructor(anchor: Comment, g: Getter, key: KeyFn | null, row: BlockDef, opt: boolean, c: Ctx) {
    this.a = anchor
    this.g = g
    this.key = key
    this.row = row
    this.opt = opt
    this.c = c
    this.reconcile(this.source(g(c)), NONE, false)
  }

  /** The source's value as items. */
  source(value: unknown): readonly unknown[] {
    if (value != null) return value as readonly unknown[]
    if (this.opt) return EMPTY
    throw new TypeError(`[rezor] The source of a list is ${value}. Write \`source?.map(...)\` to render nothing when it is null.`)
  }

  /** `force`: something rows read besides their own item and index changed. */
  u(dirty: Dirty, force: unknown = false): void {
    const value = this.g(this.c, dirty)
    if (value !== SKIP) {
      const items = this.source(value)
      if (items !== this.items) return this.reconcile(items, dirty, force)
    }
    // Same items, same positions: every row updates, or none.
    const update = this.row.update
    if (update === null || !force) return
    for (const r of this.rows) {
      r.c.dv = false
      r.c.di = false
      update(r.b, dirty)
    }
  }

  /** Flag whether a kept row's item and index changed; update it if anything did. */
  keep(r: Row, item: unknown, i: number, dirty: Dirty, force: unknown): Row {
    const c = r.c
    if ((c.dv = !Object.is(c.v, item))) c.v = item
    if ((c.di = c.i !== i)) c.i = i
    const update = this.row.update
    if (update !== null && (c.dv || c.di || force)) update(r.b, dirty)
    return r
  }

  create(items: readonly unknown[], keys: unknown[] | null, i: number, parent: Node, before: Node | null): Row {
    const c: Ctx = { r: this.c.r, p: this.c, v: items[i], i, dv: false, di: false }
    return { k: keys === null ? undefined : keys[i], c, b: this.row.mount(c, parent, before) }
  }

  /** Mount rows [from, to] in a fragment, then insert it before `before`. */
  createRange(items: readonly unknown[], keys: unknown[] | null, next: Row[], from: number, to: number, before: Node): void {
    if (from === to) {
      next[from] = this.create(items, keys, from, before.parentNode!, before)
      return
    }
    const frag = document.createDocumentFragment()
    for (let i = from; i <= to; i++) next[i] = this.create(items, keys, i, frag, null)
    before.parentNode!.insertBefore(frag, before)
  }

  remove(rows: Row[]): void {
    if (rows.length) teardownCall(removeRows, { def: this.row, rows })
  }

  /** Remove every row; with a single `textContent = ''` when the list owns its parent. */
  clear(parent: Node): void {
    const rows = this.rows
    this.rows = []
    if (!this.ownsParentOf(parent, rows)) return this.remove(rows)
    try {
      if (this.row.dispose !== null) teardownCall(disposeRows, { def: this.row, rows })
    } finally {
      parent.textContent = ''
      parent.appendChild(this.a)
    }
  }

  /** `rows` are the parent's only content (besides the anchor at the end). */
  ownsParentOf(parent: Node, rows: Row[]): boolean {
    return parent.lastChild === this.a && rows.length > 0 && parent.firstChild === rows[0].b.s
  }

  reconcile(items: readonly unknown[], dirty: Dirty, force: unknown): void {
    const parent = this.a.parentNode!
    const old = this.rows
    const n = items.length
    this.items = items

    if (n === 0) {
      if (old.length) this.clear(parent)
      return
    }
    if (this.key === null) return this.byPosition(items, dirty, force)

    const keyFn = this.key
    const keys = new Array<unknown>(n)
    for (let i = 0; i < n; i++) keys[i] = keyFn(items[i])
    if (DEV) warnDuplicateKeys(keys)

    const next = new Array<Row>(n)
    if (old.length === 0) {
      this.createRange(items, keys, next, 0, n - 1, this.a)
      this.rows = next
      return
    }

    // 1. common prefix and suffix
    let start = 0
    let oldEnd = old.length - 1
    let newEnd = n - 1
    while (start <= oldEnd && start <= newEnd && Object.is(old[start].k, keys[start])) {
      next[start] = this.keep(old[start], items[start], start, dirty, force)
      start++
    }
    while (start <= oldEnd && start <= newEnd && Object.is(old[oldEnd].k, keys[newEnd])) {
      next[newEnd] = this.keep(old[oldEnd], items[newEnd], newEnd, dirty, force)
      oldEnd--
      newEnd--
    }
    const tail = newEnd + 1 < n ? next[newEnd + 1].b.s : this.a

    if (start > oldEnd) {
      // only additions
      if (start <= newEnd) this.createRange(items, keys, next, start, newEnd, tail)
      this.rows = next
      return
    }
    if (start > newEnd) {
      // only removals
      this.rows = next
      this.remove(old.slice(start, oldEnd + 1))
      return
    }

    // 4. general case on the middle [start, newEnd] (old: [start, oldEnd])
    const span = newEnd - start + 1
    const newIndex = new Map<unknown, number>()
    for (let i = start; i <= newEnd; i++) newIndex.set(keys[i], i)
    /** old position of the row kept at each new position, or -1 */
    const sources = new Int32Array(span).fill(-1)
    const stale: Row[] = []
    let kept = 0
    for (let j = start; j <= oldEnd; j++) {
      const r = old[j]
      const i = newIndex.get(r.k)
      if (i === undefined || sources[i - start] !== -1) {
        stale.push(r)
      } else {
        sources[i - start] = j
        next[i] = r
        kept++
      }
    }

    // 3. nothing kept, and the list owns its parent: clear it in one go, then create
    if (kept === 0 && start === 0 && newEnd === n - 1 && this.ownsParentOf(parent, old)) {
      this.clear(parent)
      this.createRange(items, keys, next, 0, n - 1, this.a)
      this.rows = next
      return
    }

    this.rows = next.filter((r) => r !== undefined) // stale rows are no longer ours
    this.remove(stale)
    for (let i = start; i <= newEnd; i++) if (next[i]) this.keep(next[i], items[i], i, dirty, force)

    // Moves: walking backwards, a kept row outside the LIS goes right before the
    // next placed row. New rows are mounted afterwards, in order, before the kept
    // row that follows them.
    const stay = lis(sources)
    const beforeNew = new Array<Node>(span)
    let before: Node = tail
    let s = stay.length - 1
    for (let i = newEnd; i >= start; i--) {
      const r = next[i]
      if (!r) {
        beforeNew[i - start] = before
        continue
      }
      if (s >= 0 && stay[s] === i - start) s--
      else moveRange(r.b.s, r.b.e, parent, before)
      before = r.b.s
    }
    for (let i = start; i <= newEnd; i++) {
      if (next[i]) continue
      let j = i
      while (j < newEnd && !next[j + 1]) j++
      this.createRange(items, keys, next, i, j, beforeNew[i - start])
      i = j
    }
    this.rows = next
  }

  /** Without a key: row i shows item i. Rows past the end are removed, or created. */
  byPosition(items: readonly unknown[], dirty: Dirty, force: unknown): void {
    const old = this.rows
    const n = items.length
    const common = Math.min(n, old.length)
    for (let i = 0; i < common; i++) this.keep(old[i], items[i], i, dirty, force)
    if (n < old.length) {
      this.rows = old.slice(0, n)
      this.remove(old.slice(n))
    } else if (n > old.length) {
      const next = old.slice()
      this.createRange(items, null, next, old.length, n - 1, this.a)
      this.rows = next
    }
  }

  d(): void {
    const rows = this.rows
    this.rows = []
    if (this.row.dispose !== null) teardownCall(disposeRows, { def: this.row, rows })
  }
}

/**
 * Positions (ascending) of a longest increasing subsequence of `a`, ignoring -1.
 * O(n log n): patience sorting with predecessor links.
 */
export function lis(a: Int32Array): number[] {
  const tails: number[] = [] // index into a of the smallest tail of each length
  const prev = new Int32Array(a.length)
  for (let i = 0; i < a.length; i++) {
    const v = a[i]
    if (v < 0) continue
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (a[tails[mid]] < v) lo = mid + 1
      else hi = mid
    }
    prev[i] = lo > 0 ? tails[lo - 1] : -1
    tails[lo] = i
  }
  const out = new Array<number>(tails.length)
  for (let k = tails.length - 1, i = tails[k]; k >= 0; k--, i = prev[i]) out[k] = i
  return out
}

/** Dispose rows; one failing does not stop the others (inside a teardown). */
function disposeRows({ def, rows }: { def: BlockDef; rows: Row[] }): void {
  for (const r of rows) guardedCall(disposeRowBlock, { def, r })
}

function disposeRowBlock({ def, r }: { def: BlockDef; r: Row }): void {
  disposeBlock(def, r.b)
}

/** Dispose and remove rows; one failing does not stop the others (inside a teardown). */
function removeRows({ def, rows }: { def: BlockDef; rows: Row[] }): void {
  for (const r of rows) guardedCall(removeRow, { def, r })
}

function removeRow({ def, r }: { def: BlockDef; r: Row }): void {
  try {
    disposeBlock(def, r.b)
  } finally {
    removeRange(r.b.s, r.b.e)
  }
}

function warnDuplicateKeys(keys: unknown[]): void {
  const seen = new Set<unknown>()
  for (const k of keys) {
    if (seen.has(k)) {
      console.warn('[rezor] A list has duplicate keys; the behavior is undefined. Duplicate key:', k)
      return
    }
    seen.add(k)
  }
}

export function list(anchor: Comment, g: Getter, key: KeyFn | null, row: BlockDef, opt: boolean, c: Ctx): Region {
  return new ListPart(anchor, g, key, row, opt, c)
}

// ---------------------------------------------------------------------------
// Child component. Props are detected at the parent's prop bindings: only the
// entries whose dependencies changed are re-evaluated, each compared with its
// previous value. The child re-runs only if some prop changed (render first,
// then the view, once). Handler props are passed as stable forwarders. Slots are
// owned by this part and updated here.

class CompPart implements Region {
  a: Node
  i: Instance
  l: Merged
  s: Slot[]

  constructor(anchor: Comment, def: ComponentDef, entries: readonly Entry[], slots: BlockDef[], c: Ctx) {
    this.a = anchor
    this.s = slots.map((d) => new Slot(d, c))
    this.l = new Merged(entries, c, this.s, false)
    this.i = createInstance(def, this.l.out, c.r)
    mountInstance(this.i, anchor.parentNode!, anchor)
  }

  u(dirty: Dirty): void {
    // Slot instances that exist before the child updates; ones the child mounts
    // during its update are already current.
    const owned = this.s.length ? this.s.map((s) => [...s.b]) : null
    const prev = this.l.out
    if (this.l.update(dirty)) {
      const changed = diffKeys(prev, this.l.out)
      if (changed) {
        this.i.p = this.l.out
        updateInstance(this.i, changed)
      } else {
        this.l.out = prev // nothing observable changed: keep the props object
      }
    }
    if (owned) {
      for (let j = 0; j < owned.length; j++) {
        const slot = this.s[j]
        for (const b of owned[j]) if (slot.b.has(b)) updateBlock(slot.d, b, dirty)
      }
    }
  }

  d(): void {
    unmountInstance(this.i)
  }
}

export function comp(anchor: Comment, def: ComponentDef, entries: readonly Entry[], slots: BlockDef[], c: Ctx): Region {
  return new CompPart(anchor, def, entries, slots, c)
}

// ---------------------------------------------------------------------------
// Root props: the object passed to mount() / root.update(), treated as if it were
// spread onto the component (`<Comp {...props} />`). Compared by key; unmarked
// functions are passed as stable forwarders, as for any other component.

export class RootProps {
  /** the props passed last; forwarders read from it */
  v: unknown
  l: Merged

  constructor(props: unknown, c: Ctx) {
    this.v = props
    // Its getter reads no flags: it is re-evaluated on every set().
    this.l = new Merged([{ k: null, g: () => this.v }], c, null, false)
  }

  /** The props object for the instance. */
  get out(): Props {
    return this.l.out
  }

  /**
   * Take the props passed to root.update(). Returns the names that changed, or null.
   * A new unmarked function is not a change, but forwarders call it from now on.
   */
  set(props: unknown): Set<string> | null {
    this.v = props
    const prev = this.l.out
    if (!this.l.update(NONE)) return null
    const changed = diffKeys(prev, this.l.out)
    if (!changed) this.l.out = prev // nothing observable changed: keep the props object
    return changed
  }
}
