// useEffect runs after paint, its cleanup before the next run or on unmount.
// Refs are set when the DOM is in the document. Watch the console.
import { component, mount, useEffect, useRef, useState } from "@rezor/web";

const Stopwatch = component(
  () => {
    const [elapsed, setElapsed] = useState(0);
    const [running, setRunning] = useState(false);
    const [laps, setLaps] = useState<number[]>([]);
    const startedAt = useRef(0);
    const button = useRef<HTMLButtonElement>(null);

    useEffect(() => {
      button.current?.focus();
    }, []);

    useEffect(() => {
      if (!running) return;
      console.log("effect: start the interval");
      const id = setInterval(() => setElapsed(performance.now() - startedAt.current), 31);
      return () => {
        console.log("cleanup: clear the interval");
        clearInterval(id);
      };
    }, [running]);

    return {
      time: (elapsed / 1000).toFixed(2),
      running,
      laps: laps.map((ms, i) => ({ n: i + 1, time: (ms / 1000).toFixed(2) })),
      button,
      toggle: () => {
        if (!running) startedAt.current = performance.now() - elapsed;
        setRunning(!running);
      },
      lap: () => setLaps([elapsed, ...laps]),
      reset: () => {
        setRunning(false);
        setElapsed(0);
        setLaps([]);
      },
    };
  },
  ($) => (
    <div class="stopwatch">
      <output class="time">{$.time}s</output>
      <div class="row">
        <button ref={$.button} onClick={$.toggle}>
          {$.running ? "stop" : "start"}
        </button>
        <button onClick={$.lap} disabled={!$.running}>lap</button>
        <button onClick={$.reset}>reset</button>
      </div>
      <ol>
        {$.laps.map((lap) => (
          <li key={lap.n}>
            lap {lap.n}: {lap.time}s
          </li>
        ))}
      </ol>
    </div>
  ),
);

mount(Stopwatch, document.body);
