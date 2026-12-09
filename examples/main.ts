import { mount } from '@rezor/web'
import { Counter } from './Counter.tsx'
import { Todos } from './Todos.tsx'

mount(Counter, document.getElementById('counter')!)
mount(Todos, document.getElementById('todos')!, { title: 'Todos' })
