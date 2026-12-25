// Offline only. Install before the real bridge loads its HTTP client.
let requests = 0
globalThis.fetch = async () => {
  requests++
  const mode = process.env.BRIDGE_FIXTURE
  if (requests === 2 && ['bad', 'retry'].includes(mode)) {
    const status = mode === 'bad' ? 400 : 503
    return Response.json({ error: { message: 'fixture-private-message', type: 'server_error' } }, { status })
  }
  const tool = requests === 1 || mode === 'turns'
  const delta = tool
    ? { role: 'assistant', tool_calls: [{ index: 0, id: 'test', type: 'function',
      function: { name: 'exec_command', arguments: JSON.stringify({ command: 'pwd' }) } }] }
    : { role: 'assistant', content: 'ok' }
  const finish = tool ? 'tool_calls' : mode === 'limit' ? 'length' : 'stop'
  const stream = [delta, {}].map((part, i) => 'data: ' + JSON.stringify({
    id: 'chatcmpl-test', created: 1, model: 'gpt-6.2-sol', object: 'chat.completion.chunk',
    choices: [{ index: 0, delta: part, finish_reason: i ? finish : null }],
  }) + '\n\n').join('')
  return new Response(stream + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
}
