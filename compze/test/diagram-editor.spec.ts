// Tests the finished editor as an application uses it: through what it calls, and the messages that it gets.
import { expect, test as base, type Locator, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { MermaidLike } from '@visimer/dom'
import { testOf } from './page'

type Looks = { theme: string; background: string; fontFamily?: string }
type Message = { kind: string; source?: string; previous?: string; edit?: number; error?: string | null; isWritten?: boolean; wasOpen?: boolean }
type Edited = Required<Pick<Message, 'source' | 'previous' | 'edit'>>

declare const Visimer: { mermaid: MermaidLike }
declare global {
  interface Window {
    messages: Message[]
    active?: Element | null
    invokeCSharpAction: (message: string) => void
    diagramEditor: {
      open(source: string, looks: Looks): void
      setSource(source: string): void
      setLooks(looks: Looks): void
      setHistory(history: { canUndo: boolean; canRedo: boolean }): void
      setError(error: string | null): void
      finishLabel(): Promise<void>
      closeDialog(): Promise<void>
    }
  }
}

const test = testOf('compze/dist/diagram-editor.html').extend<{ application: void }>({
  // Playwright sets this up before the page above is opened.
  context: async ({ context }, use) => {
    await context.addInitScript(() => {
      window.messages = []
      window.invokeCSharpAction = (message) => window.messages.push(JSON.parse(message))
    })
    await use(context)
  },
})

const light = { theme: 'default', background: '#ffffff' }
const dark = { theme: 'dark', background: '#1e1e1e' }

const messages = (page: Page) => page.evaluate(() => window.messages)
const kinds = async (page: Page, ...wanted: string[]) => (await messages(page)).map(({ kind }) => kind).filter((kind) => wanted.includes(kind))
const edits = async (page: Page) => (await messages(page)).filter(({ kind }) => kind === 'edited') as Edited[]
const sourceIn = async (page: Page) => (await edits(page)).at(-1)?.source
const drawings = async (page: Page) => (await messages(page)).filter(({ kind }) => kind === 'drawn')

const open = async (page: Page, source: string, looks: Looks = light) => {
  await page.evaluate(([source, looks]) => window.diagramEditor.open(source, looks), [source, looks] as const)
  await expect.poll(() => drawings(page)).toHaveLength(1)
}

const button = (page: Page, name: string) => page.locator('#bar').getByRole('button', { name, exact: true })
const drawn = (page: Page, text: string) => page.locator('.mw-svg-host > svg').getByText(text, { exact: true }).first()
const buttonsIn = (page: Page) => page.locator('#bar button:visible').evaluateAll((all) => all.map((it) => it.textContent || it.getAttribute('title')))

const middleOf = async (it: Locator) => {
  const { x, y, width, height } = (await it.boundingBox())!
  return [x + width / 2, y + height / 2] as const
}
const drag = async (page: Page, from: Locator, to: Locator) => {
  const [start, end] = [await middleOf(from), await middleOf(to)]
  await page.mouse.move(...start)
  await page.mouse.down()
  await page.mouse.move(...end, { steps: 5 })
  await page.mouse.up()
}

const adding = [
  { source: 'classDiagram\n  class A\n', add: 'Class', expected: 'classDiagram\n  class A\n  class Named {\n  }\n' },
  { source: 'sequenceDiagram\n  participant A\n', add: 'Participant', expected: 'sequenceDiagram\n  participant A\n  participant Named\n' },
  { source: 'sequenceDiagram\n  participant A\n', add: 'Actor', expected: 'sequenceDiagram\n  participant A\n  actor Named\n' },
  { source: 'stateDiagram-v2\n  A --> B\n', add: 'State', expected: 'stateDiagram-v2\n  A --> B\n  s1: Named\n' },
  { source: 'erDiagram\n  A ||--o{ B : has\n', add: 'Entity', expected: 'erDiagram\n  A ||--o{ B : has\n  Named {\n    string id\n  }\n' },
  { source: 'flowchart LR\n  A --> B\n', add: 'Box', expected: 'flowchart LR\n  A --> B\n  C[Named]\n' },
]

for (const { source, add, expected } of adding)
  test(`${add}: adds one, ready to be named`, async ({ page }) => {
    await open(page, source)
    await button(page, add).click()
    await expect(page.locator('#canvas [contenteditable="true"]')).toBeFocused()
    await page.keyboard.type('Named')
    await page.keyboard.press('Enter')

    await expect.poll(() => sourceIn(page)).toBe(expected)
    await expect(drawn(page, 'Named')).toBeVisible()
    expect((await drawings(page)).filter(({ error }) => error)).toEqual([])
  })

for (const { source, add } of [
  { source: 'classDiagram', add: 'Class' },
  { source: 'classDiagram\n  direction LR\n', add: 'Class' },
  { source: 'sequenceDiagram', add: 'Participant' },
  { source: 'sequenceDiagram\n  autonumber\n', add: 'Participant' },
  { source: 'stateDiagram-v2', add: 'State' },
  { source: 'stateDiagram-v2\n  direction LR\n', add: 'State' },
  { source: 'erDiagram', add: 'Entity' },
  { source: 'flowchart LR', add: 'Box' },
])
  test(`${add}: adds the first one to ${JSON.stringify(source)}`, async ({ page }) => {
    await open(page, source)
    await button(page, add).click()
    await page.locator('#canvas [contenteditable="true"]').waitFor()
    await page.keyboard.type('First')
    await page.keyboard.press('Enter')
    await expect(drawn(page, 'First')).toBeVisible()
    expect((await drawings(page)).at(-1)!.error).toBeNull()
  })

test('Box: adds one of another shape', async ({ page }) => {
  await open(page, 'flowchart LR\n  A --> B\n')
  await button(page, 'Add a box of another shape').click()
  await button(page, 'Diamond').click()
  await expect(button(page, 'Diamond')).toBeHidden()
  await page.locator('#canvas [contenteditable="true"]').waitFor()
  await page.keyboard.type('Sure?')
  await page.keyboard.press('Enter')
  await expect.poll(() => sourceIn(page)).toBe('flowchart LR\n  A --> B\n  C{Sure?}\n')
})

// Visimer writes some names at the pause, but doesn't draw before the end.
const typeALongNameWithAPause = async (page: Page) => {
  await page.keyboard.type('With')
  await page.waitForTimeout(500)
  await page.keyboard.type('AVeryLongNameThatNeedsMuchMoreRoomThanTheOthers')
}

// How much the drawing is zoomed, and how far it reaches outside the canvas.
const drawingIn = (page: Page) =>
  page.evaluate(() => {
    const svg = document.querySelector<SVGSVGElement>('.mw-svg-host > svg')!
    const drawing = svg.getBoundingClientRect()
    const canvas = document.querySelector('#canvas')!.getBoundingClientRect()
    return {
      zoom: drawing.width / svg.viewBox.baseVal.width,
      outside: Math.max(0, canvas.left - drawing.left, canvas.top - drawing.top, drawing.right - canvas.right, drawing.bottom - canvas.bottom),
    }
  })

for (const { add, source } of [
  { add: 'Class', source: 'classDiagram\n  class Dog\n  class Cat\n  class Horse\n  class Cow\n' },
  { add: 'Participant', source: 'sequenceDiagram\n  Alice->>Bob: Hello\n  Bob-->>Alice: Hi\n' },
  { add: 'State', source: 'stateDiagram-v2\n  Idle --> Busy: start\n  Busy --> Idle\n' },
  { add: 'Entity', source: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n' },
  { add: 'Box', source: 'flowchart TD\n  A --> B\n  B --> C\n' },
]) {
  test(`${add}: keeps the whole diagram in view when one is added and named`, async ({ page }) => {
    await page.setViewportSize({ width: 520, height: 560 })
    await open(page, source)
    const before = await drawingIn(page)
    expect(before.outside).toBe(0)

    await button(page, add).click()
    await page.locator('#canvas [contenteditable="true"]').waitFor()
    const added = await drawingIn(page)
    expect(added.outside).toBe(0)
    expect(added.zoom).toBeLessThan(0.99 * before.zoom)

    await typeALongNameWithAPause(page)
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await drawingIn(page)).zoom).toBeLessThan(0.99 * added.zoom)
    expect((await drawingIn(page)).outside).toBe(0)
  })

  test(`${add}: keeps the zoom when one is added while a part of the diagram is in view`, async ({ page }) => {
    await page.setViewportSize({ width: 520, height: 560 })
    await open(page, source)
    for (let i = 0; i < 3; i++) await page.getByTitle('Zoom in').click()
    const before = await drawingIn(page)
    expect(before.outside).toBeGreaterThan(0)

    await button(page, add).click()
    await page.locator('#canvas [contenteditable="true"]').waitFor()
    await page.keyboard.type('Named')
    await page.keyboard.press('Enter')
    await expect(drawn(page, 'Named')).toBeVisible()
    expect((await drawingIn(page)).zoom).toBeCloseTo(before.zoom, 3)
  })
}

test('Box: leaves the view alone once the name is left as it is', async ({ page }) => {
  await page.setViewportSize({ width: 520, height: 560 })
  await open(page, 'flowchart TD\n  A --> B\n  B --> C\n')
  await button(page, 'Box').click()
  await page.locator('#canvas [contenteditable="true"]').waitFor()
  await page.keyboard.press('Escape')
  const added = await drawingIn(page)
  // Moves the drawing partly out of view.
  await page.mouse.move(20, 540)
  await page.mouse.down()
  await page.mouse.move(220, 540, { steps: 5 })
  await page.mouse.up()
  const { outside } = await drawingIn(page)
  expect(outside).toBeGreaterThan(100)

  await page.evaluate(() => window.diagramEditor.setSource('flowchart TD\n  A --> B\n  B --> C\n  D[New box] --> C\n'))
  await expect.poll(async () => (await drawings(page)).length).toBe(3)
  expect((await drawingIn(page)).zoom).toBeCloseTo(added.zoom, 3)
  expect((await drawingIn(page)).outside).toBeGreaterThan(0)
})

test('Box: keeps the zoom when there is room for one more', async ({ page }) => {
  await open(page, 'flowchart TD\n  A --> B\n  B --> C\n')
  for (let i = 0; i < 2; i++) await page.getByTitle('Zoom out').click()
  const before = await drawingIn(page)
  await button(page, 'Box').click()
  await page.locator('#canvas [contenteditable="true"]').waitFor()
  const added = await drawingIn(page)
  expect(added.outside).toBe(0)
  expect(added.zoom).toBeCloseTo(before.zoom, 3)
})

for (const { type, source, connected } of [
  { type: 'class', source: 'classDiagram\n  class Aa\n  class Bb\n', connected: /Aa --> Bb/ },
  { type: 'state', source: 'stateDiagram-v2\n  Aa\n  Bb\n', connected: /Aa --> Bb/ },
  { type: 'er', source: 'erDiagram\n  Aa\n  Bb\n', connected: /Aa \|\|--o\{ Bb/ },
  { type: 'flowchart', source: 'flowchart LR\n  Aa\n  Bb\n', connected: /Aa --> Bb/ },
  { type: 'swimlane', source: 'swimlane LR\n  subgraph one [One]\n    Aa\n  end\n  subgraph two [Two]\n    Bb\n  end\n', connected: /Aa --> Bb/ },
  { type: 'usecase', source: 'usecase\nactor Aa("Aa")\nsystemBoundary Shop["Shop"]\n  Bb("Bb")\nend\n', connected: /Aa --> Bb/ },
  { type: 'c4beta', source: 'c4-beta container\nperson Aa "Aa"\nsoftwareSystem Bb "Bb"\n', connected: /Aa --> Bb/ },
  { type: 'wardley', source: 'wardley\n  component Aa [0.60, 0.40]\n  component Bb [0.30, 0.75]\n', connected: /Aa -> Bb/ },
])
  test(`Connect: connects two by dragging, in a diagram of the type ${type}`, async ({ page }) => {
    await open(page, source)
    await expect(button(page, 'Connect')).toHaveAttribute('aria-pressed', 'false')
    await button(page, 'Connect').click()
    await expect(button(page, 'Connect')).toHaveAttribute('aria-pressed', 'true')
    await drag(page, drawn(page, 'Aa'), drawn(page, 'Bb'))
    await expect.poll(() => sourceIn(page)).toMatch(connected)

    await button(page, 'Connect').click()
    await expect(button(page, 'Connect')).toHaveAttribute('aria-pressed', 'false')
    const { length } = await edits(page)
    await drag(page, drawn(page, 'Bb'), drawn(page, 'Aa'))
    await page.evaluate(() => window.diagramEditor.finishLabel())
    expect(await edits(page)).toHaveLength(length)
  })

test("Connect: displays why Visimer doesn't connect a box that two lanes mention", async ({ page }) => {
  const source = 'swimlane LR\n  subgraph one [One]\n    Aa --> Bb\n  end\n  subgraph two [Two]\n    Bb\n  end\n'
  const refusal = page.getByText('Cannot connect these safely. Edit the diagram source instead.')
  await open(page, source)
  const connect = async () => {
    await button(page, 'Connect').click()
    await drag(page, drawn(page, 'Aa'), drawn(page, 'Bb'))
    await expect(refusal).toBeVisible()
    await button(page, 'Connect').click()
  }
  await connect()
  await expect(refusal).toBeHidden({ timeout: 10_000 })
  // The application's errors hide those of Visimer, but not this.
  await page.evaluate(() => window.diagramEditor.setError(null))
  await connect()
  await page.evaluate(() => window.diagramEditor.finishLabel())
  expect(await edits(page)).toEqual([])
})

for (const { source, expected } of [
  { source: 'classDiagram\n  class A\n', expected: 'classDiagram\n  direction LR\n  class A\n' },
  { source: 'stateDiagram-v2\n  A --> B\n', expected: 'stateDiagram-v2\n  direction LR\n  A --> B\n' },
  { source: 'flowchart TD\n  A --> B\n', expected: 'flowchart LR\n  A --> B\n' },
  { source: 'swimlane TD\n  subgraph A\n    B\n  end\n', expected: 'swimlane LR\n  subgraph A\n    B\n  end\n' },
])
  test(`Direction: changes that of ${source.split('\n')[0]}`, async ({ page }) => {
    await open(page, source)
    await button(page, 'Top to bottom').click()
    await button(page, 'Left to right').click()
    await expect.poll(() => sourceIn(page)).toBe(expected)
    await expect(page.locator('#bar button:visible', { hasText: 'Left to right' })).toBeEnabled()
    await expect(button(page, 'Top to bottom')).toBeHidden()
  })

test('Numbered messages: turns the numbers on and off', async ({ page }) => {
  await open(page, 'sequenceDiagram\n  A->>B: Hi\n')
  const numbered = button(page, 'Numbered messages')
  await numbered.click()
  await expect.poll(() => sourceIn(page)).toBe('sequenceDiagram\n  autonumber\n  A->>B: Hi\n')
  await expect(numbered).toHaveAttribute('aria-pressed', 'true')
  await numbered.click()
  await expect.poll(() => sourceIn(page)).toBe('sequenceDiagram\n  A->>B: Hi\n')
  await expect(numbered).toHaveAttribute('aria-pressed', 'false')
})

for (const [theme, looks] of Object.entries({ light, dark }))
  for (const { name, source, press } of [
    { name: 'Connect', source: 'flowchart LR\n  A\n', press: (page: Page) => button(page, 'Connect').click() },
    { name: 'Numbered messages', source: 'sequenceDiagram\n  A->>B: Hi\n', press: (page: Page) => button(page, 'Numbered messages').click() },
    {
      name: 'Left to right',
      source: 'flowchart LR\n  A\n',
      press: async (page: Page) => {
        await page.getByTitle('Direction').click()
        await page.locator('#bar [popover]').getByText('Left to right').hover()
      },
    },
  ])
    test(`${name}: can be read while it is pressed and the pointer is on it, in the ${theme} theme`, async ({ page }) => {
      await open(page, source, looks)
      await press(page)
      const pressed = page.locator('#bar button[aria-pressed="true"]:hover')
      await expect(pressed).toHaveText(name)
      await expect(pressed).toHaveCSS('color', 'rgb(255, 255, 255)')
      await expect(pressed).toHaveCSS('background-color', 'rgb(99, 102, 241)')
    })

test('the buttons are those for the type of the diagram, also when that changes', async ({ page }) => {
  const undoAndRedo = ['Undo (Ctrl+Z)', 'Redo (Ctrl+Y)']
  await open(page, 'pie\n  "A" : 1\n')
  expect(await buttonsIn(page)).toEqual(undoAndRedo)
  for (const [source, ...expected] of [
    ['classDiagram\n  class A', 'Class', 'Connect', 'Top to bottom'],
    ['sequenceDiagram\n  A->>B: Hi', 'Participant', 'Actor', 'Numbered messages'],
    ['stateDiagram-v2\n  direction RL\n  A --> B', 'State', 'Connect', 'Right to left'],
    ['erDiagram\n  A', 'Entity', 'Connect'],
    ['flowchart BT\n  A', 'Box', 'Add a box of another shape', 'Connect', 'Bottom to top'],
    ['gantt\n  A : 2026-01-01, 1d'],
    ['swimlane RL\n  subgraph A\n    B\n  end', 'Connect', 'Right to left'],
    ['agentflow LR\n  flow a["A"]\n    b["B"]\n  end'],
    ['usecase\nactor A', 'Connect'],
    ['c4-beta container\nperson a "A"', 'Connect'],
    ['wardley\n  component A [0.60, 0.40]', 'Connect'],
    ['json\n{"a": 1}'],
    [''],
  ]) {
    await page.evaluate((source) => window.diagramEditor.setSource(source), source)
    await expect.poll(() => buttonsIn(page)).toEqual([...undoAndRedo, ...expected])
  }
  expect(await edits(page)).toEqual([])
})

test('Connect ends when the diagram becomes one of a type without it', async ({ page }) => {
  await open(page, 'flowchart LR\n  A\n')
  await button(page, 'Connect').click()
  await page.evaluate(() => window.diagramEditor.setSource('sequenceDiagram\n  A->>B: Hi\n'))
  await expect(button(page, 'Participant')).toBeEnabled()
  await page.evaluate(() => window.diagramEditor.setSource('flowchart LR\n  A\n'))
  await expect(button(page, 'Connect')).toHaveAttribute('aria-pressed', 'false')
})

test('nothing can be added while the source has an error', async ({ page }) => {
  await open(page, 'classDiagram\n  class A {\n')
  expect((await drawings(page))[0].error).toContain('Unclosed class body')
  await expect(button(page, 'Class')).toBeDisabled()
  await expect(button(page, 'Connect')).toBeDisabled()
  await expect(button(page, 'Top to bottom')).toBeDisabled()
  await page.evaluate(() => window.diagramEditor.setSource('classDiagram\n  class A {\n  }\n'))
  await expect(button(page, 'Class')).toBeEnabled()
  expect((await drawings(page)).at(-1)!.error).toBeNull()
})

test('Undo and Redo ask the application, by button and by key', async ({ page }) => {
  await open(page, 'flowchart LR\n  A --> B\n')
  const undo = button(page, 'Undo (Ctrl+Z)')
  const redo = button(page, 'Redo (Ctrl+Y)')
  await expect(undo).toBeDisabled()
  await expect(redo).toBeDisabled()

  await button(page, 'Box').click()
  await page.locator('#canvas [contenteditable="true"]').waitFor()
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.diagramEditor.setHistory({ canUndo: true, canRedo: false }))
  await expect(redo).toBeDisabled()
  await undo.click()
  await expect.poll(() => kinds(page, 'undo', 'redo')).toEqual(['undo'])

  await page.evaluate(() => window.diagramEditor.setHistory({ canUndo: false, canRedo: true }))
  await expect(undo).toBeDisabled()
  await redo.click()
  await expect.poll(() => kinds(page, 'undo', 'redo')).toEqual(['undo', 'redo'])

  for (const key of ['Control+z', 'Control+y', 'Control+Shift+z']) await page.keyboard.press(key)
  await expect.poll(() => kinds(page, 'undo', 'redo')).toEqual(['undo', 'redo', 'undo', 'redo', 'redo'])
  // Visimer's own history isn't used.
  expect(await edits(page)).toHaveLength(1)
})

test('Undo takes in what is being typed first', async ({ page }) => {
  await open(page, 'flowchart LR\n  A[Old] --> B\n')
  await page.evaluate(() => window.diagramEditor.setHistory({ canUndo: true, canRedo: false }))
  await drawn(page, 'Old').dblclick()
  await page.keyboard.type('New')
  await button(page, 'Undo (Ctrl+Z)').click()
  await expect.poll(() => kinds(page, 'undo')).toEqual(['undo'])
  expect((await messages(page)).filter(({ kind }) => ['edited', 'undo'].includes(kind)).map(({ kind, source }) => source ?? kind)).toEqual([
    'flowchart LR\n  A[New] --> B\n',
    'undo',
  ])
})

for (const { type, source, isWrittenAtPauses = false } of [
  { type: 'class', source: 'classDiagram\n  class Old\n' },
  { type: 'sequence', source: 'sequenceDiagram\n  Old->>B: Hi\n' },
  { type: 'state', source: 'stateDiagram-v2\n  s1: Old\n', isWrittenAtPauses: true },
  { type: 'er', source: 'erDiagram\n  Old\n' },
  { type: 'flowchart', source: 'flowchart LR\n  A[Old] --> B\n', isWrittenAtPauses: true },
  { type: 'swimlane', source: 'swimlane LR\n  subgraph one [One]\n    A[Old] --> B\n  end\n', isWrittenAtPauses: true },
  { type: 'usecase', source: 'usecase\nactor A("Old")\n' },
  { type: 'eventmodeling', source: 'eventmodeling\n  tf 01 cmd Old\n' },
  { type: 'c4beta', source: 'c4-beta container\nperson a "Old"\n' },
  { type: 'json', source: 'json\n{"name": "Old"}\n' },
  { type: 'yaml', source: 'yaml\nname: Old # kept\n' },
  { type: 'treeview', source: 'treeView\n  Old/\n    b.ts\n' },
  { type: 'ishikawa', source: 'ishikawa\n  Problem\n  Old\n    Cause\n' },
  { type: 'venn', source: 'venn\n  set A["Old"]\n  set B["B"]\n' },
  { type: 'wardley', source: 'wardley\n  component Old [0.60, 0.40]\n' },
  { type: 'cynefin', source: 'cynefin\n  complex\n    "Old"\n' },
  { type: 'railroad', source: 'railroad-ebnf\nrule = "Old" ;\n' },
  { type: 'agentflow', source: 'agentflow LR\n  a["Old"]\n', isWrittenAtPauses: true },
  { type: 'zenuml', source: 'zenuml\n  Aa\n  Bb\n  Aa->Bb: Old\n' },
])
  test(`${type}: a name typed with pauses is one edit, and the next name another`, async ({ page }) => {
    await open(page, source)
    const rename = async (from: string, ...parts: string[]) => {
      const { length } = await edits(page)
      const { length: drawingsBefore } = await drawings(page)
      await drawn(page, from).dblclick()
      await page.locator('#canvas [contenteditable="true"]').waitFor()
      await page.keyboard.press('Control+a')
      for (const [index, part] of parts.entries()) {
        await page.keyboard.type(part)
        if (isWrittenAtPauses) await expect.poll(async () => (await edits(page)).length).toBeGreaterThan(length + index)
        else await page.waitForTimeout(500)
      }
      await page.keyboard.type('x')
      await page.keyboard.press('Enter')
      await expect.poll(async () => (await drawings(page)).length).toBeGreaterThan(drawingsBefore)
      await expect(drawn(page, parts.join('') + 'x')).toBeVisible()
      // Visimer takes a press within 120 ms of a drawing as meant for the drawing before it.
      await page.waitForTimeout(150)
      return (await edits(page)).slice(length)
    }
    const first = await rename('Old', 'New', 'Name')
    const second = await rename('NewNamex', 'Other')
    expect(first).toHaveLength(isWrittenAtPauses ? 3 : 1)
    expect(second).toHaveLength(isWrittenAtPauses ? 2 : 1)
    expect(new Set(first.map(({ edit }) => edit)).size).toBe(1)
    expect(new Set(second.map(({ edit }) => edit)).size).toBe(1)
    expect(second[0].edit).not.toBe(first[0].edit)

    const all = [...first, ...second]
    expect(all.map(({ previous }) => previous)).toEqual([source, ...all.map(({ source }) => source).slice(0, -1)])
  })

test('adding and naming are two edits', async ({ page }) => {
  await open(page, 'classDiagram\n  class A\n')
  await button(page, 'Class').click()
  await page.locator('#canvas [contenteditable="true"]').waitFor()
  await page.keyboard.type('Named')
  await page.keyboard.press('Enter')
  await expect(drawn(page, 'Named')).toBeVisible()
  const numbers = (await edits(page)).map(({ edit }) => edit)
  expect(numbers[0]).not.toBe(numbers[1])
  expect(new Set(numbers).size).toBe(2)
})

// The buttons that Visimer itself has for a selected item.
type Adding = {
  name: string
  source: string
  // What Visimer asks for before it adds.
  choose?: (page: Page) => Promise<void>
  expected: string
  size?: { width: number; height: number }
  hasRoom?: boolean
}
const nameTheProperty = async (page: Page) => {
  await expect(page.getByLabel('Property name')).toBeFocused()
  await page.keyboard.type('city')
  await page.keyboard.press('Enter')
}
const besideTheSelected: Adding[] = [
  { name: 'Add connected shape', source: 'flowchart LR\n  Aa --> Bb\n', expected: 'flowchart LR\n  Aa --> Bb\n  Aa --> n1[Named]\n' },
  { name: 'Add child (Tab)', source: 'mindmap\n  Root\n    Aa\n    Bb\n', expected: 'mindmap\n  Root\n    Aa\n      Named\n    Bb\n' },
  { name: 'Add sibling (Shift+Enter)', source: 'mindmap\n  Root\n    Aa\n    Bb\n', expected: 'mindmap\n  Root\n    Aa\n    Named\n    Bb\n' },
  {
    name: 'Add task below',
    source: 'gantt\n  dateFormat YYYY-MM-DD\n  Aa :a1, 2026-01-01, 3d\n  Bb :b1, after a1, 2d\n',
    expected: 'gantt\n  dateFormat YYYY-MM-DD\n  Aa :a1, 2026-01-01, 3d\n  Named :3d\n  Bb :b1, after a1, 2d\n',
    size: { width: 1200, height: 200 },
    hasRoom: true, // The margin around the drawing is higher than a task.
  },
  {
    name: 'Add card below',
    source: 'kanban\n  Todo\n    c1[Aa]\n    c2[Bb]\n',
    expected: 'kanban\n  Todo\n    c1[Aa]\n    [Named]\n    c2[Bb]\n',
    size: { width: 520, height: 400 },
  },
  { name: 'Add event', source: 'timeline\n  2020 : Aa\n  2021 : Bb\n', expected: 'timeline\n  2020 : Aa\n       : Named\n  2021 : Bb\n' },
  {
    name: 'Add step in lane',
    source: 'swimlane LR\n  subgraph one [Aa]\n    B\n  end\n',
    expected: 'swimlane LR\n  subgraph one [Aa]\n    B\n    step1[Named]\n  end\n',
  },
  {
    name: 'Add lane with step',
    source: 'swimlane LR\n  subgraph one [Aa]\n    B\n  end\n',
    expected: 'swimlane LR\n  subgraph one [Aa]\n    B\n  end\n  subgraph lane1 [Named]\n    step1[New step]\n  end\n',
  },
  { name: 'Add actor', source: 'usecase\nactor A("Aa")\nactor B("Bb")\n', expected: 'usecase\nactor A("Aa")\nactor NewActor("Named")\nactor B("Bb")\n' },
  {
    name: 'Add use case',
    source: 'usecase\nsystemBoundary Shop["Aa"]\n  Pay("Bb")\nend\n',
    expected: 'usecase\nsystemBoundary Shop["Aa"]\n  Pay("Bb")\n  NewUseCase("Named")\nend\n',
  },
  {
    name: 'Add independent frame',
    source: 'eventmodeling\n  tf 01 ui Bb\n  tf 02 cmd Aa\n',
    choose: (page) => page.locator('#canvas').getByTitle('Add independent event', { exact: true }).click(),
    expected: 'eventmodeling\n  tf 01 ui Bb\n  tf 02 cmd Aa\n  rf 03 evt Named\n',
  },
  {
    name: 'Add similar element',
    source: 'c4-beta container\nperson a "Aa"\nperson b "Bb"\n',
    expected: 'c4-beta container\nperson a "Aa"\nperson newPerson "Named"\nperson b "Bb"\n',
  },
  {
    name: 'Add element inside',
    source: 'c4-beta container\nsoftwareSystem a "Aa" {\n  container b "Bb"\n}\n',
    expected: 'c4-beta container\nsoftwareSystem a "Aa" {\n  container b "Bb"\n  container newContainer "Named"\n}\n',
  },
  { name: 'Add property', source: 'json\n{"Aa": {"b": 1}}\n', choose: nameTheProperty, expected: 'json\n{"Aa": {"b": 1, "city": "Named"}}\n' },
  { name: 'Add property', source: 'yaml\nAa:\n  b: 1\n', choose: nameTheProperty, expected: 'yaml\nAa:\n  b: 1\n  city: "Named"\n' },
  { name: 'Add item', source: 'yaml\nAa:\n  - b\n', expected: 'yaml\nAa:\n  - b\n  - "Named"\n' },
  { name: 'Add child (Tab)', source: 'treeView\n  Aa/\n    b.ts\n', expected: 'treeView\n  Aa/\n    b.ts\n    Named\n', size: { width: 320, height: 250 } },
  { name: 'Add sibling (Shift+Enter)', source: 'treeView\n  root/\n    Aa\n    b.ts\n', expected: 'treeView\n  root/\n    Aa\n    Named\n    b.ts\n', size: { width: 320, height: 280 } },
  { name: 'Add subcause (Tab)', source: 'ishikawa\n  Problem\n  Aa\n  Bb\n', expected: 'ishikawa\n  Problem\n  Aa\n    Named\n  Bb\n' },
  { name: 'Add sibling cause (Shift+Enter)', source: 'ishikawa\n  Problem\n  Aa\n  Bb\n', expected: 'ishikawa\n  Problem\n  Aa\n  Named\n  Bb\n' },
  { name: 'Add set', source: 'venn\n  set A["Aa"]\n  set B["Bb"]\n', expected: 'venn\n  set A["Aa"]\n  set Set1["Named"]\n  set B["Bb"]\n' },
  { name: 'Add overlap', source: 'venn\n  set A["Aa"]\n  set B["Bb"]\n', expected: 'venn\n  set A["Aa"]\n  set B["Bb"]\n  union A,B["Named"]\n', hasRoom: true },
  { name: 'Add component nearby', source: 'wardley\n  component Aa [0.60, 0.40]\n', expected: 'wardley\n  component Aa [0.60, 0.40]\n  component Named [0.75, 0.55]\n', hasRoom: true },
  { name: 'Add item in domain', source: 'cynefin\n  complex\n    "Aa"\n', expected: 'cynefin\n  complex\n    "Aa"\n    "Named"\n', hasRoom: true },
  { name: 'Add alternative', source: 'railroad-ebnf\nrule = "Aa" ;\n', expected: 'railroad-ebnf\nrule = "Aa" | "Named" ;\n' },
  {
    name: 'Add task in flow',
    source: 'agentflow LR\n  flow a["Aa"]\n    b["B"]\n  end\n',
    expected: 'agentflow LR\n  flow a["Aa"]\n    b["B"]\n    step1[Named]@{ shape: task }\n  end\n',
  },
  { name: 'Add participant after', source: 'zenuml\n  Aa\n  Bb\n  Aa->Bb: Hi\n', expected: 'zenuml\n  Aa\n  NewParticipant as "Named"\n  Bb\n  Aa->Bb: Hi\n' },
  { name: 'Add message after', source: 'zenuml\n  A\n  B\n  A->B: Aa\n', expected: 'zenuml\n  A\n  B\n  A->B: Aa\n  A->B: Named\n' },
]
// Some of them have the same name.
const titleOf = ({ name, source }: Adding) => `${name}, in ${source.split(/\s/)[0]}`
const addBeside = async (page: Page, { name, choose }: Adding) => {
  await page.locator('#canvas').getByTitle(name, { exact: true }).click()
  await choose?.(page)
  await page.locator('#canvas [contenteditable="true"]').waitFor()
}

for (const adding of besideTheSelected) {
  const { source, expected } = adding
  test(`${titleOf(adding)}: adding and naming are two edits`, async ({ page }) => {
    await open(page, source)
    await drawn(page, 'Aa').click()
    await addBeside(page, adding)
    await page.keyboard.type('Na')
    await page.waitForTimeout(500)
    await page.keyboard.type('med')
    await page.keyboard.press('Enter')
    await expect.poll(() => sourceIn(page)).toBe(expected)
    await expect(drawn(page, 'Named')).toBeVisible()

    const [added, ...named] = await edits(page)
    expect(added.edit).toBe(1)
    expect(new Set(named.map(({ edit }) => edit))).toEqual(new Set([2]))
    expect([added, ...named].map(({ previous }) => previous)).toEqual([source, added.source, ...named.slice(0, -1).map(({ source }) => source)])
  })
}

for (const adding of besideTheSelected) {
  const { source, size = { width: 520, height: 560 }, hasRoom } = adding
  test(`${titleOf(adding)}: keeps the whole diagram in view when one is added and named`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page, source)
    const before = await drawingIn(page)
    expect(before.outside).toBe(0)

    await drawn(page, 'Aa').click()
    await addBeside(page, adding)
    expect((await drawingIn(page)).outside).toBe(0)
    await typeALongNameWithAPause(page)
    await page.keyboard.press('Enter')
    await expect.poll(() => drawings(page)).toHaveLength(3)
    const named = await drawingIn(page)
    expect(named.outside).toBe(0)
    if (hasRoom) expect(named.zoom).toBeCloseTo(before.zoom, 3)
    else expect(named.zoom).toBeLessThan(0.99 * before.zoom)
  })

  test(`${titleOf(adding)}: keeps the zoom when one is added while a part of the diagram is in view`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page, source)
    await drawn(page, 'Aa').click()
    while (!(await drawingIn(page)).outside) await page.getByTitle('Zoom in').click()
    const before = await drawingIn(page)

    await addBeside(page, adding)
    await page.keyboard.type('Named')
    await page.keyboard.press('Enter')
    await expect(drawn(page, 'Named')).toBeVisible()
    expect((await drawingIn(page)).zoom).toBeCloseTo(before.zoom, 3)
  })
}

test('a mindmap that grows fast by Tab and Shift+Enter stays in view as a whole', async ({ page }) => {
  await page.setViewportSize({ width: 520, height: 560 })
  await open(page, 'mindmap\n  Root\n    Aa\n    Bb\n')
  const before = await drawingIn(page)
  await drawn(page, 'Aa').click()
  for (const [key, name] of [['Tab', 'First child'], ['Shift+Enter', 'Second child'], ['Shift+Enter', 'Third child'], ['Tab', 'Grandchild']]) {
    await page.keyboard.press(key)
    await page.keyboard.type(name)
    await page.keyboard.press('Enter')
  }
  await expect.poll(() => sourceIn(page)).toContain('Grandchild')
  await page.evaluate(() => window.diagramEditor.finishLabel())
  await expect(drawn(page, 'Grandchild')).toBeVisible()
  expect((await drawingIn(page)).outside).toBe(0)
  expect((await drawingIn(page)).zoom).toBeLessThan(0.99 * before.zoom)
})

test('a mindmap grows by Tab and Shift+Enter, without waiting for the drawing', async ({ page }) => {
  await open(page, 'mindmap\n  Root\n    Aa\n')
  await drawn(page, 'Aa').click()
  await page.keyboard.press('Tab')
  await page.keyboard.type('One')
  await page.keyboard.press('Tab')
  await page.keyboard.type('Two')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('Three')
  await page.keyboard.press('Enter')
  await expect.poll(() => sourceIn(page)).toBe('mindmap\n  Root\n    Aa\n      One\n        Two\n        Three\n')
  expect((await edits(page)).map(({ edit }) => edit)).toEqual([1, 2, 3, 4, 5, 6])
})

test('Undo takes in the name of what Tab has just added first', async ({ page }) => {
  await open(page, 'mindmap\n  Root\n    Aa\n')
  await page.evaluate(() => window.diagramEditor.setHistory({ canUndo: true, canRedo: false }))
  await drawn(page, 'Aa').click()
  await page.keyboard.press('Tab')
  await page.keyboard.type('One')
  await button(page, 'Undo (Ctrl+Z)').click()
  await expect.poll(() => kinds(page, 'edited', 'undo')).toEqual(['edited', 'edited', 'undo'])
  expect(await sourceIn(page)).toBe('mindmap\n  Root\n    Aa\n      One\n')
})

test('an arrow between a box outside a group and one inside it leaves both where they are', async ({ page }) => {
  const source = 'flowchart LR\n  Out[Outside]\n  subgraph G[Group]\n    In[Inside] --> Oth[Other]\n  end\n'
  await open(page, source)
  await button(page, 'Connect').click()
  await drag(page, drawn(page, 'Outside'), drawn(page, 'Inside'))
  await expect.poll(() => sourceIn(page)).toBe(source + '  Out --> In\n')
})

test('Escape takes back what was typed, as the same edit', async ({ page }) => {
  const source = 'flowchart LR\n  A[Old] --> B\n'
  await open(page, source)
  await drawn(page, 'Old').dblclick()
  await page.keyboard.type('New')
  await expect.poll(() => sourceIn(page)).toContain('New')
  await page.keyboard.press('Escape')
  await expect.poll(() => sourceIn(page)).toBe(source)
  expect(new Set((await edits(page)).map(({ edit }) => edit)).size).toBe(1)
  expect(await kinds(page, 'cancel')).toEqual([])
})

// Visimer checks a deletion before it writes it.
const deleteWhatIsSelected = (page: Page, setMeanwhile?: string) =>
  page.evaluate((source) => {
    document.querySelector('#canvas')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    if (source) window.diagramEditor.setSource(source)
    return window.diagramEditor.finishLabel()
  }, setMeanwhile)

test('another diagram that the application sets wins over an edit that is being checked', async ({ page }) => {
  await open(page, 'flowchart LR\n  A --> B\n')
  await drawn(page, 'A').click()
  await deleteWhatIsSelected(page, 'flowchart LR\n  C --> D\n')
  await expect(drawn(page, 'D')).toBeVisible()
  expect(await edits(page)).toEqual([])

  await drawn(page, 'C').click()
  await deleteWhatIsSelected(page)
  expect(await edits(page)).toMatchObject([{ source: 'flowchart LR\n  D\n', previous: 'flowchart LR\n  C --> D\n' }])
})

test('an edit that is being checked is made in the source that the application sets', async ({ page }) => {
  await open(page, 'flowchart LR\n  A --> B\n  B --> C\n')
  const set = 'flowchart LR\n  A --> B\n  B --> C\n  C --> D\n'
  await drawn(page, 'A').click()
  await deleteWhatIsSelected(page, set)
  expect(await edits(page)).toEqual([{ kind: 'edited', source: 'flowchart LR\n  B --> C\n  C --> D\n', previous: set, edit: 1 }])
  await expect(drawn(page, 'D')).toBeVisible()
  await expect(drawn(page, 'A')).toHaveCount(0)
})

test('an edit is dropped when the source that the application sets no longer has what it changes', async ({ page }) => {
  await open(page, 'flowchart LR\n  A --> B\n  B --> C\n')
  await drawn(page, 'A').click()
  await deleteWhatIsSelected(page, 'flowchart LR\n  B --> C\n  C --> D\n')
  await expect(drawn(page, 'D')).toBeVisible()
  expect(await edits(page)).toEqual([])
})

for (const { name, set, isWritten } of [
  { name: 'goes on in', set: 'flowchart LR\n  A[Old] --> B\n  B --> C\n  C --> D\n', isWritten: true },
  { name: 'ends without a change when it was removed in', set: 'flowchart LR\n  B --> C\n  C --> D\n', isWritten: false },
])
  test(`what is being typed ${name} the source that the application sets`, async ({ page }) => {
    await open(page, 'flowchart LR\n  A[Old] --> B\n  B --> C\n')
    await drawn(page, 'Old').dblclick()
    await page.keyboard.type('New')
    await page.evaluate((source) => {
      const finished = window.diagramEditor.finishLabel()
      window.diagramEditor.setSource(source)
      return finished
    }, set)
    expect((await messages(page)).filter(({ kind }) => ['edited', 'finished'].includes(kind))).toEqual([
      ...(isWritten ? [{ kind: 'edited', source: set.replace('Old', 'New'), previous: set, edit: 1 }] : []),
      { kind: 'finished', isWritten },
    ])
    await expect(page.locator('#canvas [contenteditable="true"]')).toHaveCount(0)
  })

test('tells once for each time it is asked that the label is finished', async ({ page }) => {
  await open(page, 'flowchart LR\n  A[Old] --> B\n')
  const finish = () => page.evaluate(() => window.diagramEditor.finishLabel())
  await finish()
  await drawn(page, 'Old').dblclick()
  await page.keyboard.type('New')
  await finish()
  expect((await messages(page)).filter(({ kind }) => ['edited', 'finished'].includes(kind))).toEqual([
    { kind: 'finished', isWritten: true },
    { kind: 'edited', source: 'flowchart LR\n  A[New] --> B\n', previous: 'flowchart LR\n  A[Old] --> B\n', edit: 1 },
    { kind: 'finished', isWritten: true },
  ])

  await drawn(page, 'New').dblclick()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await finish()
  expect((await messages(page)).at(-1)).toEqual({ kind: 'finished', isWritten: false })
  await expect(page.locator('#canvas [contenteditable="true"]')).toBeFocused()
})

const newProperties = [
  { type: 'JSON', source: 'json\n{"Aa": {"b": 1}}\n', expected: 'json\n{"Aa": {"b": 1, "city": "New value"}}\n' },
  { type: 'YAML', source: 'yaml\nAa:\n  b: 1\n', expected: 'yaml\nAa:\n  b: 1\n  city: "New value"\n' },
]
for (const { type, source, expected } of newProperties)
  test(`the name of a new property in ${type} is written when the label is finished, if it can be used`, async ({ page }) => {
    const finish = () => page.evaluate(() => window.diagramEditor.finishLabel())
    const name = page.getByLabel('Property name')
    await open(page, source)
    await drawn(page, 'Aa').click()
    await page.locator('#canvas').getByTitle('Add property', { exact: true }).click()
    await name.fill('b')
    await finish()
    expect((await messages(page)).at(-1)).toEqual({ kind: 'finished', isWritten: false })
    await expect(page.getByText('A property with this name already exists.')).toBeVisible()
    await expect(name).toBeFocused()

    await name.fill('city')
    await finish()
    expect((await messages(page)).filter(({ kind }) => ['edited', 'finished'].includes(kind)).slice(1)).toEqual([
      { kind: 'edited', source: expected, previous: source, edit: 1 },
      { kind: 'finished', isWritten: true },
    ])
  })

test('Undo waits until a new property has its name, by button and by key', async ({ page }) => {
  await open(page, 'json\n{"Aa": {"b": 1}}\n')
  await page.evaluate(() => window.diagramEditor.setHistory({ canUndo: true, canRedo: false }))
  await drawn(page, 'Aa').click()
  await page.locator('#canvas').getByTitle('Add property', { exact: true }).click()
  const name = page.getByLabel('Property name')
  await name.fill('city')
  await page.mouse.click(...(await middleOf(button(page, 'Undo (Ctrl+Z)'))))
  await expect(name).toHaveValue('city')
  await name.press('Control+z')
  for (const button of ['Add property', 'Cancel']) await page.getByRole('dialog').getByRole('button', { name: button }).press('Control+z')
  await expect(name).toBeVisible()
  expect(await kinds(page, 'undo', 'edited')).toEqual([])
})

test('Undo takes in the coordinate that is being typed first, unless it cannot be used', async ({ page }) => {
  await open(page, 'wardley\n  component Aa [0.60, 0.40]\n')
  await page.evaluate(() => window.diagramEditor.setHistory({ canUndo: true, canRedo: false }))
  await drawn(page, 'Aa').click()
  await page.locator('#canvas').getByTitle('Edit visibility', { exact: true }).click()
  const coordinate = page.getByLabel('Edit visibility (0 to 1)')
  await expect(coordinate).toBeFocused()
  await page.keyboard.type('7')
  await button(page, 'Undo (Ctrl+Z)').click()
  await expect(coordinate).toBeFocused()
  expect(await kinds(page, 'undo', 'edited')).toEqual([])
  await page.keyboard.press('Control+a')
  await page.keyboard.type('0.5')
  await button(page, 'Undo (Ctrl+Z)').click()
  await expect.poll(() => kinds(page, 'undo', 'edited')).toEqual(['edited', 'undo'])
  expect(await sourceIn(page)).toBe('wardley\n  component Aa [0.5, 0.40]\n')
})

test('a new property without a name is nothing to write', async ({ page }) => {
  await open(page, 'json\n{"Aa": {"b": 1}}\n')
  await drawn(page, 'Aa').click()
  await page.locator('#canvas').getByTitle('Add property', { exact: true }).click()
  await page.evaluate(() => window.diagramEditor.finishLabel())
  expect(await kinds(page, 'edited', 'finished')).toEqual(['finished'])
  expect((await messages(page)).at(-1)!.isWritten).toBe(true)
})

test('Ctrl+Enter asks for OK, also while a label is typed', async ({ page }) => {
  await open(page, 'flowchart LR\n  A[Old] --> B\n')
  await page.locator('#canvas').focus()
  await page.keyboard.press('Control+Enter')
  await drawn(page, 'Old').dblclick()
  await page.keyboard.press('Control+Enter')
  expect(await kinds(page, 'accept')).toEqual(['accept', 'accept'])
})

// Visimer's own code puts them there, by a line of ours in positionPopover in packages/dom/src/view.ts.
for (const { lane, heading } of [
  { lane: 'lane1', heading: 'b' },
  { lane: 'Shop', heading: 'Shop' },
])
  test(`the buttons of the selected lane ${lane} are at that lane, beside its heading`, async ({ page }) => {
    await open(
      page,
      `swimlane LR
    subgraph Customer
        order[Place order]
        pay[Pay]
    end
    subgraph lane1 [b]
      step1[New step]
    end
    subgraph Shop
        pack[Pack it]
        send[Send it]
    end
    order --> pack
    pack --> send
`,
    )
    const selected = page.locator(`.mw-svg-host > svg [data-mw-entity="subgraph:${lane}"]`)
    const within = (await selected.boundingBox())!
    await selected.click({ position: { x: within.width / 2, y: 10 } })
    await expect(page.getByTitle('Rename lane')).toBeVisible()

    const buttons = (await page.locator('.mw-popover').boundingBox())!
    expect(buttons.y).toBeGreaterThanOrEqual(within.y)
    expect(buttons.y + buttons.height).toBeLessThanOrEqual(within.y + within.height)
    expect(buttons.x + buttons.width).toBeGreaterThan(within.x)
    expect(buttons.x).toBeLessThan(within.x + within.width)
    const text = (await drawn(page, heading).boundingBox())!
    const isBeside =
      buttons.x >= text.x + text.width || buttons.x + buttons.width <= text.x || buttons.y >= text.y + text.height || buttons.y + buttons.height <= text.y
    expect(isBeside).toBe(true)
  })

test('Escape goes back one step at a time, and asks for Cancel last', async ({ page }) => {
  await open(page, 'flowchart LR\n  A[Old] --> B\n')
  await drawn(page, 'Old').click()
  await button(page, 'Connect').click()
  await button(page, 'Add a box of another shape').click()
  const escape = () => page.keyboard.press('Escape')

  await escape()
  await expect(button(page, 'Diamond')).toBeHidden()
  await expect(button(page, 'Connect')).toHaveAttribute('aria-pressed', 'true')
  await escape()
  await expect(button(page, 'Connect')).toHaveAttribute('aria-pressed', 'false')
  await drawn(page, 'Old').click()
  await expect(page.locator('.mw-popover')).toBeVisible()
  await escape()
  await expect(page.locator('.mw-popover')).toBeHidden()
  expect(await kinds(page, 'cancel')).toEqual([])
  await escape()
  expect(await kinds(page, 'cancel')).toEqual(['cancel'])
})

for (const { name, begin } of [
  { name: 'its button', begin: (page: Page) => page.getByTitle('Pan & zoom').click() },
  {
    name: 'dragging the background',
    begin: async (page: Page) => {
      await page.mouse.move(200, 900)
      await page.mouse.down()
      await page.mouse.move(300, 850, { steps: 5 })
      await page.mouse.up()
    },
  },
])
  test(`Escape ends Pan & zoom, begun by ${name}, before it asks for Cancel`, async ({ page }) => {
    await open(page, 'flowchart LR\n  A[Old] --> B\n')
    await begin(page)
    await expect(page.locator('#canvas')).toHaveClass(/mw-exploring/)
    // A name that is open closes first.
    await drawn(page, 'Old').dblclick()
    await expect(page.locator('#canvas [contenteditable="true"]')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('#canvas [contenteditable="true"]')).toHaveCount(0)
    await expect(page.locator('#canvas')).toHaveClass(/mw-exploring/)
    await page.keyboard.press('Escape')
    await expect(page.locator('#canvas')).not.toHaveClass(/mw-exploring/)

    await begin(page)
    await expect(page.locator('#canvas')).toHaveClass(/mw-exploring/)
    await page.keyboard.press('Escape')
    await expect(page.locator('#canvas')).not.toHaveClass(/mw-exploring/)
    expect(await kinds(page, 'cancel')).toEqual([])
    await page.keyboard.press('Escape')
    expect(await kinds(page, 'cancel')).toEqual(['cancel'])
  })

test('Escape goes back from the name of what Tab added, from its buttons and from the selection, one at a time', async ({ page }) => {
  await open(page, 'mindmap\n  Root\n    Aa\n')
  const selected = page.locator('.mw-svg-host .mw-selected').first()
  await drawn(page, 'Aa').click()
  await page.keyboard.press('Tab')
  await page.locator('#canvas [contenteditable="true"]').waitFor()
  await page.keyboard.press('Escape')
  await expect(page.locator('#canvas [contenteditable="true"]')).toHaveCount(0)
  await expect(page.locator('.mw-popover')).toBeVisible()

  await page.keyboard.press('Alt+F10')
  await expect(page.locator('.mw-popover button').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('#canvas')).toBeFocused()
  await expect(selected).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(selected).toHaveCount(0)
  expect(await kinds(page, 'cancel')).toEqual([])
  await page.keyboard.press('Escape')
  expect(await kinds(page, 'cancel')).toEqual(['cancel'])
})

test('has the looks that it is given', async ({ page }) => {
  await open(page, 'flowchart LR\n  A --> B\n')
  const looks = () =>
    page.evaluate(() => {
      const style = (selector: string) => getComputedStyle(document.querySelector(selector)!)
      return { background: style('body').backgroundColor, bar: style('#bar').color, box: style('.node rect').fill }
    })
  const inLight = await looks()
  expect(inLight).toMatchObject({ background: 'rgb(255, 255, 255)', bar: 'rgb(0, 0, 0)' })
  await page.evaluate((dark) => window.diagramEditor.setLooks(dark), dark)
  await expect.poll(looks).toMatchObject({ background: 'rgb(30, 30, 30)', bar: 'rgb(255, 255, 255)' })
  await expect.poll(async () => (await looks()).box).not.toBe(inLight.box)
})

for (const { name, source, opened } of [
  { name: 'Add property', source: 'json\n{"Aa": {"b": 1}}\n', opened: (page: Page) => page.getByLabel('Property name') },
  { name: 'Add property', source: 'yaml\nAa:\n  b: 1\n', opened: (page: Page) => page.getByLabel('Property name') },
  { name: 'Add independent frame', source: 'eventmodeling\n  tf 01 cmd Aa\n', opened: (page: Page) => page.getByTitle('Add independent event', { exact: true }) },
  { name: 'Connect to', source: 'wardley\n  component Aa [0.60, 0.40]\n  component Bb [0.30, 0.75]\n', opened: (page: Page) => page.getByTitle('Connect to Bb', { exact: true }) },
  { name: 'Edit visibility', source: 'wardley\n  component Aa [0.60, 0.40]\n', opened: (page: Page) => page.getByLabel('Edit visibility (0 to 1)') },
])
  test(`Escape goes back from "${name}" in ${source.split(/\s/)[0]}, then from the selection, and asks for Cancel last`, async ({ page }) => {
    const selected = page.locator('.mw-svg-host .mw-selected').first()
    await open(page, source)
    await drawn(page, 'Aa').click()
    await page.locator('#canvas').getByTitle(name, { exact: true }).click()
    await expect(opened(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(opened(page)).toBeHidden()
    await expect(selected).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(selected).toHaveCount(0)
    expect(await kinds(page, 'cancel')).toEqual([])
    await page.keyboard.press('Escape')
    expect(await kinds(page, 'cancel', 'edited')).toEqual(['cancel'])
  })

// The fonts of all the text that is drawn.
const fontsIn = (page: Page) =>
  page
    .locator('.mw-svg-host > svg :is(text, foreignObject *)')
    .evaluateAll((all) => [...new Set(all.filter((it) => it.textContent).map((it) => getComputedStyle(it).fontFamily))])

for (const { type, source } of [
  { type: 'class', source: 'classDiagram\n  class Aa\n  Aa --> Bb : has\n' },
  { type: 'sequence', source: 'sequenceDiagram\n  participant Aa\n  Aa->>Bb: Hello\n' },
  { type: 'state', source: 'stateDiagram-v2\n  Aa --> Bb: go\n' },
  { type: 'er', source: 'erDiagram\n  Aa ||--o{ Bb : has\n' },
  { type: 'flowchart', source: 'flowchart LR\n  Aa -->|yes| Bb\n' },
  { type: 'swimlane', source: 'swimlane LR\n  subgraph one [One]\n    Aa -->|yes| Bb\n  end\n' },
  { type: 'usecase', source: 'usecase\nactor A("Aa")\nsystemBoundary Shop["Shop"]\n  Pay("Bb")\nend\n' },
  { type: 'eventmodeling', source: 'eventmodeling\n  tf 01 cmd Aa\n' },
  { type: 'c4beta', source: 'c4-beta container\nperson a "Aa"\nsoftwareSystem b "Bb"\na --> b : "Uses"\n' },
  { type: 'json', source: 'json\n{"name": "Aa"}\n' },
  { type: 'yaml', source: 'yaml\nname: Aa\n' },
  { type: 'treeview', source: 'treeView\n  Aa/\n    b.ts\n' },
  { type: 'ishikawa', source: 'ishikawa\n  Problem\n  Aa\n    Cause\n' },
  { type: 'venn', source: 'venn\n  set A["Aa"]\n  set B["Bb"]\n' },
  { type: 'wardley', source: 'wardley\n  title Plan\n  component Aa [0.60, 0.40]\n' },
  { type: 'cynefin', source: 'cynefin\n  complex\n    "Aa"\n' },
  { type: 'railroad', source: 'railroad-ebnf\nrule = "Aa" ;\n' },
  { type: 'agentflow', source: 'agentflow LR\n  flow a["Team"]\n    b["Aa"]\n  end\n' },
  { type: 'zenuml', source: 'zenuml\n  Aa\n  Bb\n  Aa->Bb: Hi\n' },
])
  test(`${type}: has the fonts that it is given, also while a label is typed`, async ({ page }) => {
    await page.evaluate(
      ([source, looks]) => window.diagramEditor.open(source, looks),
      [source, { ...light, fontFamily: 'Georgia, "Courier New"' }] as const,
    )
    await expect.poll(() => fontsIn(page)).toEqual(['Georgia, "Courier New"'])
    await page.evaluate((looks) => window.diagramEditor.setLooks(looks), { ...light, fontFamily: '"Courier New", Georgia' })
    await expect.poll(() => fontsIn(page)).toEqual(['"Courier New", Georgia'])

    await drawn(page, 'Aa').dblclick()
    await expect(page.locator('#canvas [contenteditable="true"]')).toHaveCSS('font-family', '"Courier New", Georgia')
  })

test("has Mermaid's default fonts when it is given none", async ({ page }) => {
  await open(page, 'flowchart LR\n  A --> B\n')
  const fonts = await fontsIn(page)
  await page.evaluate((looks) => window.diagramEditor.setLooks(looks), { ...light, fontFamily: 'Georgia' })
  await expect.poll(() => fontsIn(page)).toEqual(['Georgia'])
  await page.evaluate((looks) => window.diagramEditor.setLooks(looks), light)
  await expect.poll(() => fontsIn(page)).toEqual(fonts)
  expect(fonts[0]).toContain('Arial')
})

test('displays the errors of the application, and those of Visimer only until the first of these', async ({ page }) => {
  await open(page, 'flowchart LR\n  A --> B\n')
  const setError = (error: string | null) => page.evaluate((error) => window.diagramEditor.setError(error), error)
  const shown = page.locator('#error')
  await expect(shown).toBeHidden()

  await page.evaluate(() => window.diagramEditor.setSource('flowchart LR\n  A[a (b)]\n'))
  await expect.poll(async () => (await drawings(page)).at(-1)!.error).toContain('line 2')
  const ofVisimer = page.getByText('render error')
  await expect(ofVisimer).toBeVisible()
  await expect(shown).toBeHidden()

  await setError('Line 2, column 7: Expected `]`, got `(`; write e.g. `A["<b>a (b)</b>"]`.')
  await expect(shown).toHaveText('Line 2, column 7: Expected ], got (; write e.g. A["<b>a (b)</b>"].')
  await expect(shown.locator('code')).toHaveText([']', '(', 'A["<b>a (b)</b>"]'])
  await expect(ofVisimer).toBeHidden()
  await expect(drawn(page, 'A')).toBeVisible()

  const { height } = (await shown.boundingBox())!
  await setError('A word, '.repeat(100))
  const [error, canvas] = [(await shown.boundingBox())!, (await page.locator('#canvas').boundingBox())!]
  expect(error.height).toBeGreaterThan(3 * height)
  expect(error.width).toBeLessThan(0.7 * canvas.width)

  await setError(null)
  await expect(shown).toBeHidden()
  await expect(ofVisimer).toBeHidden()
})

test("a diagram that Mermaid warns of doesn't look as if it had an error", async ({ page }) => {
  const source = 'flowchart LR\n  A["$$x^2$$"] --> B\n'
  await open(page, source)
  const warnings = await page.evaluate(async (source) => {
    const { warnings } = (await Visimer.mermaid.render('other', source)) as { warnings?: { code: string }[] }
    return warnings!.map(({ code }) => code)
  }, source)
  expect(warnings).toEqual(['MATH_NOT_RENDERED'])
  const shown = page.locator('#error:visible, .mw-error-badge:visible, .mw-action-status:not(:empty)')
  await expect(shown).toHaveCount(0)
  await page.evaluate(() => window.diagramEditor.setError(null))
  await page.evaluate((source) => window.diagramEditor.setSource(source), source.replace('B', 'C'))
  await expect.poll(() => drawings(page)).toHaveLength(2)
  await expect(shown).toHaveCount(0)
  expect((await drawings(page)).map(({ error }) => error)).toEqual([null, null])
})

test('the menu for a new message closes with Escape, and not the editor', async ({ page }) => {
  await open(page, 'sequenceDiagram\n  participant A\n  participant B\n  A->>B: Hi\n')
  const [x] = await middleOf(drawn(page, 'A'))
  const [, y] = await middleOf(drawn(page, 'Hi'))
  await page.mouse.move(x, y)
  await page.locator('.mw-lifeline-plus').first().click()
  await expect(page.locator('.mw-plus-menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.mw-plus-menu')).toBeHidden()
  expect(await kinds(page, 'cancel')).toEqual([])
})

// Mermaid can't draw it as soon as it says Bad.
const failToDrawBad = (page: Page) =>
  page.evaluate(() => {
    const { render } = Visimer.mermaid
    Visimer.mermaid.render = (id: string, source: string, ...rest: []) =>
      source.includes('Bad') ? Promise.reject(new Error('Not drawable')) : render(id, source, ...rest)
    window.diagramEditor.setHistory({ canUndo: true, canRedo: false })
  })

for (const name of ['Undo (Ctrl+Z)', 'Box'])
  test(`${name}: does nothing when what was being typed can't be drawn, which stays open`, async ({ page }) => {
    await open(page, 'flowchart LR\n  A[Old] --> B\n')
    await failToDrawBad(page)
    await drawn(page, 'Old').dblclick()
    await page.keyboard.type('Bad')
    await button(page, name).click()
    const label = page.locator('#canvas [contenteditable="true"]')
    await expect(label).toHaveText('Bad')
    await expect(label).toBeFocused()
    await page.evaluate(() => window.diagramEditor.finishLabel())
    expect((await messages(page)).filter(({ kind }) => ['edited', 'undo', 'finished'].includes(kind))).toEqual([{ kind: 'finished', isWritten: false }])

    await page.keyboard.press('Control+a')
    await page.keyboard.type('Good')
    await button(page, name).click()
    await expect.poll(async () => (await edits(page))[0]?.source).toBe('flowchart LR\n  A[Good] --> B\n')
  })

test('an edit that turns out not to be drawable is taken back as the same edit', async ({ page }) => {
  const source = 'flowchart LR\n  A[Old] --> B\n'
  await open(page, source)
  await failToDrawBad(page)
  await drawn(page, 'Old').dblclick()
  await page.keyboard.type('Bad')
  // Visimer then writes at once, and checks afterwards.
  await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')))
  await expect.poll(async () => (await edits(page)).map(({ source }) => source)).toEqual([source.replace('Old', 'Bad'), source])
  const [first, second] = await edits(page)
  expect(second.edit).toBe(first.edit)
})

// ---------- closeDialog ----------

// What the application does when the person presses Escape outside the page. Returns the last message, which is the answer.
const closeDialog = async (page: Page) => {
  await page.evaluate(() => window.diagramEditor.closeDialog())
  return (await messages(page)).at(-1)
}
const closed = (wasOpen: boolean) => ({ kind: 'dialogClosed', wasOpen })

// As the browser does when the person clicks outside the page. What has the focus in the page stays its active element.
const leave = (page: Page) =>
  page.evaluate(() => {
    document.hasFocus = () => false
    document.activeElement!.dispatchEvent(new FocusEvent('blur'))
    window.dispatchEvent(new FocusEvent('blur'))
    Reflect.deleteProperty(document, 'hasFocus')
  })

const openField = (page: Page) => page.locator('#canvas :is([contenteditable="true"], textarea, dialog[open])')
const inCanvas = (page: Page, title: string) => page.locator('#canvas').getByTitle(title, { exact: true })

for (const { type, source, expected } of newProperties)
  for (const { name, begin } of [
    { name: 'without a name', begin: async () => {} },
    { name: 'with a name', begin: (input: Locator) => input.fill('city') },
    {
      name: 'that shows an error',
      begin: async (input: Locator) => {
        await input.fill('b')
        await input.press('Enter')
        await expect(input).toHaveAttribute('aria-invalid', 'true')
      },
    },
  ])
    test(`closeDialog closes the dialog for a new property in ${type}, ${name}, and writes nothing`, async ({ page }) => {
      const input = page.getByLabel('Property name')
      await open(page, source)
      await drawn(page, 'Aa').click()
      await inCanvas(page, 'Add property').click()
      await begin(input)
      await leave(page)
      expect(await closeDialog(page)).toEqual(closed(true))
      await expect(input).toHaveCount(0)
      expect(await closeDialog(page)).toEqual(closed(false))
      expect(await kinds(page, 'edited', 'dialogClosed')).toEqual(['dialogClosed', 'dialogClosed'])

      // Escape in the page then goes back from the selection, and asks for Cancel last.
      const selected = page.locator('.mw-svg-host .mw-selected').first()
      await expect(selected).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(selected).toHaveCount(0)
      expect(await kinds(page, 'cancel')).toEqual([])
      await page.keyboard.press('Escape')
      expect(await kinds(page, 'cancel')).toEqual(['cancel'])

      await drawn(page, 'Aa').click()
      await inCanvas(page, 'Add property').click()
      await input.fill('city')
      await input.press('Enter')
      await expect.poll(() => sourceIn(page)).toBe(expected)
    })

const editVisibility = async (page: Page, coordinate: string) => {
  await drawn(page, 'Aa').click()
  await inCanvas(page, 'Edit visibility').click()
  await page.keyboard.type(coordinate)
}
const named = (name: string) => `flowchart LR\n  A[${name}] --> B\n`
const wardley = 'wardley\n  component Aa [0.60, 0.40]\n'

for (const { name, source, type, expected = source, text } of [
  { name: 'a coordinate that cannot be used', source: wardley, type: (page: Page) => editVisibility(page, '7'), text: 'Aa' },
  {
    name: 'an empty name',
    source: named('Old'),
    type: async (page: Page) => {
      await drawn(page, 'Old').dblclick()
      await page.keyboard.press('Delete')
    },
    text: 'Old',
  },
  {
    name: "a name that can't be drawn",
    source: named('Old'),
    type: async (page: Page) => {
      await failToDrawBad(page)
      await drawn(page, 'Old').dblclick()
      await page.keyboard.type('Bad')
    },
    text: 'Old',
  },
  {
    name: 'an empty name, but not the one that was written at a pause before,',
    source: named('Old'),
    type: async (page: Page) => {
      await drawn(page, 'Old').dblclick()
      await page.keyboard.type('New')
      await expect.poll(() => sourceIn(page)).toBe(named('New'))
      await page.keyboard.press('Control+a')
      await page.keyboard.press('Delete')
    },
    expected: named('New'),
    text: 'New',
  },
])
  test(`closeDialog drops ${name} and closes the label`, async ({ page }) => {
    await open(page, source)
    await type(page)
    await leave(page)
    expect(await closeDialog(page)).toEqual(closed(true))
    await expect(openField(page)).toHaveCount(0)
    await expect(drawn(page, text)).toBeVisible()
    expect((await sourceIn(page)) ?? source).toBe(expected)
    expect(await closeDialog(page)).toEqual(closed(false))
  })

for (const { name, source, type, expected = source } of [
  { name: 'that was not changed', source: named('Old'), type: (page: Page) => drawn(page, 'Old').dblclick() },
  {
    name: 'whose text is in the source',
    source: named('Old'),
    type: async (page: Page) => {
      await drawn(page, 'Old').dblclick()
      await page.keyboard.type('New')
    },
    expected: named('New'),
  },
  { name: 'for a coordinate that can be used', source: wardley, type: (page: Page) => editVisibility(page, '0.5'), expected: 'wardley\n  component Aa [0.5, 0.40]\n' },
  {
    name: 'for what Tab adds, typed before that is drawn',
    source: 'mindmap\n  Root\n    Aa\n',
    type: async (page: Page) => {
      await drawn(page, 'Aa').click()
      await page.keyboard.press('Tab')
      await page.keyboard.type('One')
    },
    expected: 'mindmap\n  Root\n    Aa\n      One\n',
  },
])
  test(`closeDialog closes a label ${name}, which does not count as open`, async ({ page }) => {
    await open(page, source)
    await type(page)
    await leave(page)
    expect(await closeDialog(page)).toEqual(closed(false))
    await expect(openField(page)).toHaveCount(0)
    expect((await sourceIn(page)) ?? source).toBe(expected)
  })

for (const { name, set, text } of [
  { name: 'with a change elsewhere', set: named('New') + '  B --> C\n', text: 'C' },
  { name: 'without what was written', set: named('Old'), text: 'Old' },
])
  test(`closeDialog leaves the source that the application set after a label was written, ${name}`, async ({ page }) => {
    await open(page, named('Old'))
    await drawn(page, 'Old').dblclick()
    await page.keyboard.type('New')
    await leave(page)
    await expect.poll(() => sourceIn(page)).toBe(named('New'))
    await expect(openField(page)).toHaveText('New')
    await page.evaluate((source) => window.diagramEditor.setSource(source), set)
    expect(await closeDialog(page)).toEqual(closed(false))
    await expect(openField(page)).toHaveCount(0)
    await expect(drawn(page, text)).toBeVisible()
    expect(await edits(page)).toHaveLength(1)
  })

// Visimer writes these labels while they are open. It closes the others when the person clicks outside the page.
for (const { name, source } of [
  { name: 'a box', source: named('Old') },
  { name: 'an arrow', source: 'flowchart LR\n  A -->|Old| B\n' },
  { name: 'a state', source: 'stateDiagram-v2\n  s1: Old\n  s1 --> B\n' },
  { name: 'a transition', source: 'stateDiagram-v2\n  A --> B: Old\n' },
  { name: 'a step in a swimlane', source: 'swimlane LR\n  subgraph one [One]\n    A[Old] --> B\n  end\n' },
  { name: 'a task of an agent', source: 'agentflow LR\n  flow a["Team"]\n    b["Old"]\n  end\n' },
])
  test(`the name of ${name} that the application undoes stays undone, until the application redoes it`, async ({ page }) => {
    await open(page, source)
    await drawn(page, 'Old').dblclick()
    await page.keyboard.type('New')
    await leave(page)
    const renamed = source.replace('Old', 'New')
    await expect.poll(() => sourceIn(page)).toBe(renamed)
    await expect(openField(page)).toHaveText('New')

    await page.evaluate((source) => {
      window.diagramEditor.setSource(source)
      return window.diagramEditor.finishLabel()
    }, source)
    expect((await messages(page)).at(-1)).toEqual({ kind: 'finished', isWritten: true })
    await expect(openField(page)).toHaveCount(0)
    await expect(drawn(page, 'Old')).toBeVisible()

    await page.evaluate((source) => window.diagramEditor.setSource(source), renamed)
    await expect(drawn(page, 'New')).toBeVisible()
    await page.evaluate(() => window.diagramEditor.finishLabel())
    expect(await kinds(page, 'edited', 'finished')).toEqual(['edited', 'finished', 'finished'])
  })

test('a label whose text is in the source that the application sets stays open, and what is typed next is written', async ({ page }) => {
  await open(page, named('Old'))
  await drawn(page, 'Old').dblclick()
  await page.keyboard.type('New')
  await leave(page)
  await expect.poll(() => sourceIn(page)).toBe(named('New'))
  const set = named('New') + '  B --> C\n'
  await page.evaluate((source) => window.diagramEditor.setSource(source), set)
  await expect(openField(page)).toBeFocused()
  await page.keyboard.type('er')
  await page.evaluate(() => window.diagramEditor.finishLabel())
  expect((await messages(page)).filter(({ kind }) => ['edited', 'finished'].includes(kind)).slice(1)).toMatchObject([
    { kind: 'edited', source: set.replace('New', 'Newer'), previous: set },
    { kind: 'finished', isWritten: true },
  ])
})

test('a label with a text that cannot be used stays open when the application changes something else in the source', async ({ page }) => {
  await open(page, wardley)
  await editVisibility(page, '7')
  await leave(page)
  const set = wardley + '  component Bb [0.30, 0.75]\n'
  await page.evaluate((source) => window.diagramEditor.setSource(source), set)
  await page.evaluate(() => window.diagramEditor.finishLabel())
  await expect(openField(page)).toHaveText('7')
  await page.keyboard.press('Control+a')
  await page.keyboard.type('0.5')
  await page.evaluate(() => window.diagramEditor.finishLabel())
  expect((await messages(page)).filter(({ kind }) => ['edited', 'finished'].includes(kind))).toMatchObject([
    { kind: 'finished', isWritten: false },
    { kind: 'edited', source: set.replace('0.60', '0.5'), previous: set },
    { kind: 'finished', isWritten: true },
  ])
})

test('closeDialog drops a name that is being typed while the page has the focus, and leaves Pan & zoom on', async ({ page }) => {
  await open(page, named('Old'))
  await inCanvas(page, 'Pan & zoom').click()
  await drawn(page, 'Old').dblclick()
  await page.keyboard.type('New')
  expect(await closeDialog(page)).toEqual(closed(true))
  await expect(openField(page)).toHaveCount(0)
  await expect(page.locator('#canvas')).toHaveClass(/mw-exploring/)
  expect((await sourceIn(page)) ?? named('Old')).toBe(named('Old'))
})

for (const { name, source = named('Old'), begin, shown } of [
  { name: 'a page with nothing open', begin: async () => {}, shown: (page: Page) => drawn(page, 'Old') },
  { name: 'a selected box', begin: (page: Page) => drawn(page, 'Old').click(), shown: (page: Page) => page.locator('.mw-popover') },
  {
    name: 'Connect',
    begin: (page: Page) => button(page, 'Connect').click(),
    shown: (page: Page) => page.locator('#bar button[aria-pressed="true"]', { hasText: 'Connect' }),
  },
  { name: 'a menu of the bar', begin: (page: Page) => button(page, 'Add a box of another shape').click(), shown: (page: Page) => button(page, 'Diamond') },
  { name: 'Pan & zoom', begin: (page: Page) => inCanvas(page, 'Pan & zoom').click(), shown: (page: Page) => page.locator('#canvas.mw-exploring') },
  {
    name: "a menu of Visimer's buttons",
    source: 'wardley\n  component Aa [0.60, 0.40]\n  component Bb [0.30, 0.75]\n',
    begin: async (page: Page) => {
      await drawn(page, 'Aa').click()
      await inCanvas(page, 'Connect to').click()
    },
    shown: (page: Page) => inCanvas(page, 'Connect to Bb'),
  },
  {
    name: 'the menu for a new message',
    source: 'sequenceDiagram\n  participant A\n  participant B\n  A->>B: Hi\n',
    begin: async (page: Page) => {
      const [x] = await middleOf(drawn(page, 'A'))
      const [, y] = await middleOf(drawn(page, 'Hi'))
      await page.mouse.move(x, y)
      await page.locator('.mw-lifeline-plus').first().click()
    },
    shown: (page: Page) => page.locator('.mw-plus-menu'),
  },
])
  test(`closeDialog leaves ${name} as it is`, async ({ page }) => {
    const state = () =>
      page.evaluate(() => {
        window.active ??= document.activeElement
        return { selected: document.querySelectorAll('.mw-svg-host .mw-selected').length, hasSameFocus: document.activeElement === window.active }
      })
    await open(page, source)
    await begin(page)
    await expect(shown(page)).toBeVisible()
    const before = await state()
    expect(await closeDialog(page)).toEqual(closed(false))
    await expect(shown(page)).toBeVisible()
    expect(await state()).toEqual(before)
    expect(await edits(page)).toEqual([])
  })

base('loads nothing from the network, whatever a diagram says', async ({ page }) => {
  const outcomes: string[] = []
  page.on('requestfinished', (request) => outcomes.push(`${new URL(request.url()).protocol} loaded`))
  page.on('requestfailed', (request) => outcomes.push(`${request.url()} ${request.failure()!.errorText}`))
  await page.context().setOffline(false)
  await page.route('https://**', (route) => route.fulfill({ body: '' }))
  await page.addInitScript(() => {
    window.messages = []
    window.invokeCSharpAction = (message) => window.messages.push(JSON.parse(message))
  })
  await page.goto(pathToFileURL(resolve('compze/dist/diagram-editor.html')).href)
  await open(page, 'flowchart LR\n  A@{ img: "https://example.com/a.png", label: "Image" }\n')
  expect(new Set(outcomes)).toEqual(new Set(['file: loaded', 'https://example.com/a.png csp']))
})
