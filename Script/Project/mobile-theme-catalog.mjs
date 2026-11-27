import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

// Parse with the same CSS parser that the desktop Vite build uses.
const requireWeb = createRequire(new URL('../../frontend/web/package.json', import.meta.url))
const { parse } = createRequire(requireWeb.resolve('vite/package.json'))('postcss')

const roles = ['bg', 'card', 'border', 'text', 'text-muted', 'input', 'surface-hover',
  'surface-disabled', 'text-disabled', 'overlay', 'code', 'scrim', 'danger', 'danger-dim', 'on-solid']
const accentRoles = ['accent', 'on-accent', 'accent-dim']
const colorValue = /^(?:#[0-9a-f]{6}|rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*[\d.]+\s*\))$/i

function declarations(node) {
  if (!node) throw new Error('A desktop theme rule required by Android is missing')
  return Object.fromEntries(node.nodes.filter(item => item.type === 'decl').map(item => [item.prop, item.value]))
}

function colors(values, names) {
  return Object.fromEntries(names.map(role => {
    const value = values[`--color-${role}`]
    if (!value || !colorValue.test(value)) throw new Error(`Unsupported desktop color token --color-${role}: ${value}`)
    return [role, value]
  }))
}

function gradient(value) {
  const stops = value?.match(/^linear-gradient\(135deg,\s*(#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)$/i)
  if (!stops) throw new Error(`Unsupported desktop background gradient: ${value}`)
  return stops.slice(1)
}

export async function writeMobileThemeCatalog(source, destination) {
  const root = parse(await readFile(source, 'utf8'), { from: source })
  const defaults = declarations(root.nodes.find(node => node.type === 'atrule' && node.name === 'theme'))
  const rules = new Map(root.nodes.filter(node => node.type === 'rule').map(rule => [rule.selector, rule]))
  const lightSelector = [...rules.keys()].find(selector => /^:root\[data-base-theme\]:not\([^)]*\)$/.test(selector))
  const light = declarations(rules.get(lightSelector))
  const darkBases = new Set([...lightSelector.matchAll(/\[data-base-theme="([^"]+)"\]/g)].map(match => match[1]))
  const rootValues = declarations(rules.get(':root'))
  const bases = {}
  const accents = { light: {}, dark: {} }
  for (const [selector, rule] of rules) {
    const base = selector.match(/^\[data-theme-swatch="([^"]+)"\]$/)?.[1]
    if (base) {
      const dark = darkBases.has(base)
      const specific = rules.get(`:root[data-base-theme="${base}"]`)
      const values = { ...defaults, ...rootValues, ...(dark ? {} : light), ...(specific ? declarations(specific) : {}) }
      bases[base] = { dark, colors: colors(values, roles), gradient: gradient(values['--page-gradient']),
        swatch: gradient(declarations(rule).background) }
    }
    const accent = selector.match(/^:root\[data-accent-theme="([^"]+)"\],\s*\[data-accent-swatch="\1"\]$/)?.[1]
    if (accent) {
      const darkValues = { ...defaults, ...declarations(rule) }
      accents.dark[accent] = colors(darkValues, accentRoles)
      const specific = declarations(rules.get(`${lightSelector}[data-accent-theme="${accent}"]`))
      accents.light[accent] = colors({ ...darkValues, ...light, ...specific }, accentRoles)
    }
  }
  accents.dark.mist = colors(defaults, accentRoles)
  accents.light.mist = colors({ ...defaults, ...light }, accentRoles)
  await writeFile(destination, JSON.stringify({ bases, accents }, null, 2) + '\n')
}
