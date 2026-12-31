// Tests the finished editor as an application uses it: through what it calls, and the messages that it gets.
import { expect, test as base, type Locator, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { MermaidLike } from '@visimer/dom'
import { testOf } from './page'

type Looks = { theme: string; background: string; fontFamily?: string }
type Message = { kind: string; source?: string; previous?: string; edit?: number; error?: string | null; isWritten?: boolean }
type Edited = Required<Pick<Message, 'source' | 'previous' | 'edit'>>

declare const Visimer: { mermaid: MermaidLike }
declare global {
  interface Window {
    messages: Message[]
    invokeCSharpAction: (message: string) => void
    diagramEditor: {
      open(source: string, looks: Looks): void
      setSource(source: string): void
      setLooks(looks: Looks): void
      setHistory(history: { canUndo: boolean; canRedo: boolean }): void
      setError(error: string | null): void
      finishLabel(): Promise<void>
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

const open = async (page: Page, source: string) => {
  await page.evaluate(([source, light]) => window.diagramEditor.open(source, light), [source, light] as const)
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

for (const { source, expected } of [
  { source: 'classDiagram\n  class A\n', expected: 'classDiagram\n  direction LR\n  class A\n' },
  { source: 'stateDiagram-v2\n  A --> B\n', expected: 'stateDiagram-v2\n  direction LR\n  A --> B\n' },
  { source: 'flowchart TD\n  A --> B\n', expected: 'flowchart LR\n  A --> B\n' },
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
])
  test(`${type}: a name typed with pauses is one edit, and the next name another`, async ({ page }) => {
    await open(page, source)
    const rename = async (from: string, ...parts: string[]) => {
      const { length } = await edits(page)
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
      await expect(drawn(page, parts.join('') + 'x')).toBeVisible()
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
const besideTheSelected: { name: string; source: string; expected: string; size?: { width: number; height: number }; hasRoom?: boolean }[] = [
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
]

for (const { name, source, expected } of besideTheSelected)
  test(`${name}: adding and naming are two edits`, async ({ page }) => {
    await open(page, source)
    await drawn(page, 'Aa').click()
    await page.locator('#canvas').getByTitle(name, { exact: true }).click()
    await page.locator('#canvas [contenteditable="true"]').waitFor()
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

for (const { name, source, size = { width: 520, height: 560 }, hasRoom } of besideTheSelected) {
  test(`${name}: keeps the whole diagram in view when one is added and named`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page, source)
    const before = await drawingIn(page)
    expect(before.outside).toBe(0)

    await drawn(page, 'Aa').click()
    await page.locator('#canvas').getByTitle(name, { exact: true }).click()
    await page.locator('#canvas [contenteditable="true"]').waitFor()
    expect((await drawingIn(page)).outside).toBe(0)
    await typeALongNameWithAPause(page)
    await page.keyboard.press('Enter')
    await expect.poll(() => drawings(page)).toHaveLength(3)
    const named = await drawingIn(page)
    expect(named.outside).toBe(0)
    if (hasRoom) expect(named.zoom).toBeCloseTo(before.zoom, 3)
    else expect(named.zoom).toBeLessThan(0.99 * before.zoom)
  })

  test(`${name}: keeps the zoom when one is added while a part of the diagram is in view`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page, source)
    await drawn(page, 'Aa').click()
    while (!(await drawingIn(page)).outside) await page.getByTitle('Zoom in').click()
    const before = await drawingIn(page)

    await page.locator('#canvas').getByTitle(name, { exact: true }).click()
    await page.locator('#canvas [contenteditable="true"]').waitFor()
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

test('Ctrl+Enter asks for OK, also while a label is typed', async ({ page }) => {
  await open(page, 'flowchart LR\n  A[Old] --> B\n')
  await page.locator('#canvas').focus()
  await page.keyboard.press('Control+Enter')
  await drawn(page, 'Old').dblclick()
  await page.keyboard.press('Control+Enter')
  expect(await kinds(page, 'accept')).toEqual(['accept', 'accept'])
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
