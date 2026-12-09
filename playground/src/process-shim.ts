// Babel reads `process.env` and `process.cwd()` while it loads options. Imported before
// @babel/core so the shim is in place when Babel's modules evaluate.
const g = globalThis as { process?: unknown }
g.process ??= { env: {}, cwd: () => '/', platform: 'browser' }

export {}
