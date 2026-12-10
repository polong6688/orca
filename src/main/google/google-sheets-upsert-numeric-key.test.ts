import { expect, it } from 'vitest'
import type { GoogleApi } from './google-api-client'
import { upsertSheet, type Cell } from './google-sheets'
import { NUMERIC_LITERAL } from './google-sheets-numeric-literal'

// What Sheets keeps for a USER_ENTERED cell, shown back the way the key column's format shows it.
function storedSheet(display: (value: number) => string, stored: Cell[][] = []): GoogleApi {
  const rows: Cell[][] = [['Key', 'Value'], ...stored]
  const enter = (cell: Cell): Cell =>
    typeof cell !== 'string'
      ? cell
      : cell.startsWith("'")
        ? cell.slice(1)
        : NUMERIC_LITERAL.test(cell)
          ? Number(cell)
          : cell
  return {
    email: 'owner@example.test',
    find: async (_service, _url, read) =>
      read({
        spreadsheetId: 'sheets-numeric-key-fixture',
        properties: { title: 'Records' },
        sheets: [{ properties: { title: 'Data' } }]
      }),
    get: async (_service, _url, read) => {
      const shown = rows.map((row) =>
        row.map((cell) => (typeof cell === 'number' ? display(cell) : cell))
      )
      const result = read({ range: `Data!A1:B${rows.length}`, values: shown })
      if (result === null) {
        throw new Error('Invalid fixture')
      }
      return result
    },
    send: async (_service, write, read) => {
      if (write.url.includes(':append')) {
        const body = write.json
        if (typeof body === 'object' && body !== null && 'values' in body) {
          const values: unknown = body.values
          if (Array.isArray(values)) {
            for (const row of values) {
              if (Array.isArray(row)) {
                rows.push(row.map(enter))
              }
            }
          }
        }
      }
      const result = read({ updates: { updatedRange: 'Data!A2:B2' } })
      if (result === null) {
        throw new Error('Invalid write response')
      }
      return result
    },
    bytes: async () => {
      throw new Error('Unexpected download')
    }
  }
}

it('updates the row a numeric key wrote instead of adding it again', async () => {
  const displays = [String, (value: number) => value.toExponential(2).toUpperCase()]
  for (const display of displays) {
    for (const key of ['-1e3', '+1E+3', '+.5', '-.5', '-2.E-4', '-1.', '1.', '1e3']) {
      const api = storedSheet(display)
      const first = await upsertSheet(api, {
        ref: 'sheets-numeric-key-fixture',
        key: 'Key',
        values: [[key, 'a']]
      })
      const second = await upsertSheet(api, {
        ref: 'sheets-numeric-key-fixture',
        key: 'Key',
        values: [[key, 'b']]
      })
      expect([key, first.done, second.done]).toEqual([
        key,
        'Updated 0, added 1',
        'Updated 1, added 0'
      ])
    }
  }
})

it('treats keys that Sheets stores as the same number as one key', async () => {
  await expect(
    upsertSheet(storedSheet(String), {
      ref: 'sheets-numeric-key-fixture',
      key: 'Key',
      values: [
        ['1e3', 'a'],
        ['1000', 'b']
      ]
    })
  ).rejects.toThrow('Duplicate input key')
})

it('keeps long numeric text keys apart past the digits Sheets can hold', async () => {
  const api = storedSheet(String, [['12345678901234567890', 'a']])
  const other = await upsertSheet(api, {
    ref: 'sheets-numeric-key-fixture',
    key: 'Key',
    values: [['12345678901234567891', 'b']]
  })
  expect(other.done).toBe('Updated 0, added 1')
})
