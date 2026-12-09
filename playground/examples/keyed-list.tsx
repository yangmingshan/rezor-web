// Keyed lists move DOM nodes instead of rewriting them. Type into a few
// inputs, then shuffle: what you typed travels with its row.
import { component, mount, useState } from "@rezor/web";

interface Row {
  id: number;
  color: string;
}

const COLORS = ["tomato", "orange", "gold", "yellowgreen", "mediumseagreen", "deepskyblue", "slateblue", "orchid"];

let nextId = 1;
const makeRow = (): Row => ({ id: nextId++, color: COLORS[Math.floor(Math.random() * COLORS.length)] });

const List = component(
  () => {
    const [rows, setRows] = useState<Row[]>(() => Array.from({ length: 5 }, makeRow));
    return {
      rows,
      add: () => setRows([makeRow(), ...rows]),
      shuffle: () => setRows([...rows].sort(() => Math.random() - 0.5)),
      reverse: () => setRows([...rows].reverse()),
      remove: (id: number) => setRows(rows.filter((r) => r.id !== id)),
    };
  },
  ($) => (
    <div>
      <div class="row">
        <button onClick={$.add}>add</button>
        <button onClick={$.shuffle}>shuffle</button>
        <button onClick={$.reverse}>reverse</button>
      </div>
      {$.rows.length === 0 ? <p class="empty">No rows. Add one.</p> : null}
      <ol class="keyed">
        {$.rows.map((row, i) => (
          <li key={row.id} style={{ borderColor: row.color }}>
            <span class="swatch" style={{ background: row.color }} />
            <b>#{row.id}</b>
            <small>at {i}</small>
            <input placeholder="type something" />
            <button class="remove" onClick={() => $.remove(row.id)}>×</button>
          </li>
        ))}
      </ol>
    </div>
  ),
);

mount(List, document.body);
