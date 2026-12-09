// `node:assert` for Babel's TypeScript plugin, which asserts while it compiles enums.
export default function assert(value: unknown, message?: string): asserts value {
  if (!value) throw new Error(message ?? 'Assertion failed')
}
