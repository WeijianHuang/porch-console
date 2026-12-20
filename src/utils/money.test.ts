import { describe, expect, it } from 'vitest'
import { amountsEqual, formatCNY, isValidMoney, subtractAmount } from './money'

describe('money', () => {
  it('formats fixed-point strings with the CNY prefix', () => {
    expect(formatCNY('19.9')).toBe('¥19.90')
    expect(formatCNY('0')).toBe('¥0.00')
    expect(formatCNY('1234.567')).toBe('¥1234.57')
  })

  it('rejects non numeric input', () => {
    expect(isValidMoney('abc')).toBe(false)
    expect(() => formatCNY('abc')).toThrow()
  })

  it('subtracts rounding clamped at zero (ADR-0033)', () => {
    expect(subtractAmount('100.00', '5.50')).toBe('94.50')
    expect(subtractAmount('100.00', '0')).toBe('100.00')
    expect(subtractAmount('10.00', '99.00')).toBe('0.00')
  })

  it('compares money strings exactly for combined payment', () => {
    expect(amountsEqual('100.00', '100')).toBe(true)
    expect(amountsEqual('100.00', '99.99')).toBe(false)
    expect(amountsEqual('0.1', '0.10')).toBe(true)
  })
})
