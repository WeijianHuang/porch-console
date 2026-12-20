import { describe, expect, it } from 'vitest'
import type { Order, OrderLine } from '../api/types'
import { allCardKeys, groupOrdersByCard, mergedLinesOfOrders, NO_CARD_KEY, ordersOfCheckedGroups } from './roomOrderGroups'

function line(lineNo: number, amount: string): OrderLine {
  return {
    line_no: lineNo,
    catalog_item_id: `item-${lineNo}`,
    item_name_snapshot: `项目 ${lineNo}`,
    quantity: '1.00',
    unit_price: amount,
    amount,
  }
}

function order(publicId: string, cardPublicId: string | null, crossRoom?: boolean): Order {
  return {
    public_id: publicId,
    order_no: `SO-${publicId}`,
    status: 'open',
    member_id: null,
    shift_id: null,
    operator_id: 1,
    total_amount: '10.00',
    discount_amount: '0.00',
    version: 0,
    created_at: '2026-12-09T00:00:00Z',
    updated_at: '2026-12-09T00:00:00Z',
    card: cardPublicId
      ? { public_id: cardPublicId, code: `C-${cardPublicId}`, name: `ID 卡 ${cardPublicId}` }
      : null,
    card_cross_room: crossRoom,
  }
}

describe('groupOrdersByCard', () => {
  it('folds orders sharing a card into one group named after the card', () => {
    const { local, remote } = groupOrdersByCard([
      order('a', '1'), order('b', '1'), order('c', '2'),
    ])
    expect(local).toHaveLength(2)
    expect(local[0].cardName).toBe('ID 卡 1')
    expect(local[0].orders.map((o) => o.public_id)).toEqual(['a', 'b'])
    expect(remote).toHaveLength(0)
  })

  it('puts card-held-elsewhere orders into the isolated group, whole card at once', () => {
    const { local, remote } = groupOrdersByCard([
      order('a', '1'), order('b', '2'), order('c', '2', true),
    ])
    expect(local.map((g) => g.key)).toEqual(['1'])
    expect(remote).toHaveLength(1)
    expect(remote[0].key).toBe('2')
    expect(remote[0].orders.map((o) => o.public_id)).toEqual(['b', 'c'])
  })

  it('puts cardless orders in the local group under a placeholder name', () => {
    const { local } = groupOrdersByCard([order('a', null)])
    expect(local).toHaveLength(1)
    expect(local[0].key).toBe(NO_CARD_KEY)
    expect(local[0].cardName).toBe('未绑卡')
    expect(local[0].noCard).toBe(true)
  })

  it('allCardKeys and ordersOfCheckedGroups drive the checkbox selection', () => {
    const groups = groupOrdersByCard([
      order('a', '1'), order('b', '1'), order('c', '2'), order('d', null),
    ])
    expect(allCardKeys(groups)).toEqual(['1', '2', NO_CARD_KEY])
    expect(ordersOfCheckedGroups(groups, new Set(['1']))).toHaveLength(2)
    expect(ordersOfCheckedGroups(groups, new Set(['2', NO_CARD_KEY]))).toHaveLength(2)
    expect(ordersOfCheckedGroups(groups, new Set())).toHaveLength(0)
  })
})

describe('mergedLinesOfOrders', () => {
  it('flattens checked orders into detail rows tagged with card and order number', () => {
    const withLines = (o: Order, lines: OrderLine[]): Order => ({ ...o, lines })
    const rows = mergedLinesOfOrders([
      withLines(order('a', '1'), [line(1, '10.00'), line(2, '5.00')]),
      withLines(order('b', '1'), [line(1, '8.00')]),
    ])
    expect(rows.map((r) => r.amount)).toEqual(['10.00', '5.00', '8.00'])
    expect(rows.map((r) => r.cardName)).toEqual(['ID 卡 1', 'ID 卡 1', 'ID 卡 1'])
    expect(rows.map((r) => r.orderNo)).toEqual(['SO-a', 'SO-a', 'SO-b'])
    expect(rows.map((r) => r.orderPublicId)).toEqual(['a', 'a', 'b'])
  })

  it('names the source "未绑卡" when the order has no card', () => {
    const rows = mergedLinesOfOrders([{ ...order('a', null), lines: [line(1, '1.00')] }])
    expect(rows[0].cardName).toBe('未绑卡')
  })

  it('returns nothing for order-less or empty-line orders', () => {
    expect(mergedLinesOfOrders([])).toEqual([])
    expect(mergedLinesOfOrders([{ ...order('a', '1'), lines: [] }])).toEqual([])
  })
})
