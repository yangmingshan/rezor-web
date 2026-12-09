import { describe, expect, it } from 'vitest'
import rezor from '../src/vite.ts'

type ConfigHook = (config: object, env: { command: 'serve' | 'build'; mode: string }) => { define: Record<string, string> }

function define(command: 'serve' | 'build', mode: string): string {
  const hook = rezor().config as unknown as ConfigHook
  return hook({}, { command, mode }).define.__REZOR_DEV__
}

type TransformHook = (code: string, id: string) => Promise<{ code: string } | null>

describe('vite plugin', () => {
  it('compiles every matching file, even with a global regex', async () => {
    const plugin = rezor({ include: /\.tsx$/g })
    const transform = plugin.transform as unknown as TransformHook
    const code = `import { component } from '@rezor/web'\nexport const C = component(() => ({}), () => <p />)`
    for (const file of ['a.tsx', 'b.tsx', 'c.tsx']) {
      const out = await transform(code, `/src/${file}`)
      expect(out?.code).toContain('_defineComponent')
    }
  })

  it('enables dev checks only for the dev server or an explicit development build', () => {
    expect(define('serve', 'development')).toBe('true')
    expect(define('serve', 'test')).toBe('true')
    expect(define('build', 'production')).toBe('false')
    expect(define('build', 'staging')).toBe('false')
    expect(define('build', 'development')).toBe('true')
  })
})
