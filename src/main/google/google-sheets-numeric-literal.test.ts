import { expect, it } from 'vitest'
import { cellsForInput } from './google-sheets'

it('keeps signed numeric literals numeric instead of quoting them as text', () => {
  const values = [['-1e3', '+.5', '-2.E-4', '1.', '1.5', '123', '-0']]
  expect(cellsForInput(values, false)).toEqual(values)
})

it('keeps every formula-like input that is not a lone numeric literal quoted', () => {
  const values = [
    [
      '=1+1',
      '+SUM(A1:A2)',
      '-1+2',
      '@SUM(A1:A2)',
      '-1e3+4',
      '=1e3',
      '@1e3',
      '-1e3*2',
      '+.5-A1',
      '-2.E-4/B2',
      '-1e3&"x"',
      '+1e3 ',
      '-1\n=HYPERLINK("x")',
      '+',
      '-',
      '--1',
      '+-1',
      '-1e',
      '-1e+',
      '-.',
      '-.e3',
      '-1.2.3',
      '-1e3e3',
      '-1,5',
      '-0x1F',
      '-Infinity',
      '-1e3%'
    ]
  ]
  expect(cellsForInput(values, false)).toEqual([values[0].map((cell) => `'${cell}`)])
})
