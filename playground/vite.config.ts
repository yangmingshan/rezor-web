// The playground: edit a component, see what the compiler emits and run it.
// `pnpm playground` serves it, `pnpm playground:build` writes a static site to playground/dist.
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  root: here('.'),
  base: './',
  resolve: {
    alias: [
      { find: /^@rezor\/web$/, replacement: here('../src/index.ts') },
      { find: /^@rezor\/web\/internal$/, replacement: here('../src/internal.ts') },
      // Babel runs in the browser here; these are all it needs from Node.
      { find: /^(node:)?path$/, replacement: 'pathe' },
      { find: /^(node:)?assert$/, replacement: here('src/assert-shim.ts') },
    ],
  },
  // The playground always runs with the runtime's dev checks on (src/runtime/dev.ts).
  define: { __REZOR_DEV__: 'true' },
  build: {
    outDir: here('dist'),
    emptyOutDir: true,
    rollupOptions: { input: { index: here('index.html'), preview: here('preview.html') } },
  },
})
