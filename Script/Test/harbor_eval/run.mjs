// Run from any working directory. Keep the API credential out of argv, task files and reports.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gatewayModel } from './models.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const python = join(root, '.run', 'harbor', 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const [mode, ...args] = process.argv.slice(2)
if (!['bfcl', 'retry', 'report', 'compare', 'smoke', 'test', 'terminal'].includes(mode)) {
  throw Error('Choose bfcl, retry, report, compare, smoke, test or terminal')
}
const env = { ...process.env, LITELLM_LOCAL_MODEL_COST_MAP: 'True', PYTHONUTF8: '1' }
const modelIndex = args.indexOf('--exam-model')
if (modelIndex !== -1) {
  const model = args.splice(modelIndex, 2)[1]
  if (!['bfcl', 'retry', 'terminal'].includes(mode) || !model) {
    throw Error('Specify --exam-model for bfcl, retry or terminal')
  }
  env.EDEN_BFCL_MODEL = model
}
const useGateway = gatewayModel(env.EDEN_BFCL_MODEL)
const limitIndex = args.indexOf('--eden-max-tokens')
if (limitIndex !== -1) {
  const limit = args.splice(limitIndex, 2)[1]
  if (mode !== 'terminal' || !['4096', '8192', '16384'].includes(limit)) {
    throw Error('Use --eden-max-tokens 4096, 8192 or 16384 for terminal only')
  }
  env.EDEN_TERMINAL_MAX_TOKENS = limit
}
if (useGateway) delete env.DEEPSEEK_API_KEY
else delete env.RWHUB_KEY
const index = args.indexOf('--eden-profile')
if (index !== -1) {
  if (useGateway) throw Error('Do not combine the RWHub model with a DeepSeek profile')
  if (!(mode === 'smoke' || (mode === 'bfcl' && args.includes('--live')))) {
    throw Error('Local profile is available only for smoke and live BFCL runs')
  }
  const id = Number(args.splice(index, 2)[1])
  if (!Number.isSafeInteger(id) || id < 1) throw Error('Invalid EDEN model id')
  const db = new DatabaseSync(join(root, '../Data/Core/DB/SQLite/db.sqlite3'), { readOnly: true })
  try {
    const row = db.prepare('SELECT api_key, api_endpoint FROM ai_ai_entity WHERE id=? AND ai_model=?').get(id, 'deepseek-flash')
    if (!row?.api_key || new URL(row.api_endpoint).origin !== 'https://api.deepseek.com') {
      throw Error('An official DeepSeek Flash profile is required')
    }
    env.DEEPSEEK_API_KEY = row.api_key
  } finally { db.close() }
}
const module = mode === 'terminal' ? ['harbor.cli.main', 'run']
  : mode === 'test' ? ['unittest', 'Script.Test.harbor_eval.test_contract', 'Script.Test.harbor_eval.test_bridge']
  : ['Script.Test.harbor_eval.' + mode]
const proc = spawn(python, ['-B', '-m', ...module, ...args], { cwd: root, env, stdio: 'inherit', windowsHide: true })
proc.once('error', error => { console.error(error.message); process.exitCode = 1 })
proc.once('exit', code => { process.exitCode = code ?? 1 })
