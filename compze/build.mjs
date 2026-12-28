// Makes the files of our NuGet package, in compze/dist: visimer.min.js, THIRD-PARTY-NOTICES.md with the licences of all that is in it, and the
// two of the finished editor, which are copied as they are.
import { build } from 'esbuild'
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'compze/dist')
const read = (path) => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n')

const { metafile } = await build({
  absWorkingDir: root,
  entryPoints: ['compze/visimer.js'],
  outfile: 'compze/dist/visimer.min.js',
  bundle: true,
  minify: true,
  format: 'iife',
  globalName: 'Visimer',
  legalComments: 'eof',
  metafile: true,
  logLevel: 'info',
})
for (const file of ['diagram-editor.html', 'diagram-editor.js']) copyFileSync(join(root, 'compze', file), join(dist, file))

const inputs = Object.entries(metafile.outputs['compze/dist/visimer.min.js'].inputs)
  .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
  .map(([path]) => path)

// esbuild keeps only the notices marked as such, with /*! or @license. These are the others, which stay in the file too.
const notices = new Set()
for (const path of inputs) {
  for (const [comment] of read(path).matchAll(/\/\*(?!!)[\s\S]*?\*\//g)) {
    if (/copyright/i.test(comment) && !/@license|@preserve/.test(comment)) {
      notices.add(`${path.replace(/^.*node_modules\//, '')}:\n${comment.slice(2, -2)}`)
    }
  }
}
writeFileSync(join(dist, 'visimer.min.js'), `/*!\n${[...notices].join('\n')}\n*/\n`, { flag: 'a' })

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

\`visimer.min.js\` is built from [our fork](https://github.com/mlidbom/visimer) of [Visimer](https://github.com/inkeep/visimer), and holds the
following projects.

## Visimer

\`\`\`\`text
${read('LICENSE').trim()}
\`\`\`\`

${sections.join('\n')}`,
)
