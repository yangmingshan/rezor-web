import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { component, flushSync, mount, useLayoutEffect, useRef, useState, type JSX } from '@rezor/web'
import { lis } from '../src/runtime/parts.ts'
import { parseEventName } from '../src/shared.ts'

let root: HTMLElement

beforeEach(() => {
  document.body.innerHTML = ''
  root = document.createElement('div')
  document.body.appendChild(root)
})

afterEach(() => {
  vi.restoreAllMocks()
})

const q = <E extends Element = HTMLElement>(sel: string) => root.querySelector<E>(sel)!

function handle<T>() {
  return { current: undefined as unknown as T }
}

/** Let the controlled-input restore (a microtask after the event) run. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

// Components used as tags must be module-level bindings.
const Dot = component(
  () => ({}),
  () => <circle r="5" />,
)

const SvgSlot = component(
  (_: { children?: JSX.Children }) => ({}),
  ($) => <g>{$.props.children}</g>,
)

const Group = component(
  () => ({ r: 2 }),
  ($) => (
    <g>
      <rect width={$.r} />
    </g>
  ),
)

describe('attribute values', () => {
  it('writes booleans as "true"/"false" on aria-*, data-* and enumerated attributes', () => {
    const h = handle<(v: boolean) => void>()
    const C = component(
      () => {
        const [on, setOn] = useState(false)
        h.current = setOn
        return { on }
      },
      ($) => <div aria-expanded={$.on} aria-hidden={!$.on} data-on={$.on} draggable={$.on} hidden={$.on} />,
    )
    mount(C, root)
    const div = q('div')
    expect(div.getAttribute('aria-expanded')).toBe('false')
    expect(div.getAttribute('aria-hidden')).toBe('true')
    expect(div.getAttribute('data-on')).toBe('false')
    expect(div.getAttribute('draggable')).toBe('false')
    expect(div.hasAttribute('hidden')).toBe(false)

    h.current(true)
    flushSync()
    expect(div.getAttribute('aria-expanded')).toBe('true')
    expect(div.getAttribute('aria-hidden')).toBe('false')
    expect(div.getAttribute('data-on')).toBe('true')
    expect(div.getAttribute('draggable')).toBe('true')
    expect(div.getAttribute('hidden')).toBe('')
  })

  it('writes static boolean attributes the same way', () => {
    const C = component(
      () => ({}),
      () => <div aria-hidden={true} data-x={false} hidden={false} />,
    )
    mount(C, root)
    expect(q('div').outerHTML).toBe('<div aria-hidden="true" data-x="false"></div>')
  })

  it('sets names that exist on the element as properties', () => {
    const h = handle<(v: boolean) => void>()
    const C = component(
      () => {
        const [on, setOn] = useState(true)
        h.current = setOn
        return { on }
      },
      ($) => <input type="checkbox" indeterminate={$.on} tabIndex={$.on ? -1 : undefined} title={$.on ? 't' : undefined} />,
    )
    mount(C, root)
    const input = q<HTMLInputElement>('input')
    expect(input.indeterminate).toBe(true)
    expect(input.getAttribute('tabindex')).toBe('-1')
    expect(input.getAttribute('title')).toBe('t')
    h.current(false)
    flushSync()
    expect(input.indeterminate).toBe(false)
    expect(input.hasAttribute('tabindex')).toBe(false)
    expect(input.hasAttribute('title')).toBe(false)
  })

  it('resets a property to its default when the value becomes undefined', () => {
    const h = handle<(v: number | undefined) => void>()
    const C = component(
      () => {
        const [m, setM] = useState<number | undefined>(5)
        h.current = setM
        return { m }
      },
      ($) => <input maxLength={$.m} />,
    )
    mount(C, root)
    expect(q('input').getAttribute('maxlength')).toBe('5')
    h.current(undefined)
    expect(() => flushSync()).not.toThrow()
    expect(q('input').hasAttribute('maxlength')).toBe(false)
  })

  it('resets a checkbox value to "on", and does not construct custom elements for defaults', () => {
    let constructed = 0
    class XWidget extends HTMLElement {
      mode: string | undefined = 'x'
      constructor() {
        super()
        constructed++
      }
    }
    if (!customElements.get('x-widget')) customElements.define('x-widget', XWidget)
    const h = handle<(v: string | null) => void>()
    const C = component(
      () => {
        const [v, setV] = useState<string | null>('yes')
        h.current = setV
        return { v }
      },
      ($) => (
        <div>
          <input type="checkbox" value={$.v} />
          {/* @ts-expect-error custom elements are not typed */}
          <x-widget mode={$.v} />
        </div>
      ),
    )
    mount(C, root)
    const made = constructed
    h.current(null)
    flushSync()
    expect(q<HTMLInputElement>('input').value).toBe('on')
    expect((q('x-widget') as XWidget).mode).toBeUndefined()
    expect(constructed).toBe(made)
  })

  it('keeps <style> text as raw text', () => {
    const C = component(
      () => ({}),
      () => <style>{'.a > .b { color: red } /* & */'}</style>,
    )
    mount(C, root)
    expect(q('style').textContent).toBe('.a > .b { color: red } /* & */')
  })

  it('mounts blocks with empty static text', () => {
    const C = component(
      () => ({ x: 'x', on: false }),
      ($) => (
        <div>
          {''}
          <b>{$.x}</b>
          {$.on ? <>on</> : null}
          {``}
        </div>
      ),
    )
    expect(() => mount(C, root)).not.toThrow()
    expect(q('b').textContent).toBe('x')
  })

  it('writes reflected attributes even when they equal the property default', () => {
    const C = component(
      () => ({ t: 'text' }),
      ($) => (
        <div>
          <button type="submit" />
          <input type={$.t} />
        </div>
      ),
    )
    mount(C, root)
    expect(q('button').getAttribute('type')).toBe('submit')
    expect(q('input').getAttribute('type')).toBe('text')
  })

  it('never writes a function as an attribute', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const C = component(
      () => ({ extra: { onclick: () => 1 } as Record<string, unknown> }),
      ($) => <div {...$.extra} />,
    )
    mount(C, root)
    expect(q('div').hasAttribute('onclick')).toBe(false)
    expect(warn).toHaveBeenCalledOnce()
  })
})

describe('spread', () => {
  it('treats class and className as one key; the later one wins', () => {
    const h = handle<(v: Record<string, unknown>) => void>()
    const C = component(
      () => {
        const [extra, setExtra] = useState<Record<string, unknown>>({ className: 'b' })
        h.current = setExtra
        return { extra }
      },
      ($) => <div class="a" {...$.extra} />,
    )
    mount(C, root)
    expect(q('div').className).toBe('b')
    h.current({})
    flushSync()
    expect(q('div').className).toBe('a')
  })
})

describe('spread class order', () => {
  it('lets the later of class/className win, in source order', () => {
    const C = component(
      () => ({ a: { className: 'b' } as Record<string, unknown>, b: { class: 'z' } as Record<string, unknown> }),
      ($) => <div class="a" {...$.a} {...$.b} />,
    )
    mount(C, root)
    expect(q('div').className).toBe('z')
  })
})

describe('controlled form elements', () => {
  it('treats value={undefined} as uncontrolled', async () => {
    const C = component(
      () => {
        const [v] = useState<string>()
        return { v, ignore: () => {} }
      },
      ($) => <input value={$.v} onInput={$.ignore} />,
    )
    mount(C, root)
    const input = q<HTMLInputElement>('input')
    input.value = 'abc'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(input.value).toBe('abc')
  })

  it('restores the whole radio group when a change is rejected', async () => {
    const C = component(
      () => ({ v: 'a', ignore: () => {} }),
      ($) => (
        <form>
          <input type="radio" name="g" value="a" checked={$.v === 'a'} onChange={$.ignore} />
          <input type="radio" name="g" value="b" checked={$.v === 'b'} onChange={$.ignore} />
        </form>
      ),
    )
    mount(C, root)
    const [a, b] = [...root.querySelectorAll<HTMLInputElement>('input')]
    b.click()
    await settle()
    expect([a.checked, b.checked]).toEqual([true, false])
  })

  it('leaves an uncontrolled select (value={undefined}) alone when its options change', () => {
    const set = handle<(opts: string[]) => void>()
    const C = component(
      () => {
        const [opts, setOpts] = useState(['a', 'b'])
        set.current = setOpts
        return { sel: undefined as string | undefined, opts }
      },
      ($) => (
        <select value={$.sel}>
          {$.opts.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ),
    )
    mount(C, root)
    const select = q<HTMLSelectElement>('select')
    const write = vi.spyOn(select, 'value', 'set')
    select.value = 'b' // the user's choice
    set.current(['a', 'b', 'c'])
    flushSync()
    expect(write).toHaveBeenCalledTimes(1) // only the user's
    expect(select.value).toBe('b')
  })

  it('re-applies a select value from a spread after its options change', () => {
    const set = handle<(opts: string[]) => void>()
    const C = component(
      () => {
        const [opts, setOpts] = useState<string[]>([])
        set.current = setOpts
        return { attrs: { value: 'b' } as Record<string, unknown>, opts }
      },
      ($) => (
        <select {...$.attrs}>
          {$.opts.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ),
    )
    mount(C, root)
    set.current(['a', 'b', 'c'])
    flushSync()
    expect(q<HTMLSelectElement>('select').value).toBe('b')
  })

  it('re-applies a select value after its options change', () => {
    const set = handle<(opts: string[]) => void>()
    const C = component(
      () => {
        const [opts, setOpts] = useState<string[]>([])
        set.current = setOpts
        return { sel: 'b', opts }
      },
      ($) => (
        <select value={$.sel}>
          {$.opts.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ),
    )
    mount(C, root)
    set.current(['a', 'b', 'c'])
    flushSync()
    expect(q<HTMLSelectElement>('select').value).toBe('b')
  })

  it('restores a text edit that the handler rejects', async () => {
    const C = component(
      () => {
        const [v, setV] = useState('abc')
        return {
          v,
          onInput: (e: Event) => {
            const next = (e.currentTarget as HTMLInputElement).value
            if (next.length <= 3) setV(next)
          },
        }
      },
      ($) => <input value={$.v} onInput={$.onInput} />,
    )
    mount(C, root)
    const input = q<HTMLInputElement>('input')
    input.value = 'abcd'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(input.value).toBe('abc')
    input.value = 'ab'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(input.value).toBe('ab')
  })

  it('restores a checkbox whose handler refuses to toggle', async () => {
    const C = component(
      () => ({ on: false, ignore: () => {} }),
      ($) => <input type="checkbox" checked={$.on} onChange={$.ignore} />,
    )
    mount(C, root)
    const input = q<HTMLInputElement>('input')
    input.click()
    await settle()
    expect(input.checked).toBe(false)
  })

  it('also restores when the handler is on an ancestor', async () => {
    const C = component(
      () => ({ v: 'x', ignore: () => {} }),
      ($) => (
        <form onInput={$.ignore}>
          <input value={$.v} />
        </form>
      ),
    )
    mount(C, root)
    const input = q<HTMLInputElement>('input')
    input.value = 'xy'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(input.value).toBe('x')
  })
})

describe('refs', () => {
  it('keeps an object ref on the new row when a keyed row is replaced', () => {
    const h = handle<(id: number) => void>()
    let shared: { current: HTMLInputElement | null } = { current: null }
    const C = component(
      () => {
        const [id, setId] = useState(1)
        const input = useRef<HTMLInputElement>(null)
        h.current = setId
        shared = input
        return { rows: [{ id }], input }
      },
      ($) => (
        <div>
          {$.rows.map((r) => (
            <input key={r.id} ref={$.input} data-id={r.id} />
          ))}
        </div>
      ),
    )
    mount(C, root)
    h.current(2)
    flushSync()
    expect(shared.current).toBe(q('input'))
    expect(shared.current!.dataset.id).toBe('2')
  })

  it('attaches refs once the element is in the document, before layout effects', () => {
    const seen: string[] = []
    const C = component(
      () => {
        const input = useRef<HTMLInputElement>(null)
        useLayoutEffect(() => {
          seen.push(`layout: ${input.current?.isConnected}`)
        }, [])
        return { input, cb: (el: HTMLElement | null) => el && seen.push(`callback: ${el.isConnected}`) }
      },
      ($) => (
        <div>
          <p ref={$.cb} />
          <input ref={$.input} />
        </div>
      ),
    )
    mount(C, root)
    expect(seen).toEqual(['callback: true', 'layout: true'])
  })

  it('calls the latest callback ref with null on unmount', () => {
    const calls: string[] = []
    const h = handle<(n: number) => void>()
    const C = component(
      () => {
        const [n, setN] = useState(0)
        h.current = setN
        return { n, cb: (el: Element | null) => calls.push(`${n}:${el ? el.localName : 'null'}`) }
      },
      ($) => <p ref={$.cb}>{$.n}</p>,
    )
    const app = mount(C, root)
    h.current(1)
    flushSync()
    app.unmount()
    expect(calls).toEqual(['0:p', '1:null'])
  })
})

describe('events', () => {
  it('listens in the capture phase for onXxxCapture', () => {
    const log: string[] = []
    const C = component(
      () => ({ outer: () => log.push('outer capture'), inner: () => log.push('inner') }),
      ($) => (
        <div onClickCapture={$.outer}>
          <button onClick={$.inner} />
        </div>
      ),
    )
    mount(C, root)
    q('button').click()
    expect(log).toEqual(['outer capture', 'inner'])
  })

  it('delegates: sets currentTarget, honors stopPropagation, skips disabled elements', () => {
    const log: string[] = []
    const C = component(
      () => ({
        outer: (e: MouseEvent) => log.push('outer:' + (e.currentTarget as Element).localName),
        inner: (e: MouseEvent) => {
          log.push('inner:' + (e.currentTarget as Element).localName)
          e.stopPropagation()
        },
        off: () => log.push('disabled'),
      }),
      ($) => (
        <div onClick={$.outer}>
          <button id="a" onClick={$.inner}>
            <b>a</b>
          </button>
          <button id="b" disabled onClick={$.off}>
            <i>b</i>
          </button>
        </div>
      ),
    )
    mount(C, root)
    q('#a b').click()
    expect(log).toEqual(['inner:button'])
    q('#b i').click()
    expect(log).toEqual(['inner:button', 'outer:div'])
  })

  it('keeps dispatching when a handler throws, then reports the error', () => {
    const log: string[] = []
    const reported: string[] = []
    const onError = (e: ErrorEvent) => {
      reported.push(e.error?.message ?? e.message)
      e.preventDefault()
    }
    window.addEventListener('error', onError)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const C = component(
      () => ({
        outer: () => log.push('outer'),
        inner: () => {
          log.push('inner')
          throw new Error('handler boom')
        },
      }),
      ($) => (
        <div onClick={$.outer}>
          <button onClick={$.inner} />
        </div>
      ),
    )
    mount(C, root)
    // Browsers report a listener's error (window 'error'); vitest's happy-dom rethrows it from click().
    try {
      q('button').click()
    } catch (e) {
      reported.push((e as Error).message)
    }
    window.removeEventListener('error', onError)
    expect(log).toEqual(['inner', 'outer'])
    expect(reported).toEqual(['handler boom'])
  })

  it('skips disabled form controls only for click-type mouse events', () => {
    const log: string[] = []
    const C = component(
      () => ({ over: () => log.push('over'), click: () => log.push('click') }),
      ($) => <button disabled onPointerOver={$.over} onClick={$.click} />,
    )
    mount(C, root)
    q('button').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
    q('button').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(log).toEqual(['over'])
  })

  it('restores the native currentTarget after a delegated dispatch', () => {
    let event: Event | null = null
    const C = component(
      () => ({ click: (e: MouseEvent) => (event = e) }),
      ($) => <button onClick={$.click} />,
    )
    mount(C, root)
    q('button').click()
    expect(event).not.toBeNull()
    expect(event!.currentTarget).toBeNull()
  })

  it('binds events that do not bubble on the element itself', () => {
    const log: string[] = []
    const C = component(
      () => ({ focus: () => log.push('focus'), enter: () => log.push('enter') }),
      ($) => <input onFocus={$.focus} onMouseEnter={$.enter} />,
    )
    mount(C, root)
    q('input').dispatchEvent(new FocusEvent('focus'))
    q('input').dispatchEvent(new MouseEvent('mouseenter'))
    expect(log).toEqual(['focus', 'enter'])
  })

  it('adds one document listener per delegated event type', () => {
    const add = vi.spyOn(document, 'addEventListener')
    const C = component(
      () => ({ rows: [1, 2, 3], pick: () => {} }),
      ($) => (
        <ul>
          {$.rows.map((r) => (
            <li onDblClick={$.pick}>{r}</li>
          ))}
        </ul>
      ),
    )
    mount(C, root)
    mount(C, root)
    expect(add.mock.calls.filter(([type]) => type === 'dblclick')).toHaveLength(1)
  })

  it('parses event names', () => {
    expect(parseEventName('onClick')).toEqual({ type: 'click', capture: false })
    expect(parseEventName('onClickCapture')).toEqual({ type: 'click', capture: true })
    expect(parseEventName('onDoubleClick')).toEqual({ type: 'dblclick', capture: false })
    expect(parseEventName('onGotPointerCapture')).toEqual({ type: 'gotpointercapture', capture: false })
    expect(parseEventName('onLostPointerCaptureCapture')).toEqual({ type: 'lostpointercapture', capture: true })
  })
})

describe('longest increasing subsequence', () => {
  it('finds positions of a longest increasing run, ignoring -1', () => {
    const seq = (xs: number[]) => lis(Int32Array.from(xs))
    expect(seq([])).toEqual([])
    expect(seq([0, 1, 2])).toEqual([0, 1, 2])
    expect(seq([2, 1, 0])).toHaveLength(1)
    expect(seq([98, 2, 3, 4, 1])).toEqual([1, 2, 3])
    expect(seq([-1, 5, -1, 6, 0])).toEqual([1, 3])
    const values = [3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5]
    const out = seq(values)
    expect(out).toHaveLength(4)
    for (let i = 1; i < out.length; i++) expect(values[out[i]]).toBeGreaterThan(values[out[i - 1]])
  })
})

describe('SVG', () => {
  it('creates SVG-only root elements of a component in the SVG namespace', () => {
    const App = component(
      () => ({}),
      () => (
        <svg>
          <Dot />
          <Group />
        </svg>
      ),
    )
    mount(App, root)
    for (const sel of ['circle', 'g', 'rect']) expect(q(sel).namespaceURI).toBe('http://www.w3.org/2000/svg')
    expect(q('rect').getAttribute('width')).toBe('2')
  })

  it('creates list rows, condition branches and slots inside <svg> in the SVG namespace', () => {
    const C = component(
      () => ({ pts: [1, 2], on: true }),
      ($) => (
        <svg>
          {$.pts.map((p) => (
            <circle r={p} />
          ))}
          {$.on ? <rect width="1" /> : null}
          <SvgSlot>
            <path d="M0" />
          </SvgSlot>
        </svg>
      ),
    )
    mount(C, root)
    const ns = (sel: string) => [...root.querySelectorAll(sel)].map((el) => el.namespaceURI)
    const svgNs = 'http://www.w3.org/2000/svg'
    expect(ns('circle')).toEqual([svgNs, svgNs])
    expect(ns('rect')).toEqual([svgNs])
    expect(ns('path')).toEqual([svgNs])
  })

  it('keeps tags shared with HTML as HTML outside <svg>', () => {
    const C = component(
      () => ({}),
      () => (
        <div>
          <a href="#x">link</a>
          <svg>
            <a href="#y">
              <text>t</text>
            </a>
          </svg>
        </div>
      ),
    )
    mount(C, root)
    expect(q('div > a').namespaceURI).toBe('http://www.w3.org/1999/xhtml')
    expect(q('svg a').namespaceURI).toBe('http://www.w3.org/2000/svg')
  })
})
