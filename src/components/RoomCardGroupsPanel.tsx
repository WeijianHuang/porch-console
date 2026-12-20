/**
 * Room card-group selector (ADR-0031): the room's unsettled orders folded into
 * per-card groups, embedded in the order-entry page so "view orders" and
 * "open an order" are the same screen. A checkbox shows a CARD NAME and
 * controls every order of that card; cards also used by another room's
 * unsettled order (backend `card_cross_room`) sit in an isolated section.
 *
 * The panel owns no table of its own any more: the checked cards' lines are
 * reported through `onLinesChange` and rendered in the order-entry detail
 * table, so existing and newly added lines live in one list.
 */
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Checkbox } from 'antd'
import { ordersApi } from '../api/orders'
import { queryKeys } from '../api/keys'
import { ErrorState, PageLoading } from './RequestState'
import { formatCNY, sumAmounts } from '../utils/money'
import {
  allCardKeys, groupOrdersByCard, mergedLinesOfOrders, ordersOfCheckedGroups,
  type RoomCardGroup, type RoomOrderLine,
} from '../shop/roomOrderGroups'

function CardCheckbox({ group, checked, onToggle }: {
  group: RoomCardGroup
  checked: boolean
  onToggle: () => void
}) {
  return (
    <Checkbox
      className={`room-order-pick-item${checked ? ' is-checked' : ''}${group.crossRoom ? ' is-foreign' : ''}`}
      checked={checked}
      onChange={onToggle}
    >
      <span className="room-order-pick-body">
        <span className="room-order-card-name">
          {group.cardName}
          {group.cardCode && group.cardCode !== group.cardName ? (
            <span className="muted room-order-card-code">（{group.cardCode}）</span>
          ) : null}
        </span>
        <span className="room-order-sub muted">
          {group.orders.length} 张单据
          {group.crossRoom ? ' · 其他房间也在用' : ''}
        </span>
      </span>
    </Checkbox>
  )
}

export default function RoomCardGroupsPanel({
  shopId, roomId, canRead, onLinesChange,
}: {
  shopId: string
  roomId?: string
  canRead: boolean
  /** Reports the checked cards' lines to the parent's detail table. */
  onLinesChange?: (lines: RoomOrderLine[]) => void
}) {
  const enabled = Boolean(shopId && roomId && canRead)
  const ordersQuery = useQuery({
    queryKey: queryKeys.roomOrders(shopId, roomId ?? ''),
    queryFn: () => ordersApi.listByRoom(shopId, roomId!),
    enabled,
  })
  const orders = useMemo(() => ordersQuery.data?.data ?? [], [ordersQuery.data])
  const groups = useMemo(() => groupOrdersByCard(orders), [orders])
  const keys = useMemo(() => allCardKeys(groups), [groups])
  const keySignature = keys.join('|')

  /** Selection keyed by the current card set: when the room changes (keys
   * change) it falls back to "all checked"; toggling keeps the user's choice. */
  const [selection, setSelection] = useState<{ sig: string; keys: string[] } | null>(null)
  const effectiveKeys = selection && selection.sig === keySignature ? selection.keys : keys
  const checked = new Set(effectiveKeys)
  const allChecked = keys.length > 0 && effectiveKeys.length === keys.length
  const someChecked = effectiveKeys.length > 0 && !allChecked

  const setAll = (on: boolean) => setSelection({ sig: keySignature, keys: on ? keys : [] })
  const toggle = (key: string) => {
    const next = new Set(effectiveKeys)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setSelection({ sig: keySignature, keys: [...next] })
  }

  const checkedOrders = useMemo(
    () => ordersOfCheckedGroups(groups, checked),
    // `checked` is a fresh Set each render; the card list is the real input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groups, keySignature, effectiveKeys.join('|')],
  )
  const checkedLines = useMemo(() => mergedLinesOfOrders(checkedOrders), [checkedOrders])
  const checkedTotal = sumAmounts(checkedOrders.map((o) => o.total_amount))

  // Push the selection's lines up so the parent's detail table can render them
  // inline with the lines being added. `checkedLines` is memoised, so this
  // settles after one render per selection change.
  useEffect(() => {
    onLinesChange?.(checkedLines)
  }, [checkedLines, onLinesChange])

  if (!canRead) return null

  const renderSection = (label: string, items: RoomCardGroup[], isolated: boolean) =>
    items.length === 0 ? null : (
      <div className={`room-order-card-section${isolated ? ' is-foreign' : ''}`}>
        <div className="room-order-section-title">
          {label}
          <span className="muted"> · {items.length} 个手牌</span>
        </div>
        <div className="room-order-picker">
          {items.map((group) => (
            <CardCheckbox
              key={group.key}
              group={group}
              checked={checked.has(group.key)}
              onToggle={() => toggle(group.key)}
            />
          ))}
        </div>
      </div>
    )

  return (
    <section className="room-order-groups-panel">
      <div className="panel-head entry-lines-head">
        <h4>手牌组 · 本房间已有未结订单</h4>
        {enabled && orders.length > 0 ? (
          <span className="muted">
            已选 {checked.size}/{keys.length} 个手牌 · {checkedOrders.length} 张单据 · 合计 {formatCNY(checkedTotal)}
          </span>
        ) : null}
      </div>
      {!roomId ? (
        <p className="muted room-order-hint">先选择房间，再查看该房间的手牌组。</p>
      ) : ordersQuery.isPending ? (
        <PageLoading />
      ) : ordersQuery.error ? (
        <ErrorState error={ordersQuery.error} onRetry={() => void ordersQuery.refetch()} />
      ) : orders.length === 0 ? (
        <p className="muted room-order-hint">该房间当前没有未结订单，可直接开单。</p>
      ) : (
        <div className="room-order-merge">
          <div className="room-order-select-head">
            <Checkbox
              checked={allChecked}
              indeterminate={someChecked}
              onChange={(e) => setAll(e.target.checked)}
            >
              全选
            </Checkbox>
            <span className="muted">勾选的手牌单据会并入下方明细，取消勾选即从明细中移除</span>
          </div>
          {renderSection('本房间手牌', groups.local, false)}
          {renderSection('非本房间手牌（已隔离）', groups.remote, true)}
        </div>
      )}
    </section>
  )
}
