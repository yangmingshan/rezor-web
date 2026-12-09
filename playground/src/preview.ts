// Runs inside the preview iframe. Each run gets a fresh iframe, so the runtime starts
// clean every time. The compiled module reads the runtime through __rezorImport
// (see rewriteImports in compiler.ts).
import * as web from '@rezor/web'
import * as internal from '@rezor/web/internal'
import { formatArgs, formatError } from './format.ts'
import type { FromPreview, ToPreview } from './protocol.ts'

const modules: Record<string, Record<string, unknown>> = {
  '@rezor/web': web,
  '@rezor/web/internal': internal,
}

Object.assign(window, {
  __rezorImport(source: string, names: string[]) {
    const mod = modules[source]
    for (const name of names) {
      if (!(name in mod)) throw new SyntaxError(`The requested module '${source}' does not provide an export named '${name}'`)
    }
    return mod
  },
})

function post(msg: FromPreview) {
  parent.postMessage(msg, '*')
}

for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
  const original = console[level].bind(console)
  console[level] = (...args: unknown[]) => {
    original(...args)
    post({ type: 'console', level, text: formatArgs(args) })
  }
}

addEventListener('error', (e) => {
  post({ type: 'console', level: 'error', text: `Uncaught ${formatError(e.error ?? e.message)}` })
})
addEventListener('unhandledrejection', (e) => {
  post({ type: 'console', level: 'error', text: `Uncaught (in promise) ${formatError(e.reason)}` })
})

addEventListener('message', async (e: MessageEvent<ToPreview>) => {
  if (e.source !== parent || e.data?.type !== 'run') return
  const url = URL.createObjectURL(
    new Blob([`${e.data.code}\n//# sourceURL=rezor-playground/App.js`], { type: 'text/javascript' }),
  )
  try {
    await import(/* @vite-ignore */ url)
  } catch (err) {
    post({ type: 'console', level: 'error', text: `Uncaught ${formatError(err)}` })
  } finally {
    URL.revokeObjectURL(url)
    post({ type: 'done' })
  }
})

post({ type: 'ready' })
