// The view is a static template, so some JSX is rejected at compile time with
// a message that says what to write instead. Fix the error below: write
// `$.show ? <p>Hello!</p> : null`.
import { component, mount, useState } from "@rezor/web";

const App = component(
  () => {
    const [show, setShow] = useState(true);
    return { show, toggle: () => setShow(!show) };
  },
  ($) => (
    <div>
      <button onClick={$.toggle}>toggle</button>
      {$.show && <p>Hello!</p>}
    </div>
  ),
);

mount(App, document.body);
