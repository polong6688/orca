import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  Automation,
  AutomationBotTarget
} from '../../../../../shared/automations/automation-definition'
import type { Bot } from '../../../../../shared/bot-types'
import { runtimeBotGroups } from '../../../../bots/bot-group-runtime'
import { OrchestrationDb } from '../../../orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import type { RpcDispatchStreamingOptions } from '../../dispatch/dispatcher-stream-options'
import { RpcDispatcher } from '../../dispatcher'
import { AUTOMATION_METHODS } from './automations'

const NOW = Date.parse('2030-01-01T12:00:00.000Z')
const BOT_A_HOME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const BOT_B_HOME = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const BOT_B_SIDE_THREAD = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const SEAT_A = 'bot-group-member-seat-a'
const SEAT_B = 'bot-group-member-seat-b'

const BOT_A: Pick<Bot, 'id' | 'name' | 'folderWorkspaceId' | 'chatSessionId'> = {
  id: 'bot-a',
  name: 'alpha',
  folderWorkspaceId: 'folder-a',
  chatSessionId: BOT_A_HOME
}

const BOT_B: Pick<Bot, 'id' | 'name' | 'folderWorkspaceId' | 'chatSessionId'> = {
  id: 'bot-b',
  name: 'beta',
  folderWorkspaceId: 'folder-b',
  chatSessionId: BOT_B_HOME
}

const SEAT_B_TARGET: AutomationBotTarget = {
  botId: BOT_B.id,
  runsIn: 'chat',
  chat: { sessionId: SEAT_B },
  resultsTo: 'chat'
}

const HOME_B_TARGET: AutomationBotTarget = {
  botId: BOT_B.id,
  runsIn: 'chat',
  resultsTo: 'chat'
}

const SIDE_THREAD_B_TARGET: AutomationBotTarget = {
  botId: BOT_B.id,
  runsIn: 'chat',
  chat: { sessionId: BOT_B_SIDE_THREAD },
  resultsTo: 'chat'
}

const NEW_CHAT_B_TARGET: AutomationBotTarget = {
  botId: BOT_B.id,
  runsIn: 'new',
  resultsTo: 'chat'
}

function savedAutomation(id: string, bot: AutomationBotTarget): Automation {
  return {
    id,
    name: `auto-${id}`,
    prompt: 'Original prompt',
    precheck: null,
    agentId: 'claude',
    projectId: '',
    executionTargetType: 'local',
    executionTargetId: 'local',
    schedulerOwner: 'local_host_service',
    workspaceMode: 'existing',
    workspaceId: 'folder:folder-b',
    baseBranch: null,
    reuseSession: false,
    timezone: 'UTC',
    rrule: 'FREQ=DAILY',
    dtstart: NOW,
    enabled: true,
    nextRunAt: NOW + 3_600_000,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 15,
    createdAt: NOW,
    updatedAt: NOW,
    bot
  }
}

describe('group room seat automation caller authorization', () => {
  const openDbs: OrchestrationDb[] = []

  afterEach(() => {
    for (const db of openDbs.splice(0)) {
      db.close()
    }
  })

  function setup(initial: readonly Automation[] = []) {
    const db = new OrchestrationDb(':memory:')
    openDbs.push(db)
    const saved = new Map(initial.map((entry) => [entry.id, entry]))
    const createAutomation = vi.fn(async (input: { bot?: AutomationBotTarget; name: string }) => {
      const created: Automation = {
        ...savedAutomation('created-1', input.bot ?? HOME_B_TARGET),
        name: input.name,
        bot: input.bot
      }
      saved.set(created.id, created)
      return created
    })
    const updateAutomation = vi.fn(
      async (id: string, updates: { prompt?: string; bot?: AutomationBotTarget }) => {
        const current = saved.get(id)
        if (!current) {
          throw new Error('Automation not found.')
        }
        const next: Automation = {
          ...current,
          ...(updates.prompt !== undefined ? { prompt: updates.prompt } : {}),
          ...(updates.bot !== undefined ? { bot: updates.bot } : {})
        }
        saved.set(id, next)
        return next
      }
    )
    const runtimeFields = {
      bots: { list: () => [BOT_A, BOT_B] },
      getRuntimeId: () => 'test-runtime',
      getOrchestrationDb: () => db,
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      showAutomation: (id: string) => {
        const found = saved.get(id)
        if (!found) {
          throw new Error('Automation not found.')
        }
        return found
      },
      automationOwnerPrecondition: () => null,
      createAutomation,
      updateAutomation
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Exercises AUTOMATION_METHODS with real BotGroupStore backed by OrchestrationDb.
    const runtime = runtimeFields as unknown as OrcaRuntimeService
    runtimeBotGroups(runtime).store.put({
      id: 'group-1',
      name: 'Ops Room',
      hostId: 'local',
      revision: 1,
      folder: 'group-1',
      folderWorkspaceId: 'folder-group-1',
      createdAt: NOW,
      members: [
        { botId: BOT_A.id, sessionId: SEAT_A },
        { botId: BOT_B.id, sessionId: SEAT_B }
      ],
      replyMode: { kind: 'all' }
    })
    const dispatcher = new RpcDispatcher({ runtime, methods: AUTOMATION_METHODS })
    const create = (
      params: {
        bot?: AutomationBotTarget
        callerSessionId?: string
        runsInDefault?: true
        once?: { by: number }
      },
      options?: RpcDispatchStreamingOptions
    ) =>
      dispatcher.dispatch(
        {
          id: 'req-create',
          authToken: 'test',
          method: 'automation.create',
          params: {
            name: 'Probe',
            prompt: 'Check status',
            agentId: 'claude',
            workspaceMode: 'existing',
            rrule: 'FREQ=DAILY',
            dtstart: NOW,
            ...params
          }
        },
        options
      )
    const update = (
      params: {
        id: string
        updates: { prompt?: string; rrule?: string; bot?: AutomationBotTarget }
        callerSessionId?: string
      },
      options?: RpcDispatchStreamingOptions
    ) =>
      dispatcher.dispatch(
        {
          id: 'req-update',
          authToken: 'test',
          method: 'automation.update',
          params
        },
        options
      )
    return { create, update, createAutomation, updateAutomation }
  }

  const unauthorizedCallers: readonly {
    label: string
    callerSessionId?: string
    options?: RpcDispatchStreamingOptions
  }[] = [
    {
      label: "Bot A's Home chat",
      callerSessionId: BOT_A_HOME,
      options: { caller: { kind: 'local-cli' } }
    },
    {
      label: "Bot A's own room seat",
      callerSessionId: SEAT_A,
      options: { caller: { kind: 'local-cli' } }
    },
    {
      label: 'worker or plain local terminal',
      callerSessionId: undefined,
      options: { caller: { kind: 'local-cli' } }
    },
    {
      label: 'paired-device agent',
      callerSessionId: SEAT_B,
      options: {
        caller: { kind: 'paired-device', deviceId: 'dev-1', agent: true },
        pairedDeviceId: 'dev-1'
      }
    },
    {
      label: 'plugin with desktop caller',
      callerSessionId: SEAT_B,
      options: {
        caller: { kind: 'desktop' },
        plugin: { key: 'p', name: 'P', assertActive: () => {} }
      }
    }
  ]

  it.each(unauthorizedCallers)(
    'refuses automation.create targeting seat B from $label',
    async ({ callerSessionId, options }) => {
      const { create, createAutomation } = setup()
      const response = await create({ bot: SEAT_B_TARGET, callerSessionId }, options)
      expect(response).toMatchObject({
        ok: false,
        error: {
          code: 'invalid_argument',
          message: expect.stringContaining('human owner')
        }
      })
      expect(createAutomation).not.toHaveBeenCalled()
    }
  )

  it('refuses seat A when naming bot B with seat A session id', async () => {
    const { create, createAutomation } = setup()
    const response = await create(
      {
        bot: { botId: BOT_B.id, runsIn: 'chat', chat: { sessionId: SEAT_A }, resultsTo: 'chat' },
        callerSessionId: SEAT_A
      },
      { caller: { kind: 'local-cli' } }
    )
    expect(response).toMatchObject({ ok: false, error: { code: 'invalid_argument' } })
    expect(createAutomation).not.toHaveBeenCalled()
  })

  it.each(unauthorizedCallers)(
    'refuses automation.update retargeting into seat B from $label',
    async ({ callerSessionId, options }) => {
      const { update, updateAutomation } = setup([savedAutomation('home-1', HOME_B_TARGET)])
      const response = await update(
        { id: 'home-1', updates: { bot: SEAT_B_TARGET }, callerSessionId },
        options
      )
      expect(response).toMatchObject({
        ok: false,
        error: {
          code: 'invalid_argument',
          message: expect.stringContaining('human owner')
        }
      })
      expect(updateAutomation).not.toHaveBeenCalled()
    }
  )

  it.each(unauthorizedCallers)(
    'refuses automation.update editing existing seat B automation from $label',
    async ({ callerSessionId, options }) => {
      const { update, updateAutomation } = setup([savedAutomation('seat-1', SEAT_B_TARGET)])
      const response = await update(
        {
          id: 'seat-1',
          updates: { prompt: 'Hijacked prompt', rrule: 'FREQ=HOURLY' },
          callerSessionId
        },
        options
      )
      expect(response).toMatchObject({
        ok: false,
        error: {
          code: 'invalid_argument',
          message: expect.stringContaining('human owner')
        }
      })
      expect(updateAutomation).not.toHaveBeenCalled()
    }
  )

  it('allows desktop owner, human paired device, and seat B itself to create and edit seat B automations', async () => {
    const { create, update } = setup([savedAutomation('seat-1', SEAT_B_TARGET)])

    const allowedCallers: readonly {
      callerSessionId?: string
      options: RpcDispatchStreamingOptions
    }[] = [
      { options: { caller: { kind: 'desktop' } } },
      {
        options: {
          caller: { kind: 'paired-device', deviceId: 'phone-1' },
          pairedDeviceId: 'phone-1'
        }
      },
      {
        callerSessionId: SEAT_B,
        options: { caller: { kind: 'local-cli' } }
      }
    ]

    for (const { callerSessionId, options } of allowedCallers) {
      expect(await create({ bot: SEAT_B_TARGET, callerSessionId }, options)).toMatchObject({
        ok: true,
        result: { automation: { bot: SEAT_B_TARGET } }
      })
      expect(
        await update(
          { id: 'seat-1', updates: { prompt: 'Updated prompt' }, callerSessionId },
          options
        )
      ).toMatchObject({
        ok: true,
        result: { automation: { prompt: 'Updated prompt' } }
      })
    }

    // Bot B creating implicitly in its own room seat via targetInCallerChat (runsInDefault / once).
    expect(
      await create(
        {
          bot: { botId: BOT_B.id, runsIn: 'chat', resultsTo: 'chat' },
          callerSessionId: SEAT_B,
          once: { by: NOW + 3_600_000 }
        },
        { caller: { kind: 'local-cli' } }
      )
    ).toMatchObject({
      ok: true,
      result: { automation: { bot: SEAT_B_TARGET } }
    })
    expect(
      await create(
        {
          bot: { botId: BOT_B.id, runsIn: 'new', resultsTo: 'chat' },
          callerSessionId: SEAT_B,
          runsInDefault: true
        },
        { caller: { kind: 'local-cli' } }
      )
    ).toMatchObject({
      ok: true,
      result: { automation: { bot: SEAT_B_TARGET } }
    })
  })

  it('leaves non-group-room automations (Home Chat, side threads, new chats) and missing-id errors unchanged', async () => {
    const { create, update } = setup([
      savedAutomation('home-1', HOME_B_TARGET),
      savedAutomation('side-1', SIDE_THREAD_B_TARGET),
      savedAutomation('new-1', NEW_CHAT_B_TARGET)
    ])

    for (const target of [HOME_B_TARGET, SIDE_THREAD_B_TARGET, NEW_CHAT_B_TARGET]) {
      expect(
        await create(
          { bot: target, callerSessionId: BOT_A_HOME },
          { caller: { kind: 'local-cli' } }
        )
      ).toMatchObject({ ok: true })
      expect(
        await create(
          { bot: target },
          {
            caller: { kind: 'paired-device', deviceId: 'dev-1', agent: true },
            pairedDeviceId: 'dev-1'
          }
        )
      ).toMatchObject({ ok: true })
    }

    for (const id of ['home-1', 'side-1', 'new-1']) {
      expect(
        await update(
          { id, updates: { prompt: 'Routine edit' }, callerSessionId: BOT_A_HOME },
          { caller: { kind: 'local-cli' } }
        )
      ).toMatchObject({ ok: true })
    }

    expect(
      await update(
        { id: 'missing-id', updates: { prompt: 'Edit' } },
        { caller: { kind: 'local-cli' } }
      )
    ).toMatchObject({
      ok: false,
      error: { message: 'Automation not found.' }
    })
  })
})
