import { describe, expect, it } from 'vitest'
import {
  isMcodeThinkingOffId,
  mcodeCliModelFromId,
  mcodeLegacyModelId,
  mcodeModelId,
  mcodeThinkingVariantId,
  parseMcodeModelId
} from './agent-session-option-catalog-mcode'

describe('mcode model ids', () => {
  it('encodes 0.8.3+ ids and round-trips both modern and legacy schemes', () => {
    const legacy = { providerId: 'custom_provider:minimax-legacy', modelId: 'MiniMax-M2.7' }
    const modernOff = mcodeModelId({ ...legacy, variant: '' })
    expect(modernOff).toBe('custom_provider:minimax-legacy/MiniMax-M2.7#none-thinking')
    expect(parseMcodeModelId(modernOff)).toEqual({ ...legacy, variant: '' })
    expect(isMcodeThinkingOffId(modernOff)).toBe(true)
    expect(isMcodeThinkingOffId('custom_provider:minimax-legacy/MiniMax-M2.7#thinking')).toBe(false)
    expect(parseMcodeModelId(mcodeModelId(legacy))).toEqual(legacy)

    const legacyThinking = mcodeLegacyModelId({ ...legacy, variant: 'thinking' })
    expect(legacyThinking).toBe('m:custom_provider%3Aminimax-legacy:MiniMax-M2.7:v:thinking')
    expect(parseMcodeModelId(legacyThinking)).toEqual({ ...legacy, variant: 'thinking' })
    expect(mcodeCliModelFromId(legacyThinking)).toBe(
      'custom_provider:minimax-legacy/MiniMax-M2.7#thinking'
    )
    expect(mcodeCliModelFromId(mcodeLegacyModelId({ ...legacy, variant: '' }))).toBe(modernOff)
  })

  it('switches thinking variants in place and rejects malformed ids', () => {
    expect(mcodeThinkingVariantId('minimax/MiniMax-M3#thinking', false)).toBe(
      'minimax/MiniMax-M3#none-thinking'
    )
    expect(mcodeThinkingVariantId('m:minimax:MiniMax-M3:v:', true)).toBe(
      'm:minimax:MiniMax-M3:v:thinking'
    )
    expect(mcodeThinkingVariantId('minimax/MiniMax-M4', false)).toBeNull()

    // An unencoded compound provider id is also what mcode's own parser refuses.
    for (const invalid of [
      'm:custom_provider:minimax-legacy:MiniMax-M2.7:v:thinking',
      'm:minimax:MiniMax-M3:v:thinking:extra',
      'm:minimax:MiniMax-M3:u:v',
      'm:minimax:MiniMax-M3:v',
      '/MiniMax-M3',
      'minimax/',
      'minimax/MiniMax-M3#',
      'minimax/#thinking'
    ]) {
      expect(parseMcodeModelId(invalid)).toBeNull()
    }
    expect(mcodeCliModelFromId('some-model')).toBe('some-model')
  })
})
