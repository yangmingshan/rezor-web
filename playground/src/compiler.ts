import './process-shim.ts'
import { transformSync, types as t, type NodePath, type PluginObject } from '@babel/core'
import typescript from '@babel/plugin-transform-typescript'
import rezor from '../../src/babel/index.ts'

export const FILENAME = 'App.tsx'

/** Modules the preview provides. Everything else must be an absolute URL. */
export const RUNTIME_MODULES = ['@rezor/web', '@rezor/web/internal']

/** Name of the global the preview defines to hand out runtime modules. */
export const IMPORT_GLOBAL = '__rezorImport'

export interface CompileOk {
  ok: true
  /** What the @rezor/web compiler emits, the same as `pnpm compile`. */
  code: string
  /** The same module with types stripped and runtime imports rewritten, ready to run. */
  runnable: string
  ms: number
}

export interface CompileFailure {
  ok: false
  message: string
  /** 1-based line and 0-based column of the error, when Babel knows it. */
  line?: number
  column?: number
  /** Length of the offending text, when known. */
  length?: number
  ms: number
}

export type CompileResult = CompileOk | CompileFailure

export function compile(source: string, options: { dev: boolean }): CompileResult {
  const start = performance.now()
  try {
    const out = transformSync(source, {
      filename: FILENAME,
      cwd: '/',
      babelrc: false,
      configFile: false,
      highlightCode: false,
      parserOpts: { plugins: ['jsx', 'typescript'] },
      plugins: [[rezor, { dev: options.dev }]],
    })
    const code = out?.code ?? ''
    const run = transformSync(code, {
      filename: FILENAME,
      cwd: '/',
      babelrc: false,
      configFile: false,
      highlightCode: false,
      plugins: [[typescript, { isTSX: true, allExtensions: true }], rewriteImports],
    })
    return { ok: true, code, runnable: run?.code ?? '', ms: performance.now() - start }
  } catch (err) {
    return { ok: false, ...describeError(err, source), ms: performance.now() - start }
  }
}

/**
 * An unsupported import, found while preparing the compiled code to run. Its location
 * in the compiled code means nothing in the editor, so it is looked up in the source.
 */
class ImportError extends Error {
  readonly importSource: string
  constructor(message: string, importSource: string) {
    super(message)
    this.importSource = importSource
  }
}

function describeError(err: unknown, source: string): Omit<CompileFailure, 'ok' | 'ms'> {
  const e = err as Error & { loc?: { line: number; column: number } }
  // Babel prefixes the file name; the playground only has one file.
  const message = String(e?.message ?? err).replace(/^\/?App\.tsx: /, '')
  if (err instanceof ImportError) {
    const at = source.search(new RegExp(`(['"])${err.importSource.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1`))
    if (at < 0) return { message }
    const before = source.slice(0, at).split('\n')
    const line = before.length
    const column = before[line - 1].length
    return { message: `${message}\n${codeFrame(source, line, column)}`, line, column, length: err.importSource.length + 2 }
  }
  if (e?.loc) return { message, line: e.loc.line, column: e.loc.column }
  // Errors from plugins (buildCodeFrameError) carry the location only in the code frame.
  const marker = /^> +(\d+) \|/m.exec(message)
  if (!marker) return { message }
  const line = Number(marker[1])
  const caret = /^ +\| ( *)\^/m.exec(message.slice(marker.index))
  return { message, line, column: caret ? caret[1].length : 0 }
}

/** A code frame in the style of Babel's, for errors located by hand. */
function codeFrame(source: string, line: number, column: number): string {
  const lines = source.split('\n')
  const first = Math.max(1, line - 2)
  const last = Math.min(lines.length, line + 2)
  const width = String(last).length
  const out: string[] = []
  for (let n = first; n <= last; n++) {
    out.push(`${n === line ? '>' : ' '} ${String(n).padStart(width)} | ${lines[n - 1]}`)
    if (n === line) out.push(`  ${' '.repeat(width)} | ${' '.repeat(column)}^`)
  }
  return out.join('\n')
}

/**
 * Turn `import { a, b as c } from "@rezor/web"` into
 * `const { a, b: c } = __rezorImport("@rezor/web", ["a", "b"])`, so the module can run
 * from a blob URL and still share the preview's single copy of the runtime.
 * Imports are hoisted, so the declarations go to the top of the module.
 */
const rewriteImports = (): PluginObject => ({
  name: 'playground-imports',
  visitor: {
    Program: {
      exit(program) {
        const decls: t.Statement[] = []
        for (const stmt of program.get('body')) {
          if (stmt.isImportDeclaration()) {
            const decl = rewriteImport(stmt)
            if (decl) {
              decls.push(decl)
              stmt.remove()
            }
          } else if ((stmt.isExportNamedDeclaration() || stmt.isExportAllDeclaration()) && stmt.node.source) {
            checkSource(stmt as NodePath<t.ExportNamedDeclaration | t.ExportAllDeclaration>)
            const source = stmt.node.source.value
            if (RUNTIME_MODULES.includes(source)) {
              throw new ImportError(`Re-exporting from "${source}" is not supported in the playground.`, source)
            }
          }
        }
        program.unshiftContainer('body', decls)
      },
    },
  },
})

function checkSource(path: NodePath<t.ImportDeclaration | t.ExportNamedDeclaration | t.ExportAllDeclaration>) {
  const source = path.node.source!.value
  if (RUNTIME_MODULES.includes(source) || /^(https?:)?\/\//.test(source)) return
  throw new ImportError(
    `The playground can import ${RUNTIME_MODULES.map((m) => `"${m}"`).join(' and ')} or a full URL (e.g. https://esm.sh/...), not "${source}".`,
    source,
  )
}

function rewriteImport(path: NodePath<t.ImportDeclaration>): t.Statement | null {
  checkSource(path)
  const source = path.node.source.value
  if (!RUNTIME_MODULES.includes(source) || path.node.importKind === 'type') return null
  const names: string[] = []
  const props: t.ObjectProperty[] = []
  let namespace: string | null = null
  for (const spec of path.node.specifiers) {
    if (t.isImportNamespaceSpecifier(spec)) namespace = spec.local.name
    else if (t.isImportDefaultSpecifier(spec)) {
      throw new ImportError(`"${source}" has no default export. Write \`import { component } from "${source}"\`.`, source)
    } else {
      const imported = t.isIdentifier(spec.imported) ? spec.imported.name : spec.imported.value
      const local = spec.local.name
      names.push(imported)
      const key = t.isValidIdentifier(imported) ? t.identifier(imported) : t.stringLiteral(imported)
      props.push(t.objectProperty(key, t.identifier(local), false, imported === local))
    }
  }
  const get = t.callExpression(t.identifier(IMPORT_GLOBAL), [
    t.stringLiteral(source),
    t.arrayExpression(names.map((n) => t.stringLiteral(n))),
  ])
  const declarators: t.VariableDeclarator[] = []
  if (props.length) declarators.push(t.variableDeclarator(t.objectPattern(props), get))
  if (namespace) declarators.push(t.variableDeclarator(t.identifier(namespace), props.length ? t.cloneNode(get) : get))
  // `import "@rezor/web"` for its side effects: nothing to bind.
  return declarators.length ? t.variableDeclaration('const', declarators) : t.expressionStatement(get)
}
