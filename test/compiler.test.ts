import { transformSync } from '@babel/core'
import { describe, expect, it } from 'vitest'
import rezor from '../src/babel/index.ts'

function compile(code: string): string {
  const result = transformSync(code, {
    filename: 'input.tsx',
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ['jsx', 'typescript'] },
    plugins: [rezor],
  })
  return result!.code!
}

const header = `import { component, Fragment } from '@rezor/web'\n`

describe('compile errors', () => {
  const cases: Array<[string, string, RegExp]> = [
    [
      'reading a local variable of the enclosing scope',
      `function make() {
         const label = 'x'
         return component(() => ({}), ($) => <p>{label}</p>)
       }`,
      /`label` is a local variable of the enclosing scope.*read `\$\.label`/s,
    ],
    [
      'using a local component as a tag',
      `function make() {
         const Child = component(() => ({}), () => <i />)
         return component(() => ({}), ($) => <Child />)
       }`,
      /`Child` is a local variable/,
    ],
    // control flow (design.md, 控制流 · 编译错误)
    ['a statement besides the return', `component(() => ({}), ($) => { const a = 1; return <p /> })`, /single `return <jsx\/>`/],
    ['two returns', `component(() => ({}), ($) => { return <p />; return <i /> })`, /single `return <jsx\/>`/],
    ['a view returning null', `component(() => ({}), ($) => null)`, /cannot return `null`/],
    ['a view returning a value', `component(() => ({ n: 1 }), ($) => $.n)`, /must return JSX/],
    ['JSX in braces as a child', `component(() => ({}), ($) => <div>{<b />}</div>)`, /without braces/],
    ['a fragment in braces as a child', `component(() => ({}), ($) => <div>{<>x</>}</div>)`, /without braces/],
    ['JSX in && expressions', `component(() => ({ ok: true }), ($) => <div>{$.ok && <b />}</div>)`, /`c && <A \/>` is not supported.*`c \? <A \/> : null`/s],
    ['JSX in || expressions', `component(() => ({ ok: true }), ($) => <div>{$.ok || <b />}</div>)`, /operand of `\|\|`/],
    ['JSX in ?? expressions', `component(() => ({ x: null }), ($) => <div>{$.x ?? <b />}</div>)`, /operand of `\?\?`/],
    ['an undefined branch', `component(() => ({ ok: true }), ($) => <div>{$.ok ? <b /> : undefined}</div>)`, /empty branch must be `null`/],
    ['a false branch', `component(() => ({ ok: true }), ($) => <div>{$.ok ? false : <b />}</div>)`, /empty branch must be `null`/],
    ['an empty string branch', `component(() => ({ ok: true }), ($) => <div>{$.ok ? <b /> : ''}</div>)`, /empty branch must be `null`/],
    ['a value branch next to JSX', `component(() => ({ ok: true }), ($) => <div>{$.ok ? <b /> : 'no'}</div>)`, /the other must be JSX, a condition, a list or `null`/],
    ['JSX passed to a function', `component(() => ({}), ($) => <div>{String(<b />)}</div>)`, /cannot be passed to a function/],
    ['a list passed to a function', `component(() => ({ xs: [1] }), ($) => <div>{wrap($.xs.map((x) => <b />))}</div>); function wrap(x) { return x }`, /cannot be passed to a function/],
    ['JSX returned by a method other than .map', `component(() => ({ xs: [1] }), ($) => <ul>{$.xs.flatMap((x) => <li />)}</ul>)`, /Only a `\.map` callback may return JSX/],
    ['JSX as an element attribute value', `component(() => ({}), ($) => <div title={<b />} />)`, /cannot be the value of an HTML attribute/],
    ['a condition as an element attribute value', `component(() => ({ ok: true }), ($) => <div title={$.ok ? <b /> : null} />)`, /cannot be the value of an HTML attribute/],
    ['a .map callback that is not an arrow', `component(() => ({ xs: [1] }), ($) => <ul>{$.xs.map(function (x) { return <li /> })}</ul>)`, /inline arrow function/],
    ['a .map callback with a block body', `component(() => ({ xs: [1] }), ($) => <ul>{$.xs.map((x) => { return <li /> })}</ul>)`, /must be an expression/],
    ['a .map callback returning a condition', `component(() => ({ xs: [1] }), ($) => <ul>{$.xs.map((x) => (x ? <li /> : null))}</ul>)`, /single element or fragment.*<>\{c \? <A \/> : null\}<\/>/s],
    ['a .map callback with three parameters', `component(() => ({ xs: [1] }), ($) => <ul>{$.xs.map((x, i, a) => <li />)}</ul>)`, /at most two parameters/],
    ['a .map callback with a destructured parameter', `component(() => ({ xs: [{ id: 1 }] }), ($) => <ul>{$.xs.map(({ id }) => <li />)}</ul>)`, /plain identifiers/],
    ['an optional call of .map', `component(() => ({ xs: [1] }), ($) => <ul>{$.xs.map?.((x) => <li />)}</ul>)`, /`xs\?\.map\(\.\.\.\)`/],
    ['a list key reading `$`', `component(() => ({ xs: [1], p: 'a' }), ($) => <ul>{$.xs.map((x) => <li key={$.p + x} />)}</ul>)`, /list key can only read the current item/],
    ['a list key reading the index', `component(() => ({ xs: [1] }), ($) => <ul>{$.xs.map((x, i) => <li key={i} />)}</ul>)`, /list key can only read the current item/],
    ['a list key reading an outer item', `component(() => ({ gs: [{ xs: [1] }] }), ($) => <div>{$.gs.map((g) => <ul>{g.xs.map((x) => <li key={g} />)}</ul>)}</div>)`, /list key can only read the current item/],
    ['a <Fragment> with other attributes', `component(() => ({}), ($) => <Fragment id="a"><p /></Fragment>)`, /<Fragment> only accepts `key`/],
    ['using `$` directly', `component(() => ({}), ($) => <div {...$} />)`, /`\$` cannot be used on its own/],
    ['passing `$` to a function', `component(() => ({}), ($) => <p>{JSON.stringify($)}</p>)`, /`\$` cannot be used on its own/],
    ['a computed key on `$`', `const k = 'a'; component(() => ({ a: 1 }), ($) => <p>{$[k]}</p>)`, /static key/],
    ['destructuring `$`', `component(() => ({ count: 1 }), ({ count }) => <p>{count}</p>)`, /Destructuring the view parameter.*`\$\.count`/s],
    ['a parameter not named `$`', `component(() => ({ count: 1 }), (s) => <p>{s.count}</p>)`, /Name the view parameter `\$`/],
    ['a view that is not an inline arrow', `const view = ($) => <p />; component(() => ({}), view)`, /inline arrow function/],
    ['shadowing `$`', `component(() => ({ f: 1 }), ($) => <button onClick={($) => $.x} />)`, /Do not shadow `\$`/],
    ['JSX outside a view', `const x = <p />`, /JSX is only allowed inside a component view/],
    ['both class and className', `component(() => ({ b: 'b' }), ($) => <div class="a" className={$.b} />)`, /`class` and `className` set the same attribute/],
    ['a duplicate attribute', `component(() => ({}), ($) => <div id="a" id="b" />)`, /Duplicate attribute `id`/],
    ['a lowercase event name', `component(() => ({ f: () => {} }), ($) => <button onclick={$.f} />)`, /`onclick` is not an event handler.*`onClick`/s],
    ['<tr> directly in <table>', `component(() => ({}), () => <table><tr><td /></tr></table>)`, /<tr> cannot be a child of <table>/],
    ['a block element in <p>', `component(() => ({}), () => <p><div /></p>)`, /<div> cannot be a child of <p>/],
    ['nested <a>', `component(() => ({}), () => <a><span><a /></span></a>)`, /<a> cannot be a child of <span>/],
    ['an SVG element inside an HTML element', `component(() => ({}), () => <div><circle /></div>)`, /<circle> is an SVG element: put it inside <svg>/],
    ['dynamic content in <textarea>', `component(() => ({ v: '' }), ($) => <textarea>{$.v}</textarea>)`, /Only static text can go inside <textarea>/],
    ['children of a void element', `component(() => ({ x: 1 }), ($) => <input>{$.x}</input>)`, /<input> cannot have children/],
    ['</style> inside <style>', `component(() => ({}), () => <style>{'</style><b>'}</style>)`, /cannot contain "<\/style"/],
  ]

  it.each(cases)('rejects %s', (_name, code, message) => {
    expect(() => compile(header + code)).toThrow(message)
  })

  it('rejects a Fragment that is not imported from @rezor/web', () => {
    const local = `import { component } from '@rezor/web'
      const Fragment = (p) => p
      component(() => ({}), () => <Fragment><p /></Fragment>)`
    expect(() => compile(local)).toThrow(/`Fragment` must be imported from @rezor\/web/)
    const member = `import { component } from '@rezor/web'
      import * as React from 'react'
      component(() => ({}), () => <React.Fragment><p /></React.Fragment>)`
    expect(() => compile(member)).toThrow(/`Fragment` must be imported from @rezor\/web/)
  })
})

describe('compile output', () => {
  it('replaces component() with defineComponent and hoists the view', () => {
    const out = compile(header + `export const C = component(() => ({ n: 1 }), ($) => <p>{$.n}</p>)`)
    expect(out).toContain('from "@rezor/web/internal"')
    expect(out).toMatch(/export const C = _defineComponent\(\(\) => \(\{\s*n: 1\s*\}\), _b\d+, "C", \["n", "f0"\], \[\], _F\d+\)/)
    // the flags: one field per key, created (and cleared) by this function
    expect(out).toMatch(/function _F\d+\(\) \{\s*this\.f0 = false;\s*\}/)
    // template + mount + update with a check of the flags per binding
    expect(out).toMatch(/const _t\d+ = _tpl\("<p> <\/p>", 0\)/)
    expect(out).toMatch(/if \(d\.f0\) \{\s*v = \$\.n;\s*if \(v !== b\.v0\)/)
  })

  it('compiles $.props.x to a read of the instance props', () => {
    const out = compile(header + `component((p: { a: string }) => ({}), ($) => <p>{$.props.a}</p>)`)
    expect(out).toMatch(/v = c\.r\.p\.a;/)
    expect(out).not.toMatch(/\$ = /)
  })

  it('gives each prop a flag, and one more to `$.props` read whole', () => {
    const out = compile(header + `component((p: { a: string }) => ({}), ($) => <p title={$.props.a} {...$.props} />)`)
    expect(out).toMatch(/_defineComponent\(.*, \[\], \["a", "f0", "\*", "f1"\], _F\d+\)/s)
    // Merged entries: each getter checks its own flags when the part passes them.
    expect(out).toMatch(/if \(d !== undefined && !d\.f0\) return _SKIP;\s*return c\.r\.p\.a;/)
    expect(out).toMatch(/if \(d !== undefined && !d\.f1\) return _SKIP;\s*return c\.r\.p;/)
    expect(out).toMatch(/_spread\(n0, _a\d+, c\)/)
    expect(out).toMatch(/if \(d\.f0 \|\| d\.f1\) b\.p0\.u\(d\);/)
  })

  it('reads loop variables from the context chain', () => {
    const out = compile(
      header +
        `component(() => ({ gs: [] as { xs: number[] }[] }), ($) => (
          <div>{$.gs.map((g, gi) => <ul>{g.xs.map((x, i) => <p>{gi}{x}{i}</p>)}</ul>)}</div>
        ))`,
    )
    expect(out).toMatch(/gi = c\.p\.i,/)
    expect(out).toMatch(/x = c\.v,/)
    expect(out).toMatch(/i = c\.i;/)
  })

  it('checks loop variables on the row contexts, not on the flags', () => {
    const out = compile(
      header +
        `component(() => ({ gs: [] as { xs: number[] }[], n: 1 }), ($) => (
          <div>{$.gs.map((g, gi) => <ul>{g.xs.map((x, i) => <p>{gi}{x}{$.n}{x ? <b>{i}</b> : null}</p>)}</ul>)}</div>
        ))`,
    )
    expect(out).toMatch(/if \(c\.p\.di\) \{\s*v = gi;/)
    expect(out).toMatch(/if \(c\.dv\) \{\s*v = x;/)
    expect(out).toMatch(/if \(d\.f0\) \{\s*v = \$\.n;/)
    // Parts hold no dependencies: compiled code decides when a part updates, and the
    // getter it calls checks its own.
    expect(out).toMatch(/_cond\(n\d+, _g\d+, \[_b\d+, null\], c\)/)
    expect(out).toMatch(/if \(d !== undefined && !c\.dv\) return _SKIP;\s*const x = c\.v;\s*return x \? 0 : 1;/)
    expect(out).toMatch(/if \(c\.dv \|\| c\.di\) _b\.p\d+\.u\(d\);/)
    expect(out).toMatch(/_block\(_m\d+, _u\d+, _x\d+\)/)
    // Inner list: its source reads g; `force` is what its rows read besides x and i ($.n, gi).
    expect(out).toMatch(/_list\(n1, _g\d+, null, _b\d+, false, c\)/)
    expect(out).toMatch(/if \(d\.f0 \|\| c\.dv \|\| c\.di\) _b\.p0\.u\(d, d\.f0 \|\| c\.di\);/)
    // Outer list: its source reads $.gs; its rows read $.n.
    expect(out).toMatch(/if \(d\.f0 \|\| d\.f1\) _b\.p0\.u\(d, d\.f0\);/)
  })

  it('updates an inner list only when the outer item changes, when that is all it reads', () => {
    const out = compile(header + `component(() => ({ gs: [] as { xs: number[] }[] }), ($) => <div>{$.gs.map((g) => <ul>{g.xs.map((x) => <li>{x}</li>)}</ul>)}</div>)`)
    expect(out).toMatch(/if \(c\.dv\) _?b\.p0\.u\(d\);/)
    expect(out).toMatch(/if \(d\.f0\) _?b\.p0\.u\(d\);/)
  })

  it('nests lists without a depth limit', () => {
    const params = Array.from({ length: 17 }, (_, k) => 'a' + (k + 1))
    let jsx = `<b>{a1.on ? <u>{a1.name}</u> : null}{i1}{a17}</b>`
    for (let k = 16; k >= 1; k--) jsx = `<i>{${k === 1 ? 'a1.xs' : params[k - 1]}.map((${params[k]}) => ${jsx})}</i>`
    const out = compile(header + `component(() => ({ rows: [] as any[] }), ($) => <div>{$.rows.map((a1, i1) => ${jsx})}</div>)`)
    const up = (n: number) => 'c' + '.p'.repeat(n)
    expect(out).toContain(`if (${up(16)}.di) {`) // i1, read in the innermost row
    expect(out).toContain(`if (${up(16)}.dv) _b.p0.u(d);`) // the condition on a1
    // the innermost list: its source reads a16; its rows read a1 and i1
    expect(out).toContain(`if (c.dv || ${up(15)}.dv || ${up(15)}.di) _b.p0.u(d, ${up(15)}.dv || ${up(15)}.di);`)
  })

  it('gives every key its own flag, however many', () => {
    const keys = Array.from({ length: 40 }, (_, i) => 'k' + i)
    const out = compile(header + `component(() => ({ ${keys.map((k) => k + ': 0').join(', ')} }), ($) => <p>${keys.map((k) => `{$.${k}}`).join(' ')}</p>)`)
    expect(out).toContain(`"k31", "f31", "k32", "f32"`)
    expect(out).toMatch(/if \(d\.f32\) \{\s*v = \$\.k32;/)
    expect(out).toMatch(/this\.f38 = false;\s*this\.f39 = false;\s*\}/)
  })

  it('recognizes aliased and namespace imports by binding', () => {
    const aliased = compile(`import { component as define, Fragment as F } from '@rezor/web'
      define(() => ({ k: 1 }), ($) => <F key={$.k}><p /></F>)`)
    expect(aliased).toContain('_keyed(')
    const ns = compile(`import * as R from '@rezor/web'
      R.component(() => ({ k: 1 }), ($) => <R.Fragment key={$.k}><p /></R.Fragment>)`)
    expect(ns).toContain('_keyed(')
  })

  it('accepts a block body with a single return', () => {
    const out = compile(header + `component(() => ({ n: 1 }), ($) => { return <p>{$.n}</p> })`)
    expect(out).toMatch(/_tpl\("<p> <\/p>", 0\)/)
  })

  it('compiles an else-if chain into one region whose getter returns the branch index', () => {
    const out = compile(header + `component(() => ({ a: 1, b: 2 }), ($) => <div>{$.a ? <i /> : $.b ? <b /> : null}</div>)`)
    expect(out).toMatch(/return \$\.a \? 0 : \$\.b \? 1 : 2;/)
    expect(out).toMatch(/if \(d !== undefined && !\(d\.f0 \|\| d\.f1\)\) return _SKIP;/)
    expect(out).toMatch(/_cond\(n1, _g\d+, \[_b\d+, _b\d+, null\], c\)/)
  })

  it('treats a ternary without JSX as a value', () => {
    const out = compile(header + `component(() => ({ a: 1 }), ($) => <p>{$.a ? 'yes' : null}</p>)`)
    expect(out).not.toContain('_cond(')
    expect(out).toContain("_text(")
  })

  it('compiles a list key into a function of the item; no key reuses rows by position', () => {
    const keyed = compile(header + `component(() => ({ xs: [] as { id: number }[] }), ($) => <ul>{$.xs.map((row) => <li key={'r' + row.id} />)}</ul>)`)
    expect(keyed).toMatch(/function _k\d+\(row\) \{\s*return 'r' \+ row\.id;\s*\}/)
    expect(keyed).toMatch(/_list\(n1, _g\d+, _k\d+, _b\d+, false, c\)/)
    const plain = compile(header + `component(() => ({ xs: [1] }), ($) => <ul>{$.xs.map((x) => <li>{x}</li>)}</ul>)`)
    expect(plain).toMatch(/_list\(n1, _g\d+, null, _b\d+, false, c\)/)
  })

  it('compiles ?.map into a list that renders nothing for a null source', () => {
    const out = compile(header + `component(() => ({ xs: null }), ($) => <ul>{$.xs?.map((x) => <li />)}</ul>)`)
    expect(out).toMatch(/return \$\.xs;/)
    expect(out).toMatch(/_list\(n1, _g\d+, null, _b\d+, true, c\)/)
  })

  it('treats .map without JSX as a value', () => {
    const out = compile(header + `component(() => ({ xs: [1] }), ($) => <p>{$.xs.map((x) => x * 2).join()}</p>)`)
    expect(out).not.toContain('_list(')
  })

  it('makes an element with a dynamic key a keyed region; a literal key is dropped', () => {
    const out = compile(header + `component(() => ({ k: 1 }), ($) => <div><p key={$.k} /><i key="x" /></div>)`)
    expect(out).toMatch(/_keyed\(n1, _g\d+, _b\d+, c\)/)
    expect(out).toContain('_tpl("<div><!><i></i></div>", 0)')
    expect(out).not.toMatch(/key=|"key"/)
  })

  it('checks functions called in callbacks passed to a call, not in callbacks that are values (dev)', () => {
    const out = compile(
      header +
        `const C = component((p: { f: () => void }) => ({}), () => <i />)
        component(() => ({ xs: [1], ok: (x) => x, pick: () => {} }), ($) => (
          <div>
            <p>{$.xs.filter((x) => $.ok(x)).length}</p>
            <p>{$.xs.some($.ok)}</p>
            <C f={() => $.pick()} />
          </div>
        ))`,
    )
    expect(out.match(/_checkPure\(\$\.ok, "\$\.ok"\)/g)).toHaveLength(4) // mount + update, twice
    expect(out).not.toContain('"$.pick"')
  })

  it('listens in the capture phase for onXxxCapture', () => {
    const out = compile(header + `component(() => ({ f: () => {} }), ($) => <div onClickCapture={$.f} onClick={$.f} />)`)
    expect(out).toMatch(/_on\(n0, "click", _e\d+, c, true\)/)
    expect(out).toMatch(/_on\(n0, "click", _e\d+, c\);/)
  })

  it('sets value-like properties after the other attributes', () => {
    const out = compile(header + `component(() => ({ v: 5, max: 10 }), ($) => <input type="range" value={$.v} max={$.max} min={0} />)`)
    const at = (s: string) => out.indexOf(s)
    expect(at('"value"')).toBeGreaterThan(at('"max"'))
    expect(at('"value"')).toBeGreaterThan(at('"min"'))
    expect(at('"value"')).toBeGreaterThan(at('"type"'))
  })

  it('makes <select value> depend on everything inside the select', () => {
    const out = compile(
      header + `component(() => ({ sel: 'a', opts: ['a'] }), ($) => <select value={$.sel}>{$.opts.map((o) => <option>{o}</option>)}</select>)`,
    )
    // f0 = opts (the children are compiled first), f1 = sel
    expect(out).toMatch(/_attr\(n0, "value", _g\d+, c\)/)
    expect(out).toMatch(/if \(d\.f0 \|\| d\.f1\) b\.p1\.u\(d\);/)
  })

  it('creates SVG-only root elements in the SVG namespace', () => {
    const out = compile(header + `component(() => ({}), () => <g><path d="M0" /></g>)`)
    // flag 2: parsed inside <svg>
    expect(out).toContain('_tpl("<g><path d=\\"M0\\"></path></g>", 2)')
  })

  it('leaves a module-level `$` alone in views without a parameter', () => {
    const out = compile(header + `const $ = { props: 1 }; component(() => ({}), () => <p>{$.props}</p>)`)
    expect(out).toMatch(/= \$\.props\)/)
    expect(out).not.toContain('c.r.p')
  })

  it('treats lowercase on* names that are not events as plain attributes', () => {
    const out = compile(header + `component(() => ({}), () => <lottie-player once online="1" />)`)
    expect(out).toContain('<lottie-player once online=\\"1\\"></lottie-player>')
  })

  it('ignores files that do not import @rezor/web', () => {
    const code = `const component = (a, b) => b; component(1, ($) => $)`
    expect(compile(code)).toContain('component(1, $ => $)')
  })

  it('avoids name clashes with user identifiers', () => {
    const out = compile(header + `const c = 1; component(() => ({ n: c }), ($) => <p>{$.n}{c}</p>)`)
    expect(out).toMatch(/function _m\d+\(_c, P, B\)/)
  })
})
