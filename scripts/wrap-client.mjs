import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function wrapClientBundle(packageName, bundleText) {
  return [
    '// Generated from src/client; do not edit by hand.',
    'window.__ModuleLoader__.load({',
    `  id: ${JSON.stringify(packageName)},`,
    '  factory(require) {',
    "    const __KANBAN_REACT__ = require('react');",
    bundleText,
    '    return __KANBAN_PLUGIN_FACTORY__.createPlugin(__KANBAN_REACT__);',
    '  },',
    '});',
    '',
  ].join('\n')
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invokedDirectly) {
  const root = resolve(import.meta.dirname, '..')
  const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
  const input = process.argv[2] ?? resolve(root, 'lib/client.bundle.tmp.js')
  const output = process.argv[3] ?? resolve(root, 'lib/client.js')
  const wrapped = wrapClientBundle(pkg.name, await readFile(input, 'utf8'))
  await writeFile(output, wrapped, 'utf8')
  console.log(`Wrapped ${output} (${Buffer.byteLength(wrapped)} bytes)`)
}
