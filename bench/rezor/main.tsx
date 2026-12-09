// js-framework-benchmark, keyed, @rezor/web.
import { component, mount, pure, useMemo, useState } from '@rezor/web'

interface Row {
  id: number
  label: string
}

const adjectives = ['pretty', 'large', 'big', 'small', 'tall', 'short', 'long', 'handsome', 'plain', 'quaint', 'clean', 'elegant', 'easy', 'angry', 'crazy', 'helpful', 'mushy', 'odd', 'unsightly', 'adorable', 'important', 'inexpensive', 'cheap', 'expensive', 'fancy']
const colours = ['red', 'yellow', 'blue', 'green', 'pink', 'brown', 'purple', 'brown', 'white', 'black', 'orange']
const nouns = ['table', 'chair', 'house', 'bbq', 'desk', 'car', 'pony', 'cookie', 'sandwich', 'burger', 'pizza', 'mouse', 'keyboard']

const random = (max: number) => Math.round(Math.random() * 1000) % max

let nextId = 1

function buildData(count: number): Row[] {
  const data = new Array<Row>(count)
  for (let i = 0; i < count; i++) {
    data[i] = { id: nextId++, label: `${adjectives[random(adjectives.length)]} ${colours[random(colours.length)]} ${nouns[random(nouns.length)]}` }
  }
  return data
}

const Main = component(
  () => {
    const [data, setData] = useState<Row[]>([])
    const [selected, setSelected] = useState(0)
    const isSelected = useMemo(() => pure((id: number) => id === selected), [selected])
    return {
      data,
      isSelected,
      run: () => setData(buildData(1000)),
      runLots: () => setData(buildData(10000)),
      add: () => setData((d) => d.concat(buildData(1000))),
      update: () =>
        setData((d) => {
          const next = d.slice()
          for (let i = 0; i < next.length; i += 10) {
            const r = next[i]
            next[i] = { id: r.id, label: r.label + ' !!!' }
          }
          return next
        }),
      clear: () => setData([]),
      swapRows: () =>
        setData((d) => {
          if (d.length <= 998) return d
          const next = d.slice()
          const tmp = next[1]
          next[1] = next[998]
          next[998] = tmp
          return next
        }),
      select: (id: number) => setSelected(id),
      remove: (id: number) =>
        setData((d) => {
          const idx = d.findIndex((r) => r.id === id)
          return [...d.slice(0, idx), ...d.slice(idx + 1)]
        }),
    }
  },
  ($) => (
    <div class="container">
      <div class="jumbotron">
        <div class="row">
          <div class="col-md-6">
            <h1>@rezor/web keyed</h1>
          </div>
          <div class="col-md-6">
            <div class="row">
              <div class="col-sm-6 smallpad">
                <button type="button" class="btn btn-primary btn-block" id="run" onClick={$.run}>
                  Create 1,000 rows
                </button>
              </div>
              <div class="col-sm-6 smallpad">
                <button type="button" class="btn btn-primary btn-block" id="runlots" onClick={$.runLots}>
                  Create 10,000 rows
                </button>
              </div>
              <div class="col-sm-6 smallpad">
                <button type="button" class="btn btn-primary btn-block" id="add" onClick={$.add}>
                  Append 1,000 rows
                </button>
              </div>
              <div class="col-sm-6 smallpad">
                <button type="button" class="btn btn-primary btn-block" id="update" onClick={$.update}>
                  Update every 10th row
                </button>
              </div>
              <div class="col-sm-6 smallpad">
                <button type="button" class="btn btn-primary btn-block" id="clear" onClick={$.clear}>
                  Clear
                </button>
              </div>
              <div class="col-sm-6 smallpad">
                <button type="button" class="btn btn-primary btn-block" id="swaprows" onClick={$.swapRows}>
                  Swap Rows
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <table class="table table-hover table-striped test-data">
        <tbody>
          {$.data.map((row) => (
            <tr key={row.id} class={$.isSelected(row.id) ? 'danger' : ''}>
              <td class="col-md-1">{row.id}</td>
              <td class="col-md-4">
                <a onClick={() => $.select(row.id)}>{row.label}</a>
              </td>
              <td class="col-md-1">
                <a onClick={() => $.remove(row.id)}>
                  <span class="glyphicon glyphicon-remove" aria-hidden="true" />
                </a>
              </td>
              <td class="col-md-6" />
            </tr>
          ))}
        </tbody>
      </table>
      <span class="preloadicon glyphicon glyphicon-remove" aria-hidden="true" />
    </div>
  ),
)

mount(Main, document.getElementById('main')!)
