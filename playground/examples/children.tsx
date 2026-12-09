// A child re-renders only when one of its props changes, as if every
// component were wrapped in `memo`. Click around and watch the console.
import { component, mount, useState, type JSX } from "@rezor/web";

const Badge = component(
  (props: { label: string; count: number }) => {
    console.log(`render <Badge label="${props.label}">`);
    return {};
  },
  ($) => (
    <span class="badge">
      {$.props.label} = {$.props.count}
    </span>
  ),
);

// An unmarked function prop arrives as a stable forwarder: a new function in
// the parent never re-renders this child, yet a click calls the latest one.
const ResetButton = component(
  (_: { onReset: () => void }) => {
    console.log("render <ResetButton>");
    return {};
  },
  ($) => <button onClick={$.props.onReset}>reset</button>,
);

// Children are a slot: compiled and updated in the parent's scope, so the
// card itself does not re-render when they change.
const Card = component(
  (_: { title: string; children?: JSX.Children }) => {
    console.log("render <Card>");
    return {};
  },
  ($) => (
    <section class="card">
      <h3>{$.props.title}</h3>
      {$.props.children}
    </section>
  ),
);

const App = component(
  () => {
    const [a, setA] = useState(0);
    const [b, setB] = useState(0);
    const [other, setOther] = useState(0);
    console.log("render <App>");
    return {
      a,
      b,
      other,
      incA: () => setA(a + 1),
      incB: () => setB(b + 1),
      incOther: () => setOther(other + 1),
      reset: () => {
        setA(0);
        setB(0);
      },
    };
  },
  ($) => (
    <div>
      <div class="row">
        <button onClick={$.incA}>a + 1</button>
        <button onClick={$.incB}>b + 1</button>
        <button onClick={$.incOther}>only App ({$.other})</button>
      </div>
      <Card title="Badges">
        <Badge label="a" count={$.a} />
        <Badge label="b" count={$.b} />
        <ResetButton onReset={$.reset} />
      </Card>
    </div>
  ),
);

mount(App, document.body);
