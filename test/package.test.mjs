import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'))

test('bundle manifest, metadata, locale files and icon are present and valid', async () => {
  const pkg = await readJson('package.json')
  assert.equal(pkg.name, 'dsh-project-kanban')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.equal(pkg.exports['.'], './lib/index.js')
  assert.equal(pkg.exports['./client'], './lib/client.js')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  for (const file of ['lib/index.js', 'lib/client.js', 'icon.svg', 'README.md', 'cordis.patch.yml', 'locale/en.json', 'locale/zh.json', 'docs/design-proposal.md']) {
    assert.equal(existsSync(resolve(root, file)), true, `${file} must exist`)
  }
  for (const locale of ['en', 'zh']) {
    const data = await readJson(`locale/${locale}.json`)
    assert.equal(typeof data.meta.title, 'string')
    assert.ok(data.meta.title.length > 0)
    assert.ok(data.meta.description.length > 60)
    assert.equal('detail' in data.meta, false)
  }
  const patch = await readFile(resolve(root, 'cordis.patch.yml'), 'utf8')
  assert.ok(patch.includes('id: project-kanban'))
  assert.ok(patch.includes('name: dsh-project-kanban'))
  const icon = await readFile(resolve(root, 'icon.svg'), 'utf8')
  assert.ok(icon.startsWith('<svg width="36" height="36" viewBox="0 0 36 36"'))
  assert.ok(icon.trim().endsWith('</svg>'))
  assert.equal(/<script|<style|<text|<image|<foreignObject/i.test(icon), false)
})

test('built Host bundle has no package imports and the client bundle uses the DSH module loader contract', async () => {
  const host = await readFile(resolve(root, 'lib/index.js'), 'utf8')
  assert.equal(/^import\s.+from\s+['"](?!node:)/m.test(host), false, 'host bundle should only need node built-ins or be self-contained')
  assert.match(host, /export\s*\{[^}]*apply/)
  assert.match(host, /function apply\(ctx\)/)
  assert.match(host, /resolveSessionWorkdir/)
  const client = await readFile(resolve(root, 'lib/client.js'), 'utf8')
  assert.ok(client.startsWith('// Generated from src/client; do not edit by hand.'))
  assert.ok(client.includes('window.__ModuleLoader__.load({'))
  assert.ok(client.includes('id: "dsh-project-kanban"'))
  assert.ok(client.includes("const __KANBAN_REACT__ = require('react');"))
  assert.ok(client.includes('return __KANBAN_PLUGIN_FACTORY__.createPlugin(__KANBAN_REACT__);'))
  assert.ok(client.includes('registerTab'))
  assert.ok(client.includes('sidebar.right.pane.tab'))
  assert.ok(client.includes('insertQuote'))
})

test('marquee pointerdown suppresses native text selection on the board', async () => {
  const pane = await readFile(resolve(root, 'src/client/KanbanPane.jsx'), 'utf8')
  const start = pane.indexOf('function handleBoardPointerDown')
  assert.ok(start > 0)
  const end = pane.indexOf('function handleCardClick', start)
  const handler = pane.slice(start, end)
  assert.ok(handler.includes('event.preventDefault()'), 'blank-area marquee must prevent the pointerdown default')
  assert.ok(handler.includes('removeAllRanges()'), 'an existing board text selection is cleared when marquee starts')
  const css = await readFile(resolve(root, 'src/client/styles.css'), 'utf8')
  assert.match(css, /\.kb-board-wrap\s*\{[^}]*user-select:\s*none/s)
  assert.match(css, /\.kb-board-wrap\s*\{[^}]*-webkit-user-select:\s*none/s)
  const built = await readFile(resolve(root, 'lib/client.js'), 'utf8')
  assert.match(built, /user-select:\s*none/, 'built client bundle carries the selection CSS guard')
})

test('every client JSX module that uses shorthand fragments imports Fragment from the React shim', async () => {
  const dir = resolve(root, 'src/client')
  const files = (await readdir(dir)).filter(name => name.endsWith('.jsx'))
  for (const file of files) {
    const source = await readFile(resolve(dir, file), 'utf8')
    // Match JSX fragment syntax, not the literal '</>' toolbar label string.
    if (/(?:^|[\s=(])(?:<>|<\/>)/m.test(source)) {
      assert.match(
        source,
        /^import\s*\{[^}]*\bFragment\b[^}]*\}\s*from\s*['"]\.\/react-shim\.js['"]/m,
        `${file} uses JSX fragments and must import Fragment (esbuild injects the Fragment identifier)`,
      )
    }
  }
})

test('Milkdown WYSIWYG editor and its compact task-list checkbox styles are bundled', async () => {
  const css = await readFile(resolve(root, 'src/client/styles.css'), 'utf8')
  assert.match(css, /\.kb-milkdown\s+\.ProseMirror\s+input\.milkdown-task-checkbox\s*\{[^}]*width:\s*13px[^}]*height:\s*13px[^}]*max-width:\s*13px[^}]*appearance:\s*none/s)
  const built = await readFile(resolve(root, 'lib/client.js'), 'utf8')
  assert.ok(built.includes('kb-milkdown-tools') && built.includes('milkdown-task-checkbox') && built.includes('milkdown'), 'built client bundle contains the Milkdown WYSIWYG editor')
})
