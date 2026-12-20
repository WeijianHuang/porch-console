/**
 * Pure grouping for rooms (porch-os ADR-0011 / ADR-0029). The backend returns a
 * flat list; both "by floor" and "by type" views are pure frontend folds.
 * No network or store state lives here (DA-01).
 */
import type { Room } from '../api/types'
import { finalRoomState } from './roomState'

export interface FloorGroup {
  floor: number
  label: string
  rooms: Room[]
}

export interface TypeGroup {
  type: string
  label: string
  rooms: Room[]
  total: number
  free: number
}

/** Display label only; never round-trips to the backend. */
export function floorLabel(floor: number): string {
  if (floor < 0) return `B${Math.abs(floor)}`
  if (floor === 0) return 'GF'
  return `${floor}F`
}

/**
 * Group rooms by floor. Floors are ordered descending (higher floors first,
 * basement last); rooms inside a group are ordered by code ascending. The
 * input array is never mutated.
 */
export function groupByFloor(rooms: Room[]): FloorGroup[] {
  const byFloor = new Map<number, Room[]>()
  for (const room of rooms) {
    const bucket = byFloor.get(room.floor)
    if (bucket) bucket.push(room)
    else byFloor.set(room.floor, [room])
  }
  const floors = [...byFloor.keys()].sort((a, b) => b - a)
  return floors.map((floor) => ({
    floor,
    label: floorLabel(floor),
    rooms: [...(byFloor.get(floor) ?? [])].sort((a, b) => {
      if (a.code !== b.code) return a.code.localeCompare(b.code)
      return a.public_id.localeCompare(b.public_id)
    }),
  }))
}

const UNTYPED = ''
const UNTYPED_LABEL = '未分组'

/**
 * Group rooms by their type text (ADR-0029). Order follows first appearance in
 * the input; untyped rooms go last. Within a group rooms sort by code ascending.
 * `total` is the room count; `free` counts rooms whose final state is "free"
 * (see roomState.finalRoomState). Input is never mutated.
 */
export function groupByType(
  rooms: Room[],
  isFree: (room: Room) => boolean = (room) => finalRoomState(room) === 'free',
): TypeGroup[] {
  const byType = new Map<string, Room[]>()
  const order: string[] = []
  for (const room of rooms) {
    const key = (room.room_type ?? '').trim() || UNTYPED
    if (!byType.has(key)) {
      byType.set(key, [])
      order.push(key)
    }
    byType.get(key)!.push(room)
  }
  // Untyped group always last, regardless of where it first appeared.
  const ordered = [...order.filter((k) => k !== UNTYPED), ...(byType.has(UNTYPED) ? [UNTYPED] : [])]
  return ordered.map((key) => {
    const members = [...(byType.get(key) ?? [])].sort((a, b) => {
      if (a.code !== b.code) return a.code.localeCompare(b.code)
      return a.public_id.localeCompare(b.public_id)
    })
    return {
      type: key,
      label: key === UNTYPED ? UNTYPED_LABEL : key,
      rooms: members,
      total: members.length,
      free: members.filter(isFree).length,
    }
  })
}
