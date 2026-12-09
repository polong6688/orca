import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { DeviceRegistry } from './device-registry'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

it('preserves a local nickname through reload and key migration, and resets only the nickname', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orca-device-nickname-'))
  directories.push(directory)
  const registry = new DeviceRegistry(directory)
  const phone = registry.addDevice('Mobile 12/9/2026', 'mobile')
  expect(registry.setMobileDeviceNickname(phone.deviceId, 'Not paired yet')).toBe(false)
  registry.updateLastSeen(phone.deviceId)
  const runtime = registry.addDevice('Desktop', 'runtime')
  registry.updateLastSeen(runtime.deviceId)
  expect(registry.setMobileDeviceNickname(runtime.deviceId, 'Not a phone')).toBe(false)
  expect(registry.setMobileDeviceNickname(phone.deviceId, ' Work iPad\u202e\u0007 ')).toBe(true)
  const reopened = new DeviceRegistry(directory)
  expect(reopened.getDevice(phone.deviceId)).toMatchObject({
    name: 'Mobile 12/9/2026',
    nickname: 'Work iPad'
  })
  expect(reopened.validateToken(phone.token)?.deviceId).toBe(phone.deviceId)

  const keyed = reopened.forkDeviceKey(
    phone.deviceId,
    Buffer.alloc(32, 7).toString('base64'),
    'iPad'
  )
  const migrated = new DeviceRegistry(directory)
  expect(migrated.getDevice(keyed.deviceId)).toMatchObject({ name: 'iPad', nickname: 'Work iPad' })
  expect(migrated.setMobileDeviceNickname(keyed.deviceId, null)).toBe(true)
  const reset = new DeviceRegistry(directory).getDevice(keyed.deviceId)
  expect(reset?.nickname).toBeUndefined()
  expect(reset).toMatchObject({
    devicePublicKeyB64: Buffer.alloc(32, 7).toString('base64'),
    credentialKind: 'device-key',
    name: 'iPad'
  })
})

it('keeps nickname edits when another registry flushes an older sighting', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orca-device-nickname-merge-'))
  directories.push(directory)
  const owner = new DeviceRegistry(directory)
  const phone = owner.addDevice('iPad', 'mobile')
  owner.updateLastSeen(phone.deviceId)
  const stale = new DeviceRegistry(directory)
  owner.setMobileDeviceNickname(phone.deviceId, 'Work iPad')
  stale.updateLastSeen(phone.deviceId)
  expect(new DeviceRegistry(directory).getDevice(phone.deviceId)?.nickname).toBe('Work iPad')
  owner.setMobileDeviceNickname(phone.deviceId, null)
  stale.updateLastSeen(phone.deviceId)
  expect(new DeviceRegistry(directory).getDevice(phone.deviceId)?.nickname).toBeUndefined()
})
