import type { ReplyTimerBreakdown } from './session-timing.ts'

export const timerPhaseKinds = new Set(['model.request', 'model.phase', 'model.response', 'operation.started', 'operation.completed'])
type Phase = ReplyTimerBreakdown['thinking']
const emptyPhase = (): Phase => ({ elapsedMs: 0, activeIds: [] })

function updatePhase(previous: Phase, id: unknown, starting: boolean, time: number): Phase {
  if (typeof id !== 'string' || !id) return previous
  const phase = { ...previous, activeIds: [...previous.activeIds] }
  if (starting) {
    if (!phase.activeIds.includes(id)) {
      if (!phase.activeIds.length) phase.activeSince = time
      phase.activeIds.push(id)
    }
  } else if (phase.activeIds.includes(id)) {
    phase.activeIds = phase.activeIds.filter(value => value !== id)
    if (!phase.activeIds.length && phase.activeSince !== undefined) {
      phase.elapsedMs += Math.max(0, time - phase.activeSince)
      delete phase.activeSince
    }
  }
  return phase
}

function finishPhase(phase: Phase, time: number): Phase {
  return { elapsedMs: phase.elapsedMs + (phase.activeSince === undefined ? 0 : Math.max(0, time - phase.activeSince)), activeIds: [] }
}

type Stages = NonNullable<ReplyTimerBreakdown['stages']>

/** Only explicit stream boundaries count. Never assign a legacy response to a guessed stage. */
function switchStage(previous: Stages | undefined, id: string, stage: unknown, time: number) {
  if (!previous && stage !== 'waiting') return undefined
  const stages: Stages = previous ? { ...previous } : { waiting: emptyPhase() }
  for (const key of ['waiting', 'thinking', 'output'] as const) {
    const phase = stages[key]
    if (key === stage) stages[key] = updatePhase(phase ?? emptyPhase(), id, true, time)
    else if (phase?.activeIds.includes(id)) stages[key] = updatePhase(phase, id, false, time)
  }
  return stages
}

export function emptyBreakdown(): ReplyTimerBreakdown {
  return { thinking: emptyPhase(), tools: emptyPhase(), turnElapsedMs: 0 }
}

export function advancePhase(previous: ReplyTimerBreakdown, kind: string, id: unknown, stage: unknown, time: number) {
  if (typeof id !== 'string' || !id) return previous
  if (kind.startsWith('operation.')) return { ...previous, tools: updatePhase(previous.tools, id, kind === 'operation.started', time) }
  const start = kind === 'model.request'
  if (start === previous.thinking.activeIds.includes(id)) return previous
  const thinking = kind === 'model.phase' ? previous.thinking : updatePhase(previous.thinking, id, start, time)
  const next = start ? (stage === 'stream' ? 'waiting' : undefined) : kind === 'model.phase' ? stage : undefined
  const stages = switchStage(previous.stages, id, next, time)
  return { ...previous, thinking, ...(stages ? { stages } : {}) }
}

export function finishBreakdown(previous: ReplyTimerBreakdown, time: number) {
  const result = { ...previous, thinking: finishPhase(previous.thinking, time), tools: finishPhase(previous.tools, time) }
  if (previous.stages) {
    const stages = { ...previous.stages }
    for (const key of ['waiting','thinking','output'] as const) {
      if (stages[key]) stages[key] = finishPhase(stages[key], time)
    }
    result.stages = stages
  }
  return result
}
