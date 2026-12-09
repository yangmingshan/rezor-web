# @rezor/web 设计

Dec 5, 2026 · @Yang Mingshan

@rezor/web 是一个概念验证（PoC），把 Rezor 的架构带到 Web：状态逻辑用 React Hooks 写，视图用 JSX 写。JSX 只当作静态模板，编译成细粒度的 DOM 更新函数，运行时没有 VDOM。

## 范围与工程

**不做**：兼容 React 生态和 React 组件、Context、SSR 与 hydration、Suspense 与 transition、Concurrent 特性、SVG 命名空间的完整处理。

**技术选型**：运行时用 TypeScript 写，编译器是 Babel 插件，通过 Vite 插件接入，测试用 vitest + happy-dom。

**包入口**：

- `@rezor/web`：用户 API。
- `@rezor/web/internal`：只给编译产物用的运行时辅助函数。
- `@rezor/web/babel`：Babel 插件。
- `@rezor/web/vite`：Vite 插件。
- `@rezor/web/jsx-runtime`：只提供 JSX 类型。

编译器按 import 绑定识别从 `@rezor/web` 导入的 `component` 和 `Fragment`，不靠名字匹配。

**API**：

- `component(render, view)`
- `mount(Comp, container, props?)`：返回的 root 有 `update(props)` 和 `unmount()`。
- `flushSync(fn?)`：同步处理排队的更新，并执行它们引起的 effects 和还在排队的 effects，循环到都没有为止。
- `pure(fn)`、`isPure(fn)`
- `Fragment`
- Hooks：`useState`、`useReducer`、`useRef`、`useMemo`、`useCallback`、`useEffect`、`useLayoutEffect`、`useEffectEvent`。

**开发模式**：

- 运行时的开发检查由 `__REZOR_DEV__` 控制。Vite 插件在 dev server 和 `--mode development` 构建里把它定义为 true，生产构建里定义为 false；没有定义时按开发模式处理。
- Babel 插件的 `dev` 选项（默认 true）控制是否在绑定里插入 pure 检查。

**脚本和测试**：

- `pnpm compile <file>` 输出一个文件的编译产物。
- `pnpm bench` 运行基准测试。
- 测试按主题分文件：
  - `test/compiler.test.ts`：编译报错和产物形状。
  - `test/semantics.test.tsx`：什么时候更新、更新谁，用计数函数验证。
  - `test/runtime.test.tsx`：示例、控制流、组件、Hooks。
  - `test/dom.test.tsx`：属性、受控表单、ref、事件、SVG。
  - `test/errors.test.tsx`：错误处理。
  - `test/types/`：模板的类型检查。

## 核心模型

组件由两个函数组成：

- `render` 运行 Hooks，返回一个快照对象。
- `view` 是这个快照的纯函数，用 JSX 写成，编译期变成模板和更新函数，运行时从不执行。

```tsx
import { component, Fragment, pure, useMemo, useState } from "@rezor/web";

export const Todos = component(
  (_props: { title: string }) => {
    const [items, setItems] = useState<Todo[]>([]);
    const [filter, setFilter] = useState<"all" | "done">("all");
    const visible = useMemo(
      () => pure((t: Todo) => filter === "all" || t.done),
      [filter],
    );
    return {
      items,
      visible, // pure：可在 render 和模板中调用
      toggle: (id: number) => setItems(/* ... */), // 未标记函数：事件处理器
      toggleFilter: () => setFilter(filter === "all" ? "done" : "all"),
    };
  },
  ($) => (
    <section>
      <h1>{$.props.title}</h1>
      <button onClick={$.toggleFilter}>filter</button>
      <ul>
        {$.items.map((t) => (
          <Fragment key={t.id}>
            {$.visible(t) ? (
              <li class={t.done ? "done" : ""} onClick={() => $.toggle(t.id)}>
                {t.text}
              </li>
            ) : null}
          </Fragment>
        ))}
      </ul>
    </section>
  ),
);
```

### 函数分两类

**默认情况下，函数都是未标记的，可以随意变化。** 每次 render 都可以写新的箭头函数，不需要 `useCallback`。

- **未标记函数（默认）**：
  - 不能在 render 或模板中直接调用。
  - 引用变了也不会导致重渲染：不触发绑定更新，也不让接收它的子组件重跑。
  - 用在事件位置（`onX={...}`）、作为 prop 传给子组件，在事件处理器、effect 和 cleanup 里调用。调用时才读取最新的快照，所以永远是最新的。
- **pure 函数（显式标记）**：
  - `pure()` 标记的函数可以在 render 或模板中直接调用。
  - 引用变了会导致重渲染：调用它的绑定重新求值（模板的响应位置：文本、属性、条件、列表数据源），接收它作为 prop 的子组件重跑。**它的引用就是依赖。**
  - `pure(fn)` 返回一个带 `__r_pure` 标记的新函数，不修改原函数，所以原函数仍可作为未标记函数使用；传入已标记的函数时原样返回。
  - 它不是 Hook。需要稳定引用时和 `useMemo` 配合：`useMemo(() => pure(fn), deps)`。

这里的"纯"是**按引用纯**，比函数式编程里的宽松：pure 函数可以读闭包里的数据（如上例的 `filter`），只要求同一个引用、同样的参数永远返回同样的结果。所以：

- 闭包读到的数据都要列进 `useMemo` 的依赖，数据变了引用才会跟着变。函数读了 state 却写成 `useMemo(() => pure(fn), [])`，调用它的绑定就会过期。
- 不能读 `ref.current`、`Date.now()` 这类引用不变也会变的值，也不能有副作用。
- `pure()` 只是声明，不做验证。

"直接调用"的限制针对跨越组件边界的函数：render 返回给模板的函数（`$.key`），和通过 props 收到的函数（`props.key`、`$.props.key`）。render 里自己定义、当场调用的局部函数不受限制。

标记是例外，不是常态：绝大多数函数不需要被追踪。

### view 的规则

- **形式**：`$ => JSX`。
  - 只有一个参数，统一命名为 `$`。
  - 函数体是表达式，或只有一个 `return` 的块，不能有其他语句。
  - 不支持解构：`({ count }) => ...` 编译报错，提示改写成 `$.count`。这样模板里凡是 `$.` 开头的都来自快照或 props，编译器也能拿到完整的访问路径。
- **能读的东西**只有四类：快照字段 `$.key`、组件 props `$.props.key`、列表回调的参数、模块级绑定。
  - 读到外层局部变量时编译报错，因为 view 会被提升到模块顶层。
  - 模块级绑定被当作常量：它变了不会触发更新。
- **props 不用手动返回**：`$.props` 就是组件当前的 props。`props` 是保留字，render 返回的对象不能包含 `props` 键：类型检查会报错，开发模式下运行时也会报错。
- **控制流**见下面的「控制流」：条件写成三元 `c ? <A /> : null`（可以链成 else-if），列表写成 `source.map((item, index) => <row key={...} />)`，`key` 可以写在任意元素、组件和 `<Fragment>` 上。其他位置的 JSX（`&&`、函数参数、HTML 属性等）编译报错，并提示怎么改。
- **展开属性**：元素和组件都支持 `{...x}`，按书写顺序合并，后面的覆盖前面的。
- **slot**：传给组件的 JSX（`children`，或 `header={<h1/>}` 这类 prop 上的 JSX 字面量）是 slot。它在父组件的作用域里编译，归父组件所有；子组件用 `{$.props.children}` 渲染。
- **类型**：模板由 TypeScript 直接检查。`view` 的参数类型是 `render` 的返回类型加上 `{ props: P }`，JSX 类型通过 `jsxImportSource` 提供。

`component` 的类型签名：

```typescript
function component<P = {}, S extends { props?: never } = {}>(
  render: (props: P) => S,
  view: ($: S & { props: P }) => ViewNode, // 元素、条件（可能为 null）或列表
): Component<P>;
```

### 控制流

模板中的控制流只有两种：**条件**和**列表**。两者都由语法形状识别，不依赖类型信息。view 从不执行，所以编译器可以直接赋予 `?:` 和 `.map` 模板语义。

写法和 React 一致，TypeScript 也会在分支里收窄类型：`$.user ? <p>{$.user.name}</p> : null` 不需要写 `!`。这个收窄在运行时同样成立，因为分支只在条件为真时挂载和更新。

view 的返回值必须是 `Node`：元素、Fragment、条件或列表。

#### 语法

```
Node   := JSXElement | JSXFragment | Cond | List
Child  := JSXText | JSXElement | JSXFragment | {Cond} | {List} | {Value}
Cond   := Test ? Branch : Branch
Branch := Node | null
List   := Source.map((item[, index]) => Row)
        | Source?.map((item[, index]) => Row)
Row    := JSXElement | JSXFragment
```

- `Test`、`Source`、`Value` 是值表达式，规则见上面「view 的规则」：只能读取 `$.key`、`$.props.key`、`List` 回调的参数和模块级绑定。
- 子节点位置的 `{X}` 中，X 只能是 `Cond`、`List` 或值表达式。元素和 Fragment 直接作为子节点书写，不放进 `{}`。
- 组件的属性值可以是 `Node`（具名 slot，如 `header={<h1 />}`、`header={$.a ? <A /> : null}`），也可以是值表达式。原生元素的属性值只能是值表达式。
- `JSXFragment` 包括短语法 `<>...</>` 和长形式 `<Fragment>...</Fragment>`。`Fragment` 必须从 `@rezor/web` 导入，编译器按导入绑定识别。

#### JSX 出现位置

JSX 只能出现在：

1. view 的返回值
2. 元素或 Fragment 的子节点
3. 组件的属性值
4. `Cond` 的分支
5. `List` 回调的返回值

其他任何位置出现 JSX 都是编译错误。

#### 条件

```jsx
<div>
  {$.props.user ? <Profile /> : <Login />}
  {$.props.loading ? <Spinner /> : null}
  {$.props.a ? <A /> : $.props.b ? <B /> : null}
</div>
```

- 至少一个分支是 `Node` 时，构成条件；两个分支都不含 JSX 的三元是普通值表达式。
- 空分支只允许写 `null`。
- 嵌套三元表示 else-if 链。
- 语义：`Test` 求值后按 JS 真假选择分支。分支没变时原地更新；分支变了就卸载旧分支、挂载新分支。

#### 列表

```jsx
<ul>
  {$.props.items.map((item) => (
    <li key={item.id}>{item.name}</li>
  ))}
</ul>

<dl>
  {$.props.terms.map((t) => (
    <Fragment key={t.id}>
      <dt>{t.word}</dt>
      {t.meaning ? <dd>{t.meaning}</dd> : null}
    </Fragment>
  ))}
</dl>
```

- **回调**：必须是内联箭头函数，参数是标识符（`item`，可选 `index`），函数体是表达式。
- **返回值**：必须是单个元素或 Fragment，不能是条件或 `null`。需要按项条件渲染时，用 Fragment 包住条件。
- **`Source`**：
  - 必须是数组，不做转换。`.map` 不会真的被调用。
  - 可以是任意值表达式，例如 `$.items.filter((t) => t.done).map(...)`。它只在依赖变了时重新求值；新数组里引用没变的项，它的行不做任何工作。
  - 为 `null` 或 `undefined` 时是运行时错误。允许为空时写 `Source?.map(...)`：它是 `Source == null ? null : Source.map(...)` 的简写。
- **复用**：返回值上有 `key` 时按 key 复用和移动；没有 `key` 时按位置复用。
  - 有 `key` 时，行被移动后 `index` 随之变化，读到 `index` 的绑定会更新；同一个 key 的项换成新对象时，这一行原地更新。
  - 没有 `key` 时，某个位置的项变了，这个位置的行就原地更新。
- 行被移动或替换成同 key 的新对象后，事件触发时读的是这一行当前的数据。

#### key

- 可以写在 `JSXElement` 和长形式 `<Fragment>` 上。短语法 `<>` 不能带 key。
- 任意元素或 Fragment 上的 `key` 变了，就重建这个节点和它的子树。字面量 key 永远不变，被忽略。
- `List` 回调返回值上的 `key` 同时是列表 diff 的依据：
  - key 表达式只能读当前项（回调的第一个参数）和模块级绑定，例如 `item.id`、`'row-' + item.id`；不能读 `$`、`index` 或外层 `List` 的参数。
  - key 的取法由外部决定时（比如通用组件从 props 拿 key 的字段名），在 render 里把每项包装成带 key 的对象再 `.map`。
  - 同一列表内 key 重复时，开发模式下警告，行为未定义。
- 上面对读取范围的限制只针对 `List` 回调返回值上的 key。其他位置的 key 是普通值表达式，例如 `<Fragment key={$.epoch}>` 在 `$.epoch` 变了时重建其中的内容。

#### 编译错误

| 写法                                                               | 处理                          |
| ------------------------------------------------------------------ | ----------------------------- |
| 块体含 `return` 以外的语句，或多个 `return`                        | 错误                          |
| 模板根直接返回 `null`                                              | 错误                          |
| 子节点中的 `{<A />}`、`{<>...</>}`                                 | 错误，直接写 `<A />`          |
| `c && <A />`                                                       | 错误，改用 `c ? <A /> : null` |
| 分支为 `undefined`、`false`、`""`                                  | 错误，空分支用 `null`         |
| JSX 出现在 `\|\|`、`??`、函数参数、变量、原生元素的属性值中        | 错误                          |
| `.map` 回调不是内联箭头函数，或使用块体                            | 错误                          |
| `.map` 回调返回条件或 `null`                                       | 错误                          |
| `List` 回调返回值上的 `key` 读取 `$`、`index` 或外层 `List` 的参数 | 错误                          |
| `.map` 以外的方法返回 JSX                                          | 错误                          |
| 没有从 `@rezor/web` 导入的 `Fragment`                              | 错误                          |

## 更新语义

### 快照比较

render 重跑后，按 view 读到的 key 逐个比较新旧快照（`Object.is`）。**前后都是未标记函数时视为没变**，这就是"未标记函数可以随意变"的落点。pure 函数正常比较。

依赖变了只表示"可能变了"（`$.count > 0` 在 count 从 1 变到 2 时结果不变），所以每个绑定求值后仍要和自己的旧值比较，不同才写 DOM。

### 子组件和 props

props 的变化在**父组件的 prop 绑定处**检测：每个 prop 绑定求值后和自己的旧值比较，只有依赖变了的绑定才求值。子组件里不再对整个 props 对象做浅比较。

- **展开到组件的对象**：逐 key 比较，同时处理 key 的增删，变了的 key 计入变化的 prop。子组件没声明的 key 原样留在 props 里，供它继续透传。
- **根组件**：没有编译好的绑定。`mount` 和 `root.update(props)` 传入的对象当作展开到组件上的对象（`<Comp {...props} />`），用同一套合并逻辑，所以也逐 key 比较、未标记函数传稳定转发函数。根 props 只接受普通对象，`null`/`undefined` 视为空对象。
- **有 prop 变化时**：
  - 生成新的 props 对象（不可变），记录变了的 prop 名。
  - 子组件**先重跑 render，再更新 view**，view 只更新一次：快照里变了的 key 和读到变化 prop 的绑定一起更新。
  - render 不做静态分析，任何 prop 变化都重跑 render。
- **props 没变时**：父组件重跑，子组件不重跑，相当于默认 `memo`。这和 React 的默认行为不同。

### 未标记函数 prop：稳定转发函数

未标记函数作为 prop 传给子组件时，传的是一个**永远不变的转发函数**。调用它时，才重新求值父模板里的 prop 表达式，再调用结果。

- 只求值能提供这个 prop 的表达式（同名的显式属性和展开对象），不求值同一组件上的其他 prop：子组件可能在 cleanup 里调用它，那时其他 prop 读的数据可能已经不存在了。元素展开属性里的事件同理。
- 子组件因此永远调用最新的 handler，handler 变化也不会让子组件重跑。
- **按运行时标记分类**：值是未标记函数就走转发，否则作为普通值比较。
  - 每次求值这个 prop 绑定时都重新分类，因为同一个 prop 可能从未标记函数变成 pure 函数，或反过来。快照比较只在前后都是未标记函数时才跳过，所以分类一变就会触发重新求值，正好在这时重新分类。所以标记必须打在函数值本身上（`__r_pure` 属性），不能只在编译期知道。
  - 父模板里直接写的箭头函数（如 `fmt={(n) => n + '%'}`）没有标记，会被当成未标记函数。要给子组件在 render 或模板里调用的函数，应该在 render 里用 `pure` 包好再传。
  - 透传时，未标记函数传的是转发函数，孙组件再包一层仍然正确；pure 的标记原样保留。
- **不能在 render 里调用转发函数**：它的引用永远不变，背后的函数变了子组件也不会重跑，render 里用它算出的结果会过期。开发模式下，转发函数在任何组件 render 期间被调用时报一次错（同一个转发函数只报一次），提示在创建处用 `pure` 标记。
- 子组件如果把未标记函数 prop 放进 effect 依赖，这个 effect 不会因为函数变了而重跑。

### slot

- slot 在父组件作用域里编译，读的是父组件的 `$` 和循环变量，所以由父组件更新。
- slot 对象在父组件挂载时创建一次，之后引用不变，所以 slot 内容变化不会让子组件重跑。
- 子组件把 slot 挂载到自己的 `{$.props.children}` 位置时，把块实例登记到 slot 对象上，卸载时注销。父组件更新完子组件后，再更新这些块实例。
- 透传 `<Card>{$.props.children}</Card>` 是普通值 prop，slot 对象原样传下去。

### 展开属性

- **合并顺序**和 React 一致：按书写顺序，后面的覆盖前面的。`<button type="button" {...x} />` 里 `x.type` 能覆盖 `"button"`；`<button {...x} type="button" />` 里永远是 `"button"`。
- **删除**：上次展开里有、这次没有的 key 要移除：attribute 调用 `removeAttribute`，property 恢复默认值，事件解绑。
- **展开对象里的函数**按运行时标记分类：
  - 未标记的是事件处理器：元素上走事件描述符，组件上走稳定转发函数。它们的引用变化不算差异，只有 key 增删时才真正增删监听。
  - pure 函数当作普通值比较。
- 只接受普通对象，`null` 和 `undefined` 视为空对象；开发模式下遇到数组等其他值时警告。

### 模板细节

- **空白**：JSX 文本的空白处理沿用 Babel 的规则（`t.react.buildChildren`）。
- **属性名**：`className` 转为 `class`，`htmlFor` 转为 `for`。同一元素上同时写 `class` 和 `className`（或 `for` 和 `htmlFor`）编译报错；展开对象里两者都有时，按书写顺序后面的覆盖前面的。
- **事件名**：
  - `onClick` 对应 `click`；`onClickCapture` 在捕获阶段监听，`onGotPointerCapture` 这类名字本身以 Capture 结尾的除外。
  - 小写的已知事件名（`onclick`、`oninput` 等）编译报错；其他以 `on` 开头的小写名字（`once`、`online` 等）是普通属性。
- **值的渲染规则**：
  - 动态文本里 `null`、`undefined`、`true`、`false` 渲染为空字符串，其他值转成字符串。
  - HTML 元素上存在同名 property 的（`name in el`）按 property 设置，比如 `value`、`checked`、`volume`、`ariaLabel`。`width`、`height`、`href`、`list`、`form`、`download`、`role`、`popover` 例外，按 attribute 设置。SVG 元素一律按 attribute 设置。这样 JSX 类型（从 DOM 元素类型派生）和运行时行为一致。
  - 按 property 设置时，`null`、`undefined` 恢复 property 的默认值并移除同名 attribute。
  - 按 attribute 设置时，`null`、`undefined` 移除属性。布尔值在 `aria-*`、`data-*` 和枚举属性（`draggable`、`spellcheck`、`contenteditable`）上写成 `"true"`/`"false"`；在其他属性上，`true` 设为空字符串，`false` 移除。
  - `style` 接受字符串或对象，对象按 key 增删。
- **受控表单**：绑定了动态 `value`/`checked` 的表单元素是受控的，和 React 一致：元素上发生 `input`、`change` 事件后（处理器和由此触发的更新都执行完），DOM 值和最近一次渲染的值不同就写回。
  - 值为 `null`/`undefined` 时是非受控的，不写回。
  - 单选框写回时，同一 `name` 的受控单选框一起写回（被浏览器取消选中的那个收不到事件）。
  - `<select>` 的 `value` 在它的选项变了之后重新应用（浏览器会在选项变化时重置选中项）：value 绑定也依赖 select 子树里所有绑定的依赖，应用时和 DOM 的当前值比较。
  - `value`、`checked` 在元素的其他属性之后设置，避免被 `min`/`max`/`type` 截断。
- **`ref`**：和 React 一样在提交时设置，即 DOM 插入文档之后、layout effect 之前，所以回调 ref 里可以 `focus()` 和测量。
  - 对象 ref 只读取一次，设置 `ref.current = el`；卸载时只有 `ref.current` 仍是这个元素才置为 `null`。
  - 回调 ref 和事件一样，在设置和卸载时各求值一次 ref 表达式，调用当时最新的回调（`ref(el)`、`ref(null)`）。
- **SVG**：
  - `<svg>` 子树和只在 SVG 里存在的标签（`g`、`path`、`circle` 等）用 SVG 命名空间创建。
  - `a`、`title`、`style`、`script` 这类 HTML 和 SVG 共有的标签，只在 `<svg>` 子树里按 SVG 处理。
  - `<foreignObject>` 的子元素回到 HTML。

### 调度、生命周期和错误

- **调度**：`setState` 把实例标记为脏，用微任务调度。flush 按组件深度从父到子处理；父组件更新时同步更新子组件并清除它的脏标记，同一轮里子组件不会跑两次。
- 组件卸载后的 `setState` 被忽略。layout effect 里的 `setState` 在同一次 flush 里触发新一轮；effect 里的 `setState` 触发一次新的 flush（effect 在 paint 之后执行，所以这样的循环每轮隔一帧）。两种循环连续超过 100 轮都报错（多半是 effect 每次都设置 state）。
- `flushSync` 在 effect 里调用时同样立即同步处理。
- **layout effects**：提交时同步执行，这时 DOM 已经在文档里、ref 已经设置，还没有 paint。
- **effects**（`useEffect`）：提交时排队，在浏览器 paint 之后执行：rAF 回调在 paint 之前执行，从 rAF 回调里排的 `setTimeout(0)` 在 paint 之后执行。后台标签页里 rAF 暂停，所以另有一个 100ms 的兜底定时器。
  - 下面这些时候提前执行排队的 effects，保证每次提交的 effect 都会执行，不会被下一次 render 覆盖：flush 的每一轮开头，`mount`、`root.update`、`root.unmount` 开始时（`root.unmount` 先执行排队的 effect，再执行它的 cleanup，和 React 一致），以及 `flushSync`。
  - 离散事件（click、keydown、input、pointerdown、focusin 等，参照 React 的 discrete events）调用 rezor 的处理器之前，也先执行排队的 effects。一次按下或按键会在同一个任务里连续派发好几个事件（pointerdown、mousedown、focusin；keydown、keypress、beforeinput、input），中间没有 paint，后面的处理器要能看到前一个事件引起的更新的 effect 做了什么。连续事件（pointermove、scroll、wheel 等）不提前：它们和帧对齐、在 rAF 之前派发，提前执行就等于每一帧都在 paint 之前执行 effect。没有处理器的事件也不提前。
  - React 18 起，离散事件引起的更新的 effect 在提交时同步执行；这里仍然在 paint 之后执行，交互后能更快 paint。代价是用户自己用 `addEventListener` 挂的原生监听器不经过上面的提前执行，依赖 effect 结果时可能读到旧值，需要时在那里调用 `flushSync()`。
  - 在 `mount`、`root.update`、`root.unmount` 和事件里提前执行时，effect 抛出的错误按未捕获错误报告（`reportError`），不打断这次调用；在 flush 和 `flushSync` 里照常在最后抛出第一个错误。
  - 同一批 effects 里，子组件的 effect 先于祖先的 effect，挂载和更新都是（父子各自更新、在同一轮 flush 里提交时也一样）。
  - 依赖变了时和 React 一致：先运行所有要重跑的 effect 的 cleanup，再运行所有 setup；同一次提交的 layout effects 整体先于 effects。
  - 卸载时递归、同步执行整棵子树的 cleanup（layout effect 和 effect 都是），DOM 只由最外层的所有者移除一次。React 会把 effect 的 cleanup 推迟到 paint 之后，这里没有。
- **`useEffectEvent(fn)`**：参照 Rezor 的实现。
  - 每次 render 把最新的 `fn` 写进 Hook 槽位，并返回一个**新的**包装函数。调用包装函数时执行槽位里最新的 fn，所以 effect 里调用拿到的是最新的 props 和 state。
  - 包装函数故意不稳定（和 React 一致），不应该放进 effect 依赖，也不应该当作稳定引用传递。
  - 它是未标记函数，在模板里调用会触发开发模式报错。
  - 在 render 之外调用 `useEffectEvent` 本身时，开发模式下警告并原样返回 callback。
- **错误**（和 React 没有错误边界时一致）：render、挂载或更新 view 时抛出的错误，会卸载出错组件所在的整个 root（运行全部 cleanup、移除 DOM），再抛出这个错误；其他 root 照常更新。页面上因此不会留下更新到一半的状态。`mount()` 抛错时，root 已经被卸载。
  - effect 抛错时，其余 effect 照常执行，最后抛出第一个错误，root 保留。
  - cleanup 抛错不会中断卸载：剩下的 cleanup 和整棵子树的卸载照常完成，之后再抛出第一个错误。如果这发生在更新过程中（比如条件切走一个分支），它就是一个更新时的错误，按上面的规则卸载 root。
- **开发模式检查**：
  - 在模板里调用未标记函数，报一次错（同一个函数只报一次），提示用 `pure` 标记。
  - 编译器在绑定里插入检查，检查 `$.key`、`$.props.key` 形状的函数：直接调用（`$.fmt(x)`），作为调用参数传出（`xs.filter($.ok)`），以及作为调用参数的回调里的调用（`xs.filter((x) => $.ok(x))`，这类回调通常立即执行）。
  - 其他嵌套函数不检查，比如作为 prop 传下去的回调 `onPick={(id) => $.pick(id)}`：它们稍后才执行，里面调用的是事件处理器。
  - render 里的调用见上面「未标记函数 prop：稳定转发函数」。

## 实现

前提是不可变更新：数据变了引用一定变，引用没变内容一定没变。目标是没变的东西不求值、不比较、不碰 DOM。

### 编译产物

- **组件**：`component(render, view)` 编译成 `defineComponent(render, viewBlock, name, keys, props, F)`。
  - `keys` 是 view 读到的快照 key 和它们的标志字段：`[key, field, ...]`。
  - `props` 是 view 读到的 prop 和它们的标志字段，`*` 表示整体读 `$.props`。
  - `F` 是标志对象的构造函数（见下面「更新：标志」）。
- **块**：view、条件的每个分支、列表的行、slot、带 key 的元素各编译成一个块 `block(mount, update, dispose)`。
  - `mount(c, parent, before)` 返回块实例 `{ c, s, e, ...字段 }`，`s`、`e` 是块的首尾节点，用于移动和删除。
  - `update(b, d)` 用标志 `d` 更新块。
  - `dispose(b)` 释放部件。
  - 块实例的字段在对象字面量里预先声明，保持单一 hidden class。
- **上下文**：表达式提升成模块级函数，从上下文 `c = { r, p, v, i, dv, di }` 读数据。
  - `r` 是组件实例，`$` 即 `c.r.s`（实例上的当前快照）。快照里不包含 props：`$.props.x` 编译成 `c.r.p.x`。
  - `v`、`i` 是列表的项和索引，`p` 是外层上下文，`dv`、`di` 是行标志。外层列表的变量顺着 `c.p` 读。
  - 绑定的 getter 是 `_g(c)`，事件是 `_e(c, e)`，ref 是 `_r(c)`，列表 key 是 `_k(item)`。
- **控制流的识别**：表达式要么是 Node（元素、Fragment、条件、列表），要么是值。
  - 三元的任一分支含 JSX 时是条件，alternate 上的嵌套三元展开成 else-if 链。
  - `.map` 调用的参数里含 JSX 时是列表。
  - 其他位置的 JSX 编译报错，报错按上下文给出改法（`&&` 改三元；函数参数、HTML 属性、`.map` 以外的回调各有说明）。
- **条件**：整条链是一个区域。所有测试编译成一个 getter，返回要显示的分支序号（`$.a ? 0 : $.b ? 1 : 2`）。每个非 `null` 分支是一个块。
- **列表**：
  - 回调参数按作用域绑定识别为循环变量。
  - 行根上的 key 提升成模块级函数 `function _k(item) { return item.id }`。它只能读当前项和模块级绑定，所以 key 只随列表源变化，不参与依赖检查。没写 key 时传 `null`，运行时按位置复用。
  - `?.map`（`.map` 之前的链上有 `?.`）传 `optional = true`：源为 `null`/`undefined` 时是空列表，否则抛错。
- **key 区域**：行根以外的元素、组件或 `<Fragment>` 上的非字面量 key，把这个元素单独编译成一个块，外面包一个区域。
- **`<Fragment>`**：只接受 `key`。没有动态 key 时直接展开成子节点，没有任何运行时结构。
- **slot**：组件属性的值是 Node 时（`header={<h1 />}`、`header={$.a ? <A /> : null}`）是 slot；children 是元素、条件或列表时也是 slot。

### 创建：模板克隆

- **模板**：静态结构编译成 HTML 字符串，放进 `<template>` 懒解析一次，之后每次 `cloneNode(true)`。只有一个根节点时直接克隆它，否则克隆 fragment。
- **静态属性**：直接写进 HTML。属性名大小写不敏感，`tabIndex` 写成 `tabindex`，`ariaLabel` 写成 `aria-label`。没有对应 attribute 的 property（`value`、`checked`、`indeterminate`、`volume`、`muted`、`innerHTML` 等）在挂载时用运行时的 `prop()` 设置。
- **节点路径**：动态节点的位置在编译期算成 `firstChild` / `nextSibling` 路径，只为用到的节点声明变量。中间节点被两条以上路径经过时才单独声明。
- **动态文本**：模板里放一个文本节点。和其他文本相邻时放 `<!>` 占位，挂载时换成文本节点，避免解析时合并成同一个文本节点。
- **区域**：条件、列表、子组件和带动态 key 的元素都在模板里放一个锚点注释，内容插在它前面。块的第一个节点是动态文本或区域时，前面插一个注释作为稳定的起点。
- **解析器改写**：HTML 解析器会改写的嵌套，编译期直接报错，否则编译出的路径会对不上。比如 `<table>` 直接包 `<tr>`、`<p>` 里放块级元素、`<a>`/`<button>`/`<form>` 嵌套。`<textarea>`、`<title>`、`<script>`、`<style>` 里只能放静态文本。
- **SVG**：块的根节点是只在 SVG 里存在的标签时，模板放在 `<svg>` 里解析；在 `<svg>` 外的 HTML 元素里直接写这类标签，编译报错。
- **插入**：块在脱离文档的状态下完成初始化和子部件挂载，最后一次插入。

### 更新：标志

**标志对象**：

- **字段**：view 读到的每个快照 key 和 prop（`$.props.x`；整体读 `$.props` 也算一个）各有一个标志字段：`f0`、`f1`……，按第一次读到的顺序编号，数量没有上限。
  - 字段名由编译器起，不用 key 本身的名字，所以不会碰到 `__proto__`、`constructor` 这类原型上的名字，也不会碰到会存成数组元素的数字 key。
  - 只在事件或 ref 里用到的 key 没有字段，连比较都省掉。
- **对象**：每个组件实例有一个标志对象，由编译出的构造函数创建：`function _F() { this.f0 = false; this.f1 = false }`。
  - 同一个组件的标志对象形状相同，读字段是单态的。
  - 每次更新先用 `_F.call(f)` 把所有字段清成 false，再把变了的写成 true。对象一直复用，不分配。
- **写入**：
  - render 重跑后只比较顶层 key，变了的写 true。
  - 父组件在 prop 绑定处已经知道哪些 prop 变了，直接写子组件对应的字段；props 不参与快照比较。只要有 prop 变了，整体读 `$.props` 的字段也写 true。
  - view 读到的都没变时，跳过整个 view。
  - render 返回同一个对象时，跳过快照比较；如果也没有 prop 变化，跳过整个 view。
- **生命周期**：标志对象只在实例自己更新的过程中被读。前提是更新同步、深度优先，一个实例不会在自己的更新过程中再次更新。子组件更新时写的是它自己的对象；父组件等子组件更新完，再用自己的标志更新 slot。

**行标志**：

- 循环变量没有字段。列表在调用一行的 update 之前，把这一行的 item 和 index 有没有变写进这一行的上下文：`c.dv`、`c.di`。
- 行里的绑定直接读这两个标志，外层的循环变量顺着 `c.p` 往上找（第三层读第一层的 item，检查的就是 `c.p.p.dv`），所以列表嵌套没有层数限制。
- 行标志不需要清理。列表调用一行的 update 有两条路径，两条都先写标志：
  - 数组变了：走 keyed diff，保留下来的行写真实值（变了是 true，没变是 false）。
  - 数组没变：只是行里读到的其他东西变了，每一行都写 false。
  - 没被访问的行留着旧值，但这一次没人读它们，下次访问前会被重写。
- 前提同样是更新同步、深度优先：一行的整个子树都在这一行的 update 调用里更新完。

**编译出的检查**：

- 每个绑定编译成 `if (d.f0 || d.f2 || c.dv) { 求值; 和旧值比较; 写 DOM }`：它读到的字段用 `||` 连起来，再加上它读到的循环变量的标志。
- 条件、列表、子组件、带 key 的区域这些部件的依赖，是其内部所有依赖的并集。调用点编译成 `if (d.f0 || d.f3 || c.dv || c.p.di) part.u(d)`，不命中就整块跳过。列表的依赖不包含它自己和更深层的循环变量。
- 列表是唯一按行循环的部件，由调用点算好 `force` 传进去：除了自己的 item 和 index，行里读到的其他东西（标志字段、外层循环变量）有没有变，比如 `list.u(d, d.f1 || c.dv)`。
  - 一行只在 item 或 index 变了、或者 `force` 成立时才更新。
  - 数组没变且 `force` 不成立时，整个列表直接返回。
  - 行除了自己的 item 和 index 什么都不读时，不传 `force`。

**运行时部件**：

- 部件是所有模板共用的通用代码，不保存任何依赖。
- 由部件自己决定要不要重新求值的 getter（条件的测试、key、列表源、组件 props 和展开的条目），在更新时由部件带着标志调用。getter 先检查自己的依赖，都没变就返回 `SKIP`：`if (d !== undefined && !(d.f0 || c.dv)) return SKIP`。
- 挂载时，或者转发函数要读 prop 的当前值时，不传标志，总是求值。
- 块的 update 直接调用，由里面的 `if` 判断。

### 绑定

- **动态文本**走快速路径：值不是 slot 时直接写 `textNode.data`；值是 slot 时才按需创建 ChildPart，文本节点留下来作为它的锚点。
- **对象字面量拆开**：`style={{ color: $.c, width: $.w }}` 编译成 `style.color` 和 `style.width` 两个绑定，运行时不创建对象。`class` 的对象写法同理。
- **路径分组**：
  - 一个绑定是简单路径（标识符后面只跟静态属性访问，没有调用、可选链和计算属性名），且比根至少深三层时（`$.user.profile.name`），同一块里依赖相同的两个以上这样的绑定，共用一个两层深的前缀（`$.user.profile`）合成一组。
  - 先比较前缀对象，没变就跳过整组。只做这一层，第一层由标志把关。
- **受控表单的 `value`/`checked`**：是一个部件，在 `input`/`change` 事件后写回。

### 运行时部件

- **`cond`**：测试的依赖都没变时，getter 返回 `SKIP`，不求值。分支不变时原地更新，变了就卸载旧分支、挂载新分支。
- **`keyed`**：key 的依赖变了才求值，和旧值 `Object.is` 不同就重建。
- **`list`**：见下面「列表 diff」。
- **`comp`**：
  - 组件的属性（显式属性、展开、slot）是一个条目数组，按书写顺序合并：`{ k, g }`（绑定）、`{ k: null, g }`（展开）、`{ k, v }`（静态）、`{ k, s }`（slot）。
  - 更新时只有依赖变了的条目重新求值，再和自己的旧值比较。有条目变了才重新合并，再和上次的 props 逐 key 比较，得到变了的 prop 名。
  - 子组件更新完后，部件再更新登记在 slot 上的块实例。
- **`spread`**：元素上有展开时，所有属性走同一套条目合并，合并结果和上次应用的对象按 key 比较，增删改对应的属性。没有展开的元素仍走全静态路径，没有额外成本。

### 列表 diff

逐级跳过：

1. 数组引用没变，且 `force` 不成立：整个列表跳过，O(1)。
2. 数组变了：逐项比较引用（O(n) 次引用比较，1000 项只要几微秒）。item 和 index 都没变、`force` 也不成立的行整行跳过。

没有 key 时按位置复用：公共长度内的行写好行标志后原地更新，多出的行删除，或在末尾用一个 fragment 批量创建。

有 key 时，keyed diff 按命中频率依次走快速路径：

1. 跳过公共前缀和后缀。更新、追加、删除尾部基本都在这一步解决。
2. 新列表为空：如果列表是父元素唯一的内容，用 `textContent = ''` 一次清空，再把锚点放回。
3. 旧列表为空，或中间段全部是新行：用 `DocumentFragment` 批量创建，一次插入。全部替换且独占父元素时，先清空再整体追加。
4. 其他情况：建立 key 到新位置的 Map，标出要删除的行，再用最长递增子序列（LIS）找出不需要移动的行，只移动其余的行。交换两行只产生两次移动。

另外两条规则：

- 要删除的行先删除，再挂载新行，这样 ref 和 effect 的清理先于新行。
- 已经在正确位置的行不移动，因为移动 DOM 会让行内的输入框失焦。新行在所有移动完成后按顺序挂载，这样同级行的 effect 顺序和书写顺序一致。

### 事件

- **描述符**：节点上按事件类型存描述符 `{ fn, ctx }`，`fn` 是编译出的模块级函数，事件触发时才读 `ctx`、求值 handler 表达式。所以 handler 永远是最新的，render 时没有任何事件相关的工作，列表里的 `onClick={() => $.select(row.id)}` 也不分配闭包。
- **委托**：冒泡事件委托到 document，每种事件类型只注册一个监听器，从 `target` 向上找描述符。
- **直接绑定**：捕获阶段的处理器，以及不冒泡的事件（`focus`、`blur`、`mouseenter` 等）、在 document 上会被浏览器设成 passive 的事件（`wheel`、`touchstart`、`touchmove`），直接绑在元素上。
- **分发**：模拟原生语义。
  - 调用每个 handler 前把 `currentTarget` 设为当前节点，分发结束后恢复。
  - `stopPropagation()` 之后停止向上查找。
  - 禁用的表单控件（`button`、`input`、`select`、`textarea`）跳过点击类鼠标事件（`click`、`dblclick`、`auxclick`、`mousedown`、`mouseup`）。
  - 一个 handler 抛错不影响其余 handler 和受控表单的写回，分发结束后再抛出第一个错误。
- **受控表单**：写回在委托分发之后进行。写回代码只在用了受控表单时才打进包。

### 组件实例

- **字段**：实例保存定义（render、view 块、key 和 prop 的标志表）、当前 props、当前快照、Hook 槽位、effects、根块、标志对象、深度和所属 root。
- **挂载**：先 render，再挂载 view 的根块。
- **更新**：先 render，再写标志，然后更新根块。
- **提交**：挂载和更新过的实例进入提交队列。每轮更新结束后先设置 ref（这时 DOM 已经在文档里），再按深度从子到父运行 layout effects；有待执行 effect 的实例进入 effect 队列，排到 paint 之后。

### 基准测试

- **内容**：js-framework-benchmark 的表格应用（创建 1k/10k 行、替换、每 10 行更新一行、选中、交换、删除、追加、清空），Octane 和 Solid 按官方 benchmark 的写法各实现一份作为对照。
- **运行**：`pnpm bench` 构建 `bench/` 里的三份实现，在 headless Chrome 中以 4× CPU 降速测量，每项默认跑 15 轮，取中位数。结果写到 `bench/results-cpu-4x.md`，同时记录打包体积（minify 后 gzip）。
- **计时**：每次测量都重新加载页面。每次预热点击之后都强制布局并等两帧，保证计时从干净的状态开始。计时从 `click()` 开始，到同步工作和微任务完成、再强制一次 style/layout 为止；不计 paint，避免 rAF 计时的 16ms 量化误差。
- 表格使用浏览器默认样式。

## 附录：编译产物示例

基准测试表格的一行（`bench/rezor/main.tsx`，生产模式）。组件的标志：`f0` 是 `isSelected`，`f1` 是 `data`。

```js
const _t9 = _tpl('<tr><td class="col-md-1"> </td><td class="col-md-4"><a> </a></td>...</tr>', 0);

function _e7(c, e) {
  // 事件：触发时才读上下文
  const $ = c.r.s,
    row = c.v;
  return (() => $.select(row.id))(e);
}

function _m10(c, P, B) {
  const $ = c.r.s,
    row = c.v;
  const n0 = _t9(),
    n1 = n0.firstChild,
    n2 = n1.firstChild,
    n3 = n1.nextSibling,
    n4 = n3.firstChild,
    n5 = n4.firstChild,
    n6 = n3.nextSibling.firstChild;
  const b = { c: c, s: n0, e: n0, v0: undefined, x1: n2, k2: null, v3: undefined, x4: n5, k5: null, v6: undefined, n7: n0 };
  b.k2 = _text(n2, null, (b.v0 = row.id));
  _on(n4, "click", _e7, c);
  b.k5 = _text(n5, null, (b.v3 = row.label));
  _on(n6, "click", _e8, c);
  if ((b.v6 = $.isSelected(row.id) ? "danger" : "") !== undefined) _cls(n0, b.v6);
  P.insertBefore(n0, B);
  return b;
}

function _u11(b, d) {
  // 行变没变看行标志 c.dv，isSelected 变没变看 d.f0
  const c = b.c,
    $ = c.r.s,
    row = c.v;
  let v;
  if (c.dv) {
    v = row.id;
    if (v !== b.v0) {
      b.v0 = v;
      b.k2 = _text(b.x1, b.k2, v);
    }
  }
  if (c.dv) {
    v = row.label;
    if (v !== b.v3) {
      b.v3 = v;
      b.k5 = _text(b.x4, b.k5, v);
    }
  }
  if (d.f0 || c.dv) {
    v = $.isSelected(row.id) ? "danger" : "";
    if (v !== b.v6) {
      _cls(b.n7, v);
      b.v6 = v;
    }
  }
}

const _b13 = _block(_m10, _u11, _x12);

function _g14(c, d) {
  // 列表源：由列表部件带着标志调用
  if (d !== undefined && !d.f1) return _SKIP;
  const $ = c.r.s;
  return $.data;
}

function _u17(b, d) {
  // 根块：isSelected 变了时每一行都要更新（force = d.f0）
  const c = b.c;
  if (d.f0 || d.f1) b.p0.u(d, d.f0);
}

function _F20() {
  this.f0 = false;
  this.f1 = false;
}

const Main = _defineComponent(render, _b19, "Main", ["isSelected", "f0", "data", "f1"], [], _F20);
```

## 已知限制

- 不支持 Context、SSR/hydration、Suspense、transition。
- 以 `<a>`、`<title>` 这类 HTML 和 SVG 共有的标签为根的组件，即使放在 `<svg>` 里也按 HTML 创建。
- 不支持在 render 期间调用 `setState`。
- 行标志和实例的标志对象都假设更新同步、深度优先地进行。要支持可中断或分片的更新，需要重新设计。
- 模板克隆依赖浏览器的 HTML 解析：编译器只拒绝常见的会被改写的嵌套，没有覆盖全部规则。
- 事件委托到 document：脚本派发的不冒泡事件不会触发处理器，不在文档里的元素上的事件也不会。

## 参考

| 项目        | 参考什么                                                                                         | 链接                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Rezor       | 原始架构：Hooks 管状态、模板管视图，render 返回的数据和函数同步到小程序实例                      | [rezor.dev](https://rezor.dev/) · [GitHub](https://github.com/rezorjs/rezor)         |
| Solid       | 模板克隆加路径定位                                                                               | [solidjs.com](https://www.solidjs.com/) · [GitHub](https://github.com/solidjs/solid) |
| Octane      | 同一路线（Hooks 重跑加编译模板、无 VDOM）；事件描述符的做法来自它                                | [octanejs.dev](https://octanejs.dev/) · [GitHub](https://github.com/octanejs/octane) |
| Angular Ivy | 组件整体做变更检测，模板编译成 create/update 两段指令，每个绑定存旧值并比较，和这里的模型最接近 | [angular.dev](https://angular.dev/)                                                  |
