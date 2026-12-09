// Run the js-framework-benchmark operations in headless Chrome at 4× CPU slowdown.
//   node bench/run.ts [iterations=15]
// Every measurement reloads the page. Time runs from click() until synchronous
// work and microtasks are done (a MessageChannel message) plus a forced
// style/layout; paint is not included.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { findPackageJSON } from 'node:module'
import { cpus } from 'node:os'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFileSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { buildAll, FRAMEWORKS, type Framework } from './build.ts'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))
const cpuSlowdown = 4
const iterations = Number(process.argv[2] ?? 15)
if (process.argv.length > 3 || !Number.isInteger(iterations) || iterations < 1) {
  console.error('usage: node bench/run.ts [iterations >= 1, integer] (CPU slowdown is fixed at 4×)')
  process.exit(1)
}

const row = (n: number, col: number) => `tbody>tr:nth-child(${n})>td:nth-child(${col})>a`

interface Op {
  name: string
  /** clicks before the warmups */
  setup?: string[]
  warmups: number
  /** clicks of warmup i */
  warmup: (i: number) => string[]
  /** clicks right before the measured one */
  before?: string[]
  measure: string
  /** sanity check after the measured click */
  check: (p: Page) => Promise<void>
}

const rows = (p: Page) => p.$$eval('tbody>tr', (trs) => trs.length)
const expectRows = (n: number) => async (p: Page) => {
  const got = await rows(p)
  if (got !== n) throw new Error(`expected ${n} rows, got ${got}`)
}

const OPS: Op[] = [
  { name: 'create rows (1k)', warmups: 5, warmup: () => ['#run', '#clear'], measure: '#run', check: expectRows(1000) },
  { name: 'replace all rows (1k)', warmups: 5, warmup: () => ['#run'], measure: '#run', check: expectRows(1000) },
  {
    name: 'partial update (every 10th of 1k)',
    setup: ['#run'],
    warmups: 3,
    warmup: () => ['#update'],
    measure: '#update',
    check: async (p) => {
      const label = await p.textContent(row(1, 2))
      if (!label?.endsWith(' !!! !!! !!! !!!')) throw new Error(`row 1 not updated 4 times: ${label}`)
    },
  },
  {
    name: 'select row',
    setup: ['#run'],
    warmups: 5,
    warmup: (i) => [row(i + 5, 2)],
    measure: row(2, 2),
    check: async (p) => {
      const danger = await p.$$eval('tbody>tr.danger', (trs) => trs.map((tr) => tr.querySelector('td')!.textContent))
      const id = await p.textContent('tbody>tr:nth-child(2)>td:nth-child(1)')
      if (danger.length !== 1 || danger[0] !== id) throw new Error(`selection wrong: ${danger}`)
    },
  },
  {
    name: 'swap rows',
    setup: ['#run'],
    warmups: 5,
    warmup: () => ['#swaprows'],
    measure: '#swaprows',
    check: async (p) => {
      // 6 swaps in total (5 warmups + the measured one): back to the original order
      const second = await p.textContent('tbody>tr:nth-child(2)>td:nth-child(1)')
      const first = await p.textContent('tbody>tr:nth-child(1)>td:nth-child(1)')
      if (Number(second) !== Number(first) + 1) throw new Error(`swap wrong: row 2 has id ${second}`)
    },
  },
  {
    name: 'remove row',
    setup: ['#run'],
    warmups: 5,
    warmup: () => [row(5, 3)],
    measure: row(4, 3),
    check: expectRows(994),
  },
  { name: 'create many rows (10k)', warmups: 5, warmup: () => ['#runlots', '#clear'], measure: '#runlots', check: expectRows(10000) },
  {
    name: 'append rows (1k to 1k)',
    warmups: 5,
    warmup: () => ['#run', '#add'],
    before: ['#run'],
    measure: '#add',
    check: expectRows(2000),
  },
  { name: 'clear rows (1k)', warmups: 5, warmup: () => ['#run', '#clear'], before: ['#run'], measure: '#clear', check: expectRows(0) },
]

const IN_PAGE = `
  window.__settle = () => new Promise((resolve) => {
    const ch = new MessageChannel()
    ch.port1.onmessage = () => resolve()
    ch.port2.postMessage(0)
  })
  // Setup and warmup clicks end in a clean state: layout done and a frame painted,
  // so that no deferred work leaks into the measured click.
  window.__click = async (sel) => {
    document.querySelector(sel).click()
    await window.__settle()
    document.documentElement.offsetHeight
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }
  window.__measure = async (sel) => {
    const el = document.querySelector(sel)
    const t0 = performance.now()
    el.click()
    await window.__settle()
    document.documentElement.offsetHeight
    return performance.now() - t0
  }
`

function serve(root: string): Promise<{ url: string; close: () => void }> {
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' }
  const server = createServer(async (req, res) => {
    const path = new URL(req.url!, 'http://x').pathname
    try {
      const body = await readFile(root + (path.endsWith('/') ? path + 'index.html' : path))
      res.writeHead(200, { 'content-type': types[extname(path) || '.html'] ?? 'application/octet-stream' })
      res.end(body)
    } catch {
      res.writeHead(404).end()
    }
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() })
    })
  })
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

async function main(): Promise<void> {
  const octanePackage = findPackageJSON('octane', import.meta.url)!
  const octaneVersion = JSON.parse(await readFile(octanePackage, 'utf8')).version
  console.log('building...')
  const sizes = await buildAll()
  const { url, close } = await serve(here('./dist'))
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const version = browser.version()
  const page = await browser.newPage()
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setCPUThrottlingRate', { rate: cpuSlowdown })
  console.log(`Chrome CPU throttling: ${cpuSlowdown}×`)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(IN_PAGE)

  const times = {} as Record<string, Record<Framework, number[]>>
  for (const op of OPS) {
    times[op.name] = { rezor: [], solid: [], octane: [] }
    for (let it = 0; it < iterations; it++) {
      for (const fw of FRAMEWORKS) {
        await page.goto(`${url}/${fw}/`)
        await page.waitForSelector('#run')
        const click = (sel: string) => page.evaluate((s) => (window as any).__click(s), sel)
        for (const sel of op.setup ?? []) await click(sel)
        for (let i = 0; i < op.warmups; i++) for (const sel of op.warmup(i)) await click(sel)
        for (const sel of op.before ?? []) await click(sel)
        const ms = await page.evaluate((s) => (window as any).__measure(s), op.measure)
        await op.check(page).catch((e) => {
          throw new Error(`${fw} / ${op.name}: ${e.message}`)
        })
        times[op.name][fw].push(ms)
      }
    }
    const m = FRAMEWORKS.map((fw) => `${fw} ${median(times[op.name][fw]).toFixed(2)}`).join('  ')
    console.log(`${op.name.padEnd(36)} ${m}`)
  }
  await browser.close()
  close()
  if (errors.length) throw new Error('page errors: ' + errors.join('; '))

  // Ratios to the fastest per operation, and their geometric mean.
  const lines: string[] = []
  const geo: Record<Framework, number> = { rezor: 0, solid: 0, octane: 0 }
  lines.push(`| operation | ${FRAMEWORKS.join(' | ')} |`, `| --- | ${FRAMEWORKS.map(() => '---').join(' | ')} |`)
  for (const op of OPS) {
    const med = FRAMEWORKS.map((fw) => median(times[op.name][fw]))
    const best = Math.min(...med)
    FRAMEWORKS.forEach((fw, i) => (geo[fw] += Math.log(med[i] / best)))
    lines.push(`| ${op.name} | ${med.map((m) => `${m.toFixed(2)} ms (${(m / best).toFixed(2)})`).join(' | ')} |`)
  }
  const gm = FRAMEWORKS.map((fw) => Math.exp(geo[fw] / OPS.length).toFixed(2))
  lines.push(`| **geometric mean (vs fastest)** | ${gm.map((g) => `**${g}**`).join(' | ')} |`)
  lines.push(`| **bundle (min + gzip)** | ${FRAMEWORKS.map((fw) => `${(sizes[fw] / 1024).toFixed(1)} KB`).join(' | ')} |`)

  const report = [
    '# Benchmark results',
    '',
    `js-framework-benchmark operations (keyed), headless Chrome ${version}, ${cpus()[0].model}, ${cpuSlowdown}× CPU throttling.`,
    `Median of ${iterations} runs per operation; each run reloads the page and does the warmups first.`,
    'Time: from click() until synchronous work and microtasks are done, plus a forced style/layout (no paint).',
    'Ratios in parentheses are relative to the fastest framework for that operation.',
    '',
    ...lines,
    '',
    `Versions: @rezor/web (this repo), Solid 2.0 (the official \`solid-next\` implementation), Octane ${octaneVersion} (TSRX, Strong mode enabled, [upstream keyed implementation](https://github.com/krausest/js-framework-benchmark/tree/master/frameworks/keyed/octane)). Reproduce with \`pnpm bench ${iterations}\`.`,
    '',
  ].join('\n')
  writeFileSync(here(`results-cpu-${cpuSlowdown}x.md`), report)
  console.log('\n' + lines.join('\n'))
}

await main()
