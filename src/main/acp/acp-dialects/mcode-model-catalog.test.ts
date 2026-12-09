import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MCODE_LAUNCH_SPEC } from '../../mcode/mcode-acp-launch-spec'
import { mcodeModelEfforts, parseMcodeModelCatalog } from './mcode-model-catalog'

/** Shaped like mcode's config.yaml: the thinking settings it reads decide each model's row and efforts. */
const CONFIG_YAML = [
  'defaultModel: custom_provider:my-gateway/MiniMax-M2.7',
  'defaultModelVariant: thinking',
  'provider:',
  '  minimax:',
  '    name: MiniMax',
  '    model_order: [MiniMax-M4, MiniMax-M3.1-Flash, MiniMax-M3]',
  '    models:',
  '      MiniMax-M3:',
  '        name: M3',
  '        variants: { none-thinking: { thinking: { type: disabled } }, thinking: { thinking: { type: adaptive } } }',
  '        thinking_config: { mode: switchable, default_value: "true" }',
  '      MiniMax-M3.1-Flash:',
  '        name: M3.1-Flash',
  '        variants: { none-thinking: { thinking: { type: disabled } }, thinking: { thinking: { type: adaptive } } }',
  '        thinking_config: { mode: forced_on }',
  '        thinking:',
  '          effortOptions: [default, low, high]',
  '          defaultEffort: default',
  '      MiniMax-M4:',
  '        name: M4',
  '        variants: { none-thinking: { thinking: { type: disabled } }, thinking: { thinking: { type: adaptive } } }',
  '        thinking_config: { mode: forced_on }',
  '        thinking: { effortOptions: [default, low, high], defaultEffort: default }',
  '      MiniMax-Plain:',
  '        name: Plain',
  '      MiniMax-Retired:',
  '        name: Retired',
  '        enabled: false',
  'custom_provider:',
  '  my-gateway:',
  '    options: { baseURL: "https://llm.example.com/anthropic" }',
  '    models:',
  '      MiniMax-M2.7:',
  '        name: M2.7',
  '        thinking_config: { mode: forced_on }',
  '      MiniMax-M3:',
  '        name: M3'
].join('\n')

describe('parseMcodeModelCatalog', () => {
  it('lists each model as the selection id mcode accepts, with the efforts its thinking settings declare', () => {
    expect(parseMcodeModelCatalog(CONFIG_YAML)).toEqual([
      {
        id: 'minimax/MiniMax-M4',
        label: 'MiniMax M4',
        isDefault: false,
        efforts: [
          { value: 'default', label: 'Default' },
          { value: 'low', label: 'Low' },
          { value: 'high', label: 'High' }
        ],
        defaultEffort: 'default',
        declaredDefaultEffort: 'default'
      },
      {
        id: 'minimax/MiniMax-M3.1-Flash',
        label: 'MiniMax M3.1 Flash',
        isDefault: false,
        efforts: [
          { value: 'default', label: 'Default' },
          { value: 'low', label: 'Low' },
          { value: 'high', label: 'High' }
        ],
        defaultEffort: 'default',
        declaredDefaultEffort: 'default'
      },
      {
        id: 'minimax/MiniMax-M3#thinking',
        label: 'MiniMax M3 (minimax)',
        isDefault: false,
        efforts: [
          { value: 'off', label: 'Off' },
          { value: 'on', label: 'On' }
        ],
        defaultEffort: 'on',
        declaredDefaultEffort: 'on'
      },
      {
        id: 'minimax/MiniMax-Plain',
        label: 'MiniMax Plain',
        isDefault: false,
        efforts: [],
        declaredDefaultEffort: null
      },
      {
        id: 'custom_provider:my-gateway/MiniMax-M2.7',
        label: 'MiniMax M2.7',
        isDefault: true,
        efforts: [],
        declaredDefaultEffort: null
      },
      {
        id: 'custom_provider:my-gateway/MiniMax-M3',
        label: 'MiniMax M3 (my-gateway)',
        isDefault: false,
        efforts: [],
        declaredDefaultEffort: null
      }
    ])
  })

  it('lists no model of a migrated legacy copy of the official provider, nor of a withdrawn or disabled one', () => {
    // A default naming the legacy copy resolves to the official provider's model, not another provider's.
    const catalog = parseMcodeModelCatalog(
      [
        'defaultModel: custom_provider:minimax-legacy/MiniMax-M3',
        'provider:',
        '  other-gateway:',
        '    models:',
        '      MiniMax-M3: { name: M3 }',
        '  minimax:',
        '    models:',
        '      MiniMax-M3: { name: M3 }',
        'custom_provider:',
        '  minimax-legacy:',
        '    models:',
        '      MiniMax-M3: { name: M3 }',
        '      MiniMax-M2.7: { name: M2.7 }',
        '  minimax-legacy-2:',
        '    options: { baseURL: "https://agent.minimax.cn/anthropic" }',
        '    models:',
        '      MiniMax-M3.1-Flash-Preview: { name: M3.1-Flash-Preview }',
        '  my-gateway:',
        '    options: { baseURL: "https://llm.example.com/anthropic" }',
        '    models:',
        '      MiniMax-M2.7: { name: M2.7 }',
        '  withdrawn-gateway:',
        '    withdrawn: true',
        '    models:',
        '      MiniMax-M2.7: { name: M2.7 }',
        '  disabled-gateway:',
        '    enabled: false',
        '    models:',
        '      MiniMax-M2.7: { name: M2.7 }'
      ].join('\n')
    )
    expect(catalog.map(({ id, isDefault }) => ({ id, isDefault }))).toEqual([
      { id: 'other-gateway/MiniMax-M3', isDefault: false },
      { id: 'minimax/MiniMax-M3', isDefault: true },
      { id: 'custom_provider:my-gateway/MiniMax-M2.7', isDefault: false }
    ])
  })

  it('reads efforts from _meta["minimax-code/model"].thinking and falls back to seed catalog without _meta', () => {
    const values = (info: Parameters<typeof mcodeModelEfforts>[0]) => {
      const result = mcodeModelEfforts(info)
      return {
        efforts: result.efforts.map((choice) => choice.value),
        defaultEffort: result.defaultEffort
      }
    }
    expect(
      values({
        modelId: 'minimax/MiniMax-M4',
        _meta: {
          'minimax-code/model': {
            thinking: {
              mode: 'forced_on',
              defaultEffort: 'low',
              effortOptions: ['default', 'low', 'high']
            }
          }
        }
      })
    ).toEqual({ efforts: ['default', 'low', 'high'], defaultEffort: 'low' })
    expect(
      values({
        modelId: 'minimax/MiniMax-M3#thinking',
        _meta: { 'minimax-code/model': { thinking: { mode: 'switchable' } } }
      })
    ).toEqual({ efforts: ['off', 'on'], defaultEffort: 'on' })
    expect(
      values({
        modelId: 'minimax/MiniMax-M3',
        _meta: { 'minimax-code/model': { thinking: { mode: 'switchable' } } }
      })
    ).toEqual({ efforts: [], defaultEffort: undefined })
    expect(
      values({
        modelId: 'custom_provider:my-gateway/MiniMax-M2.7',
        _meta: { 'minimax-code/model': { thinking: { mode: 'forced_on' } } }
      })
    ).toEqual({ efforts: [], defaultEffort: undefined })
    expect(values({ modelId: 'm:minimax:MiniMax-M3:v:thinking' }).efforts).toEqual(['off', 'on'])
    expect(values({ modelId: 'minimax/MiniMax-M3#thinking' }).efforts).toEqual(['off', 'on'])
    expect(
      values({ modelId: 'm:custom_provider%3Amy-gateway:MiniMax-M3:v:thinking' }).efforts
    ).toEqual([])
  })

  it('omits On/Off on single-variant switchable models and ignores prototype keys in labels', () => {
    const catalog = parseMcodeModelCatalog(
      [
        'provider:',
        '  minimax:',
        '    models:',
        '      MiniMax-M3:',
        '        name: M3',
        '        variants: { none-thinking: { disabled: true }, thinking: {} }',
        '        thinking_config: { mode: switchable }',
        'custom_provider:',
        '  my-gateway:',
        '    models:',
        '      constructor: {}'
      ].join('\n')
    )
    expect(catalog).toEqual([
      {
        id: 'minimax/MiniMax-M3',
        label: 'MiniMax M3',
        isDefault: false,
        efforts: [],
        declaredDefaultEffort: null
      },
      {
        id: 'custom_provider:my-gateway/constructor',
        label: 'constructor',
        isDefault: false,
        efforts: [],
        declaredDefaultEffort: null
      }
    ])
  })

  it('throws instead of substituting built-in models when the config names none or cannot be read', () => {
    expect(() => parseMcodeModelCatalog('logLevel: info')).toThrow('mcode did not list its models')
    expect(() => parseMcodeModelCatalog('provider: [broken]')).toThrow(
      'mcode config.yaml is not a readable model catalog'
    )
    expect(() => parseMcodeModelCatalog('')).toThrow(
      'mcode config.yaml is not a readable model catalog'
    )
  })

  it('stamps config.yaml under the pinned data directory', () => {
    const dataDir = join('/tmp', 'minimax-home')
    expect(
      MCODE_LAUNCH_SPEC.modelConfigFiles({
        env: { MINIMAX_DATA_DIR: dataDir },
        homePath: '/tmp/user-home',
        directory: '/tmp/workspace'
      })
    ).toEqual([join(dataDir, 'config.yaml')])
  })
})
