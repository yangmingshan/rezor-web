// When things update, and what: which bindings are re-evaluated (counted with
// track()), when components re-render, and who updates slots.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  component,
  flushSync,
  Fragment,
  mount,
  pure,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  type JSX,
} from '@rezor/web'

let root: HTMLElement

beforeEach(() => {
  document.body.innerHTML = ''
  root = document.createElement('div')
  document.body.appendChild(root)
  for (const k in counts) delete counts[k]
  log.length = 0
})

// Effects run after paint: run what a test left queued now, not in the next test.
afterEach(() => {
  try {
    flushSync()
  } finally {
    vi.restoreAllMocks()
  }
})

const q = <E extends Element = HTMLElement>(sel: string) => root.querySelector<E>(sel)!
const qa = <E extends Element = HTMLElement>(sel: string) => [...root.querySelectorAll<E>(sel)]

function handle<T>() {
  return { current: undefined as unknown as T }
}

/** Module-level: count how often a template binding is evaluated. */
const counts: Record<string, number> = {}
function track<T>(name: string, value: T): T {
  counts[name] = (counts[name] ?? 0) + 1
  return value
}

const log: string[] = []

// ---------------------------------------------------------------------------
// Components used as tags (must be module-level)

const Child = component(
  (props: { label: string; onPress?: () => void }) => {
    log.push(`child render ${props.label}`)
    return { upper: props.label.toUpperCase() }
  },
  ($) => (
    <button onClick={$.props.onPress}>
      {track('child upper', $.upper)}/{track('child label', $.props.label)}
    </button>
  ),
)

const Card = component(
  (_: { title?: string; children?: JSX.Children }) => {
    log.push('card render')
    const [open, setOpen] = useState(true)
    return { open, toggle: () => setOpen(!open) }
  },
  ($) => (
    <section>
      <h2 onClick={$.toggle}>{$.props.title}</h2>
      {$.open ? <div class="body">{$.props.children}</div> : null}
    </section>
  ),
)

const PassThrough = component(
  (_: { children?: JSX.Children }) => {
    log.push('pass render')
    return {}
  },
  ($) => <Card title="inner">{$.props.children}</Card>,
)

const Spy = component(
  (props: Record<string, unknown>) => {
    log.push('spy render ' + Object.keys(props).sort().join(','))
    return {}
  },
  ($) => <i>{String($.props.a)}</i>,
)

const Fmt = component(
  (props: { fmt: (n: number) => string; n: number }) => {
    log.push('fmt render')
    return { fmt: props.fmt }
  },
  ($) => <i>{$.fmt($.props.n)}</i>,
)

const EffectChild = component(
  (props: { onReady: () => void }) => {
    useEffect(() => {
      log.push('effect ran')
      props.onReady()
    }, [props.onReady])
    return {}
  },
  () => <i />,
)

const Leaf = component(
  (props: { n: number }) => {
    log.push(`leaf render ${props.n}`)
    const [own, setOwn] = useState(0)
    leafSet.current = setOwn
    return { own }
  },
  ($) => (
    <i>
      {$.props.n}:{$.own}
    </i>
  ),
)
const leafSet = handle<(n: number) => void>()

const Kid = component(
  (props: { name: string; onLeave: () => void }) => {
    useEffect(() => () => props.onLeave(), [])
    return {}
  },
  ($) => <i>{$.props.name}</i>,
)

const EffectKid = component(
  () => {
    const [n, setN] = useState(0)
    kidSet.current = setN
    useEffect(() => {
      log.push(`kid effect ${n}`)
    }, [n])
    return { n }
  },
  ($) => <i>{$.n}</i>,
)
const kidSet = handle<(n: number) => void>()

/** Passes everything through to Spy / Child. */
const SpreadAll = component(
  (_: Record<string, unknown>) => {
    log.push('spreadall render')
    return {}
  },
  ($) => <Spy {...$.props} />,
)

const Relay = component(
  (_: { label: string; onPress: () => void }) => ({}),
  ($) => <Child label={$.props.label} onPress={$.props.onPress} />,
)

/** Calls a function prop during render. */
const Label = component(
  (props: { format: (n: number) => string; n: number }) => ({ text: props.format(props.n) }),
  ($) => <i>{$.text}</i>,
)

// ---------------------------------------------------------------------------

describe('snapshot diff', () => {
  it('re-evaluates only the bindings whose keys changed and updates text in place', () => {
    const set = handle<{ a: (v: number) => void; b: (v: number) => void }>()
    const C = component(
      () => {
        const [a, setA] = useState(0)
        const [b, setB] = useState(0)
        set.current = { a: setA, b: setB }
        return { a, b }
      },
      ($) => (
        <div>
          <p>{track('a', $.a)}</p>
          <p title={track('b title', String($.b))}>{track('b', $.b)}</p>
        </div>
      ),
    )
    mount(C, root)
    expect(counts).toEqual({ a: 1, b: 1, 'b title': 1 })
    const text = q('p').firstChild
    set.current.a(1)
    flushSync()
    expect(counts).toEqual({ a: 2, b: 1, 'b title': 1 })
    expect(q('p').firstChild).toBe(text)
    expect(text!.textContent).toBe('1')
    set.current.b(1)
    flushSync()
    expect(counts).toEqual({ a: 2, b: 2, 'b title': 2 })
  })

  it('clears the flags between updates: what changed in the last one is not updated again', () => {
    const set = handle<(n: number) => void>()
    const C = component(
      (_: { a: number }) => {
        const [n, setN] = useState(0)
        set.current = setN
        return { n }
      },
      ($) => (
        <p>
          {track('a', $.props.a)} {track('n', $.n)}
        </p>
      ),
    )
    const r = mount(C, root, { a: 1 })
    r.update({ a: 2 })
    expect(counts).toEqual({ a: 2, n: 1 })
    set.current(1) // state only: the flag `a` got in the last update is cleared
    flushSync()
    expect(counts).toEqual({ a: 2, n: 2 })
    r.update({ a: 3 }) // props only
    expect(counts).toEqual({ a: 3, n: 2 })
    expect(q('p').textContent).toBe('3 1')
  })

  it('does no view work when only handlers change, and the click uses the latest closure', () => {
    const set = handle<(n: number) => void>()
    const seen: number[] = []
    const C = component(
      () => {
        const [secret, setSecret] = useState(0)
        set.current = setSecret
        return { label: 'x', click: () => seen.push(secret) }
      },
      ($) => (
        <button onClick={$.click} data-kind={track('kind', typeof $.click)}>
          {track('label', $.label)}
        </button>
      ),
    )
    mount(C, root)
    set.current(42)
    flushSync()
    // `click` is read by a binding, but two unmarked functions compare equal
    expect(counts).toEqual({ label: 1, kind: 1 })
    q('button').click()
    expect(seen).toEqual([42])
  })

  it('re-evaluates every binding that calls a pure function when its reference changes', () => {
    const set = handle<(n: number) => void>()
    const C = component(
      () => {
        const [factor, setFactor] = useState(1)
        set.current = setFactor
        const scale = useMemo(() => pure((x: number) => x * factor), [factor])
        return { scale, xs: [1, 2] }
      },
      ($) => (
        <ul>
          {$.xs.map((x) => (
            <li key={x}>{track('scale', $.scale(x))}</li>
          ))}
        </ul>
      ),
    )
    mount(C, root)
    set.current(10)
    flushSync()
    expect(qa('li').map((li) => li.textContent)).toEqual(['10', '20'])
    expect(counts.scale).toBe(4)
  })

  it('reports a template call of an unmarked function once (dev)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const set = handle<(n: number) => void>()
    const C = component(
      () => {
        const [n, setN] = useState(0)
        set.current = setN
        const fmt = (x: number) => `#${x}`
        const pretty = useMemo(() => pure((x: number) => `<${x}>`), [])
        return { n, fmt, pretty }
      },
      ($) => (
        <p>
          {$.fmt($.n)}
          {$.pretty($.n)}
        </p>
      ),
    )
    mount(C, root)
    expect(error).toHaveBeenCalledTimes(1)
    expect(String(error.mock.calls[0][0])).toContain('`$.fmt` is called in a template but is not marked with pure()')
  })

  it('keeps optional chains intact around the dev check', () => {
    const C = component(
      () => ({ fn: undefined as undefined | (() => string) }),
      ($) => <p>{$.fn?.().length}</p>,
    )
    expect(() => mount(C, root)).not.toThrow()
    expect(q('p').textContent).toBe('')
  })

  it('reports useEffectEvent wrappers called in a template (dev)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const C = component(
      () => {
        const read = useEffectEvent(() => 'x')
        return { read }
      },
      ($) => <p>{$.read()}</p>,
    )
    mount(C, root)
    expect(error).toHaveBeenCalledOnce()
  })

  it('reports unmarked functions called in callbacks passed to a call, or passed directly (dev)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const C = component(
      () => ({ xs: [1, 2, 3], odd: (x: number) => x % 2 === 1, big: (x: number) => x > 1 }),
      ($) => (
        <ul>
          {$.xs
            .filter((x) => $.odd(x))
            .filter($.big)
            .map((x) => (
              <li key={x}>{x}</li>
            ))}
        </ul>
      ),
    )
    mount(C, root)
    expect(qa('li').map((li) => li.textContent)).toEqual(['3'])
    expect(error.mock.calls.map(([m]) => String(m).match(/`([^`]+)` is called/)![1]).sort()).toEqual(['$.big', '$.odd'])
  })

  it('does not report a callback prop that calls a handler later', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const picked: number[] = []
    const C = component(
      () => ({ pick: (id: number) => picked.push(id) }),
      ($) => <Child label="x" onPress={() => $.pick(7)} />,
    )
    mount(C, root)
    q('button').click()
    expect(picked).toEqual([7])
    expect(error).not.toHaveBeenCalled()
  })
})

describe('path prefixes', () => {
  it('skips bindings below an unchanged prefix, and updates them when it changes', () => {
    type Profile = { avatar: string; bio: string }
    type User = { name: string; profile: Profile }
    let reads = 0
    const counted = (avatar: string, bio: string): Profile => ({
      get avatar() {
        reads++
        return avatar
      },
      get bio() {
        reads++
        return bio
      },
    })
    const set = handle<(u: User) => void>()
    const profile = counted('a.png', 'hi')
    const App = component(
      () => {
        const [user, setUser] = useState<User>({ name: 'x', profile })
        set.current = setUser
        return { user }
      },
      ($) => (
        <div>
          <img src={$.user.profile.avatar} />
          <p>{$.user.profile.bio}</p>
          <b>{$.user.name}</b>
        </div>
      ),
    )
    mount(App, root)
    expect(reads).toBe(2)
    set.current({ name: 'y', profile }) // new user, same profile object
    flushSync()
    expect(q('b').textContent).toBe('y')
    expect(reads).toBe(2) // nothing below $.user.profile was read
    set.current({ name: 'y', profile: counted('b.png', 'hi') })
    flushSync()
    expect(q('img').getAttribute('src')).toBe('b.png')
    expect(q('p').textContent).toBe('hi')
    expect(reads).toBe(4)
  })
})

describe('child components', () => {
  function parent() {
    const set = handle<{ label: (v: string) => void; other: (v: number) => void }>()
    const pressed: number[] = []
    const App = component(
      () => {
        const [label, setLabel] = useState('a')
        const [other, setOther] = useState(0)
        set.current = { label: setLabel, other: setOther }
        return { label, other, press: () => pressed.push(other) }
      },
      ($) => (
        <div>
          <span>{$.other}</span>
          <Child label={$.label} onPress={track('press', $.press)} />
        </div>
      ),
    )
    mount(App, root)
    return { set: set.current, pressed }
  }

  it('re-runs only when a prop actually changes', () => {
    const { set } = parent()
    expect(log).toEqual(['child render a'])
    set.other(1)
    flushSync()
    expect(q('span').textContent).toBe('1')
    expect(log).toEqual(['child render a'])
    set.label('b')
    flushSync()
    expect(log).toEqual(['child render a', 'child render b'])
    expect(q('button').textContent).toBe('B/b')
  })

  it('does not re-run when a handler prop changes, and calls the latest handler', () => {
    const { set, pressed } = parent()
    set.other(7) // press now closes over 7
    flushSync()
    expect(log).toEqual(['child render a'])
    expect(counts.press).toBe(1) // the prop binding was not even re-evaluated
    q('button').click()
    expect(pressed).toEqual([7])
  })

  it('runs render before the view, and updates the view once, when props change', () => {
    const { set } = parent()
    for (const k in counts) delete counts[k]
    set.label('b')
    flushSync()
    expect(counts).toEqual({ 'child upper': 1, 'child label': 1 })
    expect(q('button').textContent).toBe('B/b')
  })

  it('collects several changed props into one render', () => {
    const set = handle<(v: number) => void>()
    const App = component(
      () => {
        const [n, setN] = useState(0)
        set.current = setN
        return { n }
      },
      ($) => <Spy a={$.n} b={$.n + 1} c={'' + $.n} />,
    )
    mount(App, root)
    set.current(1)
    flushSync()
    expect(log).toEqual(['spy render a,b,c', 'spy render a,b,c'])
  })

  it('renders a child once when it and its parent both update in one flush', () => {
    const set = handle<(v: number) => void>()
    const App = component(
      () => {
        const [n, setN] = useState(0)
        set.current = setN
        return { n }
      },
      ($) => <Leaf n={$.n} />,
    )
    mount(App, root)
    log.length = 0
    leafSet.current(5)
    set.current(1)
    flushSync()
    expect(log).toEqual(['leaf render 1'])
    expect(q('i').textContent).toBe('1:5')
  })

  it('keeps an effect that depends on a handler prop from re-running (forwarder is stable)', () => {
    const set = handle<(v: number) => void>()
    const App = component(
      () => {
        const [n, setN] = useState(0)
        set.current = setN
        return { n, ready: () => log.push(`ready ${n}`) }
      },
      ($) => (
        <p>
          {$.n}
          <EffectChild onReady={$.ready} />
        </p>
      ),
    )
    mount(App, root)
    set.current(1)
    flushSync()
    expect(log).toEqual(['effect ran', 'ready 0'])
  })

  it('re-classifies a prop when it switches between unmarked and pure', () => {
    const set = handle<(marked: boolean) => void>()
    const App = component(
      () => {
        const [marked, setMarked] = useState(false)
        set.current = setMarked
        const plain = (n: number) => `plain ${n}`
        const fancy = useMemo(() => pure((n: number) => `fancy ${n}`), [])
        return { fmt: marked ? fancy : plain }
      },
      ($) => <Fmt fmt={$.fmt} n={1} />,
    )
    vi.spyOn(console, 'error').mockImplementation(() => {}) // the forwarder is unmarked
    mount(App, root)
    expect(q('i').textContent).toBe('plain 1')
    set.current(true)
    flushSync()
    expect(q('i').textContent).toBe('fancy 1')
    expect(log).toEqual(['fmt render', 'fmt render'])
  })

  it('forwards a handler through an intermediate component', () => {
    const set = handle<(n: number) => void>()
    const pressed: number[] = []
    const App = component(
      () => {
        const [n, setN] = useState(0)
        set.current = setN
        return { n, press: () => pressed.push(n) }
      },
      ($) => (
        <div data-n={$.n}>
          <Relay label="x" onPress={$.press} />
        </div>
      ),
    )
    mount(App, root)
    set.current(9)
    flushSync()
    q('button').click()
    expect(pressed).toEqual([9])
    expect(log).toEqual(['child render x'])
  })

  it('re-renders for a pure prop; reports an unmarked prop called during render, once (dev)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const set = handle<(k: number) => void>()
    const App = component(
      () => {
        const [k, setK] = useState(1)
        set.current = setK
        const scaled = useMemo(() => pure((n: number) => `x${n * k}`), [k])
        return { plain: (n: number) => `#${n * k}`, scaled }
      },
      ($) => (
        <p>
          <Label format={$.plain} n={1} />
          <Label format={$.scaled} n={1} />
        </p>
      ),
    )
    mount(App, root)
    expect(qa('i').map((i) => i.textContent)).toEqual(['#1', 'x1'])
    expect(error).toHaveBeenCalledOnce()
    expect(String(error.mock.calls[0][0])).toContain('`props.format` is called during the render of Label but is not marked with pure()')
    set.current(2)
    flushSync()
    // The unmarked function changed without a re-render: its result is stale. The pure one re-rendered.
    expect(qa('i').map((i) => i.textContent)).toEqual(['#1', 'x2'])
    expect(error).toHaveBeenCalledOnce()
  })

  it('does not report an unmarked prop called outside render', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const App = component(
      () => ({ ready: () => log.push('ready') }),
      ($) => <EffectChild onReady={$.ready} />,
    )
    mount(App, root)
    flushSync()
    expect(log).toEqual(['effect ran', 'ready'])
    expect(error).not.toHaveBeenCalled()
  })

  it('evaluates only the handler when a forwarder is called (e.g. from a cleanup)', () => {
    const set = handle<(u: { name: string } | null) => void>()
    const App = component(
      () => {
        const [u, setU] = useState<{ name: string } | null>({ name: 'x' })
        set.current = setU
        return { u, leave: () => log.push('left') }
      },
      ($) => ($.u ? <Kid name={$.u.name} onLeave={$.leave} /> : null),
    )
    mount(App, root)
    set.current(null)
    expect(() => flushSync()).not.toThrow()
    expect(log).toEqual(['left'])
    expect(root.querySelector('i')).toBeNull()
  })

  it("runs a child's effects before its parent's when both update in one flush", () => {
    const set = handle<(n: number) => void>()
    const App = component(
      () => {
        const [n, setN] = useState(0)
        set.current = setN
        useEffect(() => {
          log.push(`parent effect ${n}`)
        }, [n])
        return { n }
      },
      ($) => (
        <p>
          {$.n}
          <EffectKid />
        </p>
      ),
    )
    mount(App, root)
    flushSync()
    log.length = 0
    kidSet.current(1)
    set.current(1)
    flushSync()
    expect(log).toEqual(['kid effect 1', 'parent effect 1'])
  })

  it('compares root props shallowly in root.update', () => {
    const app = mount(Child, root, { label: 'a' })
    app.update({ label: 'a' })
    expect(log).toEqual(['child render a'])
    app.update({ label: 'b' })
    expect(log).toEqual(['child render a', 'child render b'])
    expect(q('button').textContent).toBe('B/b')
  })

  it('passes unmarked root props as forwarders: a new function is not a change, the latest is called', () => {
    const pressed: number[] = []
    const app = mount<{ label: string; onPress?: () => void }>(Child, root, { label: 'a', onPress: () => pressed.push(1) })
    app.update({ label: 'a', onPress: () => pressed.push(2) })
    expect(log).toEqual(['child render a'])
    q('button').click()
    expect(pressed).toEqual([2])
    app.update({ label: 'a' }) // removing it is a change
    expect(log).toEqual(['child render a', 'child render a'])
    q('button').click()
    expect(pressed).toEqual([2])
  })

  it('keeps a root effect that depends on an unmarked prop from re-running', () => {
    const app = mount(EffectChild, root, { onReady: () => log.push('ready 1') })
    app.update({ onReady: () => log.push('ready 2') })
    expect(log).toEqual(['effect ran', 'ready 1'])
    app.unmount()
  })

  it('re-renders a root for a new pure prop; reports an unmarked root prop called during render (dev)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = mount(Label, root, { format: pure((n: number) => `a${n}`), n: 1 })
    app.update({ format: pure((n: number) => `b${n}`), n: 1 })
    expect(q('i').textContent).toBe('b1')
    expect(error).not.toHaveBeenCalled()
    app.update({ format: (n: number) => `c${n}`, n: 1 }) // pure to unmarked is a change
    expect(q('i').textContent).toBe('c1')
    expect(error).toHaveBeenCalledOnce()
    expect(String(error.mock.calls[0][0])).toContain('`props.format` is called during the render of Label')
  })

  it('ignores root props that are not a plain object (dev warning)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    class Box {
      label = 'boxed'
    }
    mount(Spy, root, new Box() as unknown as Record<string, unknown>)
    expect(warn).toHaveBeenCalledOnce()
    expect(log).toEqual(['spy render '])
  })
})

describe('slots', () => {
  it('are updated by the parent without re-running the child', () => {
    const set = handle<(v: string) => void>()
    const App = component(
      () => {
        const [name, setName] = useState('a')
        set.current = setName
        return { name }
      },
      ($) => (
        <Card title="t">
          <b>{$.name}</b>
        </Card>
      ),
    )
    mount(App, root)
    set.current('b')
    flushSync()
    expect(q('b').textContent).toBe('b')
    expect(log).toEqual(['card render'])
  })

  it('are updated with the flags of their owner, while the child updates with its own', () => {
    const set = handle<{ title: (v: string) => void; name: (v: string) => void }>()
    const App = component(
      () => {
        const [title, setTitle] = useState('t')
        const [name, setName] = useState('a')
        set.current = { title: setTitle, name: setName }
        return { title, name }
      },
      // The slot is compiled first: `name` is the owner's f0, like the card's `$.props.title`.
      ($) => (
        <Card title={$.title}>
          <b>{track('name', $.name)}</b>
        </Card>
      ),
    )
    mount(App, root)
    set.current.title('u') // the card updates (its own f0 is set); the slot reads nothing that changed
    flushSync()
    expect(q('h2').textContent).toBe('u')
    expect(counts).toEqual({ name: 1 })
    set.current.name('b') // the card's props are the same: only the slot updates
    flushSync()
    expect(q('b').textContent).toBe('b')
    expect(counts).toEqual({ name: 2 })
    expect(log).toEqual(['card render', 'card render'])
  })

  it('mount with the current parent state when the child shows them later', () => {
    const set = handle<(v: string) => void>()
    const App = component(
      () => {
        const [name, setName] = useState('a')
        set.current = setName
        return { name }
      },
      ($) => (
        <Card title="t">
          <b>{$.name}</b>
        </Card>
      ),
    )
    mount(App, root)
    q('h2').click() // the card hides its body
    flushSync()
    expect(root.querySelector('b')).toBeNull()
    set.current('b')
    flushSync()
    q('h2').click()
    flushSync()
    expect(q('b').textContent).toBe('b')
    set.current('c')
    flushSync()
    expect(q('b').textContent).toBe('c')
  })

  it('passed through to a grandchild are still updated by their owner', () => {
    const set = handle<(v: string) => void>()
    const App = component(
      () => {
        const [name, setName] = useState('a')
        set.current = setName
        return { name }
      },
      ($) => (
        <PassThrough>
          <b>{$.name}</b>
        </PassThrough>
      ),
    )
    mount(App, root)
    log.length = 0
    set.current('b')
    flushSync()
    expect(q('b').textContent).toBe('b')
    expect(log).toEqual([])
  })

  it('inside list rows follow the row data', () => {
    const set = handle<(rows: { id: number; name: string }[]) => void>()
    const App = component(
      () => {
        const [rows, setRows] = useState([{ id: 1, name: 'a' }])
        set.current = setRows
        return { rows }
      },
      ($) => (
        <div>
          {$.rows.map((r) => (
            <Card key={r.id} title={r.name}>
              <b>{r.name}</b>
            </Card>
          ))}
        </div>
      ),
    )
    mount(App, root)
    set.current([{ id: 1, name: 'z' }])
    flushSync()
    expect(q('h2').textContent).toBe('z')
    expect(q('b').textContent).toBe('z')
  })
})

describe('spread', () => {
  it('to a component: compares by key, passes unknown keys through, forwards handlers', () => {
    const set = handle<(v: Record<string, unknown>) => void>()
    const App = component(
      () => {
        const [extra, setExtra] = useState<Record<string, unknown>>({ a: 1, onX: () => 1 })
        set.current = setExtra
        return { extra }
      },
      ($) => <Spy {...$.extra} />,
    )
    mount(App, root)
    set.current({ a: 1, onX: () => 2 }) // new object, same values, new handler
    flushSync()
    expect(log).toEqual(['spy render a,onX'])
    set.current({ a: 2, onX: () => 2, extra: true })
    flushSync()
    expect(log).toEqual(['spy render a,onX', 'spy render a,extra,onX'])
    expect(q('i').textContent).toBe('2')
    set.current({ a: 2 })
    flushSync()
    expect(log.at(-1)).toBe('spy render a')
  })

  it('passes $.props through with a spread; pure values compare by reference', () => {
    const set = handle<(v: number) => void>()
    const App = component(
      () => {
        const [k, setK] = useState(1)
        set.current = setK
        const fmt = useMemo(() => pure((x: number) => x * k), [k])
        return { a: 1, fmt, onX: () => k }
      },
      ($) => <SpreadAll a={$.a} fmt={$.fmt} onX={$.onX} />,
    )
    mount(App, root)
    expect(log).toEqual(['spreadall render', 'spy render a,fmt,onX'])
    set.current(2) // new pure function (a real change) and a new handler (not a change)
    flushSync()
    expect(log).toEqual(['spreadall render', 'spy render a,fmt,onX', 'spreadall render', 'spy render a,fmt,onX'])
  })

  it('on an element: reads only the handler when the event fires', () => {
    const App = component(
      () => ({ t: 't', attrs: { onClick: () => log.push('click') } }),
      ($) => <button title={track('title', $.t)} {...$.attrs} />,
    )
    mount(App, root)
    q('button').click()
    expect(log).toEqual(['click'])
    expect(counts.title).toBe(1)
  })

  it('on an element: calls the latest handler from a spread', () => {
    const set = handle<(n: number) => void>()
    const seen: number[] = []
    const App = component(
      () => {
        const [n, setN] = useState(0)
        set.current = setN
        return { attrs: { title: 't', onClick: () => seen.push(n) } }
      },
      ($) => <button {...$.attrs} />,
    )
    mount(App, root)
    set.current(3)
    flushSync()
    q('button').click()
    expect(seen).toEqual([3])
  })

  it('ignores non-plain objects (dev warning)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const App = component(
      () => ({ list: ['a', 'b'] as unknown as Record<string, unknown> }),
      ($) => <div {...$.list} />,
    )
    mount(App, root)
    expect(q('div').attributes.length).toBe(0)
    expect(warn).toHaveBeenCalled()
  })
})

describe('lists', () => {
  it('updates rows whose reference did not change when outer data changes', () => {
    const set = handle<(id: number) => void>()
    const rows = [{ id: 1 }, { id: 2 }, { id: 3 }]
    const App = component(
      () => {
        const [selected, setSelected] = useState(1)
        set.current = setSelected
        const isSelected = useMemo(() => pure((id: number) => id === selected), [selected])
        return { rows, isSelected }
      },
      ($) => (
        <ul>
          {$.rows.map((r) => (
            <li key={r.id} class={$.isSelected(r.id) ? 'danger' : ''}>
              {track('id', r.id)}
            </li>
          ))}
        </ul>
      ),
    )
    mount(App, root)
    set.current(3)
    flushSync()
    expect(qa('li').map((li) => li.className)).toEqual(['', '', 'danger'])
    expect(counts.id).toBe(3) // row contents did not depend on the selection
  })

  it('updates a row when its item is replaced by a new object with the same key', () => {
    const set = handle<(rows: { id: number; label: string }[]) => void>()
    const App = component(
      () => {
        const [rows, setRows] = useState([
          { id: 1, label: 'a' },
          { id: 2, label: 'b' },
        ])
        set.current = setRows
        return { rows }
      },
      ($) => (
        <ul>
          {$.rows.map((r) => (
            <li key={r.id}>{track('label', r.label)}</li>
          ))}
        </ul>
      ),
    )
    mount(App, root)
    const [first, second] = qa('li')
    set.current([
      { id: 1, label: 'a' }, // new object, same key and label
      { id: 2, label: 'B' },
    ])
    flushSync()
    expect(qa('li')).toEqual([first, second])
    expect(qa('li').map((li) => li.textContent)).toEqual(['a', 'B'])
    expect(counts.label).toBe(4) // both rows got a new item
  })

  it('updates nested rows that read the outer item', () => {
    type G = { id: number; name: string; xs: number[] }
    const set = handle<(gs: G[]) => void>()
    const xs = [1, 2]
    const App = component(
      () => {
        const [gs, setGs] = useState<G[]>([{ id: 1, name: 'a', xs }])
        set.current = setGs
        return { gs }
      },
      ($) => (
        <div>
          {$.gs.map((g) => (
            <Fragment key={g.id}>
              {g.xs.map((x, i) => (
                <p key={x}>
                  {g.name}
                  {x}
                  {i}
                </p>
              ))}
            </Fragment>
          ))}
        </div>
      ),
    )
    mount(App, root)
    set.current([{ id: 1, name: 'b', xs }])
    flushSync()
    expect(qa('p').map((p) => p.textContent)).toEqual(['b10', 'b21'])
  })

  it('re-evaluates a loop variable only in the update where it changed', () => {
    type G = { id: number; name: string; xs: number[] }
    const set = handle<(gs: G[]) => void>()
    const setN = handle<(n: number) => void>()
    const a: G = { id: 1, name: 'a', xs: [1, 2] }
    const b: G = { id: 2, name: 'b', xs: [3] }
    const App = component(
      () => {
        const [gs, setGs] = useState<G[]>([a, b])
        const [n, setNumber] = useState(0)
        set.current = setGs
        setN.current = setNumber
        return { gs, n }
      },
      ($) => (
        <div>
          {$.gs.map((g, gi) => (
            <Fragment key={g.id}>
              {g.xs.map((x, i) => (
                <p key={x}>
                  {track('name', g.name)}:{track('gi', gi)}:{track('x', x)}:{track('i', i)}:{$.n}
                </p>
              ))}
            </Fragment>
          ))}
        </div>
      ),
    )
    mount(App, root)
    const texts = () => qa('p').map((p) => p.textContent)
    expect(counts).toEqual({ name: 3, gi: 3, x: 3, i: 3 })
    // The groups swap: only what reads the outer index changes.
    set.current([b, a])
    flushSync()
    expect(texts()).toEqual(['b:0:3:0:0', 'a:1:1:0:0', 'a:1:2:1:0'])
    expect(counts).toEqual({ name: 3, gi: 6, x: 3, i: 3 })
    // Rows updated for another reason see the flags of this update, not the last one.
    setN.current(1)
    flushSync()
    expect(texts()).toEqual(['b:0:3:0:1', 'a:1:1:0:1', 'a:1:2:1:1'])
    expect(counts).toEqual({ name: 3, gi: 6, x: 3, i: 3 })
    // A new outer item with the same inner array: the inner rows re-read only the outer item.
    set.current([b, { ...a, name: 'A' }])
    flushSync()
    expect(texts()).toEqual(['b:0:3:0:1', 'A:1:1:0:1', 'A:1:2:1:1'])
    expect(counts).toEqual({ name: 5, gi: 6, x: 3, i: 3 })
  })

  it('updates kept rows when their array and something else they read change together', () => {
    type G = { id: number; name: string; xs: number[] }
    type S = { gs: G[]; sel: number }
    const set = handle<(s: S) => void>()
    const b: G = { id: 2, name: 'b', xs: [5] }
    const App = component(
      () => {
        const [s, setS] = useState<S>({ gs: [{ id: 1, name: 'a', xs: [1, 2] }, b], sel: 1 })
        set.current = setS
        return s
      },
      ($) => (
        <div>
          {$.gs.map((g) => (
            <Fragment key={g.id}>
              {g.xs.map((x) => (
                <p key={x} class={x === $.sel ? 'on' : ''}>
                  {g.name}
                  {x}
                </p>
              ))}
            </Fragment>
          ))}
        </div>
      ),
    )
    mount(App, root)
    const [p1, p2] = qa('p')
    // One update: a new outer array, a new group object with a new inner array, and a new selection.
    set.current({ gs: [{ id: 1, name: 'A', xs: [1, 2, 3] }, b], sel: 5 })
    flushSync()
    expect(qa('p').map((p) => p.textContent)).toEqual(['A1', 'A2', 'A3', 'b5'])
    expect(qa('p').map((p) => p.className)).toEqual(['', '', '', 'on'])
    expect(qa('p').slice(0, 2)).toEqual([p1, p2])
  })

  it('nests lists any number of levels deep', () => {
    // a1.xs holds a2, ..., a16 holds a17: sixteen nested arrays around a string
    type Wrap<T, N extends unknown[] = []> = N['length'] extends 16 ? T : Wrap<T[], [...N, 0]>
    type R = { id: number; on: boolean; name: string; xs: Wrap<string> }
    const deep = (v: string) => {
      let xs: unknown = [v]
      for (let k = 1; k < 16; k++) xs = [xs]
      return xs as Wrap<string>
    }
    const set = handle<(rows: R[]) => void>()
    const r: R = { id: 1, on: true, name: 'x', xs: deep('z') }
    const App = component(
      () => {
        const [rows, setRows] = useState<R[]>([r])
        set.current = setRows
        return { rows }
      },
      // prettier-ignore
      ($) => <div>{$.rows.map((a1, i1) => <i key={a1.id}>{a1.xs.map((a2) => <i>{a2.map((a3) => <i>{a3.map((a4) => <i>{a4.map((a5) => <i>{a5.map((a6) => <i>{a6.map((a7) => <i>{a7.map((a8) => <i>{a8.map((a9) => <i>{a9.map((a10) => <i>{a10.map((a11) => <i>{a11.map((a12) => <i>{a12.map((a13) => <i>{a13.map((a14) => <i>{a14.map((a15) => <i>{a15.map((a16) => <i>{a16.map((a17) => <b>{a1.on ? <u>{a1.name}</u> : null}:{i1}:{a17}</b>)}</i>)}</i>)}</i>)}</i>)}</i>)}</i>)}</i>)}</i>)}</i>)}</i>)}</i>)}</i>)}</i>)}</i>)}</i>)}</i>)}</div>,
    )
    mount(App, root)
    const texts = () => qa('b').map((b) => b.textContent)
    expect(texts()).toEqual(['x:0:z'])
    const kept = q('b')
    // The outer item changes; every inner list keeps its array.
    set.current([{ ...r, name: 'y' }])
    flushSync()
    expect(texts()).toEqual(['y:0:z'])
    // The outer index changes too, and the condition 16 levels down flips.
    set.current([{ id: 2, on: true, name: 'n', xs: deep('q') }, { ...r, on: false, name: 'y' }])
    flushSync()
    expect(texts()).toEqual(['n:0:q', ':1:z'])
    expect(qa('b')[1]).toBe(kept)
  })

  it('gives every key read by the view its own flag, past the 31st too', () => {
    type K = Record<`k${number}`, number>
    const set = handle<(patch: K) => void>()
    const App = component(
      () => {
        const [s, setS] = useState(() => Object.fromEntries(Array.from({ length: 33 }, (_, i) => ['k' + i, i])) as K)
        set.current = (patch) => setS((prev) => ({ ...prev, ...patch }))
        return s
      },
      // prettier-ignore
      ($) => <p>{track('k0', $.k0)} {$.k1} {$.k2} {$.k3} {$.k4} {$.k5} {$.k6} {$.k7} {$.k8} {$.k9} {$.k10} {$.k11} {$.k12} {$.k13} {$.k14} {$.k15} {$.k16} {$.k17} {$.k18} {$.k19} {$.k20} {$.k21} {$.k22} {$.k23} {$.k24} {$.k25} {$.k26} {$.k27} {$.k28} {$.k29} {$.k30} {track('k31', $.k31)} {track('k32', $.k32)}</p>,
    )
    mount(App, root)
    const all = Array.from({ length: 33 }, (_, i) => i)
    expect(q('p').textContent).toBe(all.join(' '))
    set.current({ k32: 100 })
    flushSync()
    expect(q('p').textContent).toBe([...all.slice(0, 32), 100].join(' '))
    expect(counts).toEqual({ k0: 1, k31: 1, k32: 2 })
    set.current({ k0: 50 })
    flushSync()
    expect(counts).toEqual({ k0: 2, k31: 1, k32: 2 })
    set.current({ k30: 7, k31: 8 })
    flushSync()
    expect(q('p').textContent).toBe([50, ...all.slice(1, 30), 7, 8, 100].join(' '))
    expect(counts).toEqual({ k0: 2, k31: 2, k32: 2 })
  })

  it('warns about duplicate keys (dev)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const App = component(
      () => ({ rows: [{ id: 1 }, { id: 1 }] }),
      ($) => (
        <ul>
          {$.rows.map((r) => (
            <li key={r.id}>{r.id}</li>
          ))}
        </ul>
      ),
    )
    mount(App, root)
    expect(warn).toHaveBeenCalledOnce()
  })
})
