const gateway = new Map([
  ['rwhub/gpt-6.2-sol', 'gpt-6.2-sol'],
  ['rwhub/gpt-6.3-astra', 'gpt-6.3-astra'],
])

export function gatewayModel(name) {
  if (name === undefined || name === 'deepseek/deepseek-flash') return undefined
  const id = gateway.get(name)
  if (!id) throw Error('Unsupported BFCL model')
  return id
}
