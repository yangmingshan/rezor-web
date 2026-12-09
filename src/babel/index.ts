import { types as t, type NodePath, type PluginObject } from '@babel/core'
import { EVENT_TYPES, isEventName, isStringBoolean, parseEventName, SVG_ONLY_TAGS, VALUE_PROPS } from '../shared.ts'

/**
 * @rezor/web compiler.
 *
 * `component(render, $ => <jsx/>)` becomes `defineComponent(render, viewBlock, name, keys, props, F)`.
 * The view is compiled into block definitions `block(mount, update, dispose)`.
 * Every expression in the view is hoisted into a module-level function that reads
 * `$` and loop variables from the context `c`. Each key and prop the view reads gets a
 * field of the view's flags (`f0`, `f1`, ...), set when it changed; `F` creates them.
 *
 * Control flow is recognized by its syntactic shape (design.md, 控制流):
 * a condition is a ternary with JSX in a branch (`c ? <A /> : null`), a list is
 * `source.map((item, index) => <row />)`. Any other JSX in an expression is an error.
 */

type Binding = NonNullable<ReturnType<NodePath['scope']['getBinding']>>

const SOURCE = '@rezor/web'
const INTERNAL = '@rezor/web/internal'
const API = ['component', 'Fragment'] as const
type Api = (typeof API)[number]

export interface RezorBabelOptions {
  /** Emit development checks (calling an unmarked function in a template). Default: true. */
  dev?: boolean
}

export default function rezorWeb(_api: unknown, options: RezorBabelOptions = {}): PluginObject {
  const dev = options.dev ?? true
  return {
    name: '@rezor/web',
    visitor: {
      Program(program) {
        new FileCompiler(program, dev).run()
      },
    },
  }
}

// ---------------------------------------------------------------------------
// AST helpers

const id = (name: string) => t.identifier(name)
const str = (value: string) => t.stringLiteral(value)
const call = (callee: t.Expression, args: t.Expression[]) => t.callExpression(callee, args)
const member = (obj: t.Expression, prop: string) => t.memberExpression(obj, id(prop))
const stmt = (e: t.Expression) => t.expressionStatement(e)
const constDecl = (name: string, init: t.Expression) => t.variableDeclaration('const', [t.variableDeclarator(id(name), init)])

function fail(path: NodePath, message: string): never {
  throw path.buildCodeFrameError(`[rezor] ${message}`)
}

function normalizeAttr(name: string): string {
  return name === 'className' ? 'class' : name === 'htmlFor' ? 'for' : name
}

/** Static key of `obj.key` / `obj["key"]`, or null when computed. */
function memberKey(node: t.MemberExpression | t.OptionalMemberExpression): string | null {
  if (!node.computed && t.isIdentifier(node.property)) return node.property.name
  if (t.isStringLiteral(node.property)) return node.property.value
  if (t.isNumericLiteral(node.property)) return String(node.property.value)
  return null
}

/** JSX text with Babel's whitespace rules; null when it collapses to nothing. */
function cleanText(node: t.JSXText): string | null {
  const [lit] = t.react.buildChildren(t.jsxFragment(t.jsxOpeningFragment(), t.jsxClosingFragment(), [t.cloneNode(node)]))
  return lit && t.isStringLiteral(lit) ? lit.value : null
}

function attrName(attr: NodePath<t.JSXAttribute>): string {
  const name = attr.node.name
  return t.isJSXNamespacedName(name) ? `${name.namespace.name}:${name.name.name}` : name.name
}

/** Replace `$.props` with `c.r.p` in a cloned expression. `$` is never shadowed inside a view. */
function rewriteProps(node: t.Node, ctx: string): t.Node {
  if (
    (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) &&
    t.isIdentifier(node.object, { name: '$' }) &&
    memberKey(node) === 'props'
  ) {
    return member(member(id(ctx), 'r'), 'p')
  }
  const record = node as unknown as Record<string, unknown>
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    const child = record[key]
    if (Array.isArray(child)) {
      for (let i = 0; i < child.length; i++) if (child[i]) child[i] = rewriteProps(child[i], ctx)
    } else if (child && typeof child === 'object') {
      record[key] = rewriteProps(child as t.Node, ctx)
    }
  }
  return node
}

/** `$.key` / `$.props.key` as a label, when `callee` is one of them. */
function viewCallee(callee: t.Node): string | null {
  if (!t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee)) return null
  const key = memberKey(callee)
  if (key === null) return null
  if (t.isIdentifier(callee.object, { name: '$' })) return key === 'props' ? null : `$.${key}`
  const obj = callee.object
  if ((t.isMemberExpression(obj) || t.isOptionalMemberExpression(obj)) && t.isIdentifier(obj.object, { name: '$' }) && memberKey(obj) === 'props') {
    return `$.props.${key}`
  }
  return null
}

/**
 * Dev only: the `$.key` / `$.props.key` functions a binding calls while it is
 * evaluated, as `checkPure($.key, "$.key")` expressions to run before the
 * binding's expression. Running them up front (instead of wrapping each call)
 * keeps optional chains like `$.fn?.().length` intact.
 *
 * Checked: calls `$.key(...)`, and `$.key` passed as an argument (`xs.filter($.ok)`).
 * A function passed as an argument (`xs.filter((x) => $.ok(x))`) probably runs
 * now, so it is checked too. Any other function (the binding's value, e.g. a
 * callback passed as a prop) may run later and is skipped.
 */
function viewCallChecks(root: t.Node, check: () => t.Identifier): t.Expression[] {
  const checks = new Map<string, t.Expression>()
  const add = (fn: t.Node) => {
    const label = viewCallee(fn)
    if (label && !checks.has(label)) checks.set(label, call(check(), [t.cloneNode(fn as t.Expression, true), str(label)]))
  }
  const walk = (node: t.Node, arg: boolean) => {
    if (t.isFunction(node) && !arg) return
    if (t.isCallExpression(node) || t.isOptionalCallExpression(node)) {
      add(node.callee)
      walk(node.callee, false)
      for (const a of node.arguments) {
        add(a)
        walk(a, true)
      }
      return
    }
    const record = node as unknown as Record<string, unknown>
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child = record[key]
      if (Array.isArray(child)) {
        for (const c of child) if (c && typeof c === 'object') walk(c as t.Node, false)
      } else if (child && typeof child === 'object') {
        walk(child as t.Node, false)
      }
    }
  }
  walk(root, false)
  return [...checks.values()]
}

/** The expression contains JSX. */
function hasJSX(node: t.Node | null | undefined): boolean {
  if (!node) return false
  let found = false
  t.traverseFast(node, (n) => {
    if (t.isJSXElement(n) || t.isJSXFragment(n)) found = true
  })
  return found
}

/** The callee of `x.map(...)` / `x?.map(...)`, or null. */
function mapCallee(path: NodePath): NodePath<t.MemberExpression | t.OptionalMemberExpression> | null {
  if (!path.isCallExpression() && !path.isOptionalCallExpression()) return null
  const callee = path.get('callee') as NodePath
  if (!callee.isMemberExpression() && !callee.isOptionalMemberExpression()) return null
  return memberKey(callee.node) === 'map' ? callee : null
}

/** Fail on the first JSX in a value expression (see misplacedJSX). */
function rejectJSX(path: NodePath): void {
  if (path.isJSXElement() || path.isJSXFragment()) misplacedJSX(path)
  path.traverse({
    'JSXElement|JSXFragment'(p: NodePath) {
      misplacedJSX(p)
    },
  })
}

/**
 * JSX where it is not allowed: fail with a message for its context. JSX may only be
 * the view's return value, a child, a component attribute, a branch of a condition,
 * or the return value of a `.map` callback.
 */
function misplacedJSX(jsx: NodePath): never {
  let child: NodePath = jsx
  let parent = jsx.parentPath
  while (parent) {
    if (parent.isLogicalExpression()) {
      if (parent.node.operator === '&&') fail(jsx, '`c && <A />` is not supported. Write a condition: `c ? <A /> : null`.')
      fail(jsx, `JSX cannot be an operand of \`${parent.node.operator}\`. Write a condition: \`c ? <A /> : <B />\`.`)
    }
    if ((parent.isCallExpression() || parent.isOptionalCallExpression()) && child.listKey === 'arguments') {
      fail(jsx, 'JSX cannot be passed to a function. Only a `.map` callback may return JSX: `xs.map((x) => <li />)`.')
    }
    if (parent.isFunction()) {
      const call = parent.parentPath
      // A `.map` callback in the wrong place: report where the list itself is.
      if (call && mapCallee(call) && parent.listKey === 'arguments') {
        child = call
        parent = call.parentPath
        continue
      }
      fail(jsx, 'Only a `.map` callback may return JSX: `xs.map((x) => <li />)`. Compute other values in render.')
    }
    if (parent.isJSXAttribute()) {
      fail(jsx, 'JSX cannot be the value of an HTML attribute. Only component attributes take JSX.')
    }
    if (parent.isJSXElement() || parent.isJSXFragment() || parent.isStatement()) break
    child = parent
    parent = parent.parentPath
  }
  fail(
    jsx,
    "JSX can only be the view's return value, a child, a component attribute, a branch of a condition " +
      '(`c ? <A /> : null`) or the return value of a `.map` callback.',
  )
}

// ---------------------------------------------------------------------------
// File level: find imports from @rezor/web, compile every component() call.

class FileCompiler {
  program: NodePath<t.Program>
  api = new Map<Binding, Api>()
  namespaces = new Set<Binding>()
  /** Every identifier name in the file; generated names avoid them. */
  taken = new Set<string>()
  locals = new Map<string, string>()
  helpers = new Map<string, string>()
  counter = 0

  dev: boolean

  constructor(program: NodePath<t.Program>, dev: boolean) {
    this.program = program
    this.dev = dev
  }

  run(): void {
    this.collectImports()
    if (!this.api.size && !this.namespaces.size) return
    t.traverseFast(this.program.node, (node) => {
      if (t.isIdentifier(node) || t.isJSXIdentifier(node)) this.taken.add(node.name)
    })
    this.program.traverse({
      CallExpression: (path) => {
        if (this.apiOf(path.get('callee')) === 'component') this.compileComponent(path)
      },
    })
    this.program.traverse({
      'JSXElement|JSXFragment': (path: NodePath) => {
        fail(path, 'JSX is only allowed inside a component view: component(render, $ => <jsx/>).')
      },
    })
    if (this.helpers.size) {
      const specifiers = [...this.helpers].map(([name, local]) => t.importSpecifier(id(local), id(name)))
      this.program.unshiftContainer('body', t.importDeclaration(specifiers, str(INTERNAL)))
    }
  }

  collectImports(): void {
    for (const s of this.program.get('body')) {
      if (!s.isImportDeclaration() || s.node.source.value !== SOURCE || s.node.importKind === 'type') continue
      for (const spec of s.get('specifiers')) {
        const binding = this.program.scope.getBinding(spec.node.local.name)
        if (!binding) continue
        if (spec.isImportNamespaceSpecifier()) {
          this.namespaces.add(binding)
        } else if (spec.isImportSpecifier()) {
          const imported = spec.node.imported
          const name = t.isIdentifier(imported) ? imported.name : imported.value
          if ((API as readonly string[]).includes(name)) this.api.set(binding, name as Api)
        }
      }
    }
  }

  /** Resolve an identifier / member expression (JS or JSX) to an @rezor/web export by binding. */
  apiOf(path: NodePath): Api | null {
    const node = path.node
    if (t.isIdentifier(node) || t.isJSXIdentifier(node)) {
      const binding = path.scope.getBinding(node.name)
      return (binding && this.api.get(binding)) ?? null
    }
    let object: string | null = null
    let property: string | null = null
    if (t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.object) && t.isIdentifier(node.property)) {
      object = node.object.name
      property = node.property.name
    } else if (t.isJSXMemberExpression(node) && t.isJSXIdentifier(node.object)) {
      object = node.object.name
      property = node.property.name
    }
    if (object === null || property === null || !(API as readonly string[]).includes(property)) return null
    const binding = path.scope.getBinding(object)
    return binding && this.namespaces.has(binding) ? (property as Api) : null
  }

  /** A name for a function-local variable in generated code (stable per base name). */
  local(base: string): string {
    let name = this.locals.get(base)
    if (!name) {
      name = base
      while (this.taken.has(name)) name = '_' + name
      this.taken.add(name)
      this.locals.set(base, name)
    }
    return name
  }

  /** A fresh module-level name. */
  fresh(prefix: string): string {
    let name = prefix + this.counter++
    while (this.taken.has(name)) name = prefix + this.counter++
    this.taken.add(name)
    return name
  }

  helper(name: string): t.Identifier {
    let local = this.helpers.get(name)
    if (!local) {
      local = '_' + name
      while (this.taken.has(local)) local = '_' + local
      this.taken.add(local)
      this.helpers.set(name, local)
    }
    return id(local)
  }

  compileComponent(path: NodePath<t.CallExpression>): void {
    const args = path.get('arguments')
    if (args.length !== 2) fail(path, 'component(render, view) takes exactly two arguments.')
    const [render, view] = args
    if (!view.isArrowFunctionExpression()) {
      fail(view, 'The view must be an inline arrow function: component(render, $ => <jsx/>).')
    }
    // `() => <jsx/>` is allowed for views that read nothing.
    const params = view.get('params')
    if (params.length > 1) fail(view, 'The view takes exactly one parameter, named `$`.')
    const param = params[0]
    if (param) {
      if (param.isObjectPattern() || param.isArrayPattern()) {
        fail(param, 'Destructuring the view parameter is not supported. Write `$ => ...` and read `$.count` instead of `({ count }) => ...`.')
      }
      if (!param.isIdentifier()) fail(param, 'The view takes exactly one parameter, named `$`.')
      if (param.node.name !== '$') fail(param, `Name the view parameter \`$\` (got \`${param.node.name}\`).`)
    }
    // `$ => <jsx/>`, or a block with a single `return <jsx/>`.
    const body = view.get('body')
    let result: NodePath<t.Expression>
    if (body.isBlockStatement()) {
      const stmts = body.get('body')
      const ret = stmts[0]
      if (stmts.length !== 1 || body.node.directives.length || !ret.isReturnStatement() || !ret.node.argument) {
        fail(body, 'A view can only contain a single `return <jsx/>` statement. Compute values in render and return them.')
      }
      result = ret.get('argument') as NodePath<t.Expression>
    } else {
      result = body as NodePath<t.Expression>
    }

    const vc = new ViewCompiler(this, param ? view.scope.getBinding('$')! : null)
    const root = vc.compileRoot(result)
    const layout = vc.layout()

    const top = path.findParent((p) => p.parentPath?.isProgram() ?? false) as NodePath<t.Statement>
    top.insertBefore(vc.out)

    const name = path.parentPath.isVariableDeclarator() && t.isIdentifier(path.parentPath.node.id) ? path.parentPath.node.id.name : ''
    path.replaceWith(call(this.helper('defineComponent'), [render.node as t.Expression, root, str(name), ...layout]))
  }
}

// ---------------------------------------------------------------------------
// View level

interface Loop {
  depth: number
  kind: 'v' | 'i'
}

interface Scope {
  /** List nesting depth of the block being generated. */
  depth: number
  loops: Map<Binding, Loop>
  svg: boolean
}

type Item =
  | { kind: 'text'; value: string; path?: NodePath }
  /** a value `{expr}`: text, or a slot */
  | { kind: 'expr'; path: NodePath<t.Expression> }
  /** an element or component; `noKey`: its key is used by a list, not a keyed region */
  | { kind: 'el'; path: NodePath<t.JSXElement>; noKey?: boolean }
  /** `t0 ? b0 : t1 ? b1 : b2`; a null branch renders nothing */
  | { kind: 'cond'; path: NodePath<t.ConditionalExpression>; tests: NodePath<t.Expression>[]; branches: (Item[] | null)[] }
  /** `source.map((item, index) => row)`; `optional`: `source?.map(...)` */
  | { kind: 'list'; path: NodePath; source: NodePath<t.Expression>; fn: NodePath<t.ArrowFunctionExpression>; optional: boolean }

type Entry =
  | { kind: 'static'; key: string; value: t.Expression }
  | { kind: 'dyn'; key: string; path: NodePath<t.Expression> }
  | { kind: 'spread'; path: NodePath<t.Expression> }
  | { kind: 'slot'; key: string; index: number }

interface Use {
  /** snapshot keys read as `$.key` */
  state: Set<string>
  /** props read as `$.props.key` */
  props: Set<string>
  /** `$.props` read as a whole */
  allProps: boolean
  /** loop variables by name */
  loops: Map<string, Loop>
}

/**
 * What something depends on, at compile time, as two sets of bits. `k`: bit i for the
 * flag field `f<i>` (a snapshot key or prop, see depsOf). `l`: the loop variables, bit
 * 2(depth - 1) for the item of the list at `depth` and the next bit for its index.
 * At runtime, fields are tested on the flags `d` and loop variables on the row contexts.
 */
interface Deps {
  readonly k: bigint
  readonly l: bigint
}

const NO_DEPS: Deps = { k: 0n, l: 0n }
const union = (a: Deps, b: Deps): Deps => ({ k: a.k | b.k, l: a.l | b.l })
const isEmpty = (deps: Deps) => deps.k === 0n && deps.l === 0n
const depsKey = (deps: Deps) => `${deps.k}/${deps.l}`
const loopBit = (depth: number, kind: Loop['kind']) => 1n << BigInt(2 * (depth - 1) + (kind === 'i' ? 1 : 0))
/** Without the loop variables of the list at `depth` and deeper ones: what its rows read from outside. */
const outside = (deps: Deps, depth: number): Deps => ({ k: deps.k, l: deps.l & ((1n << BigInt(2 * (depth - 1))) - 1n) })
/** The flag field of dependency `i`. */
const fieldName = (i: number) => 'f' + i

/** A hoisted function and, for bindings and blocks, what it depends on. */
interface Hoisted {
  fn: t.Identifier
  deps: Deps
}

type HoistKind = 'binding' | 'event' | 'ref'

interface Prepared {
  nodes: t.Expression[]
  use: Use
  deps: Deps
}

function mergeUse(into: Use, from: Use): void {
  for (const k of from.state) into.state.add(k)
  for (const k of from.props) into.props.add(k)
  into.allProps ||= from.allProps
  for (const [name, loop] of from.loops) into.loops.set(name, loop)
}

const emptyUse = (): Use => ({ state: new Set(), props: new Set(), allProps: false, loops: new Map() })

const num = (n: number) => t.numericLiteral(n)

type ElementKind = 'html' | 'comp' | 'fragment'

class ViewCompiler {
  f: FileCompiler
  /** The view parameter; null for `() => <jsx/>`. */
  $: Binding | null
  /** Hoisted declarations, dependencies first. */
  out: t.Statement[] = []
  /**
   * Index of each dependency name read by a binding, in order of first use: `s.key`
   * (snapshot), `p.key`, `p*` (all props). Its flag is the field `f<index>`.
   */
  fields = new Map<string, number>()

  depsOf(names: string[]): Deps {
    let k = 0n
    let l = 0n
    for (const d of names) {
      const loop = /^([vi])(\d+)$/.exec(d)
      if (loop) {
        l |= loopBit(Number(loop[2]), loop[1] as Loop['kind'])
        continue
      }
      let i = this.fields.get(d)
      if (i === undefined) this.fields.set(d, (i = this.fields.size))
      k |= 1n << BigInt(i)
    }
    return { k, l }
  }

  /**
   * `defineComponent` arguments: [key, field, ...] for snapshot keys, [prop, field, ...]
   * for props (`*`: `$.props` read whole), and the constructor of the flags,
   * `function _F() { this.f0 = false; ... }` (also called on them to clear them).
   */
  layout(): t.Expression[] {
    const keys: t.Expression[] = []
    const props: t.Expression[] = []
    const init: t.Statement[] = []
    for (const [name, i] of this.fields) {
      const field = fieldName(i)
      if (name.startsWith('s.')) keys.push(str(name.slice(2)), str(field))
      else props.push(str(name === 'p*' ? '*' : name.slice(2)), str(field))
      init.push(stmt(t.assignmentExpression('=', member(t.thisExpression(), field), t.booleanLiteral(false))))
    }
    const F = this.f.fresh('_F')
    this.out.push(t.functionDeclaration(id(F), [], t.blockStatement(init)))
    return [t.arrayExpression(keys), t.arrayExpression(props), id(F)]
  }

  /**
   * Whether something in `deps` changed in this update, for code at list depth `depth`:
   * `d.f0 || d.f2 || c.dv || c.p.di`, or null when `deps` is empty. A loop variable is
   * checked on the context of its row, reached through `c.p`.
   */
  changed(deps: Deps, depth: number): t.Expression | null {
    const terms: t.Expression[] = []
    const d = this.f.local('d')
    for (let i = 0, k = deps.k; k; i++, k >>= 1n) if (k & 1n) terms.push(member(id(d), fieldName(i)))
    for (let level = depth, ctx: t.Expression = id(this.f.local('c')); level >= 1; level--, ctx = member(ctx, 'p')) {
      for (const kind of ['v', 'i'] as const) {
        if (deps.l & loopBit(level, kind)) terms.push(member(t.cloneNode(ctx), kind === 'v' ? 'dv' : 'di'))
      }
    }
    return terms.length ? terms.reduce((a, b) => t.logicalExpression('||', a, b)) : null
  }

  constructor(f: FileCompiler, $: Binding | null) {
    this.f = f
    this.$ = $
  }

  compileRoot(result: NodePath<t.Expression>): t.Identifier {
    const scope: Scope = { depth: 0, loops: new Map(), svg: false }
    const items = this.nodeItems(result)
    if (!items) {
      if (result.isNullLiteral()) fail(result, 'A view cannot return `null`. Return an element, a fragment, a condition or a list.')
      rejectJSX(result)
      fail(result, 'A view must return JSX: an element, a fragment, a condition (`c ? <A /> : null`) or a list (`xs.map(...)`).')
    }
    return this.block(items, scope).fn
  }

  /**
   * A block definition `block(mount, update, dispose)`, plus its template. Its
   * dependencies (for the code that updates it) are the union of everything inside it.
   */
  block(items: Item[], scope: Scope): Hoisted {
    const gen = new BlockGen(this, scope)
    const { mount, update, dispose } = gen.build(items)
    const fns = [mount, update, dispose].filter((f): f is t.FunctionDeclaration => f !== null)
    this.out.push(...fns)
    const name = this.f.fresh('_b')
    const ref = (f: t.FunctionDeclaration | null) => (f ? id(f.id!.name) : t.nullLiteral())
    this.out.push(constDecl(name, call(this.f.helper('block'), [ref(mount), ref(update), ref(dispose)])))
    return { fn: id(name), deps: gen.deps }
  }

  // --- children ------------------------------------------------------------

  /**
   * The items of a Node: an element, a fragment, a condition or a list. Null for a
   * value expression (which must not contain JSX; analyze() reports it).
   */
  nodeItems(path: NodePath): Item[] | null {
    if (path.isJSXElement()) return this.elementItems(path, false)
    if (path.isJSXFragment()) return this.children(path)
    if (path.isConditionalExpression()) return this.condItems(path)
    return this.listItems(path)
  }

  /**
   * An element or component. A long-form <Fragment> is replaced by its children,
   * unless it has a key that makes it a keyed region. `noKey`: the key belongs to
   * the enclosing list (a row's root).
   */
  elementItems(path: NodePath<t.JSXElement>, noKey: boolean): Item[] {
    if (this.kindOf(path) === 'fragment' && (noKey || !this.keyOf(path))) return this.children(path)
    return [{ kind: 'el', path, noKey }]
  }

  /**
   * A ternary with JSX in a branch is a condition; nested ternaries in the
   * alternate are its else-if chain. A branch is a Node or `null`.
   */
  condItems(path: NodePath<t.ConditionalExpression>): Item[] | null {
    const isCond = (p: NodePath): p is NodePath<t.ConditionalExpression> =>
      p.isConditionalExpression() && (hasJSX(p.node.consequent) || hasJSX(p.node.alternate))
    if (!isCond(path)) return null
    const tests: NodePath<t.Expression>[] = []
    const branches: (Item[] | null)[] = []
    let cur: NodePath<t.Expression> = path
    while (isCond(cur)) {
      tests.push(cur.get('test'))
      branches.push(this.branch(cur.get('consequent')))
      cur = cur.get('alternate')
    }
    branches.push(this.branch(cur))
    return [{ kind: 'cond', path, tests, branches }]
  }

  branch(path: NodePath<t.Expression>): Item[] | null {
    if (path.isNullLiteral()) return null
    const items = this.nodeItems(path)
    if (items) return items
    rejectJSX(path)
    const empty =
      path.isIdentifier({ name: 'undefined' }) || path.isBooleanLiteral({ value: false }) || (path.isStringLiteral() && path.node.value === '')
    if (empty) fail(path, 'An empty branch must be `null`: `c ? <A /> : null`.')
    fail(path, 'When a branch of a condition is JSX, the other must be JSX, a condition, a list or `null`.')
  }

  /** `source.map((item, index) => <row />)` with JSX in the callback is a list. */
  listItems(path: NodePath): Item[] | null {
    const callee = mapCallee(path)
    if (!callee) return null
    const node = path.node as t.CallExpression | t.OptionalCallExpression
    if (!node.arguments.some((a) => hasJSX(a))) return null
    if (t.isOptionalCallExpression(node) && node.optional) fail(path, 'Write `xs?.map(...)` instead of `xs.map?.(...)`.')
    const args = (path as NodePath<t.CallExpression>).get('arguments')
    const fn = args[0]
    if (args.length !== 1 || !fn.isArrowFunctionExpression()) {
      fail(path, 'A list takes exactly one argument, an inline arrow function: `xs.map((item) => <li />)`.')
    }
    const params = fn.get('params')
    if (params.length > 2) fail(fn, 'A `.map` callback takes at most two parameters: (item, index).')
    for (const p of params) {
      if (!p.isIdentifier()) fail(p, 'The parameters of a `.map` callback must be plain identifiers: (item, index).')
      if (p.node.name === '$') fail(p, 'Do not shadow `$` inside a view.')
    }
    const body = fn.get('body')
    if (body.isBlockStatement()) fail(body, 'A `.map` callback must be an expression: `(item) => <li />`. Statements are not allowed.')
    if (!body.isJSXElement() && !body.isJSXFragment()) {
      fail(body, 'A `.map` callback must return a single element or fragment. Wrap a condition in a fragment: `<>{c ? <A /> : null}</>`.')
    }
    // Any `?.` in the chain before `.map` (`xs?.map`, `a?.xs.map`): a null source renders nothing.
    const optional = callee.isOptionalMemberExpression()
    return [{ kind: 'list', path, source: callee.get('object') as NodePath<t.Expression>, fn, optional }]
  }

  children(path: NodePath<t.JSXElement | t.JSXFragment>): Item[] {
    const out: Item[] = []
    for (const ch of path.get('children') as NodePath[]) {
      if (ch.isJSXText()) {
        const text = cleanText(ch.node)
        if (text !== null) out.push({ kind: 'text', value: text, path: ch })
      } else if (ch.isJSXExpressionContainer()) {
        const ex = ch.get('expression')
        if (ex.isJSXEmptyExpression()) continue
        if (ex.isJSXElement() || ex.isJSXFragment()) fail(ex, 'Write JSX children without braces: `<A />` instead of `{<A />}`.')
        out.push(...this.childItems(ex as NodePath<t.Expression>))
      } else if (ch.isJSXSpreadChild()) {
        fail(ch, 'Spread children `{...items}` are not supported. Write a list: `{items.map((item) => <li />)}`.')
      } else if (ch.isJSXElement()) {
        out.push(...this.elementItems(ch, false))
      } else if (ch.isJSXFragment()) {
        out.push(...this.children(ch))
      }
    }
    return out
  }

  /** `{x}` in a child position: a condition, a list, static text, or a value. */
  childItems(path: NodePath<t.Expression>): Item[] {
    const items = this.nodeItems(path)
    if (items) return items
    if (path.isStringLiteral()) return [{ kind: 'text', value: path.node.value, path }]
    if (path.isNumericLiteral()) return [{ kind: 'text', value: String(path.node.value), path }]
    if (path.isTemplateLiteral() && path.node.expressions.length === 0) {
      return [{ kind: 'text', value: path.node.quasis[0].value.cooked ?? '', path }]
    }
    return [{ kind: 'expr', path }]
  }

  kindOf(path: NodePath<t.JSXElement>): ElementKind {
    const name = path.get('openingElement').get('name')
    if (this.f.apiOf(name) === 'Fragment') {
      for (const a of path.get('openingElement').get('attributes')) {
        if (a.isJSXSpreadAttribute() || attrName(a as NodePath<t.JSXAttribute>) !== 'key') fail(a, '<Fragment> only accepts `key`.')
      }
      return 'fragment'
    }
    if (name.isJSXIdentifier()) {
      const n = name.node.name
      if (n === 'Fragment') fail(name, `\`Fragment\` must be imported from ${SOURCE}.`)
      return /^[a-z]/.test(n) || n.includes('-') ? 'html' : 'comp'
    }
    if (name.isJSXMemberExpression()) {
      if (name.node.property.name === 'Fragment') fail(name, `\`Fragment\` must be imported from ${SOURCE}.`)
      return 'comp'
    }
    return fail(name, 'Namespaced tag names are not supported.')
  }

  /** The `key` attribute of an element, or null. */
  keyAttr(path: NodePath<t.JSXElement>): NodePath<t.JSXAttribute> | null {
    for (const a of path.get('openingElement').get('attributes')) {
      if (a.isJSXAttribute() && attrName(a) === 'key') return a
    }
    return null
  }

  /** A key that can change (not a literal): the element becomes a keyed region. */
  keyOf(path: NodePath<t.JSXElement>): NodePath<t.Expression> | null {
    const attr = this.keyAttr(path)
    return attr && !staticValue(attr) ? exprValue(attr) : null
  }

  /** Content that may insert nodes before its own place: it needs an anchor. */
  isRegion(item: Item): boolean {
    if (item.kind === 'text') return false
    if (item.kind !== 'el') return true
    return this.kindOf(item.path) === 'comp' || (!item.noKey && this.keyOf(item.path) !== null)
  }

  /** Component tag as an expression; must be a module-level binding. */
  tagExpr(path: NodePath<t.JSXElement['openingElement']['name']>): t.Expression {
    if (path.isJSXMemberExpression()) {
      const object = this.tagExpr(path.get('object') as NodePath<t.JSXIdentifier>)
      return member(object, path.node.property.name)
    }
    if (!path.isJSXIdentifier()) return fail(path, 'Unsupported tag name.')
    const name = path.node.name
    const binding = path.scope.getBinding(name)
    if (binding && binding === this.$) fail(path, 'Dynamic components (`<$.Comp>`) are not supported.')
    if (binding && binding.scope !== this.f.program.scope) {
      fail(path, `\`${name}\` is a local variable. Components used in a view must be module-level bindings or imports.`)
    }
    return id(name)
  }

  // --- expressions ---------------------------------------------------------

  /** Check the reading rules and collect what the expression uses. */
  analyze(root: NodePath<t.Expression>, scope: Scope, use: Use): void {
    const visit = (p: NodePath<t.Identifier>) => {
      const name = p.node.name
      const binding = p.scope.getBinding(name)
      if (binding && binding === this.$) {
        const parent = p.parentPath!
        if ((parent.isMemberExpression() || parent.isOptionalMemberExpression()) && parent.node.object === p.node) {
          const key = memberKey(parent.node)
          if (key === null) fail(parent, 'Read `$` with a static key: `$.count` or `$["count"]`.')
          if (key !== 'props') {
            use.state.add(key)
            return
          }
          const outer = parent.parentPath!
          const prop =
            (outer.isMemberExpression() || outer.isOptionalMemberExpression()) && outer.node.object === parent.node
              ? memberKey(outer.node)
              : null
          if (prop === null) use.allProps = true
          else use.props.add(prop)
          return
        }
        fail(p, '`$` cannot be used on its own. Read a field instead: `$.count`, `$.props.title`.')
      }
      if (!binding || binding.scope === this.f.program.scope) return
      const loop = scope.loops.get(binding)
      if (loop) {
        use.loops.set(name, loop)
        return
      }
      const owner = binding.scope.path
      if (owner === root || owner.isDescendant(root)) return
      fail(
        p,
        `\`${name}\` is a local variable of the enclosing scope. A view is hoisted to module level and can only read ` +
          `\`$.key\`, \`$.props.key\`, list callback parameters and module-level bindings. Return it from render and read \`$.${name}\`.`,
      )
    }
    if (root.isJSXElement() || root.isJSXFragment()) misplacedJSX(root)
    if (root.isIdentifier()) visit(root)
    root.traverse({
      JSXElement: misplacedJSX,
      JSXFragment: misplacedJSX,
      Identifier: (p) => {
        const name = p.node.name
        if (p.isReferencedIdentifier()) visit(p)
        else if (name === '$' && (p as NodePath).isBindingIdentifier()) fail(p, 'Do not shadow `$` inside a view.')
      },
    })
  }

  /**
   * Analyze expressions for use in generated code: checked, cloned, `$.props` rewritten
   * to `c.r.p`, dev checks added (bindings). For bindings, also the dependencies:
   * `s.key`, `p.key` / `p*`, `v<depth>` / `i<depth>`, as Deps.
   */
  prepare(paths: NodePath<t.Expression>[], scope: Scope, kind: HoistKind): Prepared {
    const use: Use = { state: new Set(), props: new Set(), allProps: false, loops: new Map() }
    for (const p of paths) this.analyze(p, scope, use)
    const c = this.f.local('c')
    const nodes = paths.map((p) => {
      let node: t.Node = t.cloneNode(p.node, true)
      // Without a view parameter, `$` is some module-level binding: leave it alone.
      if (!this.$) return node as t.Expression
      if (kind === 'binding' && this.f.dev) {
        const checks = viewCallChecks(node, () => this.f.helper('checkPure'))
        if (checks.length) node = t.sequenceExpression([...checks, node as t.Expression])
      }
      return rewriteProps(node, c) as t.Expression
    })
    const names: string[] = []
    if (kind === 'binding') {
      for (const k of use.state) names.push('s.' + k)
      if (use.allProps) names.push('p*')
      else for (const k of use.props) names.push('p.' + k)
      for (const loop of new Set(use.loops.values())) names.push(loop.kind + loop.depth)
    }
    return { nodes, use, deps: this.depsOf(names) }
  }

  /** `const $ = c.r.s, item = c.v, ...` for what `use` reads. */
  prelude(use: Use, scope: Scope): t.VariableDeclarator[] {
    const c = this.f.local('c')
    const decls: t.VariableDeclarator[] = []
    if (use.state.size) decls.push(t.variableDeclarator(id('$'), member(member(id(c), 'r'), 's')))
    for (const [name, loop] of use.loops) {
      let ctx: t.Expression = id(c)
      for (let d = scope.depth; d > loop.depth; d--) ctx = member(ctx, 'p')
      decls.push(t.variableDeclarator(id(name), member(ctx, loop.kind)))
    }
    return decls
  }

  /**
   * Hoist expressions into `function name(c, ...params) { const $ = c.r.s, item = c.v; ... }`.
   * `skip`: a getter that a runtime part calls with the flags; it takes them as `d` and
   * first checks its dependencies: `if (d !== undefined && !(d.f0 || c.dv)) return SKIP`.
   */
  hoist(
    prefix: string,
    paths: NodePath<t.Expression>[],
    scope: Scope,
    params: string[],
    kind: HoistKind,
    build: (nodes: t.Expression[]) => t.Statement[],
    skip = false,
  ): Hoisted {
    const { nodes, use, deps } = this.prepare(paths, scope, kind)
    const decls = this.prelude(use, scope)
    const body = build(nodes)
    if (decls.length) body.unshift(t.variableDeclaration('const', decls))
    if (skip) {
      const d = id(this.f.local('d'))
      const passed = t.binaryExpression('!==', d, id('undefined'))
      const changed = this.changed(deps, scope.depth)
      const test = changed ? t.logicalExpression('&&', passed, t.unaryExpression('!', changed)) : passed
      body.unshift(t.ifStatement(test, t.returnStatement(this.f.helper('SKIP'))))
      params = [this.f.local('d'), ...params]
    }
    const name = this.f.fresh(prefix)
    this.out.push(t.functionDeclaration(id(name), [this.f.local('c'), ...params].map(id), t.blockStatement(body)))
    return { fn: id(name), deps }
  }

  /**
   * A binding: re-evaluated when one of its dependencies changes. `skip`: a runtime
   * part decides when, by calling it with the flags (see hoist); otherwise compiled
   * code checks before the part calls it.
   */
  getter(path: NodePath<t.Expression>, scope: Scope, skip = false): Hoisted {
    return this.hoist('_g', [path], scope, [], 'binding', ([e]) => [t.returnStatement(e)], skip)
  }

  /**
   * The key of a list row as a module-level function of the item: `function _k(item) { return item.id }`.
   * It may read only the item and module-level bindings, so it changes only with the item.
   */
  keyFn(path: NodePath<t.Expression>, scope: Scope, fn: NodePath<t.ArrowFunctionExpression>): t.Identifier {
    const use = emptyUse()
    this.analyze(path, scope, use)
    const other = [...use.loops.values()].some((loop) => loop.depth !== scope.depth || loop.kind !== 'v')
    if (use.state.size || use.props.size || use.allProps || other) {
      fail(
        path,
        'A list key can only read the current item and module-level bindings, e.g. `key={item.id}`. ' +
          'To key by something else, map the items to objects that carry their key in render.',
      )
    }
    const item = fn.node.params[0] as t.Identifier | undefined
    const name = this.f.fresh('_k')
    const body = t.blockStatement([t.returnStatement(t.cloneNode(path.node, true))])
    this.out.push(t.functionDeclaration(id(name), item ? [id(item.name)] : [], body))
    return id(name)
  }

  /** A ref expression: evaluated at mount (and, for callback refs, at dispose). */
  refGetter(path: NodePath<t.Expression>, scope: Scope): t.Identifier {
    return this.hoist('_r', [path], scope, [], 'ref', ([e]) => [t.returnStatement(e)]).fn
  }

  /** Event handler: the expression is evaluated when the event fires. */
  event(path: NodePath<t.Expression>, scope: Scope): t.Identifier {
    const e = this.f.local('e')
    const h = this.f.local('h')
    return this.hoist('_e', [path], scope, [e], 'event', ([x]) => {
      if (t.isArrowFunctionExpression(x) || t.isFunctionExpression(x)) return [t.returnStatement(call(x, [id(e)]))]
      return [
        constDecl(h, x),
        t.ifStatement(
          t.binaryExpression('===', t.unaryExpression('typeof', id(h)), str('function')),
          t.returnStatement(call(id(h), [id(e)])),
        ),
      ]
    }).fn
  }

  /**
   * Attribute list of an element with spreads, or of a component: a module-level
   * array of entries `{ k, g }` (binding), `{ k: null, g }` (spread), `{ k, v }`
   * (static), `{ k, s }` (slot), merged in source order at runtime. Each getter
   * checks its own dependencies when called with the flags.
   */
  entries(entries: Entry[], scope: Scope): Hoisted {
    const prop = (k: string, v: t.Expression) => t.objectProperty(id(k), v)
    let deps = NO_DEPS
    const dyn = (g: Hoisted) => [prop('g', g.fn)]
    const items = entries.map((e) => {
      switch (e.kind) {
        case 'static':
          return t.objectExpression([prop('k', str(e.key)), prop('v', e.value)])
        case 'slot':
          return t.objectExpression([prop('k', str(e.key)), prop('s', t.numericLiteral(e.index))])
        case 'dyn': {
          const g = this.getter(e.path, scope, true)
          deps = union(deps, g.deps)
          return t.objectExpression([prop('k', str(e.key)), ...dyn(g)])
        }
        case 'spread': {
          const g = this.getter(e.path, scope, true)
          deps = union(deps, g.deps)
          return t.objectExpression([prop('k', t.nullLiteral()), ...dyn(g)])
        }
      }
    })
    const name = this.f.fresh('_a')
    this.out.push(constDecl(name, t.arrayExpression(items)))
    return { fn: id(name), deps }
  }
}

// ---------------------------------------------------------------------------
// Block level: a block compiles to a template (its static HTML, parsed once and
// cloned) and three functions: mount(c, P, B) → block, update(block, dirty) and
// dispose(block).

type StaticValue = { value: string | number | boolean | null }

/** A node of a block's template. */
interface TNode {
  kind: 'el' | 'text' | 'comment'
  /** el: tag name; text: escaped text */
  text: string
  /** el: static attributes as HTML */
  attrs: string
  children: TNode[]
  parent: TNode | null
  /** dynamic text (written at mount) */
  dyn: boolean
  /** referenced by generated code: gets a variable */
  needed: boolean
  /** a dynamic text next to other text: `<!>` in the template, replaced by a text node at mount */
  placeholder: boolean
  /** identifiers that refer to this node in generated code; named once paths are known */
  ids: t.Identifier[]
  /** block field holding this element for update code */
  field?: string
}

const tnode = (kind: TNode['kind'], text = '', parent: TNode | null = null): TNode => ({
  kind,
  text,
  attrs: '',
  children: [],
  parent,
  dyn: false,
  needed: false,
  placeholder: false,
  ids: [],
})

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
/** Elements whose content the HTML parser reads as text: only static text may go inside. */
const TEXT_ONLY_TAGS = new Set(['textarea', 'title', 'script', 'style'])
/** Set through runtime `prop()` even when static: they are properties without a matching attribute. */
const PROPERTY_ONLY = new Set([
  'indeterminate',
  'volume',
  'muted',
  'defaultMuted',
  'currentTime',
  'playbackRate',
  'defaultPlaybackRate',
  'srcObject',
  'innerHTML',
  'textContent',
  'innerText',
])
const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul',
])

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

function toHTML(n: TNode): string {
  if (n.kind === 'text') return n.placeholder ? '<!>' : n.text
  if (n.kind === 'comment') return '<!>'
  const open = `<${n.text}${n.attrs}>`
  return VOID_TAGS.has(n.text) ? open : open + n.children.map(toHTML).join('') + `</${n.text}>`
}

/** A static attribute as HTML, or '' when it is absent. */
function attrHTML(name: string, value: string | number | boolean): string {
  if (typeof value === 'boolean') {
    if (isStringBoolean(name)) return ` ${name}="${value}"`
    return value ? ` ${name}` : ''
  }
  return ` ${name}="${escapeAttr(String(value))}"`
}

/** HTML attribute name for a static JSX attribute on an HTML element (attributes are case-insensitive). */
function htmlAttrName(name: string): string {
  if (/^aria[A-Z]/.test(name)) return 'aria-' + name.slice(4).toLowerCase()
  if (name === 'httpEquiv') return 'http-equiv'
  if (name === 'acceptCharset') return 'accept-charset'
  return name.includes('-') ? name : name.toLowerCase()
}

/** Static nesting that the HTML parser would rewrite, which would break the compiled paths. */
function checkNesting(path: NodePath, tag: string, parent: TNode): void {
  const p = parent.kind === 'el' ? parent.text : ''
  if (!p) return
  const bad =
    (p === 'table' && (tag === 'tr' || tag === 'td' || tag === 'th')) ||
    ((p === 'tbody' || p === 'thead' || p === 'tfoot') && (tag === 'td' || tag === 'th')) ||
    (p === 'p' && BLOCK_TAGS.has(tag)) ||
    (tag === 'a' && hasAncestor(parent, 'a')) ||
    (tag === 'button' && hasAncestor(parent, 'button')) ||
    (tag === 'form' && hasAncestor(parent, 'form'))
  if (bad) {
    fail(path, `<${tag}> cannot be a child of <${p}> in HTML: the parser would move it. Fix the markup (e.g. add <tbody> or <tr>).`)
  }
}

function hasAncestor(n: TNode | null, tag: string): boolean {
  for (; n; n = n.parent) if (n.kind === 'el' && n.text === tag) return true
  return false
}

type PathEntry = {
  kind: 'path'
  deps: Deps
  /** the prefix, as a key */
  group: string
  prefix: t.Expression
  full: t.Expression
  body: (value: t.Expression) => t.Statement[]
  /** the binding's expression, read below `q` (the prefix's value) */
  rest: (q: t.Expression) => t.Expression
}
type UpdateEntry = { kind: 'plain'; stmt: t.Statement } | PathEntry

/** `obj.key`, or `obj["key"]` when the key is not an identifier. */
const memberOf = (obj: t.Expression, key: string) => (t.isValidIdentifier(key) ? member(obj, key) : t.memberExpression(obj, str(key), true))

/**
 * For a simple path at least three keys below its root (`$.user.profile.name`,
 * `row.data.meta.x`, `c.r.p.user.profile.x` for props): its two-keys-deep prefix.
 * A simple path is an identifier followed by static property reads only: calls,
 * optional chains and computed keys make an expression something else.
 */
function pathPrefix(expr: t.Expression, ctx: string): { key: string; prefix: t.Expression; rest: (q: t.Expression) => t.Expression } | null {
  const segs: string[] = []
  let cur: t.Node = expr
  while (t.isMemberExpression(cur)) {
    const k = memberKey(cur)
    if (k === null) return null
    segs.unshift(k)
    cur = cur.object
  }
  if (!t.isIdentifier(cur)) return null
  segs.unshift(cur.name)
  const rootLen = segs[0] === ctx && segs[1] === 'r' && segs[2] === 'p' ? 3 : 1
  if (segs.length < rootLen + 3) return null
  const cut = rootLen + 2
  const build = (base: t.Expression, keys: string[]) => keys.reduce(memberOf, base)
  return {
    key: segs.slice(0, cut).join('\0'),
    prefix: build(id(segs[0]), segs.slice(1, cut)),
    rest: (q) => build(q, segs.slice(cut)),
  }
}

/** An object literal of plain `key: value` pairs. */
function splittable(node: t.ObjectExpression): boolean {
  return node.properties.every((p) => t.isObjectProperty(p) && !p.computed && (t.isIdentifier(p.key) || t.isStringLiteral(p.key)))
}

function propName(p: t.ObjectProperty): string {
  return t.isIdentifier(p.key) ? p.key.name : (p.key as t.StringLiteral).value
}

class BlockGen {
  vc: ViewCompiler
  f: FileCompiler
  scope: Scope
  /** the template's container: its children are the block's root nodes */
  top: TNode = tnode('el')
  mountStmts: t.Statement[] = []
  /** update code, in order; inline bindings that read below a common path prefix are grouped */
  updates: UpdateEntry[] = []
  disposeStmts: t.Statement[] = []
  fields: t.ObjectProperty[] = []
  /** what inline bindings read: the prelude of mount and update */
  use: Use = emptyUse()
  /** union of every dependency in the block */
  deps: Deps = NO_DEPS
  /** dependencies of enclosing <select> elements (see element()) */
  collectors: { deps: Deps }[] = []
  count = 0
  /** the block's roots are SVG elements outside <svg>: parse the template inside <svg> */
  svgTemplate = false
  hasInline = false

  constructor(vc: ViewCompiler, scope: Scope) {
    this.vc = vc
    this.f = vc.f
    this.scope = scope
  }

  get c(): t.Identifier {
    return id(this.f.local('c'))
  }
  get b(): t.Identifier {
    return id(this.f.local('b'))
  }
  get d(): t.Identifier {
    return id(this.f.local('d'))
  }
  get v(): t.Identifier {
    return id(this.f.local('v'))
  }

  /** An identifier for a template node, named once paths are assigned. */
  ref(n: TNode): t.Identifier {
    n.needed = true
    const i = id('__node') // renamed in assignPaths()
    n.ids.push(i)
    return i
  }

  /** A field of the block object, declared in its literal (one hidden class). */
  field(prefix: string, init: t.Expression): string {
    const name = prefix + this.count++
    this.fields.push(t.objectProperty(id(name), init))
    return name
  }

  bf(name: string): t.MemberExpression {
    return member(this.b, name)
  }

  addDeps(deps: Deps): void {
    this.deps = union(this.deps, deps)
    for (const c of this.collectors) c.deps = union(c.deps, deps)
  }

  /** An expression evaluated inline in mount and update (two copies of the AST). */
  inline(path: NodePath<t.Expression>): { mount: t.Expression; update: t.Expression; deps: Deps } {
    const p = this.vc.prepare([path], this.scope, 'binding')
    mergeUse(this.use, p.use)
    this.addDeps(p.deps)
    this.hasInline = true
    return { mount: p.nodes[0], update: t.cloneNode(p.nodes[0], true), deps: p.deps }
  }

  /** Whether something in `deps` (not empty) changed in this update: `d.f0 || c.dv || c.p.di`. */
  changed(deps: Deps): t.Expression {
    return this.vc.changed(deps, this.scope.depth)!
  }

  ifDirty(deps: Deps, body: t.Statement | t.Statement[]): t.IfStatement {
    return t.ifStatement(this.changed(deps), Array.isArray(body) ? t.blockStatement(body) : body)
  }

  /**
   * An inline binding in update: `if (changed) { v = EXPR; if (v !== b.f) { write } }`.
   * `write` uses `v` (new value) and `b.f` (old value) and must store `v` in `b.f`.
   * A simple path at least three keys deep (`$.user.profile.name`) may be grouped with
   * siblings under its prefix (see build()).
   */
  binding(deps: Deps, expr: t.Expression, field: string, write: () => t.Statement[]): void {
    if (isEmpty(deps)) return
    const body = (value: t.Expression): t.Statement[] => [
      stmt(t.assignmentExpression('=', this.v, value)),
      t.ifStatement(t.binaryExpression('!==', this.v, this.bf(field)), t.blockStatement(write())),
    ]
    const path = pathPrefix(expr, this.f.local('c'))
    if (path) this.updates.push({ kind: 'path', deps, group: path.key, prefix: path.prefix, full: expr, body, rest: path.rest })
    else this.updates.push({ kind: 'plain', stmt: this.ifDirty(deps, body(expr)) })
  }

  /** Emit update entries; path groups of two or more share one prefix check. */
  emitUpdates(): t.Statement[] {
    const out: t.Statement[] = []
    const size = new Map<string, number>()
    const key = (e: PathEntry) => e.group + '|' + depsKey(e.deps)
    for (const e of this.updates) if (e.kind === 'path') size.set(key(e), (size.get(key(e)) ?? 0) + 1)
    const done = new Set<string>()
    for (const e of this.updates) {
      if (e.kind === 'plain') {
        out.push(e.stmt)
        continue
      }
      const k = key(e)
      if (size.get(k)! < 2) {
        out.push(this.ifDirty(e.deps, e.body(e.full)))
        continue
      }
      if (done.has(k)) continue
      done.add(k)
      // if (d.f0 || ...) { const q = $.user.profile; if (q !== b.q) { b.q = q; ...members, reading below q } }
      const members = this.updates.filter((x): x is PathEntry => x.kind === 'path' && key(x) === k)
      const qf = this.field('q', id('undefined'))
      const q = this.f.local('q')
      this.mountStmts.push(stmt(t.assignmentExpression('=', this.bf(qf), t.cloneNode(e.prefix, true))))
      out.push(
        this.ifDirty(e.deps, [
          constDecl(q, t.cloneNode(e.prefix, true)),
          t.ifStatement(
            t.binaryExpression('!==', id(q), this.bf(qf)),
            t.blockStatement([stmt(t.assignmentExpression('=', this.bf(qf), id(q))), ...members.flatMap((m) => m.body(m.rest(id(q))))]),
          ),
        ]),
      )
    }
    return out
  }

  /**
   * A part object kept on the block: `b.p.u(d, ...args)` when something in `deps`
   * changed; disposed with the block.
   */
  part(init: t.Expression, deps: Deps, disposable: boolean, args: t.Expression[] = []): void {
    const name = this.field('p', t.nullLiteral())
    this.mountStmts.push(stmt(t.assignmentExpression('=', this.bf(name), init)))
    this.addDeps(deps)
    if (!isEmpty(deps)) this.updates.push({ kind: 'plain', stmt: this.ifDirty(deps, stmt(call(member(this.bf(name), 'u'), [this.d, ...args]))) })
    if (disposable) this.disposeStmts.push(stmt(call(this.f.helper('d'), [this.bf(name)])))
  }

  /** The element, as seen from update code. */
  elField(n: TNode): t.MemberExpression {
    n.field ??= this.field('n', this.ref(n))
    return this.bf(n.field)
  }

  // --- build ---------------------------------------------------------------

  build(items: Item[]): { mount: t.FunctionDeclaration; update: t.FunctionDeclaration | null; dispose: t.FunctionDeclaration | null; template: t.Expression } {
    const top = this.top
    items = items.filter((i) => !(i.kind === 'text' && i.value === ''))
    // A block must start with a stable node: dynamic content may insert nodes before itself.
    if (!items.length || items[0].kind === 'expr' || this.vc.isRegion(items[0])) top.children.push(tnode('comment', '', top))
    this.items(items, top, this.scope.svg)

    // Dynamic text next to other text would merge with it when parsed: use a placeholder.
    const walk = (n: TNode) => {
      n.children.forEach((ch, i) => {
        if (ch.kind === 'text' && ch.dyn) {
          const prev = n.children[i - 1]
          const next = n.children[i + 1]
          if (prev?.kind === 'text' || next?.kind === 'text') ch.placeholder = true
        }
        walk(ch)
      })
    }
    walk(top)

    // Update code first: it may still ask for node references and add fields.
    const updateStmts = this.emitUpdates()
    const roots = top.children
    const single = roots.length === 1
    const sId = this.ref(roots[0])
    const eId = this.ref(roots[roots.length - 1])
    const name = this.f.fresh('_t')
    const decls = this.assignPaths(single, name)

    const html = roots.map(toHTML).join('')
    this.vc.out.push(constDecl(name, call(this.f.helper('tpl'), [str(html), num((single ? 0 : 1) | (this.svgTemplate ? 2 : 0))])))

    const c = this.f.local('c')
    const P = this.f.local('P')
    const B = this.f.local('B')
    const prelude = this.vc.prelude(this.use, this.scope)
    const container = this.rootName!
    const blockObj = t.objectExpression([
      t.objectProperty(id('c'), id(c)),
      t.objectProperty(id('s'), sId),
      t.objectProperty(id('e'), eId),
      ...this.fields,
    ])
    const mountBody: t.Statement[] = [
      ...(prelude.length ? [t.variableDeclaration('const', prelude)] : []),
      ...decls,
      constDecl(this.f.local('b'), blockObj),
      ...this.mountStmts,
      stmt(call(member(id(P), 'insertBefore'), [id(container), id(B)])),
      t.returnStatement(this.b),
    ]
    const mount = t.functionDeclaration(id(this.f.fresh('_m')), [id(c), id(P), id(B)], t.blockStatement(mountBody))

    let update: t.FunctionDeclaration | null = null
    if (updateStmts.length) {
      const head: t.VariableDeclarator[] = [t.variableDeclarator(id(c), member(this.b, 'c')), ...this.vc.prelude(this.use, this.scope)]
      const body: t.Statement[] = [t.variableDeclaration('const', head)]
      if (this.hasInline) body.push(t.variableDeclaration('let', [t.variableDeclarator(this.v)]))
      update = t.functionDeclaration(id(this.f.fresh('_u')), [this.b, this.d], t.blockStatement([...body, ...updateStmts]))
    }
    const dispose = this.disposeStmts.length
      ? t.functionDeclaration(id(this.f.fresh('_x')), [this.b], t.blockStatement(this.disposeStmts))
      : null
    return { mount, update, dispose, template: id(name) }
  }

  /** variable of the cloned template (the root element, or the fragment) */
  rootName: string | null = null

  /**
   * Give variables to the nodes the code refers to, reached by `firstChild` /
   * `nextSibling` from the cloned template. An intermediate node gets a variable
   * only when two or more paths go through it.
   */
  assignPaths(single: boolean, template: string): t.Statement[] {
    const top = this.top
    const prevOf = (n: TNode) => {
      const sibs = n.parent!.children
      const i = sibs.indexOf(n)
      return i > 0 ? sibs[i - 1] : null
    }
    const dep = (n: TNode): TNode | null => (n === top ? null : (prevOf(n) ?? (single && n.parent === top ? null : n.parent)))
    const uses = new Map<TNode, number>()
    const all: TNode[] = []
    const collect = (n: TNode) => {
      for (const ch of n.children) {
        all.push(ch)
        collect(ch)
      }
    }
    collect(top)
    for (const n of all) {
      if (!n.needed) continue
      for (let y = dep(n); y; y = dep(y)) uses.set(y, (uses.get(y) ?? 0) + 1)
    }

    const decls: t.VariableDeclarator[] = []
    const after: t.Statement[] = []
    const access = new Map<TNode, t.Expression>()
    let counter = 0
    const newVar = () => this.f.local('n' + counter++)

    const cloneCall = () => call(id(template), [])
    if (!single) {
      const name = newVar()
      this.rootName = name
      decls.push(t.variableDeclarator(id(name), cloneCall()))
      access.set(top, id(name))
    }
    const visit = (n: TNode) => {
      const d = dep(n)
      const expr: t.Expression = d
        ? member(t.cloneNode(access.get(d)!), d === n.parent ? 'firstChild' : 'nextSibling')
        : cloneCall()
      if (n.needed || (uses.get(n) ?? 0) >= 2 || !d) {
        const name = newVar()
        decls.push(t.variableDeclarator(id(name), expr))
        access.set(n, id(name))
        if (!d) this.rootName = name
        let final = name
        if (n.placeholder) {
          final = newVar()
          after.push(constDecl(final, call(this.f.helper('ph'), [id(name)])))
        }
        for (const i of n.ids) i.name = final
      } else {
        access.set(n, expr)
      }
      for (const ch of n.children) visit(ch)
    }
    for (const r of top.children) visit(r)
    return [t.variableDeclaration('const', decls), ...after]
  }

  // --- template content ----------------------------------------------------

  items(items: Item[], parent: TNode, svg: boolean): void {
    for (const item of items) {
      if (item.kind === 'text') this.text(parent, item.value, item.path)
      else if (item.kind === 'expr') this.dynText(parent, item.path)
      else if (this.vc.isRegion(item)) this.region(item, parent, svg)
      else this.element((item as Extract<Item, { kind: 'el' }>).path, parent, svg)
    }
  }

  text(parent: TNode, value: string, path?: NodePath): void {
    // Empty text produces no node when parsed: it must not take a place in the paths.
    if (!value) return
    // <script>/<style> content is raw text: entities are not decoded there.
    const raw = parent.kind === 'el' && (parent.text === 'script' || parent.text === 'style')
    if (raw && value.toLowerCase().includes('</' + parent.text) && path) fail(path, `<${parent.text}> content cannot contain "</${parent.text}".`)
    const html = raw ? value : escapeText(value)
    const last = parent.children[parent.children.length - 1]
    if (last?.kind === 'text' && !last.dyn) last.text += html
    else parent.children.push(tnode('text', html, parent))
  }

  /** `{expr}`: text, or a slot (then a ChildPart is created on demand). */
  dynText(parent: TNode, path: NodePath<t.Expression>): void {
    this.checkTextOnly(path, parent)
    const node = tnode('text', ' ', parent)
    node.dyn = true
    parent.children.push(node)
    const { mount, update, deps } = this.inline(path)
    const vf = this.field('v', id('undefined'))
    const xf = this.field('x', this.ref(node))
    const kf = this.field('k', t.nullLiteral())
    const text = (n: t.Expression, k: t.Expression, v: t.Expression) => call(this.f.helper('text'), [n, k, v])
    // b.k = text(node, null, b.v = EXPR)
    this.mountStmts.push(
      stmt(t.assignmentExpression('=', this.bf(kf), text(this.ref(node), t.nullLiteral(), t.assignmentExpression('=', this.bf(vf), mount)))),
    )
    // if (changed) { v = EXPR; if (v !== b.v) { b.v = v; b.k = text(b.x, b.k, v) } }
    this.binding(deps, update, vf, () => [
      stmt(t.assignmentExpression('=', this.bf(vf), this.v)),
      stmt(t.assignmentExpression('=', this.bf(kf), text(this.bf(xf), this.bf(kf), this.v))),
    ])
    this.disposeStmts.push(stmt(call(this.f.helper('d'), [this.bf(kf)])))
  }

  checkTextOnly(path: NodePath, parent: TNode): void {
    if (parent.kind === 'el' && TEXT_ONLY_TAGS.has(parent.text)) {
      fail(path, `Only static text can go inside <${parent.text}>.${parent.text === 'textarea' ? ' Use value={...}.' : ''}`)
    }
  }

  // --- intrinsic elements --------------------------------------------------

  element(path: NodePath<t.JSXElement>, parent: TNode, svgParent: boolean): void {
    const tag = (path.node.openingElement.name as t.JSXIdentifier).name
    const svg = svgParent || SVG_ONLY_TAGS.has(tag)
    if (svg && !svgParent && tag !== 'svg') {
      // An SVG element outside <svg>: only possible as a root of the block.
      if (parent !== this.top) fail(path, `<${tag}> is an SVG element: put it inside <svg>.`)
      this.svgTemplate = true
    }
    // A block inside <svg> (a list row, a branch, a slot): parse its template inside <svg> too.
    if (svgParent && parent === this.top) this.svgTemplate = true
    if (!svg) checkNesting(path, tag, parent)
    this.checkTextOnly(path, parent)
    const node = tnode('el', tag, parent)
    parent.children.push(node)

    const attrs = path.get('openingElement').get('attributes')
    const spread = attrs.some((a) => a.isJSXSpreadAttribute())
    const entries: Entry[] = []
    /** after the children (e.g. so that <select> has its options) */
    const late: Array<() => void> = []
    /** value-like properties, after every other attribute (min/max/type first) */
    const last: Array<() => void> = []
    const seen = new Map<string, string>()
    let refPath: NodePath<t.Expression> | null = null
    /** dependencies of everything inside a <select> */
    const options = tag === 'select' ? { deps: NO_DEPS } : null

    for (const a of attrs) {
      if (a.isJSXSpreadAttribute()) {
        entries.push({ kind: 'spread', path: a.get('argument') })
        continue
      }
      const attr = a as NodePath<t.JSXAttribute>
      const raw = attrName(attr)
      if (!spread) {
        const prev = seen.get(normalizeAttr(raw))
        if (prev === raw) fail(attr, `Duplicate attribute \`${raw}\`.`)
        if (prev !== undefined) fail(attr, `\`${prev}\` and \`${raw}\` set the same attribute. Use only one of them.`)
        seen.set(normalizeAttr(raw), raw)
      }
      // A key is used by a keyed region or a list (see region()); a literal key never changes.
      if (raw === 'key') continue
      if (raw === 'ref') {
        refPath = exprValue(attr)
        continue
      }
      if (/^on[a-z]/.test(raw) && EVENT_TYPES.has(raw.slice(2))) {
        fail(attr, `\`${raw}\` is not an event handler. Write handlers as onXxx with an uppercase letter, e.g. \`onClick\`.`)
      }
      if (isEventName(raw)) {
        const handler = exprValue(attr)
        if (spread) {
          entries.push({ kind: 'dyn', key: raw, path: handler })
        } else {
          const { type, capture } = parseEventName(raw)
          const args: t.Expression[] = [this.ref(node), str(type), this.vc.event(handler, this.scope), this.c]
          if (capture) args.push(t.booleanLiteral(true))
          this.mountStmts.push(stmt(call(this.f.helper('on'), args)))
        }
        continue
      }
      const name = normalizeAttr(raw)
      const queue = VALUE_PROPS.has(name) ? last : late
      const sv = staticValue(attr)
      if (sv) {
        if (spread) entries.push({ kind: 'static', key: name, value: t.valueToNode(sv.value) as t.Expression })
        else this.staticAttr(node, name, sv.value, svg, last)
        continue
      }
      const value = exprValue(attr)
      if (spread) entries.push({ kind: 'dyn', key: name, path: value })
      else queue.push(() => this.attr(node, name, value, svg, name === 'value' ? options : null))
    }

    const childSvg = svg && tag !== 'foreignObject'
    const kids = this.vc.children(path)
    if (!svg && VOID_TAGS.has(tag) && kids.length) fail(path, `<${tag}> cannot have children.`)
    if (options) this.collectors.push(options)
    this.items(kids, node, childSvg)
    if (options) this.collectors.pop()

    for (const fn of late) fn()
    for (const fn of last) fn()
    if (spread) {
      const list = this.vc.entries(entries, this.scope)
      // A <select>'s value is re-applied after its options change: the spread depends on them too.
      const deps = options ? union(list.deps, options.deps) : list.deps
      this.part(call(this.f.helper('spread'), [this.ref(node), list.fn, this.c]), deps, false)
    }
    if (refPath) this.part(call(this.f.helper('ref'), [this.ref(node), this.vc.refGetter(refPath, this.scope), this.c]), NO_DEPS, true)
  }

  /**
   * A static attribute: in the template's HTML, except names that are properties
   * without a matching attribute (set at mount through runtime `prop()`).
   */
  staticAttr(node: TNode, name: string, value: StaticValue['value'], svg: boolean, last: Array<() => void>): void {
    if (value === null) return
    if (svg || name === 'class' || name === 'style' || name.includes('-')) {
      node.attrs += attrHTML(name, value)
      return
    }
    if (PROPERTY_ONLY.has(name) || VALUE_PROPS.has(name)) {
      const emit = () => this.mountStmts.push(stmt(call(this.f.helper('prop'), [this.ref(node), str(name), t.valueToNode(value) as t.Expression])))
      if (VALUE_PROPS.has(name)) last.push(emit)
      else emit()
      return
    }
    node.attrs += attrHTML(htmlAttrName(name), value)
  }

  /** A dynamic attribute: inline, except controlled form values (a part that restores them). */
  attr(node: TNode, name: string, path: NodePath<t.Expression>, svg: boolean, options: { deps: Deps } | null): void {
    if ((name === 'value' || name === 'checked') && !svg && ['input', 'select', 'textarea'].includes(node.text)) {
      const g = this.vc.getter(path, this.scope)
      // <select value> is re-applied when its options change: it also depends on them.
      const deps = options ? union(g.deps, options.deps) : g.deps
      this.part(call(this.f.helper('attr'), [this.ref(node), str(name), g.fn, this.c]), deps, false)
      return
    }
    // style={{ color: $.c }} / class={{ active: $.on }}: one binding per key, no object at runtime
    if ((name === 'style' || name === 'class') && path.isObjectExpression() && splittable(path.node)) {
      for (const prop of path.get('properties') as NodePath<t.ObjectProperty>[]) {
        const key = propName(prop.node)
        const helper = name === 'style' ? 'sp' : 'ct'
        const arg = name === 'style' ? key : key.trim().replace(/\s+/g, ' ')
        this.split(node, prop.get('value') as NodePath<t.Expression>, (el, v) => call(this.f.helper(helper), [el, str(arg), v]))
      }
      return
    }
    const { mount, update, deps } = this.inline(path)
    const vf = this.field('v', id('undefined'))
    const write = (el: t.Expression, v: t.Expression, prev: t.Expression) =>
      name === 'class' && !svg ? call(this.f.helper('cls'), [el, v]) : call(this.f.helper('set'), [el, str(name), v, prev])
    // if ((b.v = EXPR) !== undefined) write(el, b.v, undefined)
    this.mountStmts.push(
      t.ifStatement(
        t.binaryExpression('!==', t.assignmentExpression('=', this.bf(vf), mount), id('undefined')),
        stmt(write(this.ref(node), this.bf(vf), id('undefined'))),
      ),
    )
    if (isEmpty(deps)) return
    // if (changed) { v = EXPR; if (v !== b.v) { write(b.n, v, b.v); b.v = v } }
    this.binding(deps, update, vf, () => [stmt(write(this.elField(node), this.v, this.bf(vf))), stmt(t.assignmentExpression('=', this.bf(vf), this.v))])
  }

  /** One key of a split style/class literal: `write(el, value)`. */
  split(node: TNode, path: NodePath<t.Expression>, write: (el: t.Expression, v: t.Expression) => t.Expression): void {
    const sv = path.isLiteral() && !path.isTemplateLiteral() ? path.node : null
    if (sv) {
      this.mountStmts.push(stmt(write(this.ref(node), t.cloneNode(sv as t.Expression))))
      return
    }
    const { mount, update, deps } = this.inline(path)
    const vf = this.field('v', id('undefined'))
    this.mountStmts.push(stmt(write(this.ref(node), t.assignmentExpression('=', this.bf(vf), mount))))
    this.binding(deps, update, vf, () => [stmt(write(this.elField(node), this.v)), stmt(t.assignmentExpression('=', this.bf(vf), this.v))])
  }

  // --- regions: an anchor comment in the template; content goes before it ---

  region(item: Item, parent: TNode, svg: boolean): void {
    this.checkTextOnly(item.path!, parent)
    const anchor = tnode('comment', '', parent)
    parent.children.push(anchor)
    const scope: Scope = { ...this.scope, svg }
    const a = this.ref(anchor)
    if (item.kind === 'cond') return this.cond(item, a, scope)
    if (item.kind === 'list') return this.list(item, a, scope)
    const el = item as Extract<Item, { kind: 'el' }>
    if (!el.noKey && this.vc.keyOf(el.path)) return this.keyed(el.path, a, scope)
    return this.comp(el.path, a, scope)
  }

  /** `t0 ? b0 : t1 ? b1 : b2`: one getter returns the index of the branch to show. */
  cond(item: Extract<Item, { kind: 'cond' }>, anchor: t.Expression, scope: Scope): void {
    const g = this.vc.hoist(
      '_g',
      item.tests,
      this.scope,
      [],
      'binding',
      (tests) => {
        let e: t.Expression = num(tests.length)
        for (let i = tests.length - 1; i >= 0; i--) e = t.conditionalExpression(tests[i], num(i), e)
        return [t.returnStatement(e)]
      },
      true,
    )
    const defs = item.branches.map((b) => (b ? this.vc.block(b, scope) : null))
    let deps = g.deps
    for (const d of defs) if (d) deps = union(deps, d.deps)
    const list = t.arrayExpression(defs.map((d) => (d ? d.fn : t.nullLiteral())))
    this.part(call(this.f.helper('cond'), [anchor, g.fn, list, this.c]), deps, true)
  }

  /**
   * `source.map((item, index) => <row key={...} />)`. The row's key becomes a
   * module-level function of the item; without a key, rows are reused by position.
   */
  list(item: Extract<Item, { kind: 'list' }>, anchor: t.Expression, scope: Scope): void {
    const fn = item.fn
    const depth = this.scope.depth + 1
    const loops = new Map(this.scope.loops)
    fn.get('params').forEach((p, i) => {
      loops.set(fn.scope.getBinding((p.node as t.Identifier).name)!, { depth, kind: i === 0 ? 'v' : 'i' })
    })
    const rowScope: Scope = { depth, loops, svg: scope.svg }
    const body = fn.get('body') as NodePath<t.JSXElement | t.JSXFragment>
    const keyAttr = body.isJSXElement() ? this.vc.keyAttr(body) : null
    const key = keyAttr ? this.vc.keyFn(exprValue(keyAttr), rowScope, fn) : t.nullLiteral()
    const row = this.vc.block(body.isJSXElement() ? this.vc.elementItems(body, true) : this.vc.children(body), rowScope)
    const g = this.vc.getter(item.source, this.scope, true)
    // Its own loop variables (and deeper ones) are flagged by the list itself, never from outside.
    const deps = outside(union(g.deps, row.deps), depth)
    const args = [anchor, g.fn, key, row.fn, t.booleanLiteral(item.optional), this.c]
    // `force`: what rows read besides their own item and index (flags, outer loop
    // variables) changed; then every row updates. Omitted when rows read nothing else.
    const others = outside(row.deps, depth)
    this.part(call(this.f.helper('list'), args), deps, true, isEmpty(others) ? [] : [this.changed(others)])
  }

  /** An element, component or <Fragment> with a key that can change: rebuilt when it does. */
  keyed(path: NodePath<t.JSXElement>, anchor: t.Expression, scope: Scope): void {
    const g = this.vc.getter(this.vc.keyOf(path)!, this.scope, true)
    const inner = this.vc.block(this.vc.elementItems(path, true), scope)
    const deps = union(g.deps, inner.deps)
    this.part(call(this.f.helper('keyed'), [anchor, g.fn, inner.fn, this.c]), deps, true)
  }

  comp(path: NodePath<t.JSXElement>, anchor: t.Expression, scope: Scope): void {
    const tag = this.vc.tagExpr(path.get('openingElement').get('name'))
    const entries: Entry[] = []
    const slots: t.Identifier[] = []
    let slotDeps = NO_DEPS
    const slot = (key: string, items: Item[]) => {
      const b = this.vc.block(items, scope)
      slots.push(b.fn)
      slotDeps = union(slotDeps, b.deps)
      entries.push({ kind: 'slot', key, index: slots.length - 1 })
    }

    for (const a of path.get('openingElement').get('attributes')) {
      if (a.isJSXSpreadAttribute()) {
        entries.push({ kind: 'spread', path: a.get('argument') })
        continue
      }
      const attr = a as NodePath<t.JSXAttribute>
      const name = attrName(attr)
      if (name === 'key') continue // a keyed region or a list key, handled by the caller
      const v = attr.get('value')
      if (!v.node) {
        entries.push({ kind: 'static', key: name, value: t.booleanLiteral(true) })
      } else if (v.isStringLiteral()) {
        entries.push({ kind: 'static', key: name, value: str(v.node.value) })
      } else {
        // A Node (element, fragment, condition, list) is a slot; anything else a value.
        const ex = v.isJSXElement() || v.isJSXFragment() ? (v as NodePath<t.Expression>) : exprValue(attr)
        const items = this.vc.nodeItems(ex)
        if (items) slot(name, items)
        else entries.push({ kind: 'dyn', key: name, path: ex })
      }
    }

    const kids = this.vc.children(path)
    if (kids.length === 1 && kids[0].kind === 'expr') entries.push({ kind: 'dyn', key: 'children', path: kids[0].path })
    else if (kids.length === 1 && kids[0].kind === 'text') entries.push({ kind: 'static', key: 'children', value: str(kids[0].value) })
    else if (kids.length) slot('children', kids)

    const list = this.vc.entries(entries, this.scope)
    const deps = union(list.deps, slotDeps)
    this.part(call(this.f.helper('comp'), [anchor, tag, list.fn, t.arrayExpression(slots), this.c]), deps, true)
  }
}

function staticValue(attr: NodePath<t.JSXAttribute>): StaticValue | null {
  const v = attr.node.value
  if (v == null) return { value: true }
  if (t.isStringLiteral(v)) return { value: v.value }
  if (!t.isJSXExpressionContainer(v)) return null
  const e = v.expression
  if (t.isStringLiteral(e) || t.isNumericLiteral(e) || t.isBooleanLiteral(e)) return { value: e.value }
  if (t.isNullLiteral(e)) return { value: null }
  if (t.isTemplateLiteral(e) && e.expressions.length === 0) return { value: e.quasis[0].value.cooked ?? '' }
  return null
}

/** The value of `name={expr}` (or `name="text"`) as an expression path. */
function exprValue(attr: NodePath<t.JSXAttribute>): NodePath<t.Expression> {
  const v = attr.get('value')
  if (!v.node) fail(attr, `\`${attrName(attr)}\` needs a value.`)
  if (v.isJSXExpressionContainer()) {
    const ex = v.get('expression')
    if (ex.isJSXEmptyExpression()) fail(attr, `\`${attrName(attr)}\` needs a value.`)
    return ex as NodePath<t.Expression>
  }
  return v as NodePath<t.Expression>
}
