import { build } from 'esbuild'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { buildDesktopObserver } from './build_desktop_observer.mjs'
import { copyVideoSources } from './video_resources.mjs'
import { copyFile } from 'node:fs/promises'
import { buildSharedWorkspaceHost } from './build_shared_workspace_host.mjs'

function buildOptions(root, outdir) {
  return { absWorkingDir: root, outdir, outExtension: { '.js': '.mjs' }, bundle: true,
    platform: 'node', target: 'node22', format: 'esm', sourcemap: true,
    define: { EDEN_BUNDLED_SERVER: 'true' },
    banner: { js: "import { createRequire as serverCreateRequire } from 'node:module'; const require = serverCreateRequire(import.meta.url);" } }
}

export function buildRuntimeWorker(root, outdir = 'dist/server') {
  return build({ ...buildOptions(root, outdir), entryPoints: { 'runtime-process': 'packages/runtime-pi/src/process-entry.ts' },
    external: ['ws', 'esbuild'] })
}

export async function buildServer(root = fileURLToPath(new URL('../../', import.meta.url)), output = 'dist/server') {
  const directory = path.resolve(root, output)
  const common = buildOptions(root, directory)
  await copyVideoSources(root, directory)
  await buildDesktopObserver(root, directory)
  await copyFile(path.join(root, 'Server/src/modules/desktop/cua-driver.LICENSE'), path.join(directory, 'cua-driver.LICENSE'))
  await Promise.all(['LICENSE', 'NOTICE'].map(name => copyFile(
    path.join(root, 'Server/src/model-prompts', `dsh-purge.${name}`), path.join(directory, `dsh-purge.${name}`),
  )))
  // Workers are created per turn; bundle the public SDK graph to avoid resolving many separate modules again.
  await Promise.all([
    build({ ...common, entryPoints: {
      'init-service-db': 'Script/Project/init_core_database.mjs',
      'configapp-users': 'Script/Project/configapp_users.mjs',
      'location-resource': 'Script/Project/location_resource.mjs',
      'upgrade-service-db': 'Script/Project/upgrade_core_database.mjs',
    }, sourcemap: false }),
    // Bundle the main process's JS dependency graph once. Native and optional features load on demand.
    build({ ...common, entryPoints: { main: 'Server/src/main.ts' },
      external: ['@trycua/*', 'koffi', 'ws', 'esbuild', 'playwright-core', 'onnxruntime-node', 'onnx-proto', '@huggingface/tokenizers', 'ssh2', 'sharp'] }),
    build({ ...common, entryPoints: { 'shared-workspace-service': 'Server/src/shared-workspace-main.ts',
      'check-memory-model': 'Script/Project/check_memory_model.mjs',
      'workspace-search-worker': 'Server/src/modules/workspace/workspace-search-worker.ts',
      'desktop-broker': 'Server/src/modules/desktop/broker-entry.ts', 'cua-worker': 'Server/src/modules/desktop/cua-worker.ts' },
      external: ['@earendil-works/*', '@trycua/*', 'koffi', 'ajv', 'ws', 'zod', 'typebox', 'esbuild', 'playwright-core', 'onnxruntime-node', 'onnx-proto', '@huggingface/tokenizers', 'ssh2', 'sharp'] }),
    build({ ...common, entryPoints: { 'connector-sdk': 'packages/plugin-sdk/src/connector/index.ts' } }),
    buildRuntimeWorker(root, directory),
    buildSharedWorkspaceHost(root, path.join(directory, 'shared-workspace-host.mjs')),
  ])
  process.stdout.write('Built Server and bundled isolated runtime worker\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length > 3) throw new Error('Usage: node build_server.mjs [output-directory]')
  await buildServer(undefined, process.argv[2])
}
