import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import rezor from './src/vite.ts'

const src = (p: string) => fileURLToPath(new URL(`./src/${p}`, import.meta.url))

export default defineConfig({
  plugins: [rezor()],
  resolve: {
    alias: [
      { find: /^@rezor\/web$/, replacement: src('index.ts') },
      { find: /^@rezor\/web\/internal$/, replacement: src('internal.ts') },
      { find: /^@rezor\/web\/jsx-runtime$/, replacement: src('jsx-runtime.ts') },
      { find: /^@rezor\/web\/jsx-dev-runtime$/, replacement: src('jsx-dev-runtime.ts') },
    ],
  },
  test: {
    environment: 'happy-dom',
    include: ['test/**/*.test.{ts,tsx}'],
  },
})
