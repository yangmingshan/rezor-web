import { component, useState } from "@rezor/web";

export const Counter = component(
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
      <button onClick={$.dec}>-</button>
      <output>{$.count}</output>
      <button onClick={$.inc}>+</button>
    </div>
  ),
);
