import { lstat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  isSameAgentProcess,
  readHookAgentProcess
} from '../../../agent-status/process/agent-process-presence'
import type { HookListenerState } from '../../listener-state'
import { classifyAntigravityConversationHook } from './antigravity-event-rules'
import {
  prefetchedAntigravityConversationPresence,
  type AntigravityTranscriptOrigin
} from './antigravity-transcript-prefetch-scope'
import { withAntigravityTranscriptReadSlot } from './antigravity-transcript-read-slots'

export type AntigravityPresenceLockProbeResult = 'present' | 'absent' | 'unknown'
export type AntigravityConversationPresence = 'foreground' | 'side' | 'unrelated'

const SAFE_LOCK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/
const ANTIGRAVITY_TRANSCRIPT_TAIL_RE =
  /[\\/]\.system_generated[\\/]logs(?:[\\/]chunks[\\/](?:transcript_full|transcript))?[\\/][^\\/]+$/
const BRAIN_CONVERSATION_RE = /^(.*[^\\/])[\\/]+([^\\/]+)[\\/]+([^\\/]+)$/
// Matches relative dots, POSIX `/`, Windows drive roots (`C:`, `C:\`), and UNC host/share roots (`\\server\share`, `//server/share`).
const FILESYSTEM_ROOT_RE =
  /^(?:\.{1,2}|[\\/]+|[A-Za-z]:[\\/]*|(?:\\\\|\/\/)[^\\/]+(?:[\\/][^\\/]+)?[\\/]*)$/

export function isSafeAntigravityLockId(conversationId: string): boolean {
  return SAFE_LOCK_ID_RE.test(conversationId)
}

function isFilesystemRoot(dir: string): boolean {
  return !dir || FILESYSTEM_ROOT_RE.test(dir)
}

function normalizeAppDataDirForComparison(dir: string): string {
  const normalized = dir.replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' || /^[A-Za-z]:\//.test(normalized)
    ? normalized.toLowerCase()
    : normalized
}

export function deriveAntigravityAppDataDirFromTranscriptPath(
  transcriptPath: string,
  expectedConversationId?: string
): string | undefined {
  const tailMatch = transcriptPath ? ANTIGRAVITY_TRANSCRIPT_TAIL_RE.exec(transcriptPath) : null
  const brainMatch = tailMatch
    ? BRAIN_CONVERSATION_RE.exec(transcriptPath.slice(0, tailMatch.index))
    : null
  if (!brainMatch) {
    return undefined
  }
  const [, appDataDir, brainSegment, conversationId] = brainMatch
  if (
    !appDataDir ||
    !brainSegment ||
    !conversationId ||
    conversationId === '.' ||
    conversationId === '..' ||
    brainSegment.toLowerCase() !== 'brain' ||
    isFilesystemRoot(appDataDir) ||
    (expectedConversationId !== undefined && conversationId !== expectedConversationId)
  ) {
    return undefined
  }
  return appDataDir
}

export function resolveAntigravityPresenceLockPath(
  appDataDir: string,
  conversationId: string
): string | undefined {
  if (!appDataDir.trim() || appDataDir.includes('\0') || !isSafeAntigravityLockId(conversationId)) {
    return undefined
  }
  const presenceDir = join(appDataDir, 'presence')
  const lockPath = join(presenceDir, `${conversationId}.lock`)
  return dirname(lockPath) === presenceDir ? lockPath : undefined
}

export async function probeAntigravityPresenceLock(
  lockPath: string
): Promise<AntigravityPresenceLockProbeResult> {
  try {
    // lstat avoids following symlinks; non-file entries fail open as 'unknown'.
    return (await lstat(lockPath)).isFile() ? 'present' : 'unknown'
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'absent' : 'unknown'
  }
}

export async function readAntigravityConversationPresence(options: {
  knownRootId?: string
  incomingConversationId: string
  incomingTranscriptPath?: string
  knownRootTranscriptPath?: string
  signal?: AbortSignal
}): Promise<AntigravityConversationPresence | undefined> {
  const { knownRootId, incomingConversationId, signal } = options
  if (signal?.aborted || knownRootId === incomingConversationId) {
    return undefined
  }
  const incomingAppDataDir = options.incomingTranscriptPath
    ? deriveAntigravityAppDataDirFromTranscriptPath(
        options.incomingTranscriptPath,
        incomingConversationId
      )
    : undefined
  if (options.incomingTranscriptPath && !incomingAppDataDir) {
    return undefined
  }
  const knownAppDataDir =
    knownRootId && options.knownRootTranscriptPath
      ? deriveAntigravityAppDataDirFromTranscriptPath(options.knownRootTranscriptPath, knownRootId)
      : undefined
  if (
    incomingAppDataDir &&
    knownAppDataDir &&
    normalizeAppDataDirForComparison(incomingAppDataDir) !==
      normalizeAppDataDirForComparison(knownAppDataDir)
  ) {
    return 'unrelated'
  }
  const appDataDir = incomingAppDataDir ?? knownAppDataDir
  const incomingLockPath =
    appDataDir && resolveAntigravityPresenceLockPath(appDataDir, incomingConversationId)
  if (!appDataDir || !incomingLockPath) {
    return undefined
  }
  const incomingStatus = await probeAntigravityPresenceLock(incomingLockPath)
  if (signal?.aborted) {
    return undefined
  }
  if (incomingStatus === 'present') {
    return 'foreground'
  }
  const mainLockPath = knownRootId && resolveAntigravityPresenceLockPath(appDataDir, knownRootId)
  if (incomingStatus !== 'absent' || !mainLockPath) {
    return undefined
  }
  const mainStatus = await probeAntigravityPresenceLock(mainLockPath)
  return mainStatus === 'present' && !signal?.aborted ? 'side' : undefined
}

export function resolveAntigravityKnownRootId(
  state: HookListenerState,
  paneKey: string
): string | undefined {
  const existingWork = state.antigravityChildWorkByPaneKey.get(paneKey)
  const lastStatus = state.lastStatusByPaneKey.get(paneKey)
  if (lastStatus?.agentPresence?.ended) {
    return undefined
  }
  return (
    (!existingWork?.subagentParentProvisional ? existingWork?.subagentParent : undefined) ??
    (lastStatus?.payload.agentType === 'antigravity'
      ? lastStatus.providerSession?.id
      : undefined) ??
    (lastStatus?.agentPresence?.agent === 'antigravity'
      ? lastStatus.agentPresence.session
      : undefined)
  )
}

export function routeAntigravityConversationHook(
  state: HookListenerState,
  paneKey: string,
  payload: Record<string, unknown>,
  conversationId: string | undefined,
  knownRootId: string | undefined,
  origin: AntigravityTranscriptOrigin
): 'root' | 'child' | 'ignore' {
  const role = classifyAntigravityConversationHook(
    payload,
    conversationId,
    knownRootId,
    state.antigravityChildWorkByPaneKey.get(paneKey),
    origin
  )
  if (role === 'child') {
    return 'child'
  }
  if (
    !conversationId ||
    !knownRootId ||
    conversationId === knownRootId ||
    state.lastStatusByPaneKey.get(paneKey)?.agentPresence?.ended
  ) {
    return role === 'unknown' ? 'ignore' : 'root'
  }
  const presence = prefetchedAntigravityConversationPresence(conversationId)
  if (presence === 'foreground') {
    return 'root'
  }
  if (presence === 'side') {
    return 'ignore'
  }
  return role === 'unknown' ? 'ignore' : 'root'
}

export async function probeAntigravityConversationPresence(options: {
  state: HookListenerState
  paneKey: string
  knownRootId?: string
  conversationId: string
  transcriptPath?: string
  agentProcess?: unknown
  wanted: () => boolean
  signal?: AbortSignal
}): Promise<AntigravityConversationPresence | undefined> {
  const { state, paneKey, knownRootId, conversationId, transcriptPath, wanted, signal } = options
  const lastStatus = state.lastStatusByPaneKey.get(paneKey)
  const incomingProcess = readHookAgentProcess('antigravity', options.agentProcess)
  const knownProcess = lastStatus?.agentPresence?.process
  if (
    lastStatus?.agentPresence?.ended ||
    (knownProcess && incomingProcess && !isSameAgentProcess(knownProcess, incomingProcess))
  ) {
    return 'unrelated'
  }
  const knownRootTranscriptPath =
    lastStatus?.payload.agentType === 'antigravity'
      ? lastStatus.providerSession?.transcriptPath
      : undefined
  return withAntigravityTranscriptReadSlot(
    paneKey,
    wanted,
    () =>
      readAntigravityConversationPresence({
        knownRootId,
        incomingConversationId: conversationId,
        incomingTranscriptPath: transcriptPath,
        knownRootTranscriptPath,
        signal
      }),
    undefined,
    { path: transcriptPath ?? knownRootTranscriptPath ?? conversationId, signal, state }
  )
}
