/**
 * Line-level service session rules (porch-os ADR-0032, console wording).
 *
 * The backend stores two timestamps, never a state column, so the console
 * derives the same three states from them. Keeping this pure means the row
 * buttons and the status text can be unit-tested without a rendered table.
 */
import type { OrderLine } from '../api/types'

export type LineServiceState = 'not_started' | 'in_service' | 'ended'

type SessionLine = Pick<OrderLine, 'item_type' | 'staff_public_id' | 'duration_minutes'
  | 'service_started_at' | 'service_ended_at' | 'extra_count' | 'extra_minutes'>

export function isServiceLine(line: Pick<OrderLine, 'item_type'>): boolean {
  return line.item_type === 'service'
}

export function lineServiceState(line: SessionLine): LineServiceState {
  if (!line.service_started_at) return 'not_started'
  return line.service_ended_at ? 'ended' : 'in_service'
}

export interface LineActions {
  start: boolean
  end: boolean
  extend: boolean
  remove: boolean
}

/** Inputs needed to decide whether an existing line may be reassigned. */
type ReassignLine = SessionLine & { order_status?: string }

/**
 * ADR-0023 增补 / ADR-0032: an existing line's executor can be swapped in the
 * entry table only when the backend would accept it — service line, order in
 * draft/open, and no service session in progress. Product lines and submitted
 * orders are read-only here; an in-progress session must be ended first or the
 * previous executor would be left "服务中" with the line pointing elsewhere.
 */
export function canReassignLine(line: ReassignLine, canWrite: boolean): boolean {
  if (!canWrite || !isServiceLine(line)) return false
  if (line.order_status && line.order_status !== 'draft' && line.order_status !== 'open') {
    return false
  }
  return lineServiceState(line) !== 'in_service'
}

/**
 * Which buttons a row shows. At most two are ever true, matching the
 * lifecycle: not started → start (needs an executor) + remove; in service →
 * end + extend; ended → remove. Non-service lines only offer remove.
 */
export function lineActions(line: SessionLine, canWrite: boolean): LineActions {
  const none: LineActions = { start: false, end: false, extend: false, remove: false }
  if (!canWrite) return none
  if (!isServiceLine(line)) return { ...none, remove: true }
  const state = lineServiceState(line)
  if (state === 'not_started') {
    return { ...none, start: Boolean(line.staff_public_id), remove: true }
  }
  if (state === 'in_service') {
    return { ...none, end: true, extend: Boolean(line.duration_minutes), remove: false }
  }
  return { ...none, remove: true }
}

/** HH:mm in the shop's timezone (Asia/Shanghai), independent of the browser. */
export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('zh-CN', {
    timeZone: 'Asia/Shanghai', hour12: false, hour: '2-digit', minute: '2-digit',
  })
}

/** Whole minutes actually served, or null while the session is open. */
export function servedMinutes(line: SessionLine): number | null {
  if (!line.service_started_at || !line.service_ended_at) return null
  const ms = new Date(line.service_ended_at).getTime() - new Date(line.service_started_at).getTime()
  if (!Number.isFinite(ms) || ms < 0) return null
  return Math.round(ms / 60000)
}

/** One compact line under the item name: state, clock and extension totals. */
export function lineServiceLabel(line: SessionLine): string {
  const extra = (line.extra_count ?? 0) > 0
    ? ` · 加钟 ${line.extra_count} 次 +${line.extra_minutes ?? 0} 分钟`
    : ''
  if (!isServiceLine(line)) return ''
  const state = lineServiceState(line)
  const duration = line.duration_minutes ? ` · 标称 ${line.duration_minutes} 分钟` : ''
  if (state === 'not_started') return `未上钟${duration}${extra}`
  if (state === 'in_service') {
    const since = line.service_started_at ? `上钟 ${clockTime(line.service_started_at)}` : '上钟'
    return `进行中 · ${since}${duration}${extra}`
  }
  const end = line.service_ended_at ? `下钟 ${clockTime(line.service_ended_at)}` : '已下钟'
  const served = servedMinutes(line)
  return `${end}${served === null ? '' : ` · 服务 ${served} 分钟`}${extra}`
}
