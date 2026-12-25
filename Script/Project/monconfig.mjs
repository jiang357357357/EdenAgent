import path from "node:path"
import { existsSync, readFileSync, statSync } from "node:fs"

export function legacyBusinessConfig(workspace) {
  if (!workspace || existsSync(path.join(workspace,'Data/Core/DB/SQLite/db.sqlite3'))) return
  if (existsSync(path.join(workspace,'Core/.monconfig'))) return loadMonConfig(path.join(workspace, 'Core'))
}

export function developmentBusinessOrigin(env, workspace, dataRoot) {
  const config = legacyBusinessConfig(workspace)
  const binding = path.join(dataRoot, 'mon-service.json')
  // Match monServiceConfig: explicitly supplied credentials never borrow a realm binding.
  if (env.MON_SERVICE_SHARED_SECRET === undefined && env.MON_SERVICE_USER_ID === undefined &&
      !env.MON_CORE_BASE_URL && existsSync(binding)) {
    const { coreBaseUrl } = JSON.parse(readFileSync(binding, 'utf8'))
    if (typeof coreBaseUrl !== 'string' || !coreBaseUrl.trim()) throw Error('mon-service.json 缺少 coreBaseUrl')
    return businessOrigin({ ...env, MON_CORE_BASE_URL: coreBaseUrl }, config)
  }
  return businessOrigin(env, config)
}

export function businessOrigin(env, config) {
  const explicit = env.MON_CORE_BASE_URL || env.MONCORE_CORE_BASE_URL
  const host = env.CORE_SERVER_HOST ?? config?.get('server', 'HOST', '127.0.0.1') ?? '127.0.0.1'
  const port = env.EDEN_AGENT_CORE_HTTP_PORT ?? env.CORE_SERVER_PORT ?? config?.number('server', 'PORT', 40011) ?? env.EDEN_AGENT_MON_PORT ?? env.MON_AGENT_PORT ?? env.EDEN_AGENT_PORT ?? 40092
  const url = new URL(explicit || `http://${['0.0.0.0', '::'].includes(host) ? '127.0.0.1' : host}:${port}`)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) throw Error('业务服务地址必须是 HTTP 或 HTTPS 站点')
  if (env.MONCORE_CORE_BASE_URL && new URL(env.MONCORE_CORE_BASE_URL).href !== url.href)
    throw Error('MON_CORE_BASE_URL 与 MONCORE_CORE_BASE_URL 不一致')
  return url.origin
}

function *ancestors(start) {
  let current = path.resolve(start)
  if (existsSync(current) && statSync(current).isFile()) current = path.dirname(current)
  while (true) {
    yield current
    const parent = path.dirname(current)
    if (parent === current) return
    current = parent
  }
}

function stripInlineComment(line) {
  let inSingleQuote = false
  let inDoubleQuote = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === "'" && !inDoubleQuote) inSingleQuote = !inSingleQuote
    else if (char === '"' && !inSingleQuote) inDoubleQuote = !inDoubleQuote
    else if ((char === "#" || char === ";") && !inSingleQuote && !inDoubleQuote) {
      if (index === 0 || /\s/.test(line[index - 1])) return line.slice(0, index)
    }
  }
  return line
}

function parse(file) {
  const data = {}
  let section = "_root"

  for (const [index, rawLine] of readFileSync(file, "utf8").split(/\r?\n/).entries()) {
    const line = stripInlineComment(rawLine).trim()
    if (!line) continue

    if (line.startsWith("[")) {
      const match = line.match(/^\[([^\]]+)\]$/)
      if (!match || !match[1].trim()) throw new Error(`${file}:${index + 1}: invalid section`)
      section = match[1].trim().toLowerCase()
      data[section] ??= {}
      continue
    }

    const equals = line.indexOf("=")
    if (equals === -1) throw new Error(`${file}:${index + 1}: expected KEY=VALUE`)
    const key = line.slice(0, equals).trim().toUpperCase()
    if (!key) throw new Error(`${file}:${index + 1}: empty key`)
    data[section] ??= {}
    data[section][key] = line.slice(equals + 1).trim()
  }

  return data
}

export function loadMonConfig(start = process.cwd()) {
  let moduleFile
  let workspaceRoot
  for (const directory of ancestors(start)) {
    const configFile = path.join(directory, ".monconfig")
    if (!moduleFile && existsSync(configFile)) moduleFile = configFile
    if (!workspaceRoot && existsSync(configFile) && existsSync(path.join(directory, ".monworkspace"))) {
      workspaceRoot = directory
    }
  }

  const moduleRoot = moduleFile ? path.dirname(moduleFile) : path.resolve(start)
  const data = moduleFile ? parse(moduleFile) : {}
  const config = {
    data,
    moduleRoot,
    workspaceRoot: workspaceRoot ?? moduleRoot,
    files: moduleFile ? [moduleFile] : [],
    get(section, key, fallback) {
      return data[section.trim().toLowerCase()]?.[key.trim().toUpperCase()] ?? fallback
    },
    number(section, key, fallback) {
      const value = config.get(section, key)
      if (value === undefined || value === "") return fallback
      if (!/^[+-]?\d+$/.test(value)) throw new Error(`[${section}] ${key} must be an integer, got ${JSON.stringify(value)}`)
      return Number(value)
    },
    path(section, key, fallback) {
      const value = config.get(section, key, fallback) ?? fallback
      return path.isAbsolute(value) ? value : path.join(moduleRoot, value)
    },
  }

  return config
}
