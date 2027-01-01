# Visimer

[Visimer](https://github.com/inkeep/visimer), the visual editor for [Mermaid](https://mermaid.js.org) diagrams, as a finished web page for a
web view in a .NET application. And Mermaid alone, to draw diagrams without a web view. Nothing else is needed: neither Node, npm nor a network.

The package is built from [our fork](https://github.com/mlidbom/visimer), and not by Visimer's makers. Its version is theirs raised by one, with
a suffix of our own: `1.2.3-compze.1` is Visimer 1.2.2. A package of code that they haven't released yet has the version that they're about to
release: `2.0.0-compze.1` is their code of 28 December 2026, before their 2.0.0.

## What is in the package

- `diagram-editor.html` and `diagram-editor.js`: the finished editor, with a bar of buttons above the diagram.
- `visimer.min.js`: Visimer and Mermaid, in a classic script that sets the global `Visimer`.
- `mermaid`: a folder with Mermaid alone, of the same version, split into JavaScript modules.
- `THIRD-PARTY-NOTICES.md`: the licences of everything in `visimer.min.js` and `mermaid`. Pass them on together with these.

Mermaid 13 has some things in plugins, which aren't in the package. A diagram that uses them is drawn without them, and can be edited all the
same:

- Math, such as `$$x^2$$`, is shown as it's written.
- `look: handDrawn` looks like any other diagram.
- `layout: elk` gets Mermaid's own layout.

## Get the files in a build

`GeneratePathProperty` makes NuGet set `$(PkgVisimer)` to the package's folder. The package has no assembly, and `PrivateAssets` keeps those who
use your project from depending on it.

```xml
<ItemGroup>
  <PackageReference Include="Visimer" Version="2.2.1-compze.4" GeneratePathProperty="true" PrivateAssets="all" />
  <None Include="$(PkgVisimer)/diagram-editor.*;$(PkgVisimer)/visimer.min.js" Link="DiagramEditor/%(Filename)%(Extension)" CopyToOutputDirectory="PreserveNewest" />
</ItemGroup>
```

The three files must be in the same folder.

For [Mermaid alone](#draw-diagrams-without-a-browser), take `$(PkgVisimer)/mermaid/*.js`, also into one folder.

## Use the finished editor

Open `diagram-editor.html` from its file, in Avalonia's `NativeWebView`. Its policy lets it load nothing but its own files, whatever a diagram
says.

**The application has the source and the history of it.** The editor tells of each change, and asks for undo and redo instead of doing it.

The application calls these, as JavaScript in the page:

| Call | What it does |
|---|---|
| `diagramEditor.open(source, looks)` | Shows the diagram. Call it once for each `loaded`, before the others. |
| `diagramEditor.setSource(source)` | Shows another source. That alone never leads to an `edited`. But an edit that is still being checked is then made in this source, with an `edited` that has it as `previous`. The edit is dropped when this source is another diagram, or no longer has what the edit changes. A label that is being typed stays open when something else has changed. But when its text was written and isn't in this source any more, as after an undo, the label is closed, and its text isn't written again. |
| `diagramEditor.setLooks(looks)` | Changes the looks: `{ theme, background, fontFamily }`, where `theme` is one of Mermaid's, `'dark'` or `'default'`, `background` a colour of CSS, and `fontFamily` a list of fonts as in CSS, for all text in the diagram. Without `fontFamily`, the diagram has Mermaid's default fonts. |
| `diagramEditor.setHistory({ canUndo, canRedo })` | Enables the buttons for undo and redo. Both are disabled before the first call. |
| `diagramEditor.setError(error)` | Displays the error at the top right of the diagram, until the next call. `null` removes the error. What is between backticks is displayed as code. The error stays when the source changes, so call this after each change, with the new error or `null`. Until the first call, the page displays Visimer's own errors. |
| `diagramEditor.finishLabel()` | Has what the person is typing in the diagram written, and answers with `finished`. The name of a new property in JSON or YAML is written too, with the value `New value`. |
| `diagramEditor.closeDialog()` | Closes the dialog for the name of a new property in JSON or YAML, without adding the property, and answers with `dialogClosed`. In spite of its name, it also closes a label or coordinate that is being typed. It writes nothing: a text that is already in the source stays there, and any other text is dropped. Everything else stays as it is, such as the selection. Call it when the person presses Escape outside the page. |

The page calls `invokeCSharpAction` with each message, as JSON:

| Message | What it tells |
|---|---|
| `{ kind: 'loaded' }` | The page is ready for `open`. It comes again when the page is loaded again. |
| `{ kind: 'edited', source, previous, edit }` | The person has changed the diagram. `previous` is the source that the change was made in: ignore the message when the application has another one by now, as that is on its way to the page. `edit` is a number. Messages in a row with the same number are one step to undo. |
| `{ kind: 'drawn', error }` | The source has been drawn, or can't be. `error` is null, or says why. The last drawing then stays. |
| `{ kind: 'finished', isWritten }` | The answer to `finishLabel`, after any `edited` that it led to. When `isWritten` is false, the text can't be used, and the label stays open and says so. It's also false when `setSource` changes or removes what the person was typing in before this answer. That label is closed. When `setSource` has closed the label before `finishLabel` is called, there is nothing to write, and `isWritten` is true. |
| `{ kind: 'dialogClosed', wasOpen }` | The answer to `closeDialog`, once for each call, after any `edited` that was still on its way. `wasOpen` is true only when the call has closed a dialog, or dropped a text that isn't in the source. It's false when there was nothing to close, as when `setSource` has closed the label before, and also when the call has closed a label whose text is in the source or wasn't changed. |
| `{ kind: 'undo' }`, `{ kind: 'redo' }` | The person wants that, by button or by key. |
| `{ kind: 'accept' }`, `{ kind: 'cancel' }` | The person has pressed Ctrl+Enter, or Escape with nothing left in the editor to go back from. |

## Draw diagrams without a browser

`mermaid/mermaid.js` is a JavaScript module that exports `mermaid`, Mermaid's own object, unchanged. It draws a diagram as SVG in an engine that
runs JavaScript alone, such as [Jint](https://github.com/sebastienros/jint):

```js
import { mermaid } from './mermaid.js'

mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' })
const { svg } = await mermaid.render('diagram', 'flowchart LR\n  A[Start] --> B[End]')
```

- **It loads the other files in the folder when it needs them,** by `import`: a few at first, and then those for each type of diagram that it
  draws. The whole of Mermaid takes much more memory.
- **Use only the name `mermaid.js`.** The names of the other files can change with each version of the package.
- **It needs little beside JavaScript itself:** Mermaid calls `console.warn`, `setTimeout` and `clearTimeout` in a few cases. We test that it
  draws every type of diagram without a browser.

## Use Visimer in a page of your own

`Visimer` has all that `@visimer/core` and `@visimer/dom/all` export, under the same names, and Mermaid's default export as `mermaid`.

```html
<!doctype html>
<meta charset="utf-8">
<div id="canvas" style="height: 100vh"></div>
<script src="visimer.min.js"></script>
<script>
  const editor = new Visimer.MermaidWysiwygEditor({ code: 'flowchart LR\n  A[Start] --> B[End]' })
  editor.on('change', ({ code }) => console.log(code))
  new Visimer.MermaidCanvasView({ editor, container: document.querySelector('#canvas'), mermaid: Visimer.mermaid })
</script>
```

It works under a content security policy without `unsafe-eval`, but Mermaid needs `style-src 'unsafe-inline'`.
