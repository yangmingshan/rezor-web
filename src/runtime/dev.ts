// Replaced at build time by the Vite plugin (`define`). When nothing defines it
// (plain Node, other bundlers) we stay in dev mode.
declare const __REZOR_DEV__: boolean | undefined

export const DEV: boolean = typeof __REZOR_DEV__ === 'boolean' ? __REZOR_DEV__ : true
