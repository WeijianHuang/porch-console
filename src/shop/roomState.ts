/**
 * Pure room display-state rules (porch-os ADR-0029). The backend stores three
 * orthogonal dimensions — status (active/inactive), room_state (manual) and
 * pinned — and projects `occupied` from unresolved orders at read time. This
 * module folds them into one display state; nothing here writes back.
 */
import type { Room } from '../api/types'

export type RoomDisplayState =
  | 'disabled'
  | 'occupied'
  | 'free'
  | 'reserved'
  | 'unassigned'
  | 'cleaning'
  | 'maintenance'

export interface LegendEntry {
  label: string
  tone: string
}

/** Decision priority: disabled > occupied > manual state > free. */
export function finalRoomState(room: Room): RoomDisplayState {
  if (room.status !== 'active') return 'disabled'
  if (room.occupied) return 'occupied'
  switch (room.room_state) {
    case 'reserved':
    case 'unassigned':
    case 'cleaning':
    case 'maintenance':
      return room.room_state
    default:
      return 'free'
  }
}

/** Legend shown above the room grid: 8 swatches, matching the mockup. */
export const ROOM_STATE_LEGEND: LegendEntry[] = [
  { label: '空闲', tone: 'free' },
  { label: '置顶', tone: 'pinned' },
  { label: '预约', tone: 'reserved' },
  { label: '未安排', tone: 'unassigned' },
  { label: '使用中', tone: 'occupied' },
  { label: '待清理', tone: 'cleaning' },
  { label: '维修中', tone: 'maintenance' },
  { label: '停用', tone: 'disabled' },
]

const STATE_LABEL: Record<RoomDisplayState, string> = {
  free: '空闲',
  reserved: '预约',
  unassigned: '未安排',
  occupied: '使用中',
  cleaning: '待清理',
  maintenance: '维修中',
  disabled: '停用',
}

export function roomStateLabel(state: RoomDisplayState): string {
  return STATE_LABEL[state]
}

/** Only an active, unsettled-free room can be billed against. */
export function canOpenRoom(room: Room, canWriteOrder: boolean): boolean {
  return canWriteOrder && room.status === 'active' && !room.occupied && finalRoomState(room) !== 'cleaning'
}

/** Manual states the dropdown can assign (ADR-0029 §2 / ADR-0030 §3). */
export const MANUAL_ROOM_STATES = ['free', 'reserved', 'unassigned', 'cleaning', 'maintenance'] as const
export type ManualRoomState = typeof MANUAL_ROOM_STATES[number]

/**
 * Whether a room's manual state may be edited from the card (ADR-0030 §2/§3).
 * An occupied room is locked to "in use" — the backend PATCH also rejects the
 * write with 409 ROOM_IN_USE, so this is a UI-level hint, not the only guard.
 * A disabled (inactive) room can still be re-stated: room_state is orthogonal
 * to the active/inactive switch and may be prepared before re-enabling.
 */
export function canEditRoomState(room: Room, canWriteRoom: boolean): boolean {
  return canWriteRoom && !room.occupied
}

/**
 * ADR-0031 (amended): there is ONE room entry point — the order-entry page.
 * Occupied or not, a billable room opens it with order.write ('entry', form +
 * card groups); a read-only user with order.read on an occupied room opens the
 * same page in 'view' mode (card groups only). Everything else is inert and
 * shows a hint. Keeping this pure makes the interaction testable.
 */
export type RoomClickMode = 'entry' | 'view' | 'none'

export function roomClickMode(
  room: Room,
  canReadOrder: boolean,
  canWriteOrder: boolean,
): RoomClickMode {
  const billable = room.status === 'active' && finalRoomState(room) !== 'cleaning'
  if (canWriteOrder && billable) return 'entry'
  if (canReadOrder && room.occupied) return 'view'
  return 'none'
}
