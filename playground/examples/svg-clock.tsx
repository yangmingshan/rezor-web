// SVG works like HTML: elements inside <svg> are created in the SVG namespace.
// The view may read module-level bindings, like TICKS below.
import { component, mount, useEffect, useState } from "@rezor/web";

const TICKS = Array.from({ length: 60 }, (_, i) => i);

const Clock = component(
  () => {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
      const id = setInterval(() => setNow(new Date()), 1000);
      return () => clearInterval(id);
    }, []);
    const s = now.getSeconds();
    const m = now.getMinutes() + s / 60;
    const h = (now.getHours() % 12) + m / 60;
    return { hour: h * 30, minute: m * 6, second: s * 6, label: now.toLocaleTimeString() };
  },
  ($) => (
    <figure class="clock">
      <svg viewBox="-50 -50 100 100" width="240" height="240">
        <circle r="48" fill="none" stroke="currentColor" stroke-width="1.5" />
        {TICKS.map((i) => (
          <line
            key={i}
            y1={i % 5 === 0 ? -41 : -44}
            y2="-46"
            stroke="currentColor"
            stroke-width={i % 5 === 0 ? 1.6 : 0.6}
            transform={`rotate(${i * 6})`}
          />
        ))}
        <line y2="-24" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" transform={`rotate(${$.hour})`} />
        <line y2="-36" stroke="currentColor" stroke-width="2" stroke-linecap="round" transform={`rotate(${$.minute})`} />
        <line y1="8" y2="-40" stroke="tomato" stroke-width="0.8" transform={`rotate(${$.second})`} />
        <circle r="2" fill="tomato" />
      </svg>
      <figcaption>{$.label}</figcaption>
    </figure>
  ),
);

mount(Clock, document.body);
