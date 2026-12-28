// Makes the two files of our NuGet package, in compze/dist: visimer.min.js, and THIRD-PARTY-NOTICES.md with the licences of all that is in it.
import { build } from 'esbuild'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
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
const inputs = Object.entries(metafile.outputs['compze/dist/visimer.min.js'].inputs)
  .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
  .map(([path]) => path)

// esbuild keeps only the notices marked as such, with /*! or @license. Those of elkjs aren't, and must stay in the file.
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

// Some packages have code of others built into them. compze/licences has the licences of that: those that esbuild's comments tell of are
// checked here, and the others were found by reading what the packages were built with.
const extra = readdirSync(join(root, 'compze/licences')).map((file) => file.replace(/\.txt$/, ''))
const missing = new Set()
for (const path of inputs) {
  for (const [, name, version] of read(path).matchAll(/^\s*\/\/ \S*node_modules\/\.pnpm\/([^/\s]+?)@(\d[^/_\s]*)\S*$/gm)) {
    const id = `${name.replace('+', '/')}@${version}`
    if (!packages.has(id) && !extra.includes(id)) missing.add(`${id}, in ${path}`)
  }
}
if (missing.size) throw new Error(`Add the licences of these to compze/licences:\n${[...missing].join('\n')}`)

const texts = new Map()
const add = (id, text) => {
  text = text.replace(/^\n+|\s+$/g, '')
  texts.set(text, [...(texts.get(text) ?? []), id])
}
for (const [id, folder] of [...packages].sort(([a], [b]) => (a < b ? -1 : 1))) {
  // dompurify's LICENSE-MPL is left out: we use it under the Apache License 2.0, which it lets us choose.
  const files = readdirSync(join(root, folder)).filter((file) => /^(licen[cs]e|notice|third_party_notices)(\.(md|txt))?$/i.test(file))
  if (!files.some((file) => /^licen[cs]e/i.test(file))) throw new Error(`${id} has no licence file`)
  for (const file of files) add(id, read(join(folder, file)))
}
for (const id of extra) add(id, read(`compze/licences/${id}.txt`))

const elkjs = [...packages.keys()].find((id) => id.startsWith('elkjs@'))
const sections = [...texts].map(([text, ids]) => {
  const source =
    ids[0] === elkjs
      ? `elkjs is under the Eclipse Public License 2.0, and is used unmodified. Its source is at\n` +
        `<https://github.com/kieler/elkjs/tree/${elkjs.split('@')[1]}>, and that of ELK, which it's built from, at\n<https://github.com/eclipse-elk/elk>.\n\n`
      : ''
  return `## ${ids.join(', ')}\n\n${source}\`\`\`\`text\n${text}\n\`\`\`\`\n`
})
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
