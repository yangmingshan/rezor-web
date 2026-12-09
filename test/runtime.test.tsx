import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  component,
  flushSync,
  Fragment,
  mount,
  pure,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type JSX,
} from '@rezor/web'
import { Counter } from '../examples/Counter.tsx'
import { Todos } from '../examples/Todos.tsx'

let root: HTMLElement

beforeEach(() => {
  document.body.innerHTML = ''
  root = document.createElement('div')
  document.body.appendChild(root)
})

// Effects run after paint: run what a test left queued now, not in the next test.
afterEach(() => {
  flushSync()
})


// Components used as tags must be module-level bindings (views are hoisted).
const log: string[] = []
const branchCleanup = vi.fn()
const labelRenders = vi.fn()
const seenProps: unknown[] = []

const BranchChild = component(
  () => {
    useEffect(() => branchCleanup, [])
    return {}
  },
  () => <span>child</span>,
)

const Label = component(
  (props: { text: string; n: number }) => {
    labelRenders()
    return { double: props.n * 2 }
  },
  ($) => (
    <span>
      {$.props.text}:{$.double}
    </span>
  ),
)

const Card = component(
  (_: { header?: JSX.Element | null; children?: JSX.Children }) => ({}),
  ($) => (
    <section>
      <header>{$.props.header}</header>
      <main>{$.props.children}</main>
    </section>
  ),
)

const Box = component(
  (_: { children?: JSX.Children }) => ({}),
  ($) => <p>{$.props.children}</p>,
)

const Inner = component(
  (_: { children?: JSX.Children }) => ({}),
  ($) => <em>{$.props.children}</em>,
)

const Outer = component(
  (_: { children?: JSX.Children }) => ({}),
  ($) => <Inner>{$.props.children}</Inner>,
)

const PropsSpy = component(
  (props: { a?: number; b?: number; c?: number }) => {
    seenProps.push({ ...props })
    return {}
  },
  () => <i />,
)

const Button = component(
  (_: { onPress: () => void }) => ({}),
  ($) => <button onClick={$.props.onPress}>go</button>,
)

const EffectChild = component(
  () => {
    useLayoutEffect(() => {
      log.push('child layout')
    })
    useEffect(() => {
      log.push('child effect')
    })
    return {}
  },
  () => <i />,
)

beforeEach(() => {
  log.length = 0
  seenProps.length = 0
  branchCleanup.mockClear()
  labelRenders.mockClear()
})

const ROWS = ['a', 'b', 'c']

const q = <E extends Element = HTMLElement>(sel: string) => root.querySelector<E>(sel)!
const qa = <E extends Element = HTMLElement>(sel: string) => [...root.querySelectorAll<E>(sel)]
const texts = (sel: string) => qa(sel).map((el) => el.textContent)

/** Expose a component's setters to the test. */
function handle<T>() {
  const h = { current: undefined as unknown as T }
  return h
}

describe('Counter example', () => {
  it('renders and responds to clicks', () => {
    mount(Counter, root)
    const [dec, inc] = qa('button')
    expect(q('output').textContent).toBe('0')
    inc.click()
    flushSync()
    expect(q('output').textContent).toBe('1')
    // Each real user click is its own task, so updates flush in between.
    for (const b of [inc, inc, dec]) {
      b.click()
      flushSync()
    }
    expect(q('output').textContent).toBe('2')
  })

  it('batches updates into a microtask', async () => {
    mount(Counter, root)
    const inc = qa('button')[1]
    inc.click()
    expect(q('output').textContent).toBe('0')
    await Promise.resolve()
    expect(q('output').textContent).toBe('1')
  })

  it('updates the text node in place', () => {
    mount(Counter, root)
    const node = q('output').firstChild
    qa('button')[1].click()
    flushSync()
    expect(q('output').firstChild).toBe(node)
  })
})

describe('Todos example', () => {
  function type(value: string) {
    const input = q<HTMLInputElement>('input')
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }
  function submit() {
    q('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    flushSync()
  }
  function add(text: string) {
    type(text)
    submit()
  }

  it('adds, toggles, filters and removes', () => {
    mount(Todos, root, { title: 'My todos' })
    expect(q('h1').textContent).toBe('My todos')
    expect(q('.empty').textContent).toBe('Nothing to do')

    add('a')
    add('b')
    add('c')
    expect(texts('li span')).toEqual(['a', 'b', 'c'])
    expect(q<HTMLInputElement>('input').value).toBe('')
    expect(q('.remaining').textContent).toBe('3 remaining')
    expect(root.querySelector('.empty')).toBeNull()

    qa('li span')[1].click()
    flushSync()
    expect(qa('li').map((li) => li.className)).toEqual(['', 'done', ''])
    expect(q('.remaining').textContent).toBe('2 remaining')

    q('button.filter').click()
    flushSync()
    expect(q('button.filter').textContent).toBe('filter: done')
    expect(texts('li span')).toEqual(['b'])

    q('button.filter').click()
    flushSync()
    expect(texts('li span')).toEqual(['a', 'b', 'c'])

    qa('button.remove')[0].click()
    flushSync()
    expect(texts('li span')).toEqual(['b', 'c'])
  })

  it('keeps list item DOM nodes when other items change', () => {
    mount(Todos, root, { title: 't' })
    add('a')
    add('b')
    const [a, b] = qa('li')
    qa('li span')[0].click()
    flushSync()
    expect(qa('li')[0]).toBe(a)
    expect(qa('li')[1]).toBe(b)
  })

  it('updates $.props through root.update', () => {
    const app = mount(Todos, root, { title: 'one' })
    app.update({ title: 'two' })
    expect(q('h1').textContent).toBe('two')
  })

  it('does not reuse the ids of initial todos', () => {
    mount(Todos, root, { title: 't', initial: [{ id: 1, text: 'x', done: false }] })
    add('y')
    qa('li span')[0].click()
    flushSync()
    expect(qa('li').map((li) => li.className)).toEqual(['done', ''])
  })

  it('removes everything on unmount', () => {
    const app = mount(Todos, root, { title: 't' })
    app.unmount()
    expect(root.childNodes.length).toBe(0)
  })
})

const tests: string[] = []
const t = (name: string, v: boolean) => (tests.push(name), v)

describe('conditions', () => {
  it('switches between two branches', () => {
    const h = handle<(v: boolean) => void>()
    const C = component(
      () => {
        const [on, setOn] = useState(false)
        h.current = setOn
        return { on }
      },
      ($) => (
        <div>{$.on ? <b>on</b> : <i>off</i>}</div>
      ),
    )
    mount(C, root)
    expect(q('div').innerHTML).toBe('<i>off</i><!---->')
    h.current(true)
    flushSync()
    expect(q('div').innerHTML).toBe('<b>on</b><!---->')
    h.current(false)
    flushSync()
    expect(q('div').innerHTML).toBe('<i>off</i><!---->')
  })

  it('updates the current branch in place and unmounts the old one', () => {
    const cleanup = branchCleanup
    const h = handle<(n: number) => void>()
    const C = component(
      () => {
        const [n, setN] = useState(1)
        h.current = setN
        return { n }
      },
      ($) => (
        <div>
          {$.n > 0 ? (
            <>
              <p>{$.n}</p>
              <BranchChild />
            </>
          ) : null}
        </div>
      ),
    )
    mount(C, root)
    const p = q('p')
    h.current(2)
    flushSync()
    expect(q('p')).toBe(p)
    expect(p.textContent).toBe('2')
    expect(cleanup).not.toHaveBeenCalled()
    h.current(0)
    flushSync()
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(q('div').innerHTML).toBe('<!---->')
  })

  it('walks an else-if chain, evaluating tests in order, and renders nothing for a null branch', () => {
    const h = handle<(n: number) => void>()
    tests.length = 0
    const C = component(
      () => {
        const [n, setN] = useState(0)
        h.current = setN
        return { n }
      },
      ($) => <div>{t('a', $.n === 1) ? <b>one</b> : t('b', $.n === 2) ? <i>two</i> : t('c', $.n === 3) ? <>three</> : null}</div>,
    )
    mount(C, root)
    expect(q('div').innerHTML).toBe('<!---->')
    expect(tests).toEqual(['a', 'b', 'c'])
    const seen: string[] = []
    for (const n of [2, 1, 3, 0]) {
      h.current(n)
      flushSync()
      seen.push(q('div').innerHTML)
    }
    expect(seen).toEqual(['<i>two</i><!---->', '<b>one</b><!---->', 'three<!---->', '<!---->'])
  })

  it('can be the root of a view, and branch to a list', () => {
    const h = handle<(xs: number[] | null) => void>()
    const C = component(
      () => {
        const [xs, setXs] = useState<number[] | null>(null)
        h.current = setXs
        return { xs }
      },
      ($) => ($.xs ? $.xs.map((x) => <b key={x}>{x}</b>) : <i>none</i>),
    )
    mount(C, root)
    expect(root.innerHTML).toBe('<!----><i>none</i><!---->')
    h.current([1, 2])
    flushSync()
    expect(texts('b')).toEqual(['1', '2'])
    h.current(null)
    flushSync()
    expect(texts('i')).toEqual(['none'])
  })
})

describe('lists', () => {
  function list(initial: number[]) {
    const h = handle<(v: number[]) => void>()
    const C = component(
      () => {
        const [items, setItems] = useState(initial)
        h.current = setItems
        return { items }
      },
      ($) => (
        <ul>
          {$.items.map((n, i) => (
            <li key={n}>
              {i}:{n}
            </li>
          ))}
        </ul>
      ),
    )
    mount(C, root)
    return (next: number[]) => {
      h.current(next)
      flushSync()
    }
  }

  it('adds, removes, moves and clears while keeping nodes', () => {
    const set = list([1, 2, 3])
    expect(texts('li')).toEqual(['0:1', '1:2', '2:3'])
    const [n1, n2, n3] = qa('li')
    set([3, 1, 2])
    expect(texts('li')).toEqual(['0:3', '1:1', '2:2'])
    expect(qa('li')).toEqual([n3, n1, n2])
    set([3, 4, 2])
    expect(texts('li')).toEqual(['0:3', '1:4', '2:2'])
    expect(qa('li')[0]).toBe(n3)
    expect(qa('li')[2]).toBe(n2)
    set([])
    expect(qa('li')).toEqual([])
    expect(q('ul').innerHTML).toBe('<!---->')
    set([5])
    expect(texts('li')).toEqual(['0:5'])
  })

  it('does not touch the DOM when the list is unchanged', () => {
    const h = handle<(n: number) => void>()
    const C = component(
      () => {
        const [n, setN] = useState(0)
        h.current = setN
        return { n, rows: ROWS }
      },
      ($) => (
        <ul data-n={$.n}>
          {$.rows.map((r) => (
            <li key={r}>
              <input value={r} />
            </li>
          ))}
        </ul>
      ),
    )
    mount(C, root)
    const input = qa<HTMLInputElement>('input')[1]
    input.focus()
    const observer = new MutationObserver(() => {})
    observer.observe(q('ul'), { childList: true, subtree: true })
    h.current(1)
    flushSync()
    expect(observer.takeRecords()).toEqual([])
    expect(document.activeElement).toBe(input)
    observer.disconnect()
  })

  it('moves only the rows that are out of place when appending or removing', () => {
    const set = list([1, 2, 3])
    const observer = new MutationObserver(() => {})
    observer.observe(q('ul'), { childList: true })
    set([1, 2, 3, 4])
    expect(observer.takeRecords().map((r) => [r.addedNodes.length, r.removedNodes.length])).toEqual([[1, 0]])
    set([2, 3, 4])
    expect(observer.takeRecords().map((r) => [r.addedNodes.length, r.removedNodes.length])).toEqual([[0, 1]])
    observer.disconnect()
  })

  it('swaps two rows with two moves (longest increasing subsequence)', () => {
    const items = Array.from({ length: 100 }, (_, i) => i)
    const set = list(items)
    const ul = q('ul')
    const insert = vi.spyOn(ul, 'insertBefore')
    const swapped = items.slice()
    ;[swapped[1], swapped[98]] = [swapped[98], swapped[1]]
    set(swapped)
    expect(insert).toHaveBeenCalledTimes(2)
    expect(texts('li')).toEqual(swapped.map((n, i) => `${i}:${n}`))
  })

  it('replaces all rows, clears, and creates again', () => {
    const set = list([1, 2, 3])
    set([4, 5, 6])
    expect(texts('li')).toEqual(['0:4', '1:5', '2:6'])
    set([])
    expect(q('ul').childNodes.length).toBe(1) // the anchor
    set([7, 8])
    expect(texts('li')).toEqual(['0:7', '1:8'])
    set([6, 7, 8, 9])
    expect(texts('li')).toEqual(['0:6', '1:7', '2:8', '3:9'])
  })

  it('keeps the order correct across random permutations', () => {
    let items = Array.from({ length: 20 }, (_, i) => i)
    const set = list(items)
    for (let round = 0; round < 200; round++) {
      items = items
        .filter(() => Math.random() > 0.2)
        .concat(Array.from({ length: 3 }, () => 100 + round * 10 + Math.floor(Math.random() * 10)))
        .filter((x, i, a) => a.indexOf(x) === i)
        .sort(() => Math.random() - 0.5)
      set(items)
      expect(texts('li')).toEqual(items.map((n, i) => `${i}:${n}`))
    }
  })

  it('keys rows by the key on the row and reads the current row on click', () => {
    type Row = { id: number; label: string }
    const h = handle<(rows: Row[]) => void>()
    const picked: string[] = []
    const C = component(
      () => {
        const [rows, setRows] = useState<Row[]>([
          { id: 1, label: 'a' },
          { id: 2, label: 'b' },
        ])
        h.current = setRows
        return { rows, pick: (r: Row) => picked.push(r.label) }
      },
      ($) => (
        <ul>
          {$.rows.map((r) => (
            <li key={r.id} onClick={() => $.pick(r)}>
              {r.label}
            </li>
          ))}
        </ul>
      ),
    )
    mount(C, root)
    const [a, b] = qa('li')
    h.current([
      { id: 2, label: 'B' },
      { id: 1, label: 'A' },
    ])
    flushSync()
    expect(qa('li')).toEqual([b, a])
    expect(texts('li')).toEqual(['B', 'A'])
    a.click()
    b.click()
    expect(picked).toEqual(['A', 'B'])
  })

  it('reads outer items, inner indexes and snapshot fields in nested lists', () => {
    const C = component(
      () => ({
        sep: '-',
        groups: [
          { name: 'x', items: ['a', 'b'] },
          { name: 'y', items: ['c'] },
        ],
      }),
      ($) => (
        <div>
          {$.groups.map((g, gi) => (
            <>
              {g.items.map((item, i) => (
                <p>
                  {g.name}
                  {gi}
                  {$.sep}
                  {item}
                  {i}
                </p>
              ))}
            </>
          ))}
        </div>
      ),
    )
    mount(C, root)
    expect(texts('p')).toEqual(['x0-a0', 'x0-b1', 'y1-c0'])
  })

  it('reuses rows by position without a key', () => {
    const h = handle<(v: string[]) => void>()
    const C = component(
      () => {
        const [items, setItems] = useState(['a', 'b', 'c'])
        h.current = setItems
        return { items }
      },
      ($) => (
        <ul>
          {$.items.map((x, i) => (
            <li>
              {i}:{x}
            </li>
          ))}
        </ul>
      ),
    )
    mount(C, root)
    const [n0, n1] = qa('li')
    h.current(['c', 'a'])
    flushSync()
    expect(texts('li')).toEqual(['0:c', '1:a'])
    expect(qa('li')).toEqual([n0, n1])
    h.current(['c', 'a', 'x', 'y'])
    flushSync()
    expect(texts('li')).toEqual(['0:c', '1:a', '2:x', '3:y'])
    expect(qa('li').slice(0, 2)).toEqual([n0, n1])
    h.current([])
    flushSync()
    expect(q('ul').innerHTML).toBe('<!---->')
  })

  it('moves keyed fragment rows with all their nodes', () => {
    type Term = { id: number; word: string; meaning?: string }
    const h = handle<(v: Term[]) => void>()
    const C = component(
      () => {
        const [terms, setTerms] = useState<Term[]>([
          { id: 1, word: 'a', meaning: 'x' },
          { id: 2, word: 'b' },
          { id: 3, word: 'c', meaning: 'z' },
        ])
        h.current = setTerms
        return { terms }
      },
      ($) => (
        <dl>
          {$.terms.map((t) => (
            <Fragment key={t.id}>
              <dt>{t.word}</dt>
              {t.meaning ? <dd>{t.meaning}</dd> : null}
            </Fragment>
          ))}
        </dl>
      ),
    )
    mount(C, root)
    const html = () => q('dl').innerHTML.replace(/<!---->/g, '')
    expect(html()).toBe('<dt>a</dt><dd>x</dd><dt>b</dt><dt>c</dt><dd>z</dd>')
    const [a, b, c] = qa('dt')
    h.current([
      { id: 3, word: 'c', meaning: 'z' },
      { id: 1, word: 'a' },
      { id: 2, word: 'b', meaning: 'y' },
    ])
    flushSync()
    expect(html()).toBe('<dt>c</dt><dd>z</dd><dt>a</dt><dt>b</dt><dd>y</dd>')
    expect(qa('dt')).toEqual([c, a, b])
  })

  it('renders nothing for a null source with ?.map, and throws without it', () => {
    const h = handle<(v: string[] | null) => void>()
    const C = component(
      () => {
        const [items, setItems] = useState<string[] | null>(null)
        h.current = setItems
        return { items }
      },
      ($) => <ul>{$.items?.map((x) => <li key={x}>{x}</li>)}</ul>,
    )
    mount(C, root)
    expect(q('ul').innerHTML).toBe('<!---->')
    h.current(['a', 'b'])
    flushSync()
    expect(texts('li')).toEqual(['a', 'b'])
    h.current(null)
    flushSync()
    expect(q('ul').innerHTML).toBe('<!---->')

    const Strict = component(
      () => ({ items: null as string[] | null }),
      ($) => <ul>{$.items!.map((x) => <li key={x}>{x}</li>)}</ul>,
    )
    expect(() => mount(Strict, root)).toThrow(/The source of a list is null/)
  })
})

const Clicker = component(
  () => {
    const [n, setN] = useState(0)
    useEffect(() => () => log.push(`cleanup ${n}`), [])
    return { n, inc: () => setN(n + 1) }
  },
  ($) => <button onClick={$.inc}>{$.n}</button>,
)

describe('keys', () => {
  it('rebuild an element, a component or a fragment when they change', () => {
    const h = handle<(id: number) => void>()
    const C = component(
      () => {
        const [id, setId] = useState(1)
        h.current = setId
        return { id }
      },
      ($) => (
        <div>
          <input key={$.id} data-id={$.id} />
          <Clicker key={$.id} />
          <Fragment key={$.id}>
            <b>{$.id}</b>
          </Fragment>
        </div>
      ),
    )
    mount(C, root)
    q('button').click()
    flushSync()
    expect(q('button').textContent).toBe('1')
    const [input, b] = [q('input'), q('b')]

    h.current(1) // same key: nothing is rebuilt
    flushSync()
    expect(q('input')).toBe(input)

    h.current(2)
    flushSync()
    expect(q('input')).not.toBe(input)
    expect(q('input').dataset.id).toBe('2')
    expect(q('b')).not.toBe(b)
    expect(q('b').textContent).toBe('2')
    expect(q('button').textContent).toBe('0') // the component's state was reset
    expect(log).toEqual(['cleanup 0'])
  })

  it('updates in place while the key is the same; a literal key never rebuilds', () => {
    const h = handle<(n: number) => void>()
    const C = component(
      () => {
        const [n, setN] = useState(0)
        h.current = setN
        return { n, k: 'same' }
      },
      ($) => (
        <div>
          <p key={$.k}>{$.n}</p>
          <i key="static">{$.n}</i>
        </div>
      ),
    )
    mount(C, root)
    const [p, i] = [q('p'), q('i')]
    h.current(5)
    flushSync()
    expect(q('p')).toBe(p)
    expect(q('i')).toBe(i)
    expect(p.textContent).toBe('5')
    expect(q('div').innerHTML).toBe('<p>5</p><!----><i>5</i>')
  })
})

describe('components', () => {
  it('passes props and re-renders children with the parent', () => {
    const renders = labelRenders
    const h = handle<(n: number) => void>()
    const App = component(
      () => {
        const [n, setN] = useState(1)
        h.current = setN
        return { n }
      },
      ($) => (
        <div>
          <Label text="n" n={$.n} />
        </div>
      ),
    )
    mount(App, root)
    expect(q('span').textContent).toBe('n:2')
    h.current(5)
    flushSync()
    expect(q('span').textContent).toBe('n:10')
    expect(renders).toHaveBeenCalledTimes(2)
  })

  it('renders children and JSX props (elements, conditions, lists) as slots owned by the parent', () => {
    const h = handle<(v: string) => void>()
    const App = component(
      () => {
        const [name, setName] = useState('world')
        h.current = setName
        return { name }
      },
      ($) => (
        <div>
          <Card header={<h1>{$.name}</h1>}>
            hello <b>{$.name}</b>
          </Card>
          <Card header={$.name === 'world' ? null : <h2>{$.name}</h2>}>{$.name.split('').map((c) => <i>{c}</i>)}</Card>
        </div>
      ),
    )
    mount(App, root)
    const [first, second] = qa('section')
    expect(first.querySelector('header')!.innerHTML).toBe('<h1>world</h1>')
    expect(first.querySelector('main')!.textContent).toBe('hello world')
    expect(second.querySelector('header h2')).toBeNull()
    expect(second.querySelectorAll('main i').length).toBe(5)
    h.current('rezor')
    flushSync()
    expect(q('h1').textContent).toBe('rezor')
    expect(q('main b').textContent).toBe('rezor')
    expect(second.querySelector('header h2')!.textContent).toBe('rezor')
    expect(second.querySelector('main')!.textContent).toBe('rezor')
  })

  it('passes text and expression children as plain values', () => {
    const App = component(
      () => ({ n: 3 }),
      ($) => (
        <div>
          <Box>plain</Box>
          <Box>{$.n}</Box>
        </div>
      ),
    )
    mount(App, root)
    expect(texts('p')).toEqual(['plain', '3'])
  })

  it('passes slots through to grandchildren', () => {
    const App = component(
      () => ({ x: 'deep' }),
      ($) => (
        <Outer>
          <b>{$.x}</b>
        </Outer>
      ),
    )
    mount(App, root)
    expect(q('em b').textContent).toBe('deep')
  })

  it('merges spread props in source order', () => {
    const App = component(
      () => ({ extra: { a: 10, b: 20 } as { a?: number; b?: number } }),
      ($) => <PropsSpy a={1} {...$.extra} c={3} />,
    )
    mount(App, root)
    expect(seenProps).toEqual([{ a: 10, b: 20, c: 3 }])
  })

  it('calls the latest handler passed as a prop', () => {
    const log: number[] = []
    const h = handle<(n: number) => void>()
    const App = component(
      () => {
        const [n, setN] = useState(0)
        h.current = setN
        return { n, press: () => log.push(n) }
      },
      ($) => <Button onPress={$.press} />,
    )
    mount(App, root)
    q('button').click()
    h.current(7)
    flushSync()
    q('button').click()
    expect(log).toEqual([0, 7])
  })

  it('rejects a `props` key in the snapshot', () => {
    const Bad = component(
      // @ts-expect-error `props` is reserved
      () => ({ props: 1 }),
      () => <p />,
    )
    expect(() => mount(Bad, root)).toThrow(/`props` is reserved/)
  })
})

describe('elements', () => {
  it('sets attributes, class, style and properties', () => {
    const h = handle<(v: boolean) => void>()
    const C = component(
      () => {
        const [on, setOn] = useState(true)
        h.current = setOn
        return { on }
      },
      ($) => (
        <div>
          <input type="checkbox" checked={$.on} value={$.on ? 'yes' : 'no'} disabled={!$.on} />
          <p
            id="p"
            title={$.on ? 'on' : undefined}
            class={{ active: $.on, idle: !$.on }}
            style={{ color: $.on ? 'red' : 'blue', fontWeight: $.on ? 'bold' : undefined }}
            data-on={$.on}
          />
        </div>
      ),
    )
    mount(C, root)
    const input = q<HTMLInputElement>('input')
    const p = q('p')
    expect(input.checked).toBe(true)
    expect(input.value).toBe('yes')
    expect(input.hasAttribute('disabled')).toBe(false)
    expect(p.getAttribute('title')).toBe('on')
    expect(p.className).toBe('active')
    expect(p.style.color).toBe('red')
    expect(p.style.fontWeight).toBe('bold')
    expect(p.getAttribute('data-on')).toBe('true')

    h.current(false)
    flushSync()
    expect(input.checked).toBe(false)
    expect(input.value).toBe('no')
    expect(input.getAttribute('disabled')).toBe('')
    expect(p.hasAttribute('title')).toBe(false)
    expect(p.className).toBe('idle')
    expect(p.style.color).toBe('blue')
    expect(p.style.fontWeight).toBe('')
    expect(p.getAttribute('data-on')).toBe('false')
  })

  it('renders null, undefined and booleans as empty text', () => {
    const C = component(
      () => ({ a: null, b: undefined, c: true, d: false, e: 0 }),
      ($) => (
        <p>
          [{$.a}{$.b}{$.c}{$.d}{$.e}]
        </p>
      ),
    )
    mount(C, root)
    expect(q('p').textContent).toBe('[0]')
  })

  it('merges spread attributes in source order and removes stale keys', () => {
    const h = handle<(v: Record<string, unknown>) => void>()
    const clicks: string[] = []
    const C = component(
      () => {
        const [extra, setExtra] = useState<Record<string, unknown>>({ type: 'submit', title: 't', onClick: () => clicks.push('a') })
        h.current = setExtra
        return { extra }
      },
      ($) => (
        <div>
          <button type="button" {...$.extra} />
          <a {...$.extra} title="fixed" />
        </div>
      ),
    )
    mount(C, root)
    const button = q('button')
    const a = q('a')
    expect(button.getAttribute('type')).toBe('submit')
    expect(a.getAttribute('title')).toBe('fixed')
    button.click()
    expect(clicks).toEqual(['a'])

    h.current({ onClick: () => clicks.push('b') })
    flushSync()
    expect(button.getAttribute('type')).toBe('button')
    expect(button.hasAttribute('title')).toBe(false)
    button.click()
    expect(clicks).toEqual(['a', 'b'])

    h.current({})
    flushSync()
    button.click()
    expect(clicks).toEqual(['a', 'b'])
  })

  it('sets object and callback refs on mount and clears them on unmount', () => {
    const seen: (Element | null)[] = []
    let ref: { current: HTMLInputElement | null } = { current: null }
    const C = component(
      () => {
        const input = useRef<HTMLInputElement>(null)
        ref = input
        return { input, cb: (el: Element | null) => seen.push(el) }
      },
      ($) => (
        <div ref={$.cb}>
          <input ref={$.input} />
        </div>
      ),
    )
    const app = mount(C, root)
    expect(ref.current).toBe(q('input'))
    expect(seen).toEqual([q('div')])
    app.unmount()
    expect(ref.current).toBeNull()
    expect(seen[1]).toBeNull()
  })

  it('creates SVG elements in the SVG namespace', () => {
    const C = component(
      () => ({ r: 5 }),
      ($) => (
        <svg viewBox="0 0 10 10">
          <circle r={$.r} />
        </svg>
      ),
    )
    mount(C, root)
    expect(q('svg').namespaceURI).toBe('http://www.w3.org/2000/svg')
    expect(q('circle').namespaceURI).toBe('http://www.w3.org/2000/svg')
    expect(q('circle').getAttribute('r')).toBe('5')
  })

  it('handles fragments at the root', () => {
    const C = component(
      () => ({ a: 'x' }),
      ($) => (
        <>
          <b>{$.a}</b>
          text
          <i />
        </>
      ),
    )
    const app = mount(C, root)
    expect(root.innerHTML).toBe('<b>x</b>text<i></i>')
    app.unmount()
    expect(root.innerHTML).toBe('')
  })
})

describe('pure', () => {
  it('marks a copy and leaves the original untouched', () => {
    const fn = (x: number) => x + 1
    const marked = pure(fn)
    expect(marked).not.toBe(fn)
    expect(marked(1)).toBe(2)
    expect(pure(marked)).toBe(marked)
    expect((fn as unknown as Record<string, unknown>).__r_pure).toBeUndefined()
  })
})

describe('hooks and effects', () => {
  it('runs layout effects before effects, children before parents', () => {
    const Parent = component(
      () => {
        useLayoutEffect(() => {
          log.push('parent layout')
        })
        useEffect(() => {
          log.push('parent effect')
        })
        return {}
      },
      () => (
        <div>
          <EffectChild />
        </div>
      ),
    )
    mount(Parent, root)
    expect(log).toEqual(['child layout', 'parent layout']) // effects wait for the paint
    flushSync()
    expect(log).toEqual(['child layout', 'parent layout', 'child effect', 'parent effect'])
  })

  it('runs cleanups when deps change and on unmount', () => {
    const h = handle<(n: number) => void>()
    const C = component(
      () => {
        const [n, setN] = useState(0)
        const [other, setOther] = useState(0)
        h.current = (v) => (v < 0 ? setOther(other + 1) : setN(v))
        useEffect(() => {
          log.push(`run ${n}`)
          return () => log.push(`cleanup ${n}`)
        }, [n])
        return { n, other }
      },
      ($) => (
        <p>
          {$.n}
          {$.other}
        </p>
      ),
    )
    const app = mount(C, root)
    h.current(1)
    flushSync()
    h.current(-1) // unrelated state: effect does not re-run
    flushSync()
    app.unmount()
    expect(log).toEqual(['run 0', 'cleanup 0', 'run 1', 'cleanup 1'])
  })

  it('runs all cleanups before any setup when deps change', () => {
    const order: string[] = []
    const h = handle<(n: number) => void>()
    const C = component(
      () => {
        const [d, setD] = useState(0)
        h.current = setD
        useEffect(() => {
          order.push(`setup A${d}`)
          return () => order.push(`cleanup A${d}`)
        }, [d])
        useEffect(() => {
          order.push(`setup B${d}`)
          return () => order.push(`cleanup B${d}`)
        }, [d])
        return { d }
      },
      ($) => <p>{$.d}</p>,
    )
    mount(C, root)
    flushSync()
    order.length = 0
    h.current(1)
    flushSync()
    expect(order).toEqual(['cleanup A0', 'cleanup B0', 'setup A1', 'setup B1'])
  })

  it('applies flushSync inside an effect immediately', () => {
    const seen: string[] = []
    const h = handle<(n: number) => void>()
    const C = component(
      () => {
        const [n, setN] = useState(0)
        const [m, setM] = useState(0)
        h.current = setN
        useEffect(() => {
          if (n === 0) return
          flushSync(() => setM(42))
          seen.push(q('u').textContent!)
        }, [n])
        return { n, m }
      },
      ($) => (
        <p>
          {$.n}
          <u>{$.m}</u>
        </p>
      ),
    )
    mount(C, root)
    h.current(1)
    flushSync()
    expect(seen).toEqual(['42'])
  })

  it('keeps updating other components when one render throws', () => {
    const a = handle<(n: number) => void>()
    const b = handle<(n: number) => void>()
    const A = component(
      () => {
        const [n, setN] = useState(0)
        a.current = setN
        if (n === 1) throw new Error('boom')
        return { n }
      },
      ($) => <i>{$.n}</i>,
    )
    const B = component(
      () => {
        const [n, setN] = useState(0)
        b.current = setN
        return { n }
      },
      ($) => <b>{$.n}</b>,
    )
    mount(A, root)
    mount(B, root)
    a.current(1)
    b.current(5)
    expect(() => flushSync()).toThrow('boom')
    expect(q('b').textContent).toBe('5')
  })

  it('setState in an effect triggers another flush', () => {
    const C = component(
      () => {
        const [n, setN] = useState(0)
        useEffect(() => {
          if (n < 3) setN(n + 1)
        }, [n])
        return { n }
      },
      ($) => <p>{$.n}</p>,
    )
    mount(C, root)
    flushSync()
    expect(q('p').textContent).toBe('3')
  })

  it('ignores setState after unmount', () => {
    const h = handle<(n: number) => void>()
    const C = component(
      () => {
        const [n, setN] = useState(0)
        h.current = setN
        return { n }
      },
      ($) => <p>{$.n}</p>,
    )
    const app = mount(C, root)
    app.unmount()
    expect(() => {
      h.current(1)
      flushSync()
    }).not.toThrow()
  })

  it('useReducer, useMemo and useRef', () => {
    const factory = vi.fn((n: number) => n * 10)
    const h = handle<{ dispatch: (a: 'inc' | 'noop') => void; tick: () => void; refs: unknown[] }>()
    h.current = { dispatch: () => {}, tick: () => {}, refs: [] }
    const C = component(
      () => {
        const [n, dispatch] = useReducer((s: number, a: 'inc' | 'noop') => (a === 'inc' ? s + 1 : s), 0)
        const [t, setT] = useState(0)
        const big = useMemo(() => factory(n), [n])
        const ref = useRef(0)
        h.current.dispatch = dispatch
        h.current.tick = () => setT(t + 1)
        h.current.refs.push(ref)
        return { n, big, t }
      },
      ($) => (
        <p>
          {$.n}/{$.big}/{$.t}
        </p>
      ),
    )
    mount(C, root)
    h.current.dispatch('inc')
    flushSync()
    expect(q('p').textContent).toBe('1/10/0')
    expect(factory).toHaveBeenCalledTimes(2)

    // re-render with unchanged deps: the memoized value is reused
    h.current.tick()
    flushSync()
    expect(q('p').textContent).toBe('1/10/1')
    expect(factory).toHaveBeenCalledTimes(2)

    // a reducer returning the same state does not re-render
    const renders = h.current.refs.length
    h.current.dispatch('noop')
    flushSync()
    expect(h.current.refs.length).toBe(renders)
    expect(h.current.refs[0]).toBe(h.current.refs[2])
  })

  it('useEffectEvent sees the latest props and state', () => {
    const seen: string[] = []
    const h = handle<(n: number) => void>()
    const C = component(
      (props: { label: string }) => {
        const [n, setN] = useState(0)
        h.current = setN
        const report = useEffectEvent(() => seen.push(`${props.label}:${n}`))
        useEffect(() => {
          report()
        }, [n])
        return { n }
      },
      ($) => <p>{$.n}</p>,
    )
    const app = mount(C, root, { label: 'a' })
    app.update({ label: 'b' })
    h.current(1)
    flushSync()
    expect(seen).toEqual(['a:0', 'b:1'])
  })
})

/** A rAF callback runs before the paint; a task posted from it runs after. */
const afterPaint = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))

describe('effects run after paint', () => {
  it('runs layout effects at the commit and effects after the paint, on mount and on update', async () => {
    const h = handle<(n: number) => void>()
    const C = component(
      () => {
        const [n, setN] = useState(0)
        h.current = setN
        useLayoutEffect(() => {
          log.push(`layout ${n}`)
        }, [n])
        useEffect(() => {
          log.push(`effect ${n}`)
        }, [n])
        return { n }
      },
      ($) => <p>{$.n}</p>,
    )
    mount(C, root)
    expect(log).toEqual(['layout 0'])
    await Promise.resolve()
    expect(log).toEqual(['layout 0'])
    await afterPaint()
    expect(log).toEqual(['layout 0', 'effect 0'])

    h.current(1)
    await Promise.resolve() // the update and its layout effects: a microtask
    expect(q('p').textContent).toBe('1')
    expect(log).toEqual(['layout 0', 'effect 0', 'layout 1'])
    await afterPaint()
    expect(log).toEqual(['layout 0', 'effect 0', 'layout 1', 'effect 1'])
  })

  it('runs queued effects before anything renders again, so none is skipped', async () => {
    const h = handle<(n: number) => void>()
    const C = component(
      () => {
        const [n, setN] = useState(0)
        h.current = setN
        useEffect(() => {
          log.push(`effect ${n} sees ${q('p').textContent}`)
        }, [n])
        return { n }
      },
      ($) => <p>{$.n}</p>,
    )
    mount(C, root)
    flushSync()
    h.current(1)
    await Promise.resolve() // committed; effect 1 queued
    h.current(2)
    flushSync()
    expect(log).toEqual(['effect 0 sees 0', 'effect 1 sees 1', 'effect 2 sees 2'])
  })

  it('runs a queued effect, then its cleanup, when the root unmounts first', () => {
    const C = component(
      () => {
        useEffect(() => {
          log.push('setup')
          return () => log.push('cleanup')
        }, [])
        return {}
      },
      () => <p />,
    )
    const app = mount(C, root)
    app.unmount()
    expect(log).toEqual(['setup', 'cleanup'])
  })

  it('runs queued effects before the handlers of a discrete event, not of a continuous one', async () => {
    const C = component(
      () => {
        const [n, setN] = useState(0)
        const seen = useRef(0)
        useEffect(() => {
          seen.current = n
        }, [n])
        return {
          n,
          down: () => setN(n + 1),
          move: () => log.push(`move sees ${seen.current}`),
          click: () => log.push(`click sees ${seen.current}`),
        }
      },
      ($) => (
        <button onMouseDown={$.down} onPointerMove={$.move} onClick={$.click}>
          {$.n}
        </button>
      ),
    )
    mount(C, root)
    flushSync()
    const button = q('button')
    // One press: mousedown and click in one task, no paint in between.
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await Promise.resolve() // mousedown's update is committed; its effect is queued
    expect(button.textContent).toBe('1')
    button.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
    button.click()
    expect(log).toEqual(['move sees 0', 'click sees 1'])
  })

  it('stops an effect that sets state on every run', () => {
    const C = component(
      () => {
        const [n, setN] = useState(0)
        useEffect(() => {
          setN(n + 1)
        })
        return { n }
      },
      ($) => <p>{$.n}</p>,
    )
    mount(C, root)
    expect(() => flushSync()).toThrow('Too many consecutive updates')
    expect(() => flushSync()).not.toThrow()
  })
})
