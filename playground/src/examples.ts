import children from '../examples/children.tsx?raw'
import compileError from '../examples/compile-error.tsx?raw'
import counter from '../examples/counter.tsx?raw'
import effects from '../examples/effects.tsx?raw'
import keyedList from '../examples/keyed-list.tsx?raw'
import pureFunctions from '../examples/pure-functions.tsx?raw'
import svgClock from '../examples/svg-clock.tsx?raw'
import todos from '../examples/todos.tsx?raw'

export interface Example {
  id: string
  title: string
  code: string
}

export const EXAMPLES: Example[] = [
  { id: 'counter', title: 'Counter', code: counter },
  { id: 'todos', title: 'Todos', code: todos },
  { id: 'children', title: 'Child components & slots', code: children },
  { id: 'keyed-list', title: 'Keyed list', code: keyedList },
  { id: 'effects', title: 'Effects & refs', code: effects },
  { id: 'pure-functions', title: 'pure() and dev checks', code: pureFunctions },
  { id: 'svg-clock', title: 'SVG clock', code: svgClock },
  { id: 'compile-error', title: 'Compile errors', code: compileError },
]
