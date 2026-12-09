// Rules shared by the compiler (src/babel) and the runtime (src/runtime).

/** `onClick` style names (an uppercase letter after `on`). Lowercase `onclick` is not an event. */
export function isEventName(name: string): boolean {
  return name.length > 2 && name[0] === 'o' && name[1] === 'n' && name[2] >= 'A' && name[2] <= 'Z'
}

/**
 * `onClick` → click, `onClickCapture` → click in the capture phase, `onDoubleClick` → dblclick.
 * `onGotPointerCapture` / `onLostPointerCapture` are events whose own name ends in "Capture".
 */
export function parseEventName(name: string): { type: string; capture: boolean } {
  let type = name.slice(2).toLowerCase()
  let capture = false
  if (type.endsWith('capture') && type !== 'gotpointercapture' && type !== 'lostpointercapture') {
    type = type.slice(0, -'capture'.length)
    capture = true
  }
  if (type === 'doubleclick') type = 'dblclick'
  return { type, capture }
}

/**
 * Properties applied after every other attribute of the element, so that `min`, `max`,
 * `step`, `type` and `<option>` children are in place before the value is sanitized.
 */
export const VALUE_PROPS: ReadonlySet<string> = new Set([
  'value',
  'checked',
  'defaultValue',
  'defaultChecked',
  'valueAsNumber',
  'valueAsDate',
  'selectedIndex',
])

/** Tags that exist only in SVG. Tags shared with HTML (a, script, style, title) are SVG only inside <svg>. */
export const SVG_ONLY_TAGS: ReadonlySet<string> = new Set([
  'svg',
  'animate',
  'animateMotion',
  'animateTransform',
  'circle',
  'clipPath',
  'defs',
  'desc',
  'ellipse',
  'feBlend',
  'feColorMatrix',
  'feComponentTransfer',
  'feComposite',
  'feConvolveMatrix',
  'feDiffuseLighting',
  'feDisplacementMap',
  'feDistantLight',
  'feDropShadow',
  'feFlood',
  'feFuncA',
  'feFuncB',
  'feFuncG',
  'feFuncR',
  'feGaussianBlur',
  'feImage',
  'feMerge',
  'feMergeNode',
  'feMorphology',
  'feOffset',
  'fePointLight',
  'feSpecularLighting',
  'feSpotLight',
  'feTile',
  'feTurbulence',
  'filter',
  'foreignObject',
  'g',
  'image',
  'line',
  'linearGradient',
  'marker',
  'mask',
  'metadata',
  'mpath',
  'path',
  'pattern',
  'polygon',
  'polyline',
  'radialGradient',
  'rect',
  'set',
  'stop',
  'switch',
  'symbol',
  'text',
  'textPath',
  'tspan',
  'use',
  'view',
])

/** Attributes whose boolean values are written as "true" / "false" instead of present / absent. */
export function isStringBoolean(name: string): boolean {
  const n = name.toLowerCase()
  return n.startsWith('aria-') || n.startsWith('data-') || n === 'draggable' || n === 'spellcheck' || n === 'contenteditable'
}

/** DOM event types: `on` + one of these in lowercase is an event-handler attribute, not a plain one. */
export const EVENT_TYPES: ReadonlySet<string> = new Set([
  'abort', 'animationend', 'animationiteration', 'animationstart', 'auxclick', 'beforeinput', 'beforetoggle', 'blur',
  'cancel', 'canplay', 'canplaythrough', 'change', 'click', 'close', 'compositionend', 'compositionstart',
  'compositionupdate', 'contextmenu', 'copy', 'cut', 'dblclick', 'drag', 'dragend', 'dragenter', 'dragleave',
  'dragover', 'dragstart', 'drop', 'durationchange', 'emptied', 'ended', 'error', 'focus', 'focusin', 'focusout',
  'gotpointercapture', 'input', 'invalid', 'keydown', 'keypress', 'keyup', 'load', 'loadeddata', 'loadedmetadata',
  'loadstart', 'lostpointercapture', 'mousedown', 'mouseenter', 'mouseleave', 'mousemove', 'mouseout', 'mouseover',
  'mouseup', 'paste', 'pause', 'play', 'playing', 'pointercancel', 'pointerdown', 'pointerenter', 'pointerleave',
  'pointermove', 'pointerout', 'pointerover', 'pointerup', 'progress', 'ratechange', 'reset', 'resize', 'scroll',
  'scrollend', 'seeked', 'seeking', 'select', 'selectionchange', 'selectstart', 'slotchange', 'stalled', 'submit',
  'suspend', 'timeupdate', 'toggle', 'touchcancel', 'touchend', 'touchmove', 'touchstart', 'transitioncancel',
  'transitionend', 'transitionrun', 'transitionstart', 'volumechange', 'waiting', 'wheel',
])
