import { transformAsync } from '@babel/core'
import type { Plugin } from 'vite'
import rezorBabel from './babel/index.ts'

export interface RezorOptions {
  /** Files to compile. Default: .jsx and .tsx files. */
  include?: RegExp
  /** Files to skip. Default: node_modules. */
  exclude?: RegExp
}

export default function rezor(options: RezorOptions = {}): Plugin {
  const include = options.include ?? /\.[jt]sx$/
  const exclude = options.exclude ?? /[\\/]node_modules[\\/]/
  let dev = true
  return {
    name: '@rezor/web',
    enforce: 'pre',
    config(_config, env) {
      // Dev checks for the dev server (and vitest), or an explicit `--mode development` build.
      dev = env.command === 'serve' || env.mode === 'development'
      return { define: { __REZOR_DEV__: JSON.stringify(dev) } }
    },
    async transform(code, id) {
      const file = id.split('?', 1)[0]
      // A regex with the g or y flag keeps its position between test() calls.
      include.lastIndex = exclude.lastIndex = 0
      if (!include.test(file) || exclude.test(file) || !code.includes('@rezor/web')) return null
      const result = await transformAsync(code, {
        filename: file,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        parserOpts: { plugins: file.endsWith('.tsx') ? ['jsx', 'typescript'] : ['jsx'] },
        plugins: [[rezorBabel, { dev }]],
      })
      // Babel types its source map with readonly arrays; Vite's type wants mutable ones.
      return result?.code != null ? { code: result.code, map: result.map as never } : null
    },
  }
}
