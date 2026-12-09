// A small `util.inspect` for the console pane: values are formatted inside the
// preview and sent to the playground as text.

export function formatArgs(args: unknown[]): string {
  return args.map((a) => (typeof a === 'string' ? a : inspect(a, 0, new Set()))).join(' ')
}

export function formatError(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`
  return typeof err === 'string' ? err : inspect(err, 0, new Set())
}

function inspect(v: unknown, depth: number, seen: Set<object>): string {
  switch (typeof v) {
    case 'string':
      return depth === 0 ? v : JSON.stringify(v)
    case 'bigint':
      return `${v}n`
    case 'symbol':
      return v.toString()
    case 'function':
      return `ƒ ${v.name || '(anonymous)'}()`
    case 'object':
      break
    default:
      return String(v)
  }
  if (v === null) return 'null'
  if (v instanceof Error) return formatError(v)
  if (typeof Node !== 'undefined' && v instanceof Node) return formatNode(v)
  if (seen.has(v)) return '[Circular]'
  if (depth > 2) return Array.isArray(v) ? '[…]' : '{…}'
  seen.add(v)
  try {
    if (Array.isArray(v)) {
      const items = v.slice(0, 50).map((x) => inspect(x, depth + 1, seen))
      if (v.length > 50) items.push(`… ${v.length - 50} more`)
      return `[${items.join(', ')}]`
    }
    if (v instanceof Map) {
      return `Map(${v.size}) {${[...v].map(([k, x]) => `${inspect(k, depth + 1, seen)} => ${inspect(x, depth + 1, seen)}`).join(', ')}}`
    }
    if (v instanceof Set) return `Set(${v.size}) {${[...v].map((x) => inspect(x, depth + 1, seen)).join(', ')}}`
    if (v instanceof Date) return v.toISOString()
    const proto = Object.getPrototypeOf(v)
    const name = proto && proto !== Object.prototype && proto.constructor?.name ? `${proto.constructor.name} ` : ''
    const entries = Object.entries(v).map(([k, x]) => `${/^[$\w]+$/.test(k) ? k : JSON.stringify(k)}: ${inspect(x, depth + 1, seen)}`)
    return entries.length ? `${name}{ ${entries.join(', ')} }` : `${name}{}`
  } finally {
    seen.delete(v)
  }
}

function formatNode(node: Node): string {
  if (node instanceof Element) {
    const attrs = [...node.attributes].map((a) => (a.value ? ` ${a.name}="${a.value}"` : ` ${a.name}`)).join('')
    return `<${node.localName}${attrs}>`
  }
  if (node instanceof Text) return `#text ${JSON.stringify(node.data)}`
  return node.nodeName
}
