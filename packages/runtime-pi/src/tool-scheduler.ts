import type { AgentHarnessTool } from '@earendil-works/pi-agent-core'

interface Job {
  exclusive: boolean
  heavy: boolean
  start(): void
}

// One queue per harness, including refreshed tools. Pi invokes the parallel
// handlers in model order and returns results in that order via Promise.all.
export class ToolScheduler {
  private readonly starts = new Map<string, () => Promise<void>>()

  deferStart(id: string, emit: () => Promise<void>) { this.starts.set(id, emit) }

  async emitStart(id: string) {
    const emit = this.starts.get(id)
    this.starts.delete(id)
    await emit?.()
  }

  private readonly queue: Job[] = []
  private busy = 0
  private heavy = 0
  private exclusive = false

  wrap<T extends object | undefined>(tool: AgentHarnessTool<T>): AgentHarnessTool<T> {
    const parallel = tool.executionMode === 'parallel'
    const heavy = ['read_image', 'search_files', 'glob_files'].includes(tool.name)
    return {
      ...tool,
      executionMode: 'parallel',
      execute: (...args) => this.run(parallel, heavy, args[2], async () => {
        await this.emitStart(args[0])
        args[2]?.throwIfAborted()
        return tool.execute(...args)
      }),
    }
  }

  run<R>(parallel: boolean, heavy: boolean, signal: AbortSignal | undefined, work: () => Promise<R>): Promise<R> {
    return new Promise<R>((resolve, reject) => {
      signal?.throwIfAborted()
      const cancel = () => {
        const index = this.queue.indexOf(job)
        if (index < 0) return
        this.queue.splice(index, 1)
        reject(signal?.reason)
        this.drain()
      }
      const job: Job = {
        exclusive: !parallel, heavy,
        start: () => {
          signal?.removeEventListener('abort', cancel)
          void Promise.resolve().then(() => {
            signal?.throwIfAborted()
            return work()
          }).then(resolve, reject).finally(() => {
            this.busy--
            if (heavy) this.heavy--
            this.exclusive = false
            this.drain()
          })
        },
      }
      signal?.addEventListener('abort', cancel, { once: true })
      this.queue.push(job)
      this.drain()
    })
  }

  private drain() {
    while (this.busy < 6 && !this.exclusive && this.queue.length) {
      const job = this.queue[0]!
      if ((job.exclusive && this.busy) || (job.heavy && this.heavy >= 2)) break
      this.queue.shift()
      this.busy++
      if (job.heavy) this.heavy++
      this.exclusive = job.exclusive
      job.start()
    }
  }
}
