// Messages between the playground and its preview iframe.

export type Level = 'log' | 'info' | 'warn' | 'error' | 'debug'

export type FromPreview =
  | { type: 'ready' }
  | { type: 'done' }
  | { type: 'console'; level: Level; text: string }

export type ToPreview = { type: 'run'; code: string }
