// Build the three benchmark apps (production, minified) into bench/dist/<framework>
// and record the gzip size of each JavaScript bundle in bench/dist/sizes.json.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build, type InlineConfig } from 'vite'
import { octane } from 'octane/compiler/vite'
import solid from '@solidjs/vite-plugin'
import rezor from '../src/vite.ts'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))
const src = (p: string) => here(`../src/${p}`)

export const FRAMEWORKS = ['rezor', 'solid', 'octane'] as const
export type Framework = (typeof FRAMEWORKS)[number]

const configs: Record<Framework, InlineConfig> = {
  rezor: {
    plugins: [rezor()],
    resolve: {
      alias: [
        { find: /^@rezor\/web$/, replacement: src('index.ts') },
        { find: /^@rezor\/web\/internal$/, replacement: src('internal.ts') },
      ],
    },
  },
  solid: { plugins: [solid()] },
  octane: { plugins: [octane({ strong: true })] },
}

export async function buildAll(): Promise<Record<Framework, number>> {
  const sizes = {} as Record<Framework, number>
  for (const fw of FRAMEWORKS) {
    const outDir = here(`./dist/${fw}`)
    await build({
      ...configs[fw],
      configFile: false,
      root: here(`./${fw}`),
      base: './',
      mode: 'production',
      logLevel: 'warn',
      build: { outDir, emptyOutDir: true, minify: true, modulePreload: false },
    })
    const js = readdirSync(`${outDir}/assets`).filter((f) => f.endsWith('.js'))
    sizes[fw] = js.reduce((sum, f) => sum + gzipSync(readFileSync(`${outDir}/assets/${f}`)).length, 0)
  }
  writeFileSync(here('./dist/sizes.json'), JSON.stringify(sizes, null, 2))
  return sizes
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sizes = await buildAll()
  for (const fw of FRAMEWORKS) console.log(`${fw.padEnd(6)} ${(sizes[fw] / 1024).toFixed(1)} KB gzip`)
}
