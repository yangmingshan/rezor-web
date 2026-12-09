// Conditions are ternaries and lists are `.map`. A `pure()` function may be
// called from the template; plain functions are event handlers.
import { component, Fragment, mount, pure, useMemo, useState } from "@rezor/web";

interface Todo {
  id: number;
  text: string;
  done: boolean;
}

const Todos = component(
  (props: { title: string; initial?: Todo[] }) => {
    const [items, setItems] = useState<Todo[]>(() => props.initial ?? []);
    const [draft, setDraft] = useState("");
    const [filter, setFilter] = useState<"all" | "done">("all");
    const visible = useMemo(
      () => pure((t: Todo) => filter === "all" || t.done),
      [filter],
    );
    return {
      items,
      draft,
      filter,
      visible, // pure: callable from the template
      remaining: items.filter((t) => !t.done).length,
      // plain functions: event handlers, free to change on every render
      setDraft: (e: Event) =>
        setDraft((e.currentTarget as HTMLInputElement).value),
      add: (e: SubmitEvent) => {
        e.preventDefault();
        const text = draft.trim();
        if (!text) return;
        const id = items.reduce((max, t) => Math.max(max, t.id), 0) + 1;
        setItems([...items, { id, text, done: false }]);
        setDraft("");
      },
      toggle: (id: number) =>
        setItems(items.map((t) => (t.id === id ? { ...t, done: !t.done } : t))),
      remove: (id: number) => setItems(items.filter((t) => t.id !== id)),
      toggleFilter: () => setFilter(filter === "all" ? "done" : "all"),
    };
  },
  ($) => (
    <section class="todos">
      <h1>{$.props.title}</h1>
      <form onSubmit={$.add}>
        <input
          value={$.draft}
          onInput={$.setDraft}
          placeholder="What needs to be done?"
        />
        <button type="submit">add</button>
      </form>
      <button class="filter" onClick={$.toggleFilter}>
        filter: {$.filter}
      </button>
      <ul>
        {$.items.map((t) => (
          <Fragment key={t.id}>
            {$.visible(t) ? (
              <li class={t.done ? "done" : ""}>
                <span onClick={() => $.toggle(t.id)}>{t.text}</span>
                <button class="remove" onClick={() => $.remove(t.id)}>
                  ×
                </button>
              </li>
            ) : null}
          </Fragment>
        ))}
      </ul>
      {$.items.length > 0 ? (
        <p class="remaining">{$.remaining} remaining</p>
      ) : (
        <p class="empty">Nothing to do</p>
      )}
    </section>
  ),
);

mount(Todos, document.body, {
  title: "Todos",
  initial: [
    { id: 1, text: "Read the compiled output", done: true },
    { id: 2, text: "Break the view on purpose", done: false },
  ],
});
