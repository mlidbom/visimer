// Tests the folder mermaid of our package as Mavalonia uses it: in a JavaScript engine that isn't a browser and has no functions of its own.
// Run it with node --experimental-vm-modules --test compze/test/mermaid.test.mjs, after compze/build.mjs.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { test } from 'node:test'
import { createContext, runInContext, SourceTextModule } from 'node:vm'

const folder = new URL('../dist/mermaid/', import.meta.url)
const sizeOf = (name) => statSync(new URL(name, folder)).size

// All that Mavalonia adds to the JavaScript language itself, without what its engine, Jint, lacks of that.
const whatMavaloniaSupplies = `
  var console = { log() {}, warn() {}, error() {}, debug() {}, info() {} }
  var performance = { now: () => Date.now() }
  var setTimeout = (action) => { Promise.resolve().then(action); return 0 }
  var clearTimeout = () => {}
  var queueMicrotask = (action) => { Promise.resolve().then(action) }
  var structuredClone = (value) => JSON.parse(JSON.stringify(value))
  delete globalThis.WebAssembly
  delete Error.captureStackTrace
  delete Error.stackTraceLimit
`

const load = async () => {
  const context = createContext({}, { codeGeneration: { strings: false, wasm: false } })
  runInContext(whatMavaloniaSupplies, context)
  const modules = new Map()
  const moduleOf = (specifier) => {
    const name = specifier.replace('./', '')
    if (!modules.has(name)) {
      const source = readFileSync(new URL(name, folder), 'utf8')
      modules.set(name, new SourceTextModule(source, { context, identifier: name, importModuleDynamically: evaluated }))
    }
    return modules.get(name)
  }
  const evaluated = async (specifier) => {
    const module = moduleOf(specifier)
    if (module.status === 'unlinked') await module.link(moduleOf)
    await module.evaluate()
    return module
  }
  const { namespace } = await evaluated('./mermaid.js')
  return { namespace, mermaid: namespace.mermaid, sizeOfLoaded: () => [...modules.keys()].reduce((sum, name) => sum + sizeOf(name), 0) }
}

// One of each type, under the id that Mermaid has for the type, and a text that is in the drawing.
const diagrams = {
  agentflow: ['Search', 'agentflow LR\n  A[Plan] --> B[Search]'],
  architecture: ['Database', 'architecture-beta\n  group shop(cloud)[Shop]\n  service web(server)[Server] in shop\n  service data(database)[Database] in shop\n  web:R --> L:data'],
  block: ['Database', 'block\n  columns 2\n  a["Server"] b["Database"]\n  a --> b'],
  c4: ['Customer', 'C4Context\n  Person(customer, "Customer")\n  System(shop, "Shop")\n  Rel(customer, shop, "Orders from")'],
  c4beta: ['Customer', 'c4-beta\n  person customer "Customer"\n  softwareSystem shop "Shop"\n  customer --> shop'],
  classDiagram: ['Order', 'classDiagram\n  class Order {\n    +total() Money\n  }\n  Customer --> Order : places'],
  cynefin: ['Pack it', 'cynefin-beta\n  complex\n    "New market"\n  clear\n    "Pack it"'],
  er: ['ORDER', 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER {\n    int id PK\n  }'],
  eventmodeling: ['ItemAdded', 'eventmodeling\n  tf 01 ui Cart\n  tf 02 cmd AddItem\n  tf 03 evt ItemAdded'],
  'flowchart-elk': ['Send', 'flowchart-elk LR\n  A[Order] --> B[Send]'],
  'flowchart-v2': ['Send', 'flowchart LR\n  A[Order] --> B{Paid?}\n  B -->|Yes| C[Send]'],
  gantt: ['Design', 'gantt\n  dateFormat YYYY-MM-DD\n  section Build\n    Design : design, 2027-01-04, 5d\n    Code : after design, 10d'],
  gitGraph: ['feature', 'gitGraph\n  commit\n  branch feature\n  commit\n  checkout main\n  merge feature'],
  info: ['v', 'info'],
  ishikawa: ['Late', 'ishikawa-beta\n  Late\n    Shop\n      Out of stock'],
  journey: ['Pay', 'journey\n  section Order\n    Find: 4: Customer\n    Pay: 2: Customer'],
  json: ['Shop', 'json\n{ "name": "Shop", "books": 40 }'],
  kanban: ['Test', 'kanban\n  todo[To do]\n    write[Write]\n  doing[Doing]\n    test[Test]'],
  mindmap: ['Orders', 'mindmap\n  root((Shop))\n    Customers\n    Orders'],
  packet: ['Source', 'packet\n  0-15: "Source"\n  16-31: "Destination"'],
  pie: ['Paid', 'pie\n  "Paid" : 70\n  "Open" : 30'],
  quadrantChart: ['Search', 'quadrantChart\n  x-axis Little work --> Much work\n  Search: [0.3, 0.8]'],
  radar: ['Speed', 'radar-beta\n  axis speed["Speed"], price["Price"], quality["Quality"]\n  curve ours["Ours"]{4, 3, 5}'],
  railroad: ['Hello', 'railroad-beta\n  greeting = sequence(terminal("Hello"), nonterminal("name")) ;'],
  railroadAbnf: ['Hello', 'railroad-abnf-beta\n  greeting = "Hello" name ;'],
  railroadEbnf: ['Hello', 'railroad-ebnf-beta\n  greeting = "Hello" , name ;'],
  railroadPeg: ['Hello', 'railroad-peg-beta\n  greeting <- "Hello" name ;'],
  requirement: ['fast', 'requirementDiagram\n  requirement fast {\n    id: 1\n    text: Answers in a second\n    risk: high\n    verifymethod: test\n  }'],
  sankey: ['Paid', 'sankey-beta\nOrders,Paid,70\nOrders,Open,30'],
  sequence: ['Confirm', 'sequenceDiagram\n  Customer->>Shop: Order\n  Shop-->>Customer: Confirm'],
  stateDiagram: ['Paid', 'stateDiagram-v2\n  [*] --> Open\n  Open --> Paid : pay'],
  swimlane: ['Send', 'swimlane LR\n  subgraph Customer\n    A[Order]\n  end\n  subgraph Shop\n    B[Send]\n  end\n  A --> B'],
  timeline: ['Diagrams', 'timeline\n  2025 : First version\n  2026 : Diagrams'],
  treeView: ['Shop.cs', 'treeView-beta\n  "src"\n    "Shop.cs"'],
  treemap: ['Books', 'treemap-beta\n  "Shop"\n    "Books": 40\n    "Music": 20'],
  usecase: ['Pay', 'usecase-beta\n  actor Customer\n  Customer --> "Pay"'],
  venn: ['Popular', 'venn-beta\n  set A["Fast"]\n  set B["Cheap"]\n  union A,B["Popular"]'],
  wardley: ['Website', 'wardley-beta\n  anchor Customer [0.9, 0.6]\n  component Website [0.6, 0.5]\n  Customer -> Website'],
  xychart: ['Feb', 'xychart-beta\n  x-axis [Jan, Feb, Mar]\n  bar [30, 55, 80]'],
  yaml: ['Shop', 'yaml\nname: Shop\nbooks: 40'],
  zenuml: ['Order', 'zenuml\n  Customer->Shop: Order'],
}

test('exports mermaid alone', async () => {
  const { namespace } = await load()
  assert.deepEqual(Object.keys(namespace), ['mermaid'])
})

test('has a diagram here for each type that Mermaid has', async () => {
  const { mermaid } = await load()
  // These two aren't types: what Mermaid draws for an error, and for front matter that doesn't end.
  const types = Array.from(mermaid.getRegisteredDiagramsMetadata(), ({ id }) => id).filter((id) => !['error', '---'].includes(id))
  assert.deepEqual(Object.keys(diagrams).sort(), types.sort())
})

for (const [type, [text, source]] of Object.entries(diagrams))
  test(`${type}: draws it, and loads only a part of Mermaid for that`, async () => {
    const { mermaid, sizeOfLoaded } = await load()
    for (const theme of ['default', 'dark']) {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme })
      assert.equal(mermaid.detectType(source), type)
      const { svg } = await mermaid.render('diagram', source)
      assert.match(svg, /^<svg[\s\S]*<\/svg>$/)
      assert.ok(svg.replace(/<style[\s\S]*?<\/style>/g, '').includes(text), svg)
    }
    const sizeOfAll = readdirSync(folder).reduce((sum, name) => sum + sizeOf(name), 0)
    assert.ok(sizeOfLoaded() < sizeOfAll / 3, `loaded ${sizeOfLoaded()} of ${sizeOfAll} bytes`)
  })
