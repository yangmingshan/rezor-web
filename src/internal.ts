// Runtime helpers referenced only by compiled output.
import { DEV } from './runtime/dev.ts'
import type { ComponentDef } from './runtime/instance.ts'
import type { BlockDef } from './runtime/types.ts'

export { attr, block, cls, comp, cond, ct, d, keyed, list, on, ph, prop, ref, set, sp, spread, text, tpl, type Entry } from './runtime/parts.ts'
export type { Block, BlockDef, Ctx } from './runtime/types.ts'
export { checkPure, SKIP } from './runtime/values.ts'

/**
 * `component(render, view)` compiles to `defineComponent(render, viewBlock, name, keys, props, F)`:
 * the snapshot keys the view's bindings read with their flags, the props likewise (both
 * `[name, field, ...]`), and the constructor of the view's flags.
 */
export function defineComponent(
  render: ComponentDef['r'],
  view: BlockDef,
  name: string,
  keys: ComponentDef['k'],
  props: readonly string[],
  F: ComponentDef['F'],
): ComponentDef {
  if (DEV && typeof render !== 'function') throw new Error('[rezor] component(render, view): render must be a function.')
  const pk = new Map<string, string>()
  for (let i = 0; i < props.length; i += 2) pk.set(props[i], props[i + 1])
  return { r: render, v: view, n: name || render.name, k: keys, pk, F }
}
