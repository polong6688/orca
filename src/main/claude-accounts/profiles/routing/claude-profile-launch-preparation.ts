import { access, lstat } from 'node:fs/promises'
import { claudeProfileMarkerPath, type ClaudeProfileDescriptor } from '../claude-profile-paths'
import type { ClaudeProfileSetupReport } from '../setup/claude-profile-setup'
import { claudeProfileSetupFailed } from './claude-profile-launch-errors'

/** Whether `home` is a real folder, read off the main thread's event loop. */
export async function isClaudeProfileHomeDirectory(home: string): Promise<boolean> {
  const stats = await lstat(home).catch(() => null)
  return stats?.isDirectory() ?? false
}

async function isPreparedClaudeProfile(profile: ClaudeProfileDescriptor): Promise<boolean> {
  if (!(await isClaudeProfileHomeDirectory(profile.home))) {
    return false
  }
  return access(claudeProfileMarkerPath(profile)).then(
    () => true,
    () => false
  )
}

/** First construction requires setup; a prepared profile keeps its existing bounded refresh behavior. */
export async function prepareClaudeProfileForLaunch(
  profile: ClaudeProfileDescriptor,
  setUp: (profile: ClaudeProfileDescriptor) => Promise<ClaudeProfileSetupReport>,
  waitMs = 5_000
): Promise<void> {
  if (!(await isPreparedClaudeProfile(profile))) {
    const report = await setUp(profile).catch(() => null)
    if (report?.outcome !== 'prepared') {
      throw claudeProfileSetupFailed()
    }
    return
  }
  const refresh = setUp(profile).catch((error: unknown) => {
    console.warn('[claude-profile] Account refresh failed:', error)
  })
  await Promise.race([refresh, new Promise((resolve) => setTimeout(resolve, waitMs).unref())])
}
