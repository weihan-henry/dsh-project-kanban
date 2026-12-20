import { existsSync, readdirSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { wrapClientBundle } from './wrap-client.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
const outDir = resolve(root, 'lib')

// pnpm 11 can keep the optional esbuild binary in the virtual store without
// exposing it to require.resolve when the workspace uses a global store. Point
// esbuild at that installed binary when no explicit override is present.
if (!process.env.ESBUILD_BINARY_PATH) {
  const platform = `${process.platform}-${process.arch}`
  const execName = process.platform === 'win32' ? 'esbuild.exe' : 'esbuild'
  const pnpmDir = resolve(root, 'node_modules/.pnpm')
  const candidateDir = existsSync(pnpmDir)
    ? readdirSync(pnpmDir).find(name => name.startsWith(`@esbuild+${platform}@`))
    : undefined
  if (candidateDir !== undefined) {
    const packageRoot = resolve(pnpmDir, candidateDir, 'node_modules', '@esbuild', platform)
    const candidates = [resolve(packageRoot, 'bin', execName), resolve(packageRoot, execName)]
    const candidate = candidates.find(path => existsSync(path))
    if (candidate !== undefined) process.env.ESBUILD_BINARY_PATH = candidate
  }
}
const { build } = await import('esbuild')

await mkdir(outDir, { recursive: true })

// Host half: one ESM file, no runtime dependencies outside Node built-ins.
await build({
  entryPoints: [resolve(root, 'src/host/index.js')],
  outfile: resolve(outDir, 'index.js'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: ['node20'],
  legalComments: 'none',
  logLevel: 'info',
})

// Client half: bundle React-free source against a host-supplied React shim,
// then wrap the IIFE in DSH's lazy module-loader contract.
const clientOptions = {
  entryPoints: [resolve(root, 'src/client/plugin.jsx')],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: '__KANBAN_PLUGIN_FACTORY__',
  platform: 'browser',
  target: ['chrome110'],
  jsxFactory: 'h',
  jsxFragment: 'Fragment',
  loader: { '.css': 'text' },
  legalComments: 'none',
  logLevel: 'info',
}

// esbuild emits `var __KANBAN_PLUGIN_FACTORY__ = (() => { ... })();` for an
// IIFE with a global name. Inserting that statement inside factory(require)
// keeps React scoped to the plugin instance while still allowing the shim in
// src/client/react-shim.js to close over the wrapper's __KANBAN_REACT__.
const client = await build({ ...clientOptions, minify: true })
const wrapped = wrapClientBundle(pkg.name, client.outputFiles[0].text)
await writeFile(resolve(outDir, 'client.js'), wrapped, 'utf8')
console.log(`Built lib/index.js and lib/client.js (${Buffer.byteLength(wrapped)} bytes)`)
