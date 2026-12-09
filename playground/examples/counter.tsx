// A component is two functions: `render` runs hooks and returns a snapshot,
// and the view turns the snapshot (`$`) into JSX. The view is compiled into a
// static template plus fine-grained updates: look at the output on the right.
import { component, mount, useState } from "@rezor/web";

const Counter = component(
  () => {
    const [count, setCount] = useState(0);
    return {
      count,
      inc: () => setCount(count + 1),
      dec: () => setCount((c) => c - 1),
    };
  },
  ($) => (
    <div class="counter">
      <button onClick={$.dec}>−</button>
      <output>{$.count}</output>
      <button onClick={$.inc}>+</button>
    </div>
  ),
);

mount(Counter, document.body);
