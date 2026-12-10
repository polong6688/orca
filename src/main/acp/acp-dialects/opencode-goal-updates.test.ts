import { describe, expect, it } from 'vitest'
import { OPENCODE_ACP_DIALECT } from './opencode-dialect'

const notify = (params: unknown) => OPENCODE_ACP_DIALECT.notification?.('session/update', params, 0)

// Shapes recorded from opencode 2.5.0 over ACP.
const info = (meta: Record<string, unknown>, title?: string) => ({
  sessionId: 'ses_1',
  update: { sessionUpdate: 'session_info_update', ...(title ? { title } : {}), _meta: meta }
})
const goal = (status: string) => ({
  'opencode/goal': {
    id: 'g1',
    objective: ' Create three files ',
    status,
    rounds: 0,
    maxRounds: 50,
    boot: 'b1',
    updatedAt: 1
  }
})

const reported = (params: unknown) => {
  const mapped = notify(params)
  return mapped?.disposition === 'map' ? mapped.threadGoal : undefined
}

describe('opencode goal notifications', () => {
  it('reports each goal state and a clear', () => {
    expect(reported(info(goal('complete')))).toEqual({
      goal: {
        id: 'g1',
        objective: 'Create three files',
        status: 'complete',
        tokenBudget: null,
        tokensUsed: 0,
        timeUsedSeconds: 0
      }
    })
    expect(reported(info({ 'opencode/goal': null }))).toEqual({ goal: null })
  })

  it('leaves other session info and unknown statuses to the standard handling', () => {
    expect(notify(info({}, 'Title'))).toBeUndefined()
    expect(notify(info(goal('archived')))).toBeUndefined()
  })
})
