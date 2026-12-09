// Errors: an error while rendering, mounting or updating a view unmounts the whole
// root (all cleanups run, DOM removed) and is rethrown; other roots keep working.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { component, flushSync, mount, useEffect, useLayoutEffect, useState } from '@rezor/web'

let root: HTMLElement

beforeEach(() => {
  document.body.innerHTML = ''
  root = document.createElement('div')
  document.body.appendChild(root)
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

const log: string[] = []

function handle<T>() {
  return { current: undefined as unknown as T }
}

const Thrower = component(
  (props: { n: number }) => {
    if (props.n === 1) throw new Error('boom')
    useEffect(() => {
      log.push(`thrower effect ${props.n}`)
      return () => log.push('thrower cleanup')
    }, [])
    return {}
  },
  () => <em>ok</em>,
)

const Good = component(
  () => {
    useEffect(() => {
      log.push('good effect')
      return () => log.push('good cleanup')
    }, [])
    return {}
  },
  () => <b>good</b>,
)

const BadCleanup = component(
  () => {
    useEffect(
      () => () => {
        log.push('bad cleanup')
        throw new Error('cleanup boom')
      },
      [],
    )
    return {}
  },
  () => <i>bad</i>,
)

const Counter = component(
  () => {
    const [n, setN] = useState(0)
    counterSet.current = setN
    return { n }
  },
  ($) => <u>{$.n}</u>,
)
const counterSet = handle<(n: number) => void>()

describe('errors unmount the root', () => {
  it('when a child throws while its parent updates', () => {
    const set = handle<(n: number) => void>()
    const App = component(
      () => {
        const [n, setN] = useState(0)
        set.current = setN
        useEffect(() => () => log.push('app cleanup'), [])
        return { n }
      },
      ($) => (
        <div>
          <Good />
          <Thrower n={$.n} />
          <span>{$.n}</span>
        </div>
      ),
    )
    mount(App, root)
    flushSync()
    log.length = 0
    set.current(1)
    expect(() => flushSync()).toThrow('boom')
    expect(root.innerHTML).toBe('')
    expect(log.sort()).toEqual(['app cleanup', 'good cleanup', 'thrower cleanup'])
  })

  it('leaves other roots working', () => {
    const set = handle<(n: number) => void>()
    const App = component(
      () => {
        const [n, setN] = useState(0)
        set.current = setN
        return { n }
      },
      ($) => <Thrower n={$.n} />,
    )
    const other = document.createElement('div')
    document.body.appendChild(other)
    mount(App, root)
    mount(Counter, other)
    set.current(1)
    counterSet.current(5)
    expect(() => flushSync()).toThrow('boom')
    expect(root.innerHTML).toBe('')
    expect(other.textContent).toBe('5')
  })

  it('when mounting throws part way: nothing stays behind, no effect ever runs', () => {
    const App = component(
      () => ({}),
      () => (
        <div>
          <b>before</b>
          <Good />
          <Thrower n={1} />
        </div>
      ),
    )
    root.innerHTML = '<p>existing</p>'
    expect(() => mount(App, root)).toThrow('boom')
    expect(root.innerHTML).toBe('<p>existing</p>')
    mount(Counter, root) // a later commit must not run Good's effect
    flushSync()
    expect(log).toEqual([])
  })

  it('when a branch fails to mount inside an update', () => {
    const set = handle<(n: number) => void>()
    const App = component(
      () => {
        const [n, setN] = useState(0)
        set.current = setN
        return { n }
      },
      ($) =>
        $.n > 0 ? (
          <>
            <b>pre</b>
            <Thrower n={$.n} />
          </>
        ) : (
          <i>none</i>
        ),
    )
    mount(App, root)
    set.current(1)
    expect(() => flushSync()).toThrow('boom')
    expect(root.innerHTML).toBe('')
  })

  it('ignores setState on components of a torn-down root', () => {
    const set = handle<(n: number) => void>()
    const App = component(
      () => {
        const [n, setN] = useState(0)
        set.current = setN
        return { n }
      },
      ($) => (
        <div>
          <Counter />
          <Thrower n={$.n} />
        </div>
      ),
    )
    mount(App, root)
    set.current(1)
    expect(() => flushSync()).toThrow('boom')
    counterSet.current(3)
    expect(() => flushSync()).not.toThrow()
    expect(root.innerHTML).toBe('')
  })
})

describe('cleanup errors do not stop a teardown', () => {
  it('root.unmount removes the DOM and runs every cleanup, then throws', () => {
    const App = component(
      () => {
        useEffect(() => () => log.push('app cleanup'), [])
        return {}
      },
      () => (
        <div>
          <BadCleanup />
          <Good />
        </div>
      ),
    )
    const app = mount(App, root)
    flushSync()
    log.length = 0
    expect(() => app.unmount()).toThrow('cleanup boom')
    expect(root.innerHTML).toBe('')
    expect(log.sort()).toEqual(['app cleanup', 'bad cleanup', 'good cleanup'])
  })

  it('a cleanup error while switching a branch unmounts the root', () => {
    const set = handle<(v: boolean) => void>()
    const App = component(
      () => {
        const [on, setOn] = useState(true)
        set.current = setOn
        return { on }
      },
      ($) =>
        $.on ? (
          <>
            <BadCleanup />
            <Good />
          </>
        ) : (
          <i>off</i>
        ),
    )
    mount(App, root)
    flushSync()
    log.length = 0
    set.current(false)
    expect(() => flushSync()).toThrow('cleanup boom')
    expect(root.innerHTML).toBe('')
    expect(log.sort()).toEqual(['bad cleanup', 'good cleanup'])
  })
})

describe('effect errors keep the root', () => {
  it('runs the other effects and rethrows the first error', () => {
    const set = handle<(n: number) => void>()
    const App = component(
      () => {
        const [n, setN] = useState(0)
        set.current = setN
        useLayoutEffect(() => {
          if (n === 1) throw new Error('effect boom')
        }, [n])
        useEffect(() => {
          log.push(`effect ${n}`)
        }, [n])
        return { n }
      },
      ($) => <p>{$.n}</p>,
    )
    mount(App, root)
    set.current(1)
    expect(() => flushSync()).toThrow('effect boom')
    expect(root.textContent).toBe('1')
    expect(log).toEqual(['effect 0', 'effect 1'])
  })
})
