import { describe, expect, it } from 'vitest'
import type { Room } from '../api/types'
import { floorLabel, groupByFloor, groupByType } from './roomGroup'

function room(
  public_id: string, floor: number, code: string, status = 'active',
  overrides: Partial<Room> = {},
): Room {
  return {
    public_id, floor, code, name: code, status, version: 0,
    room_type: '', room_state: 'free', pinned: false, occupied: false,
    created_at: '', updated_at: '',
    ...overrides,
  }
}

describe('floorLabel', () => {
  it('formats basement, ground and upper floors', () => {
    expect(floorLabel(-2)).toBe('B2')
    expect(floorLabel(-1)).toBe('B1')
    expect(floorLabel(0)).toBe('GF')
    expect(floorLabel(1)).toBe('1F')
    expect(floorLabel(12)).toBe('12F')
  })
})

describe('groupByFloor', () => {
  it('orders floors descending and rooms by code ascending', () => {
    const rooms = [
      room('c', 1, '102'),
      room('a', 2, '201'),
      room('d', 1, '101'),
      room('b', -1, 'B01'),
    ]
    const groups = groupByFloor(rooms)
    expect(groups.map((g) => g.floor)).toEqual([2, 1, -1])
    expect(groups.map((g) => g.label)).toEqual(['2F', '1F', 'B1'])
    expect(groups[1].rooms.map((r) => r.code)).toEqual(['101', '102'])
  })

  it('keeps inactive rooms in their group', () => {
    const groups = groupByFloor([room('x', 1, '101', 'inactive')])
    expect(groups).toHaveLength(1)
    expect(groups[0].rooms[0].status).toBe('inactive')
  })

  it('does not mutate the input', () => {
    const rooms = [room('c', 1, '102'), room('d', 1, '101')]
    groupByFloor(rooms)
    expect(rooms.map((r) => r.code)).toEqual(['102', '101'])
  })

  it('returns an empty list for no rooms', () => {
    expect(groupByFloor([])).toEqual([])
  })
})

describe('groupByType', () => {
  it('groups by type in first-appearance order, untyped last', () => {
    const rooms = [
      room('a', 1, '201', 'active', { room_type: '沐足房' }),
      room('b', 1, '219', 'active', { room_type: '按摩房' }),
      room('c', 1, '202', 'active', { room_type: '沐足房' }),
      room('d', 1, '666', 'active'),
    ]
    const groups = groupByType(rooms)
    expect(groups.map((g) => g.label)).toEqual(['沐足房', '按摩房', '未分组'])
    expect(groups[0].rooms.map((r) => r.code)).toEqual(['201', '202'])
    expect(groups[0].total).toBe(2)
  })

  it('counts free rooms excluding occupied and manual non-free states', () => {
    const rooms = [
      room('a', 1, '201', 'active', { room_type: '沐足房' }),
      room('b', 1, '202', 'active', { room_type: '沐足房', occupied: true }),
      room('c', 1, '203', 'active', { room_type: '沐足房', room_state: 'reserved' }),
      room('d', 1, '205', 'active', { room_type: '沐足房', status: 'inactive' }),
    ]
    const groups = groupByType(rooms)
    expect(groups[0].total).toBe(4)
    expect(groups[0].free).toBe(1)
  })

  it('does not mutate the input', () => {
    const rooms = [room('b', 1, '202'), room('a', 1, '201')]
    groupByType(rooms)
    expect(rooms.map((r) => r.code)).toEqual(['202', '201'])
  })
})
