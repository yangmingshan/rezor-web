// Print the compiled output of a file: `pnpm compile path/to/file.tsx`
import { readFileSync } from 'node:fs'
import { transformSync } from '@babel/core'
import rezorBabel from '../src/babel/index.ts'

const file = process.argv[2]
if (!file) {
  console.error('usage: pnpm compile <file.tsx>')
  process.exit(1)
}

try {
  const result = transformSync(readFileSync(file, 'utf8'), {
    filename: file,
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: file.endsWith('.tsx') ? ['jsx', 'typescript'] : ['jsx'] },
    plugins: [rezorBabel],
  })
  console.log(result?.code)
} catch (err) {
  console.error((err as Error).message)
  process.exit(1)
}
