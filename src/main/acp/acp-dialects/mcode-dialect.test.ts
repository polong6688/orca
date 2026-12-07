import { describe, expect, it } from 'vitest'
import type { SessionConfigOption } from '../generated/acp-protocol.generated'
import { MCODE_DIALECT, normalizeMcodeConfigOptions } from './mcode-dialect'
import type { AcpStructuredConnection } from '../process/acp-structured-connection'
import type { AcpStructuredSession } from '../session/acp-structured-session-contract'
import { AcpStructuredOptions } from '../options/acp-structured-options'
import { acpSelectChoices } from '../options/acp-select-choices'
import { applyAcpSessionOption, writeAcpSessionOption } from '../options/acp-session-option-write'
import { applyAcpMessageOptions } from '../turns/acp-message-execution-options'
import { MCODE_LAUNCH_SPEC } from '../../mcode/mcode-acp-launch-spec'
import { sessionHistoryBinaryNames } from '../../native-chat/conversation-adoption/structured-agent-cli-conversations'

type SelectOption = Extract<SessionConfigOption, { type: 'select' }>

const LEGACY_M3_THINKING = 'm:minimax:MiniMax-M3:v:thinking'
const LEGACY_M3_OFF = 'm:minimax:MiniMax-M3:v:'
const LEGACY_FLASH = 'm:minimax:MiniMax-M3.1-Flash:v:thinking'
const LEGACY_M3 = 'm:custom_provider%3Aminimax-legacy:MiniMax-M3:v:thinking'

const M4 = 'minimax/MiniMax-M4'
const FLASH = 'minimax/MiniMax-M3.1-Flash'
const M3_THINKING = 'minimax/MiniMax-M3#thinking'
const M3_OFF = 'minimax/MiniMax-M3#none-thinking'
const CUSTOM_M3 = 'custom_provider:my-gateway/MiniMax-M3'
const CUSTOM_M27 = 'custom_provider:my-gateway/MiniMax-M2.7'

/** Legacy <= 0.8.2 rows: every `variants` key of a model under the `m:` scheme. */
const legacyRows: [string, string][] = [
  [LEGACY_M3_OFF, 'M3'],
  [LEGACY_M3_THINKING, 'M3 · thinking'],
  [LEGACY_FLASH.slice(0, -'thinking'.length), 'M3.1-Flash'],
  [LEGACY_FLASH, 'M3.1-Flash · thinking'],
  [LEGACY_M3, 'M3 · thinking']
]

/** Modern 0.8.3+ rows: forced_on models collapse to bare ids, switchable models emit `#variant`. */
const modernRows: [string, string][] = [
  [M4, 'M4'],
  [FLASH, 'M3.1-Flash'],
  [M3_OFF, 'M3'],
  [M3_THINKING, 'M3 · thinking'],
  [CUSTOM_M3, 'M3'],
  [CUSTOM_M27, 'M2.7']
]

const modelSelect = (
  currentValue: string,
  entries: readonly [string, string][] = modernRows
): SelectOption => ({
  type: 'select',
  id: 'model',
  name: 'Model',
  category: 'model',
  currentValue,
  options: entries.map(([value, name]) => ({ value, name }))
})

const effortMenu: SelectOption = {
  type: 'select',
  id: 'thinkingEffort',
  name: 'Thinking effort',
  category: 'thought_level',
  currentValue: 'default',
  options: [
    { value: 'default', name: 'Default' },
    { value: 'low', name: 'Low' },
    { value: 'high', name: 'High' }
  ]
}

const select = (options: SessionConfigOption[], id: string): SelectOption => {
  const found = options.find((option) => option.id === id)
  if (found?.type !== 'select') {
    throw new Error(`missing select option ${id}`)
  }
  return found
}

describe('mcode session menus', () => {
  it('keeps one row per model and switches thinking for both 0.8.4 and legacy <= 0.8.2 menus', () => {
    const rowsOf = (options: SessionConfigOption[]) =>
      acpSelectChoices(select(options, 'model')).map((choice) => [choice.value, choice.name])

    const modernOff = normalizeMcodeConfigOptions([modelSelect(M3_OFF, modernRows)])
    expect(select(modernOff, 'model').currentValue).toBe(M3_THINKING)
    expect(rowsOf(modernOff)).toEqual([
      [M4, 'MiniMax M4'],
      [FLASH, 'MiniMax M3.1 Flash'],
      [M3_THINKING, 'MiniMax M3 (minimax)'],
      [CUSTOM_M3, 'MiniMax M3 (my-gateway)'],
      [CUSTOM_M27, 'MiniMax M2.7']
    ])
    expect(select(modernOff, 'thinkingEffort').currentValue).toBe('off')

    const legacyOff = normalizeMcodeConfigOptions([modelSelect(LEGACY_M3_OFF, legacyRows)])
    expect(select(legacyOff, 'model').currentValue).toBe(LEGACY_M3_THINKING)
    expect(rowsOf(legacyOff)).toEqual([
      [LEGACY_M3_THINKING, 'MiniMax M3 (minimax)'],
      [LEGACY_FLASH, 'MiniMax M3.1 Flash'],
      [LEGACY_M3, 'MiniMax M3 (minimax-legacy)']
    ])
    expect(select(legacyOff, 'thinkingEffort').currentValue).toBe('off')

    const forcedOn = normalizeMcodeConfigOptions([modelSelect(CUSTOM_M27, modernRows)])
    expect(forcedOn).toHaveLength(1)
    expect(select(forcedOn, 'model').currentValue).toBe(CUSTOM_M27)

    const flash = normalizeMcodeConfigOptions([modelSelect(FLASH, modernRows), effortMenu])
    expect(flash).toHaveLength(2)
    expect(select(flash, 'thinkingEffort')).toEqual(effortMenu)
  })

  // mcode is set through its options: a model write changes the current row, an effort write the effort menu.
  const agentMenu = (
    current: string,
    effort: string,
    entries: readonly [string, string][] = modernRows
  ): SessionConfigOption[] => [
    modelSelect(current, entries),
    ...(current === FLASH || current === M4 ? [{ ...effortMenu, currentValue: effort }] : [])
  ]

  it.each([
    ['switches 0.8.4 model, then thinking off', FLASH, M3_THINKING, 'off', M3_OFF, modernRows],
    [
      'switches 0.8.4 thinking off before any model pick',
      M3_THINKING,
      null,
      'off',
      M3_OFF,
      modernRows
    ],
    ['picks a 0.8.4 effort level', FLASH, FLASH, 'high', FLASH, modernRows],
    ['switches legacy thinking off', LEGACY_M3_THINKING, null, 'off', LEGACY_M3_OFF, legacyRows]
  ] as const)(
    'writes nothing to send once the picker %s',
    async (_case, startsOn, model, effort, expectedModel, entries) => {
      const writes: string[] = []
      let current: string = startsOn
      let currentEffort = 'default'
      const connection: Pick<AcpStructuredConnection, 'setConfigOption' | 'setModel'> = {
        setConfigOption: async (configId: string, value: string) => {
          writes.push(`${configId}=${value}`)
          if (configId === 'model') {
            current = value
          } else {
            currentEffort = value
          }
          return { configOptions: agentMenu(current, currentEffort, entries) }
        },
        setModel: async () => {
          throw new Error('mcode takes a model through its model option')
        }
      }
      const options = new AcpStructuredOptions(MCODE_DIALECT)
      options.adoptSession({ configOptions: agentMenu(current, currentEffort, entries) }, 'new')
      const setOption = async (key: string, value: string) => {
        const write = options.write(key, value)
        if (!write) {
          throw new Error(`mcode offers no session option named ${key}`)
        }
        options.notePick(key)
        await writeAcpSessionOption(connection, options, write, {
          agent: 'minimax-code',
          timeoutMs: 1000,
          key,
          value
        })
      }

      if (model) {
        await setOption('model', model)
      }
      await setOption('effort', effort)
      const expectedEffort = model === FLASH ? effort : 'default'
      expect([current, currentEffort]).toEqual([expectedModel, expectedEffort])

      writes.length = 0
      await applyAcpMessageOptions(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the send path reads spec.agent, spec.dialect and the option state; it reaches session.connection only when an agent's own model command refuses, and mcode has none.
        {
          spec: { agent: 'minimax-code', dialect: MCODE_DIALECT },
          options
        } as unknown as AcpStructuredSession,
        { ...options.reported() },
        setOption,
        () => true
      )
      expect(writes).toEqual([])
      expect([current, currentEffort]).toEqual([expectedModel, expectedEffort])
    }
  )

  it('writes thinking on from an off session even though the model row folds to the thinking id', async () => {
    const writes: string[] = []
    let current = M3_OFF
    const connection: Pick<AcpStructuredConnection, 'setConfigOption' | 'setModel'> = {
      setConfigOption: async (configId: string, value: string) => {
        writes.push(`${configId}=${value}`)
        current = value
        return { configOptions: agentMenu(current, 'default') }
      },
      setModel: async () => {
        throw new Error('mcode takes a model through its model option')
      }
    }
    const options = new AcpStructuredOptions(MCODE_DIALECT)
    options.adoptSession({ configOptions: agentMenu(current, 'default') }, 'new')
    await applyAcpSessionOption(
      { spec: { agent: 'minimax-code' }, connection, options },
      { key: 'effort', value: 'on' },
      { agent: 'minimax-code', timeoutMs: 1000 }
    )
    expect(writes).toEqual([`model=${M3_THINKING}`])
    expect(current).toBe(M3_THINKING)
  })

  it('re-writes the requested model after an agent-side model change following an effort write', async () => {
    const writes: string[] = []
    let current = M3_THINKING
    const connection: Pick<AcpStructuredConnection, 'setConfigOption' | 'setModel'> = {
      setConfigOption: async (configId: string, value: string) => {
        writes.push(`${configId}=${value}`)
        current = value
        return { configOptions: agentMenu(current, 'default') }
      },
      setModel: async () => {
        throw new Error('mcode takes a model through its model option')
      }
    }
    const options = new AcpStructuredOptions(MCODE_DIALECT)
    options.adoptSession({ configOptions: agentMenu(current, 'default') }, 'new')
    const setOption = async (key: string, value: string) => {
      await applyAcpSessionOption(
        { spec: { agent: 'minimax-code' }, connection, options },
        { key, value },
        { agent: 'minimax-code', timeoutMs: 1000 }
      )
    }

    await setOption('effort', 'off')
    expect(writes).toEqual([`model=${M3_OFF}`])

    current = FLASH
    options.adoptConfigOptions(agentMenu(FLASH, 'default'))

    writes.length = 0
    await applyAcpMessageOptions(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only exercises options and spec.dialect.
      {
        spec: { agent: 'minimax-code', dialect: MCODE_DIALECT },
        options
      } as unknown as AcpStructuredSession,
      { model: M3_THINKING, effort: 'off' },
      setOption,
      () => true
    )
    expect(writes).toEqual([`model=${M3_THINKING}`, `model=${M3_OFF}`])
    expect(current).toBe(M3_OFF)
  })

  it('bridges legacy m: and modern provider/model ids in unlistedChatModel and listedSelection', () => {
    const modernListed = [
      { id: M4, label: 'MiniMax M4', efforts: [] },
      { id: M3_THINKING, label: 'MiniMax M3', efforts: [] },
      { id: 'minimax/MiniMax-M3#fast', label: 'MiniMax M3', efforts: [] }
    ]
    expect(
      MCODE_DIALECT.unlistedChatModel?.('m:minimax:MiniMax-M4:v:thinking', modernListed)
    ).toEqual({ model: M4, fastMode: 'false', thinking: 'false' })
    expect(MCODE_DIALECT.unlistedChatModel?.('m:minimax:MiniMax-M3:v:fast', modernListed)).toEqual({
      model: 'minimax/MiniMax-M3#fast',
      fastMode: 'false',
      thinking: 'false'
    })
    expect(
      MCODE_DIALECT.listedSelection?.({ model: 'm:minimax:MiniMax-M3:v:fast' }, modernListed)
    ).toEqual({ model: 'minimax/MiniMax-M3#fast' })
    expect(MCODE_DIALECT.unlistedChatModel?.(LEGACY_M3_OFF, modernListed)).toEqual({
      model: M3_THINKING,
      effort: 'off',
      fastMode: 'false',
      thinking: 'false'
    })
    expect(MCODE_DIALECT.listedSelection?.({ model: LEGACY_M3_OFF }, modernListed)).toEqual({
      model: M3_THINKING,
      effort: 'off'
    })

    const legacyListed = [
      { id: LEGACY_FLASH, label: 'MiniMax M3.1 Flash', efforts: [] },
      { id: LEGACY_M3_THINKING, label: 'MiniMax M3', efforts: [] }
    ]
    expect(MCODE_DIALECT.listedSelection?.({ model: FLASH }, legacyListed)).toEqual({
      model: LEGACY_FLASH
    })
    expect(MCODE_DIALECT.listedSelection?.({ model: M3_OFF }, legacyListed)).toEqual({
      model: LEGACY_M3_THINKING,
      effort: 'off'
    })
  })

  it('prefers the live effort menu when availableModels is absent, invalidates model proof on interrupted variant writes, and guards mcode binary resumes', async () => {
    expect(sessionHistoryBinaryNames(MCODE_LAUNCH_SPEC.sessionHistory)).toContain('mcode')

    const options = new AcpStructuredOptions(MCODE_DIALECT)
    options.adoptSession({ configOptions: [modelSelect(M4, modernRows), effortMenu] }, 'new')
    expect(
      options
        .read()
        .models.find((m) => m.id === M4)
        ?.efforts.map((e) => e.value)
    ).toEqual(['default', 'low', 'high'])

    options.adoptSession({ configOptions: [modelSelect(M3_THINKING, modernRows)] }, 'new')
    options.adoptLaunchModel(M3_THINKING)
    const controller = new AbortController()
    const connection: Pick<AcpStructuredConnection, 'setConfigOption' | 'setModel'> = {
      setConfigOption: async () => {
        controller.abort()
        return new Promise(() => {})
      },
      setModel: async () => {
        throw new Error('unused')
      }
    }
    await expect(
      applyAcpSessionOption(
        { spec: { agent: 'minimax-code' }, connection, options },
        { key: 'effort', value: 'off' },
        { agent: 'minimax-code', timeoutMs: 1000, signal: controller.signal }
      )
    ).rejects.toThrow()
    expect(options.appliedInput.get('model')).toBeUndefined()
  })
})
