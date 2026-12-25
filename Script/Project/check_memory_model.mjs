import { createHash } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import path from 'node:path'
import { osConfig } from '../../Server/src/bootstrap/os-config.ts'
import { LocalEmbedding } from '../../Server/src/modules/os/embedding.ts'

const root = process.env.MON_WORKSPACE_ROOT
if (!root || !path.isAbsolute(root) || process.argv[2] !== '--probe') throw Error('Expected workspace and --probe')
const config = osConfig(root, path.join(root, 'Data/Agent'), undefined, { MON_WORKSPACE_ROOT: root })
const relative = 'Data/Os/Models/bge-small-zh-v1.5'
if (config?.modelPath !== path.join(root, relative)) throw Error('Unexpected model path')
const model = new LocalEmbedding(config.modelPath)
try {
  const vector = await model.embed('伊甸园本地记忆检索')
  const files = {}
  for (const name of ['config.json', '1_Pooling/config.json', 'tokenizer.json', 'model.safetensors']) {
    const file = path.join(config.modelPath, name)
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(file)) hash.update(chunk)
    files[name] = { bytes: statSync(file).size, sha256: hash.digest('hex') }
  }
  console.log('MON_MEMORY_MODEL_JSON:' + JSON.stringify({
    status: 'ready', model: path.basename(relative), path: relative, source: 'shared_configuration', files,
    probe: { backend: 'onnxruntime', dimension: vector.length, normalised: Math.abs(Math.hypot(...vector)-1) < 0.001 },
  }))
} finally { await model.close() }
