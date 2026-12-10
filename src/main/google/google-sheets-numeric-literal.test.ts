import { expect, it } from 'vitest'
import { cellsForInput } from './google-sheets'

it('keeps signed numeric literals numeric instead of quoting them as text', () => {
  const values = [['-1e3', '+.5', '-2.E-4', '1.', '1.5', '123', '-0']]
  expect(cellsForInput(values, false)).toEqual(values)
})

it('keeps expressions and formula-like text quoted unless formulas are wanted', () => {
  const values = [['=1+1', '+SUM(A1:A2)', '-1+2', '@SUM(A1:A2)', '-1e3+4']]
  expect(cellsForInput(values, false)).toEqual([
    ["'=1+1", "'+SUM(A1:A2)", "'-1+2", "'@SUM(A1:A2)", "'-1e3+4"]
  ])
})

it('keeps every formula-like input that is not a lone numeric literal quoted', () => {
  const values = [
    [
      '=1e3',
      '@1e3',
      '-1e3*2',
      '+.5-A1',
      '-2.E-4/B2',
      '-1e3&"x"',
      '+1e3 ',
      '-1\n=HYPERLINK("x")',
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

it('leaves a leading-dot-only or sign-only cell alone when it is not a number', () => {
  // A lone "." or "+" starts a formula-ish entry but is not a numeric literal.
  expect(cellsForInput([['.', '+']], false)).toEqual([['.', "'+"]])
})

it('passes formula-like strings through when formulas are requested', () => {
  expect(cellsForInput([['=1+1']], true)).toEqual([['=1+1']])
})
