/**
 * Room popup grouping (ADR-0031 increment): fold a room's unsettled orders into
 * per-card groups so the checkbox shows a card name, not an order number.
 * Orders whose card is also held by another room's unsettled order are flagged
 * by the backend (`card_cross_room`) and folded into the isolated group.
 * Pure functions only — deterministic, no I/O, unit-tested.
 */
import type { Order, OrderLine } from '../api/types'

export const NO_CARD_KEY = '__no_card__'

export interface RoomCardGroup {
  /** card public id, or NO_CARD_KEY for orders without a card binding. */
  key: string
  cardName: string
  cardCode: string
  /** true when this card is in use by another room's unsettled order too. */
  crossRoom: boolean
  noCard: boolean
  orders: Order[]
}

export interface RoomCardGroups {
  local: RoomCardGroup[]
  remote: RoomCardGroup[]
}

/**
 * Group by card, stable in first-seen order (backend already sorts by
 * created_at DESC). A card is isolated if ANY of its orders is flagged;
 * backend flags every order of the same card, the OR is defensive only.
 */
export function groupOrdersByCard(orders: Order[]): RoomCardGroups {
  const byKey = new Map<string, RoomCardGroup>()
  for (const order of orders) {
    const card = order.card
    const noCard = !card || !card.public_id
    const key = noCard ? NO_CARD_KEY : card!.public_id
    let group = byKey.get(key)
    if (!group) {
      group = {
        key,
        cardName: noCard ? '未绑卡' : (card!.name || card!.code || '未命名手牌'),
        cardCode: noCard ? '' : (card!.code ?? ''),
        crossRoom: false,
        noCard,
        orders: [],
      }
      byKey.set(key, group)
    }
    if (order.card_cross_room) group.crossRoom = true
    group.orders.push(order)
  }
  const local: RoomCardGroup[] = []
  const remote: RoomCardGroup[] = []
  for (const group of byKey.values()) {
    (group.crossRoom ? remote : local).push(group)
  }
  return { local, remote }
}

export function allCardKeys(groups: RoomCardGroups): string[] {
  return [...groups.local, ...groups.remote].map((g) => g.key)
}

/** Orders of the checked card groups, used to build the merged line table. */
export function ordersOfCheckedGroups(groups: RoomCardGroups, checked: Set<string>): Order[] {
  return [...groups.local, ...groups.remote]
    .filter((g) => checked.has(g.key))
    .flatMap((g) => g.orders)
}

/** A read-only line lifted out of an existing order, tagged with its origin. */
export interface RoomOrderLine extends OrderLine {
  cardName: string
  orderNo: string
  /** Order public id: the detail table writes back to this order's lines. */
  orderPublicId: string
  /** ADR-0023 增补: reassignment is only accepted by the backend in draft/open. */
  orderStatus?: string
}

/**
 * Flatten the given orders' lines into rows for the order-entry detail table,
 * each carrying the source card and order number. Existing lines sit in the
 * same table as the lines being added, so "detail" stays one list.
 */
export function mergedLinesOfOrders(orders: Order[]): RoomOrderLine[] {
  return orders.flatMap((order) =>
    (order.lines ?? []).map((line) => ({
      ...line,
      cardName: order.card?.name || order.card?.code || '未绑卡',
      orderNo: order.order_no,
      orderPublicId: order.public_id,
      orderStatus: order.status,
    })),
  )
}
