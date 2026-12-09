// Type-level tests, checked by `pnpm typecheck` (tsc). Not executed.
// Every `@ts-expect-error` must match a real error, or tsc fails.
import { component, Fragment, mount, useRef, useState, type JSX } from '@rezor/web'

interface Item {
  id: number
  name: string
}

const Child = component(
  (props: { title: string; onPick?: (id: number) => void; children?: JSX.Children }) => ({ upper: props.title.toUpperCase() }),
  ($) => (
    <div>
      {$.upper}
      {$.props.children}
    </div>
  ),
)

// --- valid templates ---------------------------------------------------------

export const Valid = component(
  (props: { label: string }) => {
    const [items, setItems] = useState<Item[]>([])
    const input = useRef<HTMLInputElement>(null)
    return {
      items,
      input,
      count: items.length,
      add: () => setItems([...items, { id: items.length, name: props.label }]),
      onKey: (e: KeyboardEvent) => e.key,
    }
  },
  ($) => (
    <section class={{ empty: $.count === 0 }} style={{ color: 'red' }} data-count={$.count}>
      <h1>{$.props.label}</h1>
      <input ref={$.input} value={$.count} onKeyDown={$.onKey} disabled={$.count > 3} />
      <button type="button" onClick={$.add} onClickCapture={$.add} onGotPointerCapture={(e) => e.pointerId}>
        add
      </button>
      {$.items.map((item, i) => (
        <p key={item.id}>
          {i}: {item.name}
        </p>
      ))}
      {$.count ? (
        <Child key={$.count} title="x" onPick={(id) => id}>
          <b>{$.count}</b>
        </Child>
      ) : (
        <p>none</p>
      )}
    </section>
  ),
)

// A condition narrows types in its branches; ?.map accepts a nullable list.
type Load = { state: 'loading' } | { state: 'ok'; rows: Item[] } | { state: 'error'; message: string }

export const Narrowing = component(
  () => ({ user: null as { name: string } | null, load: { state: 'loading' } as Load, tags: undefined as string[] | undefined }),
  ($) => {
    return (
      <div>
        {$.user ? <p>{$.user.name}</p> : null}
        {$.load.state === 'ok' ? (
          $.load.rows.map((r) => (
            <Fragment key={r.id}>
              <dt>{r.name}</dt>
            </Fragment>
          ))
        ) : $.load.state === 'error' ? (
          <p>{$.load.message}</p>
        ) : null}
        {$.tags?.map((t) => <i key={t}>{t}</i>)}
      </div>
    )
  },
)

// A view can return a condition or a list.
export const RootCond = component(
  () => ({ on: true, xs: [1, 2] }),
  ($) => ($.on ? $.xs.map((x) => <b key={x}>{x}</b>) : null),
)

mount(Valid, document.body, { label: 'x' })

// --- invalid templates ---------------------------------------------------------

export const Invalid = component(
  () => ({ count: 1, items: [] as Item[] }),
  ($) => (
    <div>
      {/* @ts-expect-error: `missing` is not a snapshot field */}
      <p>{$.missing}</p>
      {$.items.map((item) => (
        // @ts-expect-error: `nope` is not a field of Item
        <p>{item.nope}</p>
      ))}
      {/* @ts-expect-error: onClick must be a function */}
      <button onClick={$.count} />
      {/* @ts-expect-error: `title` is required */}
      <Child />
      {/* @ts-expect-error: `title` must be a string */}
      <Child title={$.count} />
      {/* @ts-expect-error: unknown attribute on an HTML element */}
      <div colour="red" />
      {/* @ts-expect-error: lowercase onclick is not an event handler */}
      <button onclick={() => {}} />
      {/* @ts-expect-error: <Fragment> takes no attributes besides key */}
      <Fragment id="x" />
    </div>
  ),
)

export const NoNarrowingWithoutCondition = component(
  () => ({ user: null as { name: string } | null }),
  // @ts-expect-error: `$.user` may be null outside a condition
  ($) => <p>{$.user.name}</p>,
)

component(
  // @ts-expect-error: `props` is reserved in the snapshot
  () => ({ props: 1 }),
  () => <p />,
)

// @ts-expect-error: required props must be passed to mount
mount(Child, document.body)
