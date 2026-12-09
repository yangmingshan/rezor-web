import { isStringBoolean, VALUE_PROPS } from '../shared.ts'
import { DEV } from './dev.ts'

export const SVG_NS = 'http://www.w3.org/2000/svg'

export function svg(tag: string): Element {
  return document.createElementNS(SVG_NS, tag)
}

/** Dynamic text: null, undefined, true and false render as ''. */
export function toText(v: unknown): string {
  return v == null || typeof v === 'boolean' ? '' : String(v)
}

/** Remove the sibling range `s..e` (inclusive). */
export function removeRange(s: Node, e: Node): void {
  const parent = s.parentNode
  if (!parent) return
  let n: Node | null = s
  while (n) {
    const next: Node | null = n === e ? null : n.nextSibling
    parent.removeChild(n)
    n = next
  }
}

/** Move the sibling range `s..e` (inclusive) before `before`. */
export function moveRange(s: Node, e: Node, parent: Node, before: Node | null): void {
  let n: Node | null = s
  while (n) {
    const next: Node | null = n === e ? null : n.nextSibling
    parent.insertBefore(n, before)
    n = next
  }
}

// ---------------------------------------------------------------------------
// Attributes and properties
//
// On HTML elements a name that exists on the element (`name in el`) is set as a
// property (value, checked, volume, ariaLabel, ...), so the JSX types, which are
// derived from the DOM element types, match what happens at runtime. A few names
// are always attributes. SVG elements always use attributes.

const ATTRIBUTE_ONLY: ReadonlySet<string> = new Set(['width', 'height', 'href', 'list', 'form', 'download', 'role', 'popover'])

const propDefaults = new Map<string, unknown>()

function defaultProp(el: Element, name: string): unknown {
  const key = el.localName + ':' + name
  if (!propDefaults.has(key)) {
    propDefaults.set(key, (document.createElement(el.localName) as unknown as Record<string, unknown>)[name])
  }
  return propDefaults.get(key)
}

export function normalizeName(name: string): string {
  return name === 'className' ? 'class' : name === 'htmlFor' ? 'for' : name
}

function usesProperty(el: Element, name: string): boolean {
  return el.namespaceURI !== SVG_NS && !ATTRIBUTE_ONLY.has(name) && !name.includes('-') && name in el
}

/**
 * Apply one attribute-like value. `prev` is the value applied last time
 * (needed to diff style objects).
 */
export function setProp(el: Element, name: string, value: unknown, prev: unknown): void {
  name = normalizeName(name)
  if (name === 'style') return setStyle(el as HTMLElement, value, prev)
  if (name === 'class') return setClass(el, value)
  if (typeof value === 'function') {
    if (DEV) console.warn(`[rezor] Ignoring function value for \`${name}\`. Event handlers are written as onXxx.`)
    return
  }
  if (usesProperty(el, name)) {
    const target = el as unknown as Record<string, unknown>
    if (value == null) {
      // Removing the attribute resets reflected properties (maxLength, tabIndex, ...).
      // Others (value, volume) get their default, unless the setter rejects it.
      el.removeAttribute(name)
      // A checkbox/radio value reflects its attribute ("on" without it). Custom
      // elements are not instantiated to read a default: the property is cleared.
      if (name === 'value' && el.localName === 'input' && /^(checkbox|radio)$/.test((el as HTMLInputElement).type)) return
      if (el.localName.includes('-')) {
        try {
          target[name] = undefined
        } catch {
          // read-only
        }
        return
      }
      const d = defaultProp(el, name)
      if (target[name] !== d) {
        try {
          target[name] = d
        } catch {
          // e.g. maxLength = -1 throws IndexSizeError
        }
      }
      return
    }
    const cur = target[name]
    if (typeof value === 'boolean' && typeof cur !== 'boolean') {
      // e.g. ariaHidden={true}: string-typed property, boolean value.
      if (!name.startsWith('aria')) return setAttr(el, name, value)
      value = String(value)
    }
    // Skipping equal writes keeps the caret in place for controlled values. Other
    // properties are always written so that reflected attributes appear
    // (e.g. type="submit" on a button, where the property already defaults to "submit").
    if (cur === value && VALUE_PROPS.has(name)) return
    try {
      target[name] = value
      return
    } catch {
      // read-only property: fall back to the attribute
    }
  }
  setAttr(el, name, value)
}

function setAttr(el: Element, name: string, value: unknown): void {
  if (value == null) {
    el.removeAttribute(name)
  } else if (typeof value === 'boolean') {
    if (isStringBoolean(name)) el.setAttribute(name, String(value))
    else if (value) el.setAttribute(name, '')
    else el.removeAttribute(name)
  } else {
    el.setAttribute(name, String(value))
  }
}

/** `class` as an attribute: strings, arrays and `{ name: bool }` objects; null/undefined/false remove it. */
export function setClass(el: Element, value: unknown): void {
  const v = normalizeClass(value)
  if (v == null || v === false) el.removeAttribute('class')
  else el.setAttribute('class', String(v))
}

function normalizeClass(v: unknown): unknown {
  if (v == null || typeof v !== 'object') return v
  const out: string[] = []
  collectClass(v, out)
  return out.join(' ')
}

function collectClass(v: unknown, out: string[]): void {
  if (!v) return
  if (typeof v !== 'object') {
    if (v !== true) out.push(String(v))
  } else if (Array.isArray(v)) {
    for (const x of v) collectClass(x, out)
  } else {
    for (const k in v) if ((v as Record<string, unknown>)[k]) out.push(k)
  }
}

type StyleObject = Record<string, unknown>

function setStyle(el: HTMLElement, value: unknown, prev: unknown): void {
  if (value == null || value === false) {
    el.removeAttribute('style')
    return
  }
  const style = el.style
  if (typeof value !== 'object') {
    style.cssText = String(value)
    return
  }
  const next = value as StyleObject
  const old = prev != null && typeof prev === 'object' ? (prev as StyleObject) : null
  if (!old) {
    if (prev != null && prev !== false) style.cssText = ''
  } else {
    for (const k in old) if (!(k in next)) setStyleProp(style, k, null)
  }
  for (const k in next) {
    const v = next[k]
    if (!old || !Object.is(old[k], v)) setStyleProp(style, k, v)
  }
}

export function setStyleProp(style: CSSStyleDeclaration, key: string, v: unknown): void {
  const empty = v == null || v === false
  if (key.includes('-')) {
    if (empty) style.removeProperty(key)
    else style.setProperty(key, String(v))
  } else {
    ;(style as unknown as Record<string, string>)[key] = empty ? '' : String(v)
  }
}

export function setRef(ref: unknown, el: Element | null): void {
  if (typeof ref === 'function') ref(el)
  else if (ref != null && typeof ref === 'object') (ref as { current: unknown }).current = el
}

// ---------------------------------------------------------------------------
// Events: a node stores the handler `f` and its data `c` per event type; the
// handler reads what it needs when the event fires, so it is always the latest.
// Bubbling events are delegated: one listener per type on the document walks the
// event path. Capture-phase handlers and events that do not bubble (or that the
// browser makes passive at the document, like wheel and touchmove) are bound on
// the element itself.

export type Handler = (c: any, e: Event) => unknown

type Slots = Record<string, unknown>

const DELEGATED: ReadonlySet<string> = new Set([
  'beforeinput',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
  'input',
  'change',
  'submit',
  'reset',
  'keydown',
  'keyup',
  'keypress',
  'focusin',
  'focusout',
  'mousedown',
  'mouseup',
  'mousemove',
  'mouseover',
  'mouseout',
  'pointerdown',
  'pointerup',
  'pointermove',
  'pointerover',
  'pointerout',
  'pointercancel',
  'dragstart',
  'drag',
  'dragend',
  'dragenter',
  'dragleave',
  'dragover',
  'drop',
  'copy',
  'cut',
  'paste',
  'compositionstart',
  'compositionupdate',
  'compositionend',
])

/**
 * Events a user triggers one at a time (React's discrete events). Effects still
 * queued from an earlier commit run before their handlers, so that a handler sees
 * what the effects of the previous update did: one press or key dispatches several
 * of them in one task (pointerdown, mousedown, focusin; keydown, keypress, input),
 * with no paint in between. Continuous events (pointermove, scroll, wheel...) are
 * not here: they are dispatched in step with frames, before rAF callbacks, and
 * would run the effects before every paint.
 */
const DISCRETE: ReadonlySet<string> = new Set([
  'beforeinput',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
  'input',
  'change',
  'submit',
  'reset',
  'keydown',
  'keyup',
  'keypress',
  'focusin',
  'focusout',
  'focus',
  'blur',
  'mousedown',
  'mouseup',
  'pointerdown',
  'pointerup',
  'pointercancel',
  'touchstart',
  'touchend',
  'touchcancel',
  'dragstart',
  'dragend',
  'drop',
  'copy',
  'cut',
  'paste',
  'compositionstart',
  'compositionupdate',
  'compositionend',
  'select',
  'invalid',
  'cancel',
  'close',
  'play',
  'pause',
  'ratechange',
  'seeked',
  'volumechange',
])

let beforeHandlers: () => void = () => {}

/** Set by the scheduler (runs the queued effects), so dom.ts does not depend on it. */
export function setBeforeHandlersHook(fn: () => void): void {
  beforeHandlers = fn
}

function key(type: string, capture: boolean): string {
  return capture ? '$$' + type + '$capture' : '$$' + type
}

function directListener(this: Element, e: Event): void {
  const k = '$$' + e.type
  const f = (this as unknown as Slots)[k] as Handler | undefined
  if (!f) return
  if (DISCRETE.has(e.type)) beforeHandlers()
  f((this as unknown as Slots)[k + 'C'], e)
}

function captureListener(this: Element, e: Event): void {
  const k = '$$' + e.type + '$capture'
  const f = (this as unknown as Slots)[k] as Handler | undefined
  if (!f) return
  if (DISCRETE.has(e.type)) beforeHandlers()
  f((this as unknown as Slots)[k + 'C'], e)
}

const delegatedTypes = new Set<string>()

function delegate(type: string): void {
  if (delegatedTypes.has(type)) return
  delegatedTypes.add(type)
  document.addEventListener(type, dispatch)
}

/** Mouse events that browsers do not deliver to disabled form controls. */
const CLICKS: ReadonlySet<string> = new Set(['click', 'dblclick', 'auxclick', 'mousedown', 'mouseup'])
const FORM_CONTROLS: ReadonlySet<string> = new Set(['button', 'input', 'select', 'textarea'])

/**
 * Walk the event path from the target up, calling each node's handler with
 * `currentTarget` set to that node, as native bubbling would. Stops after
 * stopPropagation(). Click-type mouse events skip disabled form controls. A
 * handler that throws does not stop the others; the first error is rethrown
 * at the end, after the controlled-input write-back is queued.
 */
function dispatch(e: Event): void {
  const k = '$$' + e.type
  const kc = k + 'C'
  const path = e.composedPath()
  const clicks = CLICKS.has(e.type)
  let ready = !DISCRETE.has(e.type)
  let current: EventTarget | null = null
  let error: unknown = null
  let failed = false
  Object.defineProperty(e, 'currentTarget', { configurable: true, get: () => current })
  try {
    for (const node of path) {
      if (node === document) break
      const f = (node as unknown as Slots)[k] as Handler | undefined
      if (!f) continue
      if (clicks && FORM_CONTROLS.has((node as Element).localName) && (node as HTMLButtonElement).disabled) continue
      if (!ready) {
        ready = true
        beforeHandlers()
      }
      current = node
      try {
        f((node as unknown as Slots)[kc], e)
      } catch (err) {
        if (!failed) {
          failed = true
          error = err
        }
      }
      if (e.cancelBubble) break
    }
  } finally {
    // Back to the native getter (document during dispatch, null afterwards).
    delete (e as unknown as { currentTarget?: unknown }).currentTarget
  }
  if (afterInput !== null && (e.type === 'input' || e.type === 'change')) afterInput(path[0] as Element)
  if (failed) throw error
}

/** Set by controlled(), so apps without controlled inputs do not ship the restore code. */
let afterInput: ((target: Element) => void) | null = null

export function on(el: Element, type: string, f: Handler, c: unknown, capture = false): void {
  const k = key(type, capture)
  const slots = el as unknown as Slots
  const had = slots[k] !== undefined
  slots[k] = f
  slots[k + 'C'] = c
  if (had) return
  if (!capture && DELEGATED.has(type)) delegate(type)
  else el.addEventListener(type, capture ? captureListener : directListener, capture)
}

export function off(el: Element, type: string, capture = false): void {
  const k = key(type, capture)
  const slots = el as unknown as Slots
  if (slots[k] === undefined) return
  slots[k] = undefined
  slots[k + 'C'] = undefined
  if (capture || !DELEGATED.has(type)) el.removeEventListener(type, capture ? captureListener : directListener, capture)
}

export function hasHandler(el: Element, type: string, capture = false): boolean {
  return (el as unknown as Slots)[key(type, capture)] !== undefined
}

// ---------------------------------------------------------------------------
// Controlled form elements: after an input/change event has been handled (the
// delegated dispatch above) and the resulting updates flushed, write the last
// rendered value back if the DOM differs.

type Controlled = Element & { $$ctl?: Array<() => void> }

let flushHook: () => void = () => {}

/** Set by the scheduler, so dom.ts does not depend on it. */
export function setFlushHook(fn: () => void): void {
  flushHook = fn
}

function restoreSoon(el: Controlled): void {
  queueMicrotask(() => {
    flushHook()
    restore(el)
    // The browser unchecked the previously checked radio of the group without an event.
    const input = el as unknown as HTMLInputElement
    if (input.localName === 'input' && input.type === 'radio' && input.name) {
      const scope = input.form ?? input.getRootNode()
      if ('querySelectorAll' in scope) {
        for (const other of (scope as ParentNode).querySelectorAll<HTMLInputElement>('input[type="radio"]')) {
          if (other !== input && other.name === input.name) restore(other)
        }
      }
    }
  })
}

function restore(el: Element): void {
  const list = (el as Controlled).$$ctl
  if (list) for (const fn of list) fn()
}

export function isFormControl(el: Element): boolean {
  const tag = el.localName
  return el.namespaceURI !== SVG_NS && (tag === 'input' || tag === 'textarea' || tag === 'select')
}

export function controlled(el: Element, fn: () => void): void {
  const c = el as Controlled
  ;(c.$$ctl ??= []).push(fn)
  afterInput ??= (target) => {
    if ((target as Controlled).$$ctl) restoreSoon(target as Controlled)
  }
  delegate('input')
  delegate('change')
}
