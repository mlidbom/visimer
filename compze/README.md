# Visimer

[Visimer](https://github.com/inkeep/visimer), the visual editor for [Mermaid](https://mermaid.js.org) diagrams, and Mermaid itself, in one
JavaScript file for a web page in a .NET application. Nothing else is needed: neither Node, npm nor a network.

The package is built from [our fork](https://github.com/mlidbom/visimer), and not by Visimer's makers. Its version is theirs raised by one, with
a suffix of our own: `1.2.3-compze.1` is Visimer 1.2.2. A package of code that they haven't released yet has the version that they're about to
release: `2.0.0-compze.1` is their code of 28 December 2026, before their 2.0.0.

## What is in the package

- `visimer.min.js`: a classic script that sets the global `Visimer`.
- `THIRD-PARTY-NOTICES.md`: the licences of everything in that file. Pass them on together with it.

Mermaid 13 has some things in plugins, which aren't in the file. A diagram that uses them is drawn without them, and can be edited all the same:

- Math, such as `$$x^2$$`, is shown as it's written.
- `look: handDrawn` looks like any other diagram.
- `layout: elk` gets Mermaid's own layout.

## Get the files in a build

`GeneratePathProperty` makes NuGet set `$(PkgVisimer)` to the package's folder. The package has no assembly, and `PrivateAssets` keeps those who
use your project from depending on it.

```xml
<ItemGroup>
  <PackageReference Include="Visimer" Version="2.0.0-compze.1" GeneratePathProperty="true" PrivateAssets="all" />
  <EmbeddedResource Include="$(PkgVisimer)/visimer.min.js" LogicalName="visimer.min.js" />
</ItemGroup>
```

Any other item works as well, such as `None` with `CopyToOutputDirectory`.

## Use it in a page

`Visimer` has all that `@visimer/core` and `@visimer/dom` export, under the same names, and Mermaid's default export as `mermaid`.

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
