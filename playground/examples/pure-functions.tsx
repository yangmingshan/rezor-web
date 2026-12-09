// Functions come in two kinds. `pure()` functions may be called in render and
// in templates; a new reference updates the bindings that call them. Unmarked
// functions are event handlers: calling one in a template is a dev error.
// Toggle "dev checks" in the header to see the checks the compiler inserts.
import { component, mount, pure, useMemo, useState } from "@rezor/web";

const CITIES = [
  { name: "Reykjavík", celsius: -1.5 },
  { name: "Shanghai", celsius: 17.2 },
  { name: "Lagos", celsius: 31.8 },
];

const Weather = component(
  () => {
    const [unit, setUnit] = useState<"C" | "F">("C");
    const format = useMemo(
      () =>
        pure((c: number) =>
          unit === "C" ? `${c.toFixed(1)} °C` : `${((c * 9) / 5 + 32).toFixed(1)} °F`,
        ),
      [unit],
    );
    return {
      unit,
      format,
      // Not marked: fine as a handler, an error when called from the view.
      shout: (s: string) => s.toUpperCase(),
      toggle: () => setUnit(unit === "C" ? "F" : "C"),
    };
  },
  ($) => (
    <div>
      <button onClick={$.toggle}>show °{$.unit === "C" ? "F" : "C"}</button>
      <ul>
        {CITIES.map((city) => (
          <li key={city.name}>
            {city.name}: <b>{$.format(city.celsius)}</b>
          </li>
        ))}
      </ul>
      <p>{$.shout("unmarked functions don't update — see the console")}</p>
    </div>
  ),
);

mount(Weather, document.body);
