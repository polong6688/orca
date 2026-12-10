// OpenCode 2.5 reports each /goal change as `opencode/goal` metadata on `session_info_update`, null once cleared.

import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { AgentJournalThreadGoalStatus } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AcpDialectNotification, AcpThreadGoalReport } from './acp-dialect'

const GOAL_META = 'opencode/goal'

const STATUS: Readonly<Record<string, AgentJournalThreadGoalStatus>> = {
  active: 'active',
  paused: 'paused',
  complete: 'complete'
}

const goalSchema = lazyZodSchema(() =>
  z.looseObject({ id: z.string(), objective: z.string(), status: z.string() })
)

const envelopeSchema = lazyZodSchema(() =>
  z.looseObject({
    update: z.looseObject({
      sessionUpdate: z.literal('session_info_update'),
      _meta: z.looseObject({}).optional()
    }),
    _meta: z.looseObject({ isReplay: z.boolean().optional() }).nullish()
  })
)

function goalReport(meta: Record<string, unknown> | undefined): AcpThreadGoalReport | undefined {
  if (!meta || !Object.hasOwn(meta, GOAL_META)) {
    return undefined
  }
  if (meta[GOAL_META] === null) {
    return { goal: null }
  }
  const goal = goalSchema.safeParse(meta[GOAL_META]).data
  const status = goal && STATUS[goal.status]
  const objective = goal?.objective.trim()
  if (!goal || !status || !goal.id || !objective) {
    return undefined
  }
  return {
    goal: {
      id: goal.id,
      objective,
      status,
      tokenBudget: null,
      tokensUsed: 0,
      timeUsedSeconds: 0
    }
  }
}

/** Undefined for every other notification, so the update keeps its standard handling. */
export function openCodeGoalNotification(
  method: string,
  params: unknown
): AcpDialectNotification | undefined {
  if (method !== 'session/update') {
    return undefined
  }
  const envelope = envelopeSchema.safeParse(params).data
  const threadGoal = goalReport(envelope?.update._meta)
  if (!envelope || !threadGoal) {
    return undefined
  }
  return {
    disposition: 'map',
    ...(envelope._meta?.isReplay === true ? { replay: true } : {}),
    threadGoal
  }
}
