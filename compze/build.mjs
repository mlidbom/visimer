// Makes the files of our NuGet package, in compze/dist: visimer.min.js, the folder mermaid with Mermaid alone, split into parts,
// THIRD-PARTY-NOTICES.md with the licences of all that is in them, and the two of the finished editor, which are copied as they are.
import { build } from 'esbuild'
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'compze/dist')
const read = (path) => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n')

const shared = { absWorkingDir: root, bundle: true, minify: true, legalComments: 'eof', metafile: true }
const visimer = await build({
  ...shared,
  entryPoints: ['compze/visimer.js'],
  outfile: 'compze/dist/visimer.min.js',
  format: 'iife',
  globalName: 'Visimer',
  logLevel: 'info',
})
// The names of the parts change with what is in them, so those of an earlier build would stay.
rmSync(join(dist, 'mermaid'), { recursive: true, force: true })
const mermaid = await build({
  ...shared,
  entryPoints: ['compze/mermaid.js'],
  outdir: 'compze/dist/mermaid',
  format: 'esm',
  splitting: true,
  logLevel: 'warning',
})
for (const file of ['diagram-editor.html', 'diagram-editor.js']) copyFileSync(join(root, 'compze', file), join(dist, file))

const inputsOf = ({ metafile }) =>
  new Set(
    Object.values(metafile.outputs).flatMap(({ inputs }) =>
      Object.entries(inputs)
        .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
        .map(([path]) => path),
    ),
  )

// esbuild keeps only the notices marked as such, with /*! or @license. These are the others, which stay in the files too.
const addNotices = (file, inputs) => {
  const notices = new Set()
  for (const path of inputs) {
    for (const [comment] of read(path).matchAll(/\/\*(?!!)[\s\S]*?\*\//g)) {
      if (/copyright/i.test(comment) && !/@license|@preserve/.test(comment)) {
        notices.add(`${path.replace(/^.*node_modules\//, '')}:\n${comment.slice(2, -2)}`)
      }
    }
  }
  writeFileSync(join(dist, file), `/*!\n${[...notices].join('\n')}\n*/\n`, { flag: 'a' })
}
addNotices('visimer.min.js', inputsOf(visimer))
addNotices('mermaid/mermaid.js', inputsOf(mermaid))

const inputs = new Set([...inputsOf(visimer), ...inputsOf(mermaid)])

const packages = new Map()
for (const path of inputs) {
  let folder = dirname(path)
  while (!existsSync(join(root, folder, 'package.json')) || !JSON.parse(read(join(folder, 'package.json'))).name) folder = dirname(folder)
  const { name, version } = JSON.parse(read(join(folder, 'package.json')))
  // Upstream's own packages have their licence in the root.
  if (!name.startsWith('@visimer/') && name !== 'visimer-monorepo') packages.set(`${name}@${version}`, folder)
}

// A package can have code of others built into it. Mermaid 13's own packages tell of theirs in a THIRD_PARTY_NOTICES, which is read below.
// Code that a bundler put in is told by its comments, and nothing here has the licence of that.
const missing = new Set()
for (const path of inputs) {
  for (const [, name, version] of read(path).matchAll(/^\s*\/\/ \S*node_modules\/\.pnpm\/([^/\s]+?)@(\d[^/_\s]*)\S*$/gm)) {
    const id = `${name.replace('+', '/')}@${version}`
    if (!packages.has(id)) missing.add(`${id}, in ${path}`)
  }
}
if (missing.size) throw new Error(`The licences of these are missing:\n${[...missing].join('\n')}`)

const texts = new Map()
const add = (id, text) => {
  text = text.replace(/^\n+|\s+$/g, '')
  texts.set(text, [...(texts.get(text) ?? []), id])
}
for (const [id, folder] of [...packages].sort(([a], [b]) => (a < b ? -1 : 1))) {
  const files = readdirSync(join(root, folder)).filter((file) => /^(licen[cs]e|notice|third_party_notices)(\.(md|txt))?$/i.test(file))
  if (!files.some((file) => /^licen[cs]e/i.test(file))) throw new Error(`${id} has no licence file`)
  for (const file of files) add(id, read(join(folder, file)))
}

const sections = [...texts].map(([text, ids]) => `## ${ids.join(', ')}\n\n\`\`\`\`text\n${text}\n\`\`\`\`\n`)
writeFileSync(
  join(dist, 'THIRD-PARTY-NOTICES.md'),
  `# Third-party notices

\`visimer.min.js\` and the files in \`mermaid\` are built from [our fork](https://github.com/mlidbom/visimer) of
[Visimer](https://github.com/inkeep/visimer), and hold the following projects.

## Visimer

\`\`\`\`text
${read('LICENSE').trim()}
\`\`\`\`

${sections.join('\n')}`,
)
