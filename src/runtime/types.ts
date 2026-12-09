import type { Instance } from './instance.ts'
import type { Dirty, SKIP } from './values.ts'

/**
 * Evaluation context for compiled template code.
 * `$` is `c.r.s`, `$.props` is `c.r.p`, a list item is `c.v` and its index `c.i`;
 * outer loop levels are reached through `c.p`.
 *
 * `dv` / `di`: whether the item / index changed in this update. The list writes both
 * before every update of the row, so they are valid while the row updates and are
 * never cleared. The instance's own context (no list) keeps them false.
 */
export interface Ctx {
  r: Instance
  p: Ctx | null
  v: unknown
  i: number
  dv: boolean
  di: boolean
}

/**
 * A binding's expression, hoisted. A runtime part that decides itself whether to
 * re-evaluate it (a condition's tests, a key, a list's source, merged attributes)
 * passes the flags: then the getter checks its own dependencies first and returns
 * SKIP if none changed.
 */
export interface Getter<T = unknown> {
  (c: Ctx): T
  (c: Ctx, d: Dirty): T | typeof SKIP
}

/** A dynamic piece of a block: a binding, a control-flow region or a child component. */
export interface Part {
  /** Re-evaluate what depends on the flags and patch the DOM. */
  u(dirty: Dirty): void
  /** Release resources (effects, refs, nested blocks). Never removes DOM: the owner does that. */
  d(): void
}

/** A part that owns a range of sibling nodes and ends with a stable node `a`. */
export interface Region extends Part {
  a: Node
}

/** A mounted block: a range of sibling nodes `s..e`, plus fields of the compiled code. */
export interface Block {
  c: Ctx
  s: Node
  e: Node
  [field: string]: unknown
}

/** A compiled block: mount / update / dispose. Its update checks each binding itself. */
export interface BlockDef {
  mount(c: Ctx, parent: Node, before: Node | null): Block
  update: ((b: Block, dirty: Dirty) => void) | null
  dispose: ((b: Block) => void) | null
}
