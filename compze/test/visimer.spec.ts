// Tests the very file that we ship. Upstream's own browser tests bundle the sources themselves, so they don't load it.
import { expect } from '@playwright/test'
import { build } from 'esbuild'
import type * as core from '@visimer/core'
import type * as dom from '@visimer/dom'
import { testOf } from './page'

declare const Visimer: typeof core & typeof dom & { mermaid: dom.MermaidLike }
declare global {
  interface Window {
    editor: core.MermaidWysiwygEditor
    renders: { ok: boolean; error?: string }[]
  }
}

const test = testOf('compze/test/page.html')

test('exports all that upstream exports, and mermaid', async ({ page }) => {
  const exportsOf = async (entry: string) => {
    const { metafile } = await build({ entryPoints: [entry], bundle: true, format: 'esm', write: false, metafile: true })
    return Object.values(metafile.outputs)[0].exports
  }
  const expected = [...(await exportsOf('@visimer/core')), ...(await exportsOf('@visimer/dom')), 'mermaid']
  // Of two exports with the same name, the bundle would silently have neither.
  expect(new Set(expected).size).toBe(expected.length)
  expect((await page.evaluate(() => Object.keys(Visimer))).sort()).toEqual(expected.sort())
})

const diagrams = [
  { type: 'flowchart', code: 'flowchart LR\n  A[Start] --> B[End]\n', label: 'Start', edited: 'flowchart LR\n  A[Renamed] --> B[End]\n' },
  { type: 'class', code: 'classDiagram\n  Animal <|-- Dog\n', label: 'Dog', edited: 'classDiagram\n  Animal <|-- Renamed\n' },
  {
    type: 'sequence',
    code: 'sequenceDiagram\n  Alice->>Bob: Hello\n',
    label: 'Hello',
    edited: 'sequenceDiagram\n  Alice->>Bob: Renamed\n',
  },
  { type: 'state', code: 'stateDiagram-v2\n  Idle --> Busy: start\n', label: 'start', edited: 'stateDiagram-v2\n  Idle --> Busy: Renamed\n' },
  { type: 'er', code: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n', label: 'places', edited: 'erDiagram\n  CUSTOMER ||--o{ ORDER : "Renamed"\n' },
]

for (const { type, code, label, edited } of diagrams)
  test(`${type}: draws and edits it`, async ({ page }) => {
    await page.evaluate((code) => {
      window.editor = new Visimer.MermaidWysiwygEditor({ code })
      window.renders = []
      const container = document.querySelector<HTMLElement>('#canvas')!
      const view = new Visimer.MermaidCanvasView({ editor: window.editor, container, mermaid: Visimer.mermaid })
      view.on('render', (result) => window.renders.push(result))
    }, code)
    const text = page.locator('.mw-svg-host > svg').getByText(label, { exact: true }).first()
    await expect(text).toBeVisible()

    await text.dblclick()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('Renamed')
    await page.keyboard.press('Enter')

    await expect.poll(() => page.evaluate(() => window.editor.code)).toBe(edited)
    await expect(page.locator('.mw-svg-host > svg').getByText('Renamed', { exact: true }).first()).toBeVisible()
    expect((await page.evaluate(() => window.renders)).filter(({ ok }) => !ok)).toEqual([])
  })
