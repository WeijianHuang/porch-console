import { describe, expect, it } from 'vitest'
import type { Room } from '../api/types'
import { canEditRoomState, canOpenRoom, finalRoomState, MANUAL_ROOM_STATES, roomClickMode } from './roomState'

function room(overrides: Partial<Room> = {}): Room {
  return {
    public_id: 'r', floor: 1, code: '201', name: 'room', status: 'active',
    room_type: '', room_state: 'free', pinned: false, occupied: false, version: 0,
    created_at: '', updated_at: '',
    ...overrides,
  }
}

describe('finalRoomState', () => {
  it('returns disabled for inactive rooms regardless of other fields', () => {
    expect(finalRoomState(room({ status: 'inactive', occupied: true }))).toBe('disabled')
  })

  it('returns occupied when an unresolved order is bound, overriding manual state', () => {
    expect(finalRoomState(room({ occupied: true, room_state: 'reserved' }))).toBe('occupied')
  })

  it('returns the manual state when active and not occupied', () => {
    for (const s of ['reserved', 'unassigned', 'cleaning', 'maintenance'] as const) {
      expect(finalRoomState(room({ room_state: s }))).toBe(s)
    }
  })

  it('defaults to free', () => {
    expect(finalRoomState(room())).toBe('free')
    expect(finalRoomState(room({ room_state: 'unknown' }))).toBe('free')
  })

  it('pinned does not change the state', () => {
    expect(finalRoomState(room({ pinned: true }))).toBe('free')
    expect(finalRoomState(room({ pinned: true, occupied: true }))).toBe('occupied')
  })
})

describe('canOpenRoom', () => {
  it('allows an active, free room with write permission', () => {
    expect(canOpenRoom(room(), true)).toBe(true)
  })

  it('blocks inactive, occupied, cleaning rooms and read-only users', () => {
    expect(canOpenRoom(room({ status: 'inactive' }), true)).toBe(false)
    expect(canOpenRoom(room({ occupied: true }), true)).toBe(false)
    expect(canOpenRoom(room({ room_state: 'cleaning' }), true)).toBe(false)
    expect(canOpenRoom(room(), false)).toBe(false)
  })

  it('allows reserved and maintenance rooms (manual states billable)', () => {
    expect(canOpenRoom(room({ room_state: 'reserved' }), true)).toBe(true)
    expect(canOpenRoom(room({ room_state: 'maintenance' }), true)).toBe(true)
  })
})

describe('canEditRoomState (ADR-0030)', () => {
  it('allows editing a free/idle room with room.write permission', () => {
    expect(canEditRoomState(room(), true)).toBe(true)
    expect(canEditRoomState(room({ room_state: 'cleaning' }), true)).toBe(true)
    expect(canEditRoomState(room({ status: 'inactive' }), true)).toBe(true)
  })

  it('locks occupied rooms regardless of permission (backend also rejects 409)', () => {
    expect(canEditRoomState(room({ occupied: true }), true)).toBe(false)
  })

  it('denies read-only users', () => {
    expect(canEditRoomState(room(), false)).toBe(false)
  })
})

describe('roomClickMode (ADR-0031 amended: one entry point)', () => {
  it('a billable occupied room opens the order-entry page for writers, even with orders', () => {
    expect(roomClickMode(room({ occupied: true }), true, true)).toBe('entry')
    expect(roomClickMode(room({ occupied: true }), false, true)).toBe('entry')
  })

  it('a read-only user on an occupied room opens the same page in view mode', () => {
    expect(roomClickMode(room({ occupied: true }), true, false)).toBe('view')
  })

  it('occupied room is inert without any order permission', () => {
    expect(roomClickMode(room({ occupied: true }), false, false)).toBe('none')
  })

  it('an unoccupied room opens entry only for writers', () => {
    expect(roomClickMode(room(), true, true)).toBe('entry')
    expect(roomClickMode(room(), true, false)).toBe('none')
  })

  it('is inert when not billable', () => {
    expect(roomClickMode(room({ room_state: 'cleaning' }), true, true)).toBe('none')
    expect(roomClickMode(room({ status: 'inactive' }), true, true)).toBe('none')
  })

  it('an inactive room with orders can still be viewed by readers', () => {
    expect(roomClickMode(room({ status: 'inactive', occupied: true }), true, false)).toBe('view')
  })
})

describe('MANUAL_ROOM_STATES', () => {
  it('covers all five writable manual states and excludes occupied/disabled', () => {
    expect([...MANUAL_ROOM_STATES]).toEqual([
      'free', 'reserved', 'unassigned', 'cleaning', 'maintenance',
    ])
  })
})
