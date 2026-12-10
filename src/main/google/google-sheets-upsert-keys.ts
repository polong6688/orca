import { GoogleToolError } from './google-api-client'
import { NUMERIC_LITERAL } from './google-sheets-numeric-literal'

// Sheets keeps 15 significant digits, so longer numeric spellings can collide as numbers.
const SHEETS_NUMBER_DIGITS = 15

/** A key's identity: its number when Sheets stores it as one, since a key typed as `-1e3` reads back
 *  as `-1000`; otherwise its text. */
export function upsertKeyIdentity(key: string): string {
  if (!NUMERIC_LITERAL.test(key)) {
    return key
  }
  const value = Number(key)
  const digits = key.split(/[eE]/)[0].replace(/\D/g, '').length
  return digits <= SHEETS_NUMBER_DIGITS && Number.isFinite(value) ? String(value) : key
}

export function requireUniqueUpsertKeys(keys: readonly string[], column: string): void {
  const seen = new Set<string>()
  for (const key of keys) {
    if (!key) {
      throw new GoogleToolError(`A row has no value in the key column ${column}.`)
    }
    if (seen.has(key)) {
      throw new GoogleToolError(
        `Duplicate input key ${JSON.stringify(key)}. Keep one input row per key; nothing changed.`
      )
    }
    seen.add(key)
  }
}

/** Finds the row whose key cell holds a key: the same text first, else the same number. Row 0 is
 *  the header; -1 when no row matches. */
export function upsertRowFinder(storedKeys: readonly string[]): (key: string) => number {
  const identities = storedKeys.map(upsertKeyIdentity)
  return (key) => {
    const exact = storedKeys.indexOf(key, 1)
    return exact !== -1 ? exact : identities.indexOf(upsertKeyIdentity(key), 1)
  }
}
