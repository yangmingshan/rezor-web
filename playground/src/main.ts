/// <reference types="vite/client" />
import { indentWithTab } from '@codemirror/commands'
import { javascript } from '@codemirror/lang-javascript'
import { lintGutter, setDiagnostics, type Diagnostic } from '@codemirror/lint'
import { EditorState } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { keymap } from '@codemirror/view'
import { basicSetup, EditorView } from 'codemirror'
import { compile, type CompileResult } from './compiler.ts'
import { EXAMPLES } from './examples.ts'
import type { FromPreview, Level, ToPreview } from './protocol.ts'
import { decodeCode, encodeCode } from './share.ts'
import './style.css'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

const store = {
  get: (key: string) => localStorage.getItem(`rezor-playground:${key}`),
  set: (key: string, value: string) => localStorage.setItem(`rezor-playground:${key}`, value),
}

// ---------------------------------------------------------------------------
// Initial code: a shared link (#code/...), an example (#example/id) or the first example.

async function codeFromHash(): Promise<{ code: string; example: string } | null> {
  const hash = location.hash.slice(1)
  if (hash.startsWith('code/')) {
    try {
      return { code: await decodeCode(hash.slice(5)), example: '' }
    } catch {
      return null
    }
  }
  if (hash.startsWith('example/')) {
    const ex = EXAMPLES.find((e) => e.id === hash.slice(8))
    if (ex) return { code: ex.code, example: ex.id }
  }
  return null
}

const initial = (await codeFromHash()) ?? { code: EXAMPLES[0].code, example: EXAMPLES[0].id }

// ---------------------------------------------------------------------------
// Header controls

const exampleSelect = el<HTMLSelectElement>('example')
const customOption = new Option('Custom code', '')
customOption.hidden = true
exampleSelect.append(customOption, ...EXAMPLES.map((ex) => new Option(ex.title, ex.id)))
exampleSelect.value = initial.example
customOption.hidden = initial.example !== ''

const devInput = el<HTMLInputElement>('dev')
devInput.checked = store.get('dev') !== 'false'

// ---------------------------------------------------------------------------
// Editors

const editor = new EditorView({
  parent: el('editor'),
  state: EditorState.create({
    doc: initial.code,
    extensions: [
      basicSetup,
      lintGutter(),
      keymap.of([indentWithTab]),
      javascript({ jsx: true, typescript: true }),
      oneDark,
      EditorView.updateListener.of((u) => {
        if (u.docChanged) onEdit()
      }),
    ],
  }),
})

const output = new EditorView({
  parent: el('output'),
  state: EditorState.create({
    doc: '',
    extensions: [basicSetup, EditorState.readOnly.of(true), EditorView.lineWrapping, javascript(), oneDark],
  }),
})

function setOutput(code: string) {
  if (output.state.doc.toString() === code) return
  output.dispatch({ changes: { from: 0, to: output.state.doc.length, insert: code } })
}

// ---------------------------------------------------------------------------
// Compile on edit

const statusEl = el('status')
const errorEl = el('compile-error')
const errorBar = el('error-bar')
const errorBarText = el('error-bar-text')
const previewHost = el('preview')

let compileTimer = 0
let hashTimer = 0
let lastRunnable: string | null = null

function onEdit() {
  clearTimeout(compileTimer)
  compileTimer = window.setTimeout(update, 200)
  clearTimeout(hashTimer)
  hashTimer = window.setTimeout(saveHash, 600)
  const ex = EXAMPLES.find((e) => e.id === exampleSelect.value)
  if (ex && ex.code !== editor.state.doc.toString()) {
    customOption.hidden = false
    exampleSelect.value = ''
  }
}

/** `fresh`: new code replaced the editor's (an example, a link), so an older preview is unrelated. */
function update(fresh = false) {
  clearTimeout(compileTimer)
  const source = editor.state.doc.toString()
  const result = compile(source, { dev: devInput.checked })
  if (fresh && !result.ok) clearPreview()
  showResult(result)
  if (result.ok && result.runnable !== lastRunnable) run(result.runnable)
}

function showResult(result: CompileResult) {
  const diagnostics: Diagnostic[] = []
  if (result.ok) {
    setOutput(result.code)
    errorEl.hidden = true
    const kb = new Blob([result.code]).size / 1024
    statusEl.className = 'status ok'
    statusEl.textContent = `${result.ms.toFixed(1)} ms · ${kb.toFixed(1)} kB`
  } else {
    errorEl.hidden = false
    errorEl.textContent = result.message
    statusEl.className = 'status err'
    statusEl.textContent = 'compile error'
    if (result.line != null) {
      const doc = editor.state.doc
      const line = doc.line(Math.min(Math.max(result.line, 1), doc.lines))
      const from = Math.min(line.from + (result.column ?? 0), line.to)
      const word = editor.state.wordAt(from)
      diagnostics.push({
        from,
        to: result.length ? Math.min(from + result.length, line.to) : word && word.from === from ? word.to : Math.min(from + 1, line.to),
        severity: 'error',
        message: result.message.split('\n')[0],
      })
    }
  }
  editor.dispatch(setDiagnostics(editor.state, diagnostics))
  // The preview tab says so too, without switching away: an error while you type is usually brief.
  errorBar.hidden = result.ok
  if (!result.ok) {
    const first = result.message.split('\n')[0]
    errorBarText.textContent = lastRunnable !== null ? `${first} (showing the last build that compiled)` : first
    errorBarText.title = result.message
  }
  previewHost.classList.toggle('stale-build', !result.ok && lastRunnable !== null)
}

// ---------------------------------------------------------------------------
// Preview / Compiled tabs

type View = 'preview' | 'compiled'

const resultPane = el('result')
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]

function setView(view: View, focus = false) {
  resultPane.dataset.view = view
  for (const tab of tabs) {
    const selected = tab.dataset.view === view
    tab.setAttribute('aria-selected', String(selected))
    tab.tabIndex = selected ? 0 : -1
    el(tab.getAttribute('aria-controls')!).classList.toggle('active', selected)
    if (selected && focus) tab.focus()
  }
  store.set('view', view)
}

setView(store.get('view') === 'compiled' ? 'compiled' : 'preview')
for (const tab of tabs) {
  tab.addEventListener('click', () => setView(tab.dataset.view as View))
  tab.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = tabs[(tabs.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
    setView(next.dataset.view as View, true)
  })
}
el('error-bar-view').addEventListener('click', () => setView('compiled'))

exampleSelect.addEventListener('change', () => {
  const ex = EXAMPLES.find((e) => e.id === exampleSelect.value)
  if (!ex) return
  customOption.hidden = true
  editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: ex.code } })
  clearTimeout(hashTimer)
  history.replaceState(null, '', `#example/${ex.id}`)
  update(true)
})

devInput.addEventListener('change', () => {
  store.set('dev', String(devInput.checked))
  update()
})

// ---------------------------------------------------------------------------
// Share link

async function saveHash() {
  clearTimeout(hashTimer)
  const code = editor.state.doc.toString()
  const ex = EXAMPLES.find((e) => e.id === exampleSelect.value)
  const hash = ex && ex.code === code ? `#example/${ex.id}` : `#code/${await encodeCode(code)}`
  if (location.hash !== hash) history.replaceState(null, '', hash)
}

const shareButton = el<HTMLButtonElement>('share')
let shareTimer = 0
shareButton.addEventListener('click', async () => {
  await saveHash()
  try {
    await navigator.clipboard.writeText(location.href)
    shareButton.textContent = 'Copied ✓'
  } catch {
    shareButton.textContent = 'Link in address bar'
  }
  shareButton.classList.add('done')
  clearTimeout(shareTimer)
  shareTimer = window.setTimeout(() => {
    shareButton.textContent = 'Copy link'
    shareButton.classList.remove('done')
  }, 1600)
})

addEventListener('hashchange', async () => {
  const next = await codeFromHash()
  if (!next || next.code === editor.state.doc.toString()) return
  exampleSelect.value = next.example
  customOption.hidden = next.example !== ''
  editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: next.code } })
  update(true)
})

// ---------------------------------------------------------------------------
// Preview: every run gets a fresh iframe. It stays hidden until the module has run,
// then replaces the previous one, so the preview doesn't flash while you type.

let latestFrame: HTMLIFrameElement | null = null
let latestCode = ''

function run(code: string) {
  lastRunnable = code
  latestCode = code
  for (const f of previewHost.querySelectorAll('iframe.pending')) f.remove()
  clearConsole()
  const frame = document.createElement('iframe')
  frame.title = 'Preview'
  frame.className = 'pending'
  frame.src = './preview.html'
  previewHost.append(frame)
  latestFrame = frame
  // Show it anyway if the module never finishes (say, a top-level await that hangs).
  setTimeout(() => reveal(frame), 2000)
}

function clearPreview() {
  for (const f of previewHost.querySelectorAll('iframe')) f.remove()
  latestFrame = null
  lastRunnable = null
  clearConsole()
}

function reveal(frame: HTMLIFrameElement) {
  if (frame !== latestFrame || !frame.classList.contains('pending')) return
  for (const f of previewHost.querySelectorAll('iframe')) if (f !== frame) f.remove()
  frame.classList.remove('pending')
}

addEventListener('message', (e: MessageEvent<FromPreview>) => {
  const frame = latestFrame
  if (!frame || e.source !== frame.contentWindow) return
  const msg = e.data
  if (msg.type === 'ready') frame.contentWindow!.postMessage({ type: 'run', code: latestCode } satisfies ToPreview, '*')
  else if (msg.type === 'done') reveal(frame)
  else if (msg.type === 'console') log(msg.level, msg.text)
})

function rerun() {
  const before = lastRunnable
  update() // runs by itself if the code changed since the last run
  if (lastRunnable !== null && lastRunnable === before) run(lastRunnable)
}

el('rerun').addEventListener('click', rerun)
addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 's') {
    e.preventDefault()
    rerun()
  }
})

// ---------------------------------------------------------------------------
// Console

const consolePane = el('console-pane')
const consoleBody = el('console')
const consoleCount = el('console-count')
const consoleToggle = el('console-toggle')

interface Entry {
  level: Level
  text: string
  repeat: number
  node: HTMLElement
}

let entries: Entry[] = []
const MAX_ENTRIES = 500

function setConsoleOpen(open: boolean) {
  consolePane.classList.toggle('open', open)
  consoleToggle.setAttribute('aria-expanded', String(open))
  store.set('console', open ? 'open' : 'closed')
}
setConsoleOpen(store.get('console') !== 'closed')
consoleToggle.addEventListener('click', () => setConsoleOpen(!consolePane.classList.contains('open')))
el('console-clear').addEventListener('click', () => clearConsole())

function clearConsole() {
  entries = []
  consoleBody.replaceChildren()
  renderConsoleState()
}

function log(level: Level, text: string) {
  const atBottom = consoleBody.scrollHeight - consoleBody.scrollTop - consoleBody.clientHeight < 8
  const last = entries.at(-1)
  if (last && last.level === level && last.text === text) {
    last.repeat++
    let badge = last.node.querySelector('.repeat')
    if (!badge) {
      badge = document.createElement('span')
      badge.className = 'repeat'
      last.node.prepend(badge)
    }
    badge.textContent = String(last.repeat)
  } else {
    const node = document.createElement('div')
    node.className = `entry ${level}`
    const body = document.createElement('span')
    body.className = 'text'
    body.textContent = text
    node.append(body)
    entries.push({ level, text, repeat: 1, node })
    if (entries.length > MAX_ENTRIES) entries.shift()!.node.remove()
    consoleBody.querySelector('.console-empty')?.remove()
    consoleBody.append(node)
  }
  renderConsoleState()
  if (atBottom) consoleBody.scrollTop = consoleBody.scrollHeight
}

function renderConsoleState() {
  const total = entries.reduce((n, e) => n + e.repeat, 0)
  consoleCount.hidden = total === 0
  consoleCount.textContent = String(total)
  consoleCount.classList.toggle('has-errors', entries.some((e) => e.level === 'error'))
  if (total === 0 && !consoleBody.firstChild) {
    const empty = document.createElement('div')
    empty.className = 'console-empty'
    empty.textContent = 'console.log output and runtime errors show up here.'
    consoleBody.append(empty)
  }
}

// ---------------------------------------------------------------------------
// Resizable split between the editor and the result

const layout = el('layout')
const gutter = el('gutter-x')
const savedLeft = store.get('left')
if (savedLeft) layout.style.setProperty('--left', savedLeft)

gutter.addEventListener('dblclick', () => {
  layout.style.removeProperty('--left')
  localStorage.removeItem('rezor-playground:left')
})
gutter.addEventListener('pointerdown', (e) => {
  e.preventDefault()
  gutter.setPointerCapture(e.pointerId)
  document.body.classList.add('dragging')
  gutter.classList.add('active')
  const move = (ev: PointerEvent) => {
    const r = layout.getBoundingClientRect()
    const ratio = Math.min(Math.max((ev.clientX - r.left) / r.width, 0.15), 0.85)
    layout.style.setProperty('--left', `${(ratio * 100).toFixed(2)}%`)
  }
  const end = () => {
    gutter.removeEventListener('pointermove', move)
    document.body.classList.remove('dragging')
    gutter.classList.remove('active')
    const value = layout.style.getPropertyValue('--left')
    if (value) store.set('left', value)
  }
  gutter.addEventListener('pointermove', move)
  gutter.addEventListener('pointerup', end, { once: true })
  gutter.addEventListener('pointercancel', end, { once: true })
})

// ---------------------------------------------------------------------------

renderConsoleState()
update()
