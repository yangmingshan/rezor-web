# @rezor/web

A proof of concept that brings the Rezor architecture to the web: you write state logic with React Hooks and views with JSX, but the JSX is only a static template. It compiles to fine-grained DOM updates, with no virtual DOM at runtime.

This is a toy. Expect rough edges.

## Quick start

```ts
// vite.config.ts
import rezor from '@rezor/web/vite'
export default { plugins: [rezor()] }
```

```jsonc
// tsconfig.json
{ "compilerOptions": { "jsx": "react-jsx", "jsxImportSource": "@rezor/web" } }
```

A component is two functions: `render` runs hooks and returns a snapshot, and `view` turns the snapshot (`$`) into JSX.

```tsx
import { component, mount, useState } from '@rezor/web'

const Counter = component(
  () => {
    const [count, setCount] = useState(0)
    return { count, inc: () => setCount(count + 1) }
  },
  ($) => <button onClick={$.inc}>{$.count}</button>,
)

mount(Counter, document.body)
```

Conditions are ternaries and lists are `.map`:

```tsx
($) => (
  <ul>
    {$.user ? <li>{$.user.name}</li> : null}
    {$.items.map((item) => <li key={item.id}>{item.text}</li>)}
  </ul>
)
```

## Commands

```sh
pnpm install
pnpm dev                          # run the examples (counter, todos)
pnpm playground                   # edit a component, see the compiled output and run it
pnpm playground:build             # the playground as a static site, in playground/dist
pnpm test                         # vitest + happy-dom
pnpm typecheck                    # tsc
pnpm compile examples/Todos.tsx   # print the compiled output of a file
pnpm bench                        # benchmark against Solid and Octane
```

## How it differs from React

- The view is hoisted to module level. It can only read `$.key`, `$.props.key`, list callback parameters and module-level bindings.
- A child re-renders only when its props change, as if every component were wrapped in `memo`.
- Functions come in two kinds. Functions marked with `pure()` may be called in render and in templates, and a new reference triggers an update. Unmarked functions (the default) are for event handlers and effects: they can't be called in templates, and a new reference never triggers an update.
- Events are native: handlers receive the browser's event, `onInput` fires on every input and `onChange` fires when the value is committed.
- State updates are batched in a microtask. `useEffect` runs after paint; use `flushSync()` to apply updates and run effects right away (handy in tests).
- Not supported: Context, SSR, Suspense, transitions.

See [design.md](./design.md) (in Chinese) for the full design and the rules views must follow, and [bench/results-cpu-4x.md](./bench/results-cpu-4x.md) for benchmark results.
