// JSX types for `jsxImportSource: "@rezor/web"`. Views are compiled away, so the
// runtime functions below only exist to satisfy the module shape.

declare const ELEMENT: unique symbol

type Primitive = string | number | bigint | boolean | null | undefined

export type ClassValue = Primitive | { readonly [name: string]: unknown } | readonly ClassValue[]
export type StyleValue = string | { readonly [name: string]: string | number | null | undefined } | null | undefined
export type Ref<T> = { current: T | null } | ((el: T | null) => void)
/** A `key`: rebuilds the element when it changes; on a list row, identifies the row. */
export type Key = unknown

/** Handler props take the event with a typed `currentTarget`. */
export type EventHandler<E extends Event, T> = (event: E & { currentTarget: T }) => unknown

/** React-style handler names mapped to DOM event types. The runtime lowercases the name after `on`. */
interface EventMap {
  onAbort: UIEvent
  onAnimationEnd: AnimationEvent
  onAnimationIteration: AnimationEvent
  onAnimationStart: AnimationEvent
  onAuxClick: MouseEvent
  onBeforeInput: InputEvent
  onBlur: FocusEvent
  onCanPlay: Event
  onCanPlayThrough: Event
  onChange: Event
  onClick: MouseEvent
  onClose: Event
  onCompositionEnd: CompositionEvent
  onCompositionStart: CompositionEvent
  onCompositionUpdate: CompositionEvent
  onContextMenu: MouseEvent
  onCopy: ClipboardEvent
  onCut: ClipboardEvent
  onDblClick: MouseEvent
  onDoubleClick: MouseEvent
  onDrag: DragEvent
  onDragEnd: DragEvent
  onDragEnter: DragEvent
  onDragLeave: DragEvent
  onDragOver: DragEvent
  onDragStart: DragEvent
  onDrop: DragEvent
  onDurationChange: Event
  onEnded: Event
  onError: Event
  onFocus: FocusEvent
  onFocusIn: FocusEvent
  onFocusOut: FocusEvent
  onGotPointerCapture: PointerEvent
  onInput: Event
  onInvalid: Event
  onKeyDown: KeyboardEvent
  onKeyPress: KeyboardEvent
  onKeyUp: KeyboardEvent
  onLoad: Event
  onLoadedData: Event
  onLoadedMetadata: Event
  onLoadStart: Event
  onLostPointerCapture: PointerEvent
  onMouseDown: MouseEvent
  onMouseEnter: MouseEvent
  onMouseLeave: MouseEvent
  onMouseMove: MouseEvent
  onMouseOut: MouseEvent
  onMouseOver: MouseEvent
  onMouseUp: MouseEvent
  onPaste: ClipboardEvent
  onPause: Event
  onPlay: Event
  onPlaying: Event
  onPointerCancel: PointerEvent
  onPointerDown: PointerEvent
  onPointerEnter: PointerEvent
  onPointerLeave: PointerEvent
  onPointerMove: PointerEvent
  onPointerOut: PointerEvent
  onPointerOver: PointerEvent
  onPointerUp: PointerEvent
  onProgress: ProgressEvent
  onReset: Event
  onResize: UIEvent
  onScroll: Event
  onScrollEnd: Event
  onSeeked: Event
  onSeeking: Event
  onSelect: Event
  onSubmit: SubmitEvent
  onTimeUpdate: Event
  onToggle: Event
  onTouchCancel: TouchEvent
  onTouchEnd: TouchEvent
  onTouchMove: TouchEvent
  onTouchStart: TouchEvent
  onTransitionCancel: TransitionEvent
  onTransitionEnd: TransitionEvent
  onTransitionRun: TransitionEvent
  onTransitionStart: TransitionEvent
  onVolumeChange: Event
  onWaiting: Event
  onWheel: WheelEvent
}

type EventProps<T> = { [K in keyof EventMap]?: EventHandler<EventMap[K], T> | null | undefined } & {
  // `onClickCapture`: the same event, listened to in the capture phase.
  [K in keyof EventMap as `${K}Capture`]?: EventHandler<EventMap[K], T> | null | undefined
} & {
  // Any other `onXxx` must still be a function. Lowercase `onclick` is not an event.
  [K: `on${Capitalize<string>}`]: ((event: any) => unknown) | null | undefined
}

/** Keys of the DOM element type that are written as attributes or properties in JSX. */
type Reserved = 'className' | 'style' | 'children' | 'innerText' | 'outerHTML' | 'outerText' | 'nodeValue'

type DOMProps<T> = {
  [K in keyof T as K extends Reserved | `on${string}` ? never : K extends string ? (T[K] extends Primitive ? K : never) : never]?:
    | (T[K] extends string ? string | number : T[K])
    | null
    | undefined
}

interface BaseProps<T> {
  key?: Key
  class?: ClassValue
  className?: ClassValue
  style?: StyleValue
  ref?: Ref<T>
  children?: JSX.Children
}

interface DataAriaProps {
  [K: `data-${string}`]: unknown
  [K: `aria-${string}`]: unknown
}

export type HTMLProps<T> = DOMProps<T> & EventProps<T> & BaseProps<T> & DataAriaProps & { for?: string; htmlFor?: string }

/** SVG attributes are not derived from the DOM types; any attribute is accepted. */
export type SVGProps<T> = EventProps<T> & BaseProps<T> & { [attr: string]: unknown }

type HTMLElements = { [K in keyof HTMLElementTagNameMap]: HTMLProps<HTMLElementTagNameMap[K]> }
type SVGElements = {
  [K in Exclude<keyof SVGElementTagNameMap, keyof HTMLElementTagNameMap>]: SVGProps<SVGElementTagNameMap[K]>
}

export declare namespace JSX {
  interface Element {
    readonly [ELEMENT]: true
  }
  type Child = Element | Primitive
  type Children = Child | readonly Children[]

  interface ElementChildrenAttribute {
    children: {}
  }
  interface IntrinsicAttributes {
    key?: Key
  }
  interface IntrinsicElements extends HTMLElements, SVGElements {}
}

function notCompiled(): never {
  throw new Error('[rezor] JSX must be compiled by @rezor/web/babel and is only allowed inside component views.')
}

/** What a view returns: an element or fragment, a condition (may be null), or a list. */
export type ViewNode = JSX.Element | readonly JSX.Element[] | null | undefined

export const jsx: (type: unknown, props: unknown, key?: unknown) => JSX.Element = notCompiled
export const jsxs = jsx

/** `<Fragment key={...}>`: a fragment that can take a key. Compiled away. */
export function Fragment(props: { children?: JSX.Children }): JSX.Element {
  void props
  return notCompiled()
}
