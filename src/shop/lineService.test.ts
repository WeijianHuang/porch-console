import { describe, expect, it } from 'vitest'
import {
  canReassignLine, clockTime, lineActions, lineServiceLabel, lineServiceState, servedMinutes,
} from './lineService'

const line = (over: Partial<Parameters<typeof canReassignLine>[0]> = {}) => ({
  item_type: 'service' as const,
  staff_public_id: 'staff-1',
  duration_minutes: 60,
  service_started_at: null,
  service_ended_at: null,
  extra_count: 0,
  extra_minutes: 0,
  ...over,
})

describe('lineServiceState', () => {
  it('derives the three states from the two timestamps', () => {
    expect(lineServiceState(line())).toBe('not_started')
    expect(lineServiceState(line({ service_started_at: '2026-12-09T04:03:00Z' }))).toBe('in_service')
    expect(lineServiceState(line({
      service_started_at: '2026-12-09T04:03:00Z', service_ended_at: '2026-12-09T04:31:00Z',
    }))).toBe('ended')
  })
})

describe('lineActions', () => {
  it('offers start + remove before the service begins', () => {
    expect(lineActions(line(), true)).toEqual({ start: true, end: false, extend: false, remove: true })
  })

  it('blocks start when the line has no executor', () => {
    expect(lineActions(line({ staff_public_id: null }), true).start).toBe(false)
  })

  it('offers end + extend while in service, and no remove', () => {
    expect(lineActions(line({ service_started_at: '2026-12-09T04:03:00Z' }), true))
      .toEqual({ start: false, end: true, extend: true, remove: false })
  })

  it('offers neither end nor extend after the service ended, only remove', () => {
    expect(lineActions(line({
      service_started_at: '2026-12-09T04:03:00Z', service_ended_at: '2026-12-09T04:31:00Z',
    }), true)).toEqual({ start: false, end: false, extend: false, remove: true })
  })

  it('gives product lines only remove, and nothing at all without order.write', () => {
    expect(lineActions(line({ item_type: 'product', duration_minutes: null }), true))
      .toEqual({ start: false, end: false, extend: false, remove: true })
    expect(lineActions(line(), false))
      .toEqual({ start: false, end: false, extend: false, remove: false })
  })
})

describe('lineServiceLabel', () => {
  it('shows the nominal duration before start and the served minutes after end', () => {
    expect(lineServiceLabel(line())).toBe('未上钟 · 标称 60 分钟')
    expect(lineServiceLabel(line({
      service_started_at: '2026-12-09T04:03:00Z', service_ended_at: '2026-12-09T04:31:00Z',
    }))).toBe('下钟 12:31 · 服务 28 分钟')
  })

  it('appends the extension totals', () => {
    expect(lineServiceLabel(line({
      service_started_at: '2026-12-09T04:03:00Z', extra_count: 2, extra_minutes: 120,
    }))).toBe('进行中 · 上钟 12:03 · 标称 60 分钟 · 加钟 2 次 +120 分钟')
  })

  it('renders nothing for a product line', () => {
    expect(lineServiceLabel(line({ item_type: 'product', duration_minutes: null }))).toBe('')
  })
})

describe('canReassignLine', () => {
  it('allows a service line in draft/open before start or after end', () => {
    expect(canReassignLine(line(), true)).toBe(true)
    expect(canReassignLine(line({ order_status: 'draft' }), true)).toBe(true)
    expect(canReassignLine(line({
      order_status: 'open',
      service_started_at: '2026-12-09T04:03:00Z', service_ended_at: '2026-12-09T04:31:00Z',
    }), true)).toBe(true)
  })

  it('blocks an in-service line, a submitted order, a product line and read-only users', () => {
    expect(canReassignLine(line({ service_started_at: '2026-12-09T04:03:00Z' }), true)).toBe(false)
    expect(canReassignLine(line({ order_status: 'pending_payment' }), true)).toBe(false)
    expect(canReassignLine(line({ item_type: 'product', duration_minutes: null }), true)).toBe(false)
    expect(canReassignLine(line(), false)).toBe(false)
  })
})

describe('clockTime / servedMinutes', () => {
  it('formats in Asia/Shanghai regardless of the host timezone', () => {
    expect(clockTime('2026-12-09T04:03:00Z')).toBe('12:03')
  })

  it('returns null while the session is open and rounds whole minutes', () => {
    expect(servedMinutes(line({ service_started_at: '2026-12-09T04:03:00Z' }))).toBeNull()
    expect(servedMinutes(line({
      service_started_at: '2026-12-09T04:03:00Z', service_ended_at: '2026-12-09T04:31:30Z',
    }))).toBe(29)
  })
})
