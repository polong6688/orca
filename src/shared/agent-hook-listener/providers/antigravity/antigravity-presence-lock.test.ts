import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  deriveAntigravityAppDataDirFromTranscriptPath,
  isSafeAntigravityLockId,
  readAntigravityConversationPresence,
  resolveAntigravityPresenceLockPath
} from './antigravity-presence-lock'

const tempDirs: string[] = []
const txPath = (dir: string, id: string, seg = 'brain'): string =>
  join(dir, seg, id, '.system_generated', 'logs', 'transcript.jsonl')

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-agy-presence-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('deriveAntigravityAppDataDirFromTranscriptPath', () => {
  const posix = '.system_generated/logs/transcript.jsonl'
  const win = '.system_generated\\logs\\transcript.jsonl'
  const winChunk = '.system_generated\\logs\\chunks\\transcript_full\\0001.jsonl'

  it.each([
    [`/home/u/.gemini/agy/brain/main-1/${posix}`, 'main-1', '/home/u/.gemini/agy'],
    [
      `C:\\Users\\me\\.gemini\\agy\\Brain\\main-1\\${winChunk}`,
      'main-1',
      'C:\\Users\\me\\.gemini\\agy'
    ],
    [`\\\\server\\share\\agy\\brain\\main-1\\${win}`, 'main-1', '\\\\server\\share\\agy'],
    [`/home/u/.gemini/agy/brain/main-1/${posix}`, 'other-2', undefined],
    [`/home/u/.gemini/agy/synthetic/main-1/${posix}`, 'main-1', undefined],
    [`/brain/main-1/${posix}`, 'main-1', undefined],
    [`\\brain\\main-1\\${win}`, 'main-1', undefined],
    [`C:\\brain\\main-1\\${win}`, 'main-1', undefined],
    [`\\\\server\\share\\brain\\main-1\\${win}`, 'main-1', undefined],
    [`//server/share/brain/main-1/${posix}`, 'main-1', undefined]
  ])('derives appDataDir for %s', (path, cid, expected) => {
    expect(deriveAntigravityAppDataDirFromTranscriptPath(path, cid)).toBe(expected)
  })
})

describe('presence lock ID and path boundary', () => {
  it.each(['', '.', '..', '../other', 'a/b', 'a\\b', 'id\0', '-leading', 'has space'])(
    'rejects unsafe lock id %j',
    (id) => {
      expect(isSafeAntigravityLockId(id)).toBe(false)
      expect(resolveAntigravityPresenceLockPath('/tmp/agy', id)).toBeUndefined()
    }
  )

  it('accepts a valid conversation UUID', () => {
    const validId = '550e8400-e29b-41d4-a716-446655440000'
    expect(isSafeAntigravityLockId(validId)).toBe(true)
    expect(resolveAntigravityPresenceLockPath('/tmp/agy', validId)).toBe(
      join('/tmp/agy', 'presence', `${validId}.lock`)
    )
  })
})

describe('readAntigravityConversationPresence', () => {
  it('fails open on missing presence dir, non-file lock, mismatched homes, bad paths, or abort', async () => {
    const dirA = await makeTempDir()
    const dirB = await makeTempDir()
    const probe = (
      overrides: Partial<Parameters<typeof readAntigravityConversationPresence>[0]> = {}
    ) =>
      readAntigravityConversationPresence({
        knownRootId: 'main-1',
        incomingConversationId: 'btw-2',
        knownRootTranscriptPath: txPath(dirB, 'main-1'),
        incomingTranscriptPath: txPath(dirB, 'btw-2'),
        ...overrides
      })

    // Missing presence/ directory.
    expect(
      await probe({
        knownRootTranscriptPath: undefined,
        incomingTranscriptPath: txPath(dirA, 'btw-2')
      })
    ).toBeUndefined()

    // Non-file directory at main.lock.
    await mkdir(join(dirA, 'presence', 'main-1.lock'), { recursive: true })
    expect(
      await probe({
        knownRootTranscriptPath: txPath(dirA, 'main-1'),
        incomingTranscriptPath: txPath(dirA, 'btw-2')
      })
    ).toBeUndefined()

    // Mismatched Antigravity homes, unparseable/mismatched incoming transcript, and aborted signal.
    await mkdir(join(dirB, 'presence'), { recursive: true })
    await writeFile(join(dirB, 'presence', 'main-1.lock'), '')
    expect(await probe({ incomingTranscriptPath: txPath(dirA, 'btw-2') })).toBe('unrelated')
    expect(
      await probe({ incomingTranscriptPath: txPath(dirB, 'btw-2', 'synthetic') })
    ).toBeUndefined()
    expect(await probe({ incomingTranscriptPath: txPath(dirB, 'other-cid') })).toBeUndefined()

    const controller = new AbortController()
    controller.abort()
    expect(await probe({ signal: controller.signal })).toBeUndefined()
  })
})
