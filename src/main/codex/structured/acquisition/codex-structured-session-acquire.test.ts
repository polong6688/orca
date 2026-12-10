import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { spawnCodexAppServerConnection } from '../../app-server/codex-app-server-connection'
import { CodexStructuredSessionAdapter } from '../session-lifecycle/codex-structured-session-adapter'
import { rethrowAfterAgentSessionAcquisitionCleanup } from '../../../native-chat/agent-session-wire/termination/structured-agent-session-provider-exit-proof'
import {
  failedAcquisitionRefusal,
  failedAcquisitionSettlement
} from '../../../native-chat/agent-session-wire/acquisition/structured-agent-session-failed-create-refusal'

const wording = { record: null, newSession: false }

async function acquireFailedCodexStart(launch: { command: string; cwd: string }): Promise<unknown> {
  const adapter = new CodexStructuredSessionAdapter({
    resolveLaunch: async () => ({
      command: launch.command,
      args: ['--version'],
      cwd: launch.cwd,
      codexHome: null,
      resumeThreadId: null
    }),
    openConnection: (connectionLaunch, handlers) =>
      spawnCodexAppServerConnection(connectionLaunch, handlers)
  })
  try {
    await adapter.acquire({
      identity: {
        sessionId: 'codex-spawn-failure',
        workspaceId: 'repo::/missing',
        hostId: LOCAL_EXECUTION_HOST_ID,
        agent: 'codex',
        providerHandle: null
      },
      fence: 1,
      spawnToken: 'spawn-token-1'
    })
    throw new Error('expected Codex acquire to fail')
  } catch (error) {
    try {
      return await rethrowAfterAgentSessionAcquisitionCleanup(adapter, 'codex-spawn-failure', error)
    } catch (settledError) {
      return settledError
    }
  }
}

describe('CodexStructuredSessionAdapter processless spawn failures', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-codex-acquire-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('preserves launchFolderMissing instead of masking it with started without a pid', async () => {
    const error = await acquireFailedCodexStart({
      command: process.execPath,
      cwd: join(root, 'unmounted-or-deleted')
    })

    expect(failedAcquisitionSettlement(error, wording).outcome.details).toEqual({
      reason: 'launchFolderMissing'
    })
    expect(failedAcquisitionRefusal(error, wording)?.refusal.details).toEqual({
      reason: 'launchFolderMissing'
    })
  })

  it('preserves cliMissing instead of masking it with started without a pid', async () => {
    const error = await acquireFailedCodexStart({
      command: join(root, 'missing-codex'),
      cwd: root
    })

    expect(failedAcquisitionSettlement(error, wording).outcome.details).toEqual({
      reason: 'cliMissing'
    })
    expect(failedAcquisitionRefusal(error, wording)?.refusal.details).toEqual({
      reason: 'cliMissing'
    })
  })
})
