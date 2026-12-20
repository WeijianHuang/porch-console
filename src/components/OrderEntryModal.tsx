/** Room order entry + existing-order detail, one screen (ADR-0005 amendment,
 * ADR-0031). This is the single home-page room entry point: clicking any room
 * opens it. Orders already in the room are selectable as card groups at the top
 * (read-only, see RoomCardGroupsPanel); their lines are merged into the SAME
 * detail table as the lines being added, so "detail" is one list — existing
 * rows are read-only, new rows stay editable. order.read shows the groups and
 * the merged detail; order.write adds the entry form — a read-only user sees
 * the same screen with no submit.
 *
 * Opening an order is the one write the home page is allowed to start, and it
 * only starts it: the modal collects a room, a card and a cart, then hands the
 * work to the same endpoints the order pages use. Nothing is priced on the
 * client — the total shown as 预计 is an estimate, and the submitted
 * total_amount is read back from the server's line snapshots, because submit
 * compares the two as exact decimals (design/03 §8).
 *
 * A room is not a lock (ADR-0022): opening a second order on the same room is
 * allowed, and this modal says so instead of blocking it.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Decimal from 'decimal.js'
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { Alert, Button, InputNumber, Modal, Popconfirm, Select, Space, Table, Tag, Tooltip, message } from 'antd'
import { useNavigate } from 'react-router-dom'
import { cardsApi } from '../api/cards'
import { catalogApi } from '../api/catalog'
import { ordersApi } from '../api/orders'
import { paymentMethodsApi } from '../api/paymentMethods'
import { roomsApi } from '../api/rooms'
import { staffApi } from '../api/queues'
import { queryKeys } from '../api/keys'
import type { CatalogItem, Order, Room, StaffSummary } from '../api/types'
import { isServiceItem, qualifiedStaffForItem } from '../shop/orderStaff'
import {
  canReassignLine, isServiceLine, lineActions, lineServiceLabel, lineServiceState,
} from '../shop/lineService'
import type { RoomOrderLine } from '../shop/roomOrderGroups'
import { floorLabel } from '../shop/roomGroup'
import { amountsEqual, formatCNY, lineAmount, subtractAmount, sumAmounts } from '../utils/money'
import ProductPickerModal from './ProductPickerModal'
import RoomCardGroupsPanel from './RoomCardGroupsPanel'
import ServicePickerModal from './ServicePickerModal'
import StaffPickerModal from './StaffPickerModal'
import { hasPermission, useAuthStore } from '../stores/authStore'

interface CartLine {
  key: string
  item: CatalogItem
  quantity: number
  /** ADR-0023: executor of a service line; product lines leave it empty. */
  staffId?: string
}

/** One row of the detail table: an existing order's line, or a line being added. */
type EntryRow =
  | { kind: 'existing'; key: string; line: RoomOrderLine }
  | { kind: 'cart'; key: string; line: CartLine }

/** Who the queue-only picker is choosing a staff member for. */
type StaffPickTarget =
  | { kind: 'cart'; key: string; item: CatalogItem; currentStaffId?: string }
  | {
    kind: 'existing'
    orderPublicId: string
    lineNo: number
    itemId: string
    currentStaffId?: string | null
  }

export default function OrderEntryModal({
  open, shopId, room, onClose, onCreated,
}: {
  open: boolean
  shopId: string
  /** Room clicked on the home page; prefilled but still switchable. */
  room: Room | null
  onClose: () => void
  onCreated: () => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const permissions = useAuthStore((state) => state.permissions)
  const canWriteOrder = hasPermission(permissions, 'order.write')
  const canReadOrder = hasPermission(permissions, 'order.read')
  const [step, setStep] = useState<'entry' | 'done' | 'draft'>('entry')
  const [failure, setFailure] = useState<string | null>(null)
  const [roomId, setRoomId] = useState<string | undefined>()
  const [cardId, setCardId] = useState<string | undefined>()
  const [itemId, setItemId] = useState<string | undefined>()
  const [cart, setCart] = useState<CartLine[]>([])
  /** Lines of the room's existing unsettled orders, checked cards only. */
  const [existingLines, setExistingLines] = useState<RoomOrderLine[]>([])
  const [created, setCreated] = useState<Order | null>(null)
  const [staffPickerOpen, setStaffPickerOpen] = useState(false)
  const [staffPickTarget, setStaffPickTarget] = useState<StaffPickTarget | null>(null)
  const [servicePickerOpen, setServicePickerOpen] = useState(false)
  const [productPickerOpen, setProductPickerOpen] = useState(false)
  /** ADR-0033: whole-order rounding applied at submit (this order's cart only). */
  const [rounding, setRounding] = useState<string>('0')
  /** ADR-0033: per-method amounts in the settlement modal, keyed by method code. */
  const [payEntries, setPayEntries] = useState<Record<string, string>>({})
  // Set as soon as POST /orders returns. onError must read it from a ref:
  // setCreated lands in the next render, so the mutation's own closure would
  // still see null and silently drop the "draft already exists" hint.
  const draftRef = useRef<Order | null>(null)

  // A fresh room click always starts a fresh order: reusing the previous cart
  // would silently bill the next guest for the previous guest's items.
  useEffect(() => {
    if (!open) return
    setStep('entry')
    setCreated(null)
    setFailure(null)
    draftRef.current = null
    setCart([])
    setExistingLines([])
    setCardId(undefined)
    setItemId(undefined)
    setRoomId(room?.public_id)
    setRounding('0')
    setPayEntries({})
    setStaffPickerOpen(false)
    setStaffPickTarget(null)
    setServicePickerOpen(false)
    setProductPickerOpen(false)
  }, [open, room?.public_id])

  const roomsQ = useQuery({
    queryKey: queryKeys.rooms(shopId),
    queryFn: () => roomsApi.list(shopId),
    enabled: open,
  })
  const cardsQ = useQuery({
    queryKey: queryKeys.cards(shopId),
    queryFn: () => cardsApi.list(shopId),
    enabled: open,
  })
  const catalogQ = useQuery({
    queryKey: queryKeys.catalog,
    queryFn: () => catalogApi.list(),
    enabled: open,
  })
  // ADR-0023: qualification comes from the staff list in one call; each line
  // filters it by its own service item instead of issuing an N+1 request.
  const staffQ = useQuery({
    queryKey: queryKeys.staff(shopId),
    queryFn: () => staffApi.list(shopId),
    enabled: open,
  })
  // ADR-0033: only active shop payment methods are offered at settlement.
  const payMethodsQ = useQuery({
    queryKey: queryKeys.paymentMethods(shopId),
    queryFn: () => paymentMethodsApi.list(shopId),
    enabled: open,
  })
  const activePayMethods = (payMethodsQ.data?.data ?? [])
    .filter((m) => m.status === 'active')
    .sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code))

  // A card is bindable only while it is active, held by a staff member and not
  // already occupied by another active order (ADR-0022 §2). Filtering here
  // keeps 409 CARD_NOT_HELD / CARD_BOUND_TO_ORDER off the happy path.
  const cardOptions = (cardsQ.data?.data ?? [])
    .filter((c) => c.status === 'active' && c.holder && !c.bound_order)
    .map((c) => ({
      value: c.public_id,
      label: `${c.code} · ${c.name}（${c.holder?.display_name}）`,
    }))
  const roomOptions = (roomsQ.data?.data ?? [])
    .filter((r) => r.status === 'active')
    .map((r) => ({
      value: r.public_id,
      label: `${floorLabel(r.floor)} · ${r.code} ${r.name}`,
    }))
  const itemOptions = (catalogQ.data?.data ?? [])
    .filter((item) => item.active)
    .map((item) => ({
      value: item.public_id,
      label: `${item.name} · ${formatCNY(item.base_price)}${isServiceItem(item) ? ' · 需服务员' : ''}`,
    }))
  const staffList: StaffSummary[] = staffQ.data?.data ?? []

  const estimate = useMemo(
    () => sumAmounts(cart.map((line) => lineAmount(line.item.base_price, line.quantity))),
    [cart],
  )
  const existingTotal = useMemo(
    () => sumAmounts(existingLines.map((line) => line.amount)),
    [existingLines],
  )
  // ADR-0033: rounding belongs to this new order (the cart), not the room's
  // existing orders. cartPayable is what submit freezes as total_amount.
  const cartPayable = subtractAmount(estimate, rounding || '0')
  const roundingInvalid = (() => {
    try {
      const r = Number(rounding || '0')
      return !Number.isFinite(r) || r < 0 || new Decimal(rounding || '0').gt(estimate)
    } catch {
      return true
    }
  })()
  const detailTotal = sumAmounts([existingTotal, cartPayable])

  // One table for both sources: existing lines first (they belong to the room),
  // then the lines being added. Keys stay unique because an existing row is
  // keyed by order number + line number and a cart row by its client-side uuid.
  const detailRows: EntryRow[] = useMemo(() => [
    ...existingLines.map((line) => ({
      kind: 'existing' as const,
      key: `existing:${line.orderNo}:${line.line_no}`,
      line,
    })),
    ...cart.map((line) => ({ kind: 'cart' as const, key: `cart:${line.key}`, line })),
  ], [existingLines, cart])

  const addItem = (value: string) => {
    const item = (catalogQ.data?.data ?? []).find((i) => i.public_id === value)
    if (!item) return
    setCart((prev) => [...prev, { key: crypto.randomUUID(), item, quantity: 1 }])
    setItemId(undefined)
  }

  // ADR-0024: the picker adds a service line with its executor preselected.
  // It reuses the same cart shape, so the existing per-line editor stays
  // authoritative and the server still revalidates qualifications on submit.
  const addFromPicker = (item: CatalogItem, staffPublicID: string) => {
    setCart((prev) => [
      ...prev,
      { key: crypto.randomUUID(), item, quantity: 1, staffId: staffPublicID },
    ])
  }

  // ADR-0023: product lines never carry an executor. The product picker's
  // attribution selectors are display-only, so only item and quantity reach
  // the cart; the server still rejects any staff id on a product line.
  const addProductFromPicker = (item: CatalogItem, quantity: number) => {
    setCart((prev) => [
      ...prev,
      { key: crypto.randomUUID(), item, quantity },
    ])
  }

  const setQuantity = (key: string, quantity: number | null) => {
    setCart((prev) =>
      prev.map((line) => (line.key === key ? { ...line, quantity: quantity ?? 1 } : line)),
    )
  }

  const setLineStaff = (key: string, staffId: string | undefined) => {
    setCart((prev) =>
      prev.map((line) => (line.key === key ? { ...line, staffId } : line)),
    )
  }

  const invalidateOrderData = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.orders(shopId) })
    void queryClient.invalidateQueries({ queryKey: queryKeys.cards(shopId) })
    onCreated()
  }

  const createOrder = useMutation({
    mutationFn: async () => {
      if (!roomId || !cardId) throw new Error('请先选择房间与 ID 卡')
      if (cart.length === 0) throw new Error('请至少添加一条明细')
      if (staffMissing) throw new Error('请为每条服务明细选择有资质的服务员')
      if (roundingInvalid) throw new Error('抹零金额须在 0 到明细合计之间')
      const order = (await ordersApi.create(shopId, {
        room_public_id: roomId,
        card_public_id: cardId,
      })).data
      // The order exists from here on. If a later step fails we surface its
      // number so the draft is findable instead of silently orphaned.
      setCreated(order)
      draftRef.current = order
      for (const line of cart) {
        await ordersApi.addLine(
          shopId, order.public_id, line.item.public_id, String(line.quantity), line.staffId,
        )
      }
      const detail = (await ordersApi.get(shopId, order.public_id)).data
      const lines = detail.lines ?? []
      if (lines.length === 0) throw new Error('明细未写入，订单仍为草稿')
      // Submit compares decimals exactly, so line totals come from the
      // server's snapshots rather than from the estimate above (ADR-0033).
      const lineTotal = sumAmounts(lines.map((l) => l.amount))
      const hasRounding = new Decimal(rounding || '0').gt(0)
      const total = subtractAmount(lineTotal, rounding || '0')
      const adjustments = hasRounding ? [{
        seq: 1,
        type: 'rounding',
        title: '抹零',
        amount: new Decimal(rounding || '0').toFixed(2),
      }] : []
      return (await ordersApi.submit(shopId, order.public_id, {
        version: detail.version,
        total_amount: total,
        adjustments,
      })).data
    },
    onSuccess: (order) => {
      setCreated(order)
      setStep('done')
      message.success(`已开单 ${order.order_no}`)
      invalidateOrderData()
    },
    onError: (error) => {
      const draft = draftRef.current
      const text = (error as Error).message || '开单失败'
      if (!draft) {
        message.error(text)
        return
      }
      // The draft holds this card and room now, so re-submitting the same form
      // would fail with CARD_BOUND_TO_ORDER. Hand the draft back instead.
      setFailure(text)
      setStep('draft')
      invalidateOrderData()
    },
  })

  const payTotal = sumAmounts(
    activePayMethods.map((m) => payEntries[m.code] || '0'),
  )
  const payMatches = Boolean(created) && amountsEqual(payTotal, created!.total_amount)
  const settle = useMutation({
    mutationFn: () => {
      const entries = activePayMethods
        .map((m) => ({ method: m.code, amount: (payEntries[m.code] || '0').trim() }))
        .filter((e) => new Decimal(e.amount || '0').gt(0))
      return ordersApi.pay(shopId, created!.public_id, entries)
    },
    onSuccess: () => {
      message.success('已收款，ID 卡已自动释放')
      invalidateOrderData()
      onClose()
    },
    onError: (error) => message.error((error as Error).message || '收款失败'),
  })

  // ADR-0033: per-method amount editing. Payment methods are shown inline in
  // both the entry step and the done step, sharing this payEntries state.
  const setPayAmount = (code: string, value: string) =>
    setPayEntries((prev) => ({ ...prev, [code]: value }))
  const fillAll = (code: string, payable: string) =>
    setPayEntries({ [code]: payable })

  // ADR-0032: line service session. The panel owns the line data, so a write
  // refreshes the room projection, the order list and the staff wall (the
  // executor's state changed).
  const refreshLineViews = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.roomOrders(shopId, roomId ?? '') })
    void queryClient.invalidateQueries({ queryKey: queryKeys.orders(shopId) })
    void queryClient.invalidateQueries({ queryKey: queryKeys.staff(shopId) })
    onCreated()
  }

  interface LineActionVars { action: 'start' | 'end' | 'extend'; orderId: string; lineNo: number }

  const lineService = useMutation({
    mutationFn: async (vars: LineActionVars) => {
      const call = vars.action === 'start'
        ? ordersApi.startLineService
        : vars.action === 'end' ? ordersApi.endLineService : ordersApi.extendLineService
      return (await call(shopId, vars.orderId, vars.lineNo)).data
    },
    onSuccess: (_order, vars) => {
      message.success(vars.action === 'start' ? '已上钟' : vars.action === 'end' ? '已下钟' : '已加钟')
      refreshLineViews()
    },
    onError: (error) => message.error((error as Error).message || '服务操作失败'),
  })

  const removeExistingLine = useMutation({
    mutationFn: async (vars: { orderId: string; lineNo: number }) =>
      (await ordersApi.removeLine(shopId, vars.orderId, vars.lineNo)).data,
    onSuccess: () => {
      message.success('已删除明细')
      refreshLineViews()
    },
    onError: (error) => message.error((error as Error).message || '删除失败'),
  })

  // ADR-0023 增补：既有服务行就地换人。后端仅接受 draft/open 且非进行中的
  // 服务行；清空（null）会连姓名快照一起清掉，前端据此刷新三处视图。
  const reassignLine = useMutation({
    mutationFn: async (vars: { orderId: string; lineNo: number; staffPublicId: string | null }) =>
      (await ordersApi.setLineStaff(shopId, vars.orderId, vars.lineNo, vars.staffPublicId)).data,
    onSuccess: () => {
      message.success('已更换服务员')
      refreshLineViews()
    },
    onError: (error) => message.error((error as Error).message || '更换服务员失败'),
  })

  const lineBusy = lineService.isPending || removeExistingLine.isPending || reassignLine.isPending

  // Queue-only staff picker: qualification stays server-authoritative, so only
  // list people qualified for the row's service item. A click in the modal
  // hands the public id back and this routes it to the right row.
  const staffPickAllowedIds = staffPickTarget
    ? qualifiedStaffForItem(
      staffList,
      staffPickTarget.kind === 'cart' ? staffPickTarget.item.public_id : staffPickTarget.itemId,
    ).map((person) => person.public_id)
    : []
  const onStaffPicked = (staffPublicId: string) => {
    const target = staffPickTarget
    if (!target) return
    if (target.kind === 'cart') {
      setLineStaff(target.key, staffPublicId)
    } else {
      reassignLine.mutate({
        orderId: target.orderPublicId,
        lineNo: target.lineNo,
        staffPublicId,
      })
    }
    setStaffPickTarget(null)
  }

  // ADR-0023: a service line without a qualified executor must not be
  // submitted; the server would answer 422 ORDER_LINE_STAFF_REQUIRED.
  const staffMissing = cart.some((line) => isServiceItem(line.item) && !line.staffId)
  const canSubmit = Boolean(roomId && cardId) && cart.length > 0 && !staffMissing && !roundingInvalid
  const selectedRoom = (roomsQ.data?.data ?? []).find((r) => r.public_id === roomId)

  // ADR-0033: combined-payment block, rendered inline in both the entry step
  // (base = this new order's payable) and the done step (base = the server's
  // confirmed total). Amounts live in payEntries so they carry over on submit.
  const renderPayMethods = (payable: string, disabled: boolean) => {
    const matched = amountsEqual(payTotal, payable)
    const over = new Decimal(payTotal).gt(payable)
    return (
      <div className="entry-pay-methods">
        <div className="entry-pay-methods-head">
          <span>收款方式</span>
          <span>金额</span>
        </div>
        {payMethodsQ.isPending ? (
          <p className="muted">正在加载收款方式…</p>
        ) : activePayMethods.length === 0 ? (
          <p className="muted">本店尚未配置启用的收款方式，请到门店设置添加。</p>
        ) : activePayMethods.map((m) => (
          <div className="entry-pay-method-row" key={m.code}>
            <div className="entry-pay-method-label">
              <strong>{m.name}</strong>
              <span className="muted">{m.code}</span>
              {m.code === 'balance' ? <span className="muted">（需会员，余额不足整笔拒绝）</span> : null}
            </div>
            <Space size={4}>
              <InputNumber
                min={0}
                step={0.01}
                precision={2}
                value={Number(payEntries[m.code] || '0')}
                disabled={disabled}
                onChange={(v) => setPayAmount(m.code, v === null || v === undefined ? '0' : String(v))}
                addonBefore="¥"
                style={{ width: 150 }}
              />
              {disabled ? null : (
                <Button type="link" size="small" onClick={() => fillAll(m.code, payable)}>全额</Button>
              )}
            </Space>
          </div>
        ))}
        <div className={`entry-pay-summary ${matched ? 'is-ok' : 'is-pending'}`}>
          <span>各方式合计</span>
          <strong className="cell-money">{formatCNY(payTotal)}</strong>
          <span className="entry-pay-diff">
            {matched
              ? '✓ 与应收一致'
              : `${over ? '超出' : '还差'} ${formatCNY(over ? subtractAmount(payTotal, payable) : subtractAmount(payable, payTotal))}`}
          </span>
        </div>
      </div>
    )
  }

  return (
    <>
      <Modal
        title={step === 'entry'
          ? (canWriteOrder ? '开单' : '房间订单')
          : step === 'done' ? '开单完成' : '开单未完成'}
        open={open}
        onCancel={onClose}
        width={960}
        destroyOnHidden
        maskClosable={false}
        footer={step === 'entry' && canWriteOrder ? undefined : null}
        okText="开单（提交）"
        cancelText="取消"
        onOk={() => createOrder.mutate()}
        confirmLoading={createOrder.isPending}
        okButtonProps={{ disabled: !canSubmit }}
      >
        {step === 'entry' ? (
          <>
            <div className="entry-context">
              <label className="entry-field">
                <span>房间</span>
                <Select
                  style={{ width: '100%' }}
                  placeholder="选择房间"
                  value={roomId}
                  onChange={setRoomId}
                  options={roomOptions}
                  loading={roomsQ.isLoading}
                  showSearch
                  optionFilterProp="label"
                  notFoundContent="该门店没有可用房间"
                />
              </label>
              {canWriteOrder ? (
                <label className="entry-field">
                  <span>ID 卡（提交前必绑）</span>
                  <Select
                    style={{ width: '100%' }}
                    placeholder="选择一张已被持有且未被占用的有效卡"
                    value={cardId}
                    onChange={setCardId}
                    options={cardOptions}
                    loading={cardsQ.isLoading}
                    showSearch
                    optionFilterProp="label"
                    notFoundContent="没有可绑定的卡：需生效、已被人员持有且未被其他活跃订单占用"
                  />
                </label>
              ) : null}
            </div>

            <RoomCardGroupsPanel
              shopId={shopId}
              roomId={roomId}
              canRead={canReadOrder}
              onLinesChange={setExistingLines}
            />

            <div className="panel-head entry-lines-head">
              <div className="entry-lines-title">
                <h4>明细</h4>
                <span className="muted">
                  {existingLines.length > 0
                    ? `本房间已有 ${existingLines.length} 项（服务行可换人 / 上下钟）${cart.length > 0 ? ' · ' : ''}`
                    : ''}
                  {cart.length > 0 ? `本次新增 ${cart.length} 项` : ''}
                  {existingLines.length === 0 && cart.length === 0 ? '尚无明细' : ''}
                </span>
              </div>
              {canWriteOrder ? (
                <Space size={8}>
                  <Button icon={<PlusOutlined />} onClick={() => setStaffPickerOpen(true)}>
                    添加服务员
                  </Button>
                  <Button icon={<PlusOutlined />} onClick={() => setServicePickerOpen(true)}>
                    添加服务
                  </Button>
                  <Button icon={<PlusOutlined />} onClick={() => setProductPickerOpen(true)}>
                    添加商品
                  </Button>
                  <Select
                    style={{ width: 320 }}
                    placeholder="搜索项目后加入明细"
                    value={itemId}
                    onChange={addItem}
                    options={itemOptions}
                    loading={catalogQ.isLoading}
                    showSearch
                    optionFilterProp="label"
                    suffixIcon={<PlusOutlined />}
                    notFoundContent="没有可用的目录项"
                  />
                </Space>
              ) : null}
            </div>

            <Table<EntryRow>
              className="data-table entry-lines-table"
              rowKey="key"
              size="small"
              pagination={false}
              dataSource={detailRows}
              rowClassName={(row) => row.kind === 'existing' ? 'entry-line-existing' : ''}
              locale={{
                emptyText: !roomId
                  ? '先选择房间，再添加明细'
                  : canWriteOrder
                    ? '还没有明细：勾选上方手牌，或添加服务 / 商品'
                    : '该房间当前没有未结明细',
              }}
              columns={[
                {
                  title: '项目', key: 'name', width: 190,
                  render: (_: unknown, row: EntryRow) => row.kind === 'cart' ? (
                    <Space size={6}>
                      <Tag>{row.line.item.sku}</Tag>
                      <Tooltip title={row.line.item.name}>
                        <span style={{ maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {row.line.item.name}
                        </span>
                      </Tooltip>
                    </Space>
                  ) : (
                    <div className="entry-line-item">
                      <Tooltip title={row.line.item_name_snapshot}>
                        <span className="entry-line-item-name">{row.line.item_name_snapshot}</span>
                      </Tooltip>
                      {isServiceLine(row.line) ? (
                        <span className={`entry-line-service is-${lineServiceState(row.line)}`}>
                          {lineServiceLabel(row.line)}
                        </span>
                      ) : null}
                    </div>
                  ),
                },
                {
                  title: '来源', key: 'source', width: 140,
                  render: (_: unknown, row: EntryRow) => row.kind === 'cart'
                    ? <Tag color="blue">本次新增</Tag>
                    : (
                      <span className="entry-line-source">
                        <span className="room-order-line-card">{row.line.cardName}</span>
                        <span className="muted entry-line-order-no">{row.line.orderNo}</span>
                      </span>
                    ),
                },
                {
                  title: '执行服务员', key: 'staff', width: 160,
                  render: (_: unknown, row: EntryRow) => row.kind === 'cart'
                    ? (isServiceItem(row.line.item) ? (
                      <Button
                        size="small"
                        block
                        className="entry-staff-pick"
                        loading={staffQ.isLoading}
                        onClick={() => setStaffPickTarget({
                          kind: 'cart',
                          key: row.line.key,
                          item: row.line.item,
                          currentStaffId: row.line.staffId,
                        })}
                      >
                        {(() => {
                          const picked = staffList.find((s) => s.public_id === row.line.staffId)
                          return picked ? `${picked.display_name} · ${picked.code}` : '选择服务员'
                        })()}
                      </Button>
                    ) : (
                      <span>—</span>
                    ))
                    : (() => {
                      const line = row.line
                      if (!canReassignLine({ ...line, order_status: line.orderStatus }, canWriteOrder)) {
                        return (
                          <Tooltip title={lineServiceState(line) === 'in_service'
                            ? '服务进行中，先下钟再换人'
                            : (!isServiceLine(line) ? '商品明细不绑定服务员' : '当前订单或服务状态不可换人')}>
                            <span>
                              {line.staff_name_snapshot ?? line.staff_public_id
                                ?? <span className="muted">未指定</span>}
                            </span>
                          </Tooltip>
                        )
                      }
                      return (
                        <Button
                          size="small"
                          block
                          className="entry-staff-pick"
                          loading={staffQ.isLoading || reassignLine.isPending}
                          onClick={() => setStaffPickTarget({
                            kind: 'existing',
                            orderPublicId: line.orderPublicId,
                            lineNo: line.line_no,
                            itemId: line.catalog_item_id,
                            currentStaffId: line.staff_public_id,
                          })}
                        >
                          {line.staff_name_snapshot ?? line.staff_public_id ?? '更换服务员'}
                        </Button>
                      )
                    })(),
                },
                {
                  title: '单价', key: 'price', width: 84, align: 'right',
                  render: (_: unknown, row: EntryRow) => (
                    <span className="cell-money">
                      {formatCNY(row.kind === 'cart' ? row.line.item.base_price : row.line.unit_price)}
                    </span>
                  ),
                },
                {
                  title: '数量', key: 'qty', width: 96,
                  render: (_: unknown, row: EntryRow) => row.kind === 'cart' ? (
                    <InputNumber
                      min={0.01}
                      step={1}
                      precision={2}
                      value={row.line.quantity}
                      onChange={(value) => setQuantity(row.line.key, value)}
                      style={{ width: '100%' }}
                    />
                  ) : (
                    <span>{row.line.quantity}</span>
                  ),
                },
                {
                  title: '金额', key: 'amount', width: 92, align: 'right',
                  render: (_: unknown, row: EntryRow) => (
                    <span className="cell-money">
                      {formatCNY(row.kind === 'cart'
                        ? lineAmount(row.line.item.base_price, row.line.quantity)
                        : row.line.amount)}
                    </span>
                  ),
                },
                {
                  title: '', key: 'actions', width: 140,
                  render: (_: unknown, row: EntryRow) => {
                    if (row.kind === 'cart') {
                      return (
                        <Tooltip title="移除">
                          <Button
                            type="text"
                            size="small"
                            icon={<DeleteOutlined />}
                            onClick={() => setCart((prev) => prev.filter((l) => l.key !== row.line.key))}
                          />
                        </Tooltip>
                      )
                    }
                    const line = row.line
                    const actions = lineActions(line, canWriteOrder)
                    const vars = (action: 'start' | 'end' | 'extend') => ({
                      action, orderId: line.orderPublicId, lineNo: line.line_no,
                    })
                    const needsStaff = isServiceLine(line)
                      && lineServiceState(line) === 'not_started' && !line.staff_public_id
                    return (
                      <Space size={0} className="entry-line-actions">
                        {actions.start ? (
                          <Button
                            type="link" size="small" disabled={lineBusy}
                            onClick={() => lineService.mutate(vars('start'))}
                          >
                            上钟
                          </Button>
                        ) : null}
                        {actions.end ? (
                          <Button
                            type="link" size="small" disabled={lineBusy}
                            onClick={() => lineService.mutate(vars('end'))}
                          >
                            下钟
                          </Button>
                        ) : null}
                        {actions.extend ? (
                          <Button
                            type="link" size="small" disabled={lineBusy}
                            onClick={() => lineService.mutate(vars('extend'))}
                          >
                            加钟
                          </Button>
                        ) : null}
                        {actions.remove ? (
                          lineServiceState(line) === 'ended' ? (
                            <Popconfirm
                              title="删除这条明细？"
                              description="已下钟的明细删除后不可恢复，订单金额会同步扣减。"
                              okText="删除" cancelText="取消" okButtonProps={{ danger: true }}
                              onConfirm={() => removeExistingLine.mutate({
                                orderId: line.orderPublicId, lineNo: line.line_no,
                              })}
                            >
                              <Button type="link" size="small" danger disabled={lineBusy}>删除</Button>
                            </Popconfirm>
                          ) : (
                            <Button
                              type="link" size="small" danger disabled={lineBusy}
                              onClick={() => removeExistingLine.mutate({
                                orderId: line.orderPublicId, lineNo: line.line_no,
                              })}
                            >
                              删除
                            </Button>
                          )
                        ) : null}
                        {needsStaff ? (
                          <Tooltip title="先给这条明细指定执行服务员">
                            <span className="muted entry-line-hint">待选人</span>
                          </Tooltip>
                        ) : null}
                      </Space>
                    )
                  },
                },
              ]}
            />

            {canWriteOrder && cart.length > 0 ? (
              <div className="entry-rounding">
                <label className="entry-rounding-field">
                  <span>抹零（本单）</span>
                  <InputNumber
                    min={0}
                    max={Number(estimate)}
                    step={0.01}
                    precision={2}
                    value={Number(rounding || '0')}
                    disabled={step !== 'entry'}
                    status={roundingInvalid ? 'error' : undefined}
                    onChange={(v) => setRounding(v === null || v === undefined ? '0' : String(v))}
                    addonBefore="¥"
                    style={{ width: 140 }}
                  />
                </label>
                <span className="muted entry-rounding-note">
                  本次新增 {formatCNY(estimate)}
                  {new Decimal(rounding || '0').gt(0)
                    ? ` − 抹零 ${formatCNY(new Decimal(rounding || '0').toFixed(2))} = 应付 ${formatCNY(cartPayable)}`
                    : ''}
                </span>
                {roundingInvalid ? <span className="entry-rounding-error">抹零不能超过明细合计</span> : null}
              </div>
            ) : null}

            {canWriteOrder && cart.length > 0 ? (
              <div className="entry-pay-block">
                <div className="entry-pay-block-head">
                  <strong>收款方式</strong>
                  <span className="muted">
                    本次应收 {formatCNY(cartPayable)} · 可提前填好各方式金额，开单后直接收款
                  </span>
                </div>
                {renderPayMethods(cartPayable, false)}
              </div>
            ) : null}

            <div className="entry-total">
              <span className="muted">
                {existingLines.length > 0
                  ? `已有 ${existingLines.length} 项 ${formatCNY(existingTotal)} · 本次新增 ${cart.length} 项 ${formatCNY(estimate)}`
                  : '预计合计 · 实际金额以提交时服务端快照为准'}
              </span>
              {existingLines.length > 0 ? <span className="muted">合计</span> : null}
              <strong className="cell-money">{formatCNY(detailTotal)}</strong>
            </div>

            {canWriteOrder ? (
              <Alert
                type="info"
                showIcon
                className="entry-note entry-note-below"
                message="同一房间可同时挂多张订单"
                description="上方已有单据的明细可直接更换执行服务员、上钟 / 下钟 / 加钟；本次新增的会另开一张订单，分开买单时各单独立收款。服务明细须选择有资质的服务员，商品明细不绑定。"
              />
            ) : (
              <Alert
                type="info"
                showIcon
                className="entry-note entry-note-below"
                message="只读模式"
                description="当前账号只有订单查看权限，可查看手牌组与明细，无法开单。"
              />
            )}
          </>
        ) : created ? (
          <div className="entry-done">
            {step === 'draft' ? (
              <Alert
                type="warning"
                showIcon
                message="订单已建立为草稿，但提交未完成"
                description={`${failure ?? '提交失败'}；草稿单 ${created.order_no} 已保存，卡与房间仍绑在它上面。请到订单列表继续处理，或先解绑再重开一单。`}
              />
            ) : (
              <Alert
                type="success"
                showIcon
                message={`已开单，等待收款 ${formatCNY(created.total_amount)}`}
                description="单号与明细已入库；收款完成后 ID 卡会自动释放回人员手上。"
              />
            )}
            <dl className="entry-summary">
              <div><dt>单号</dt><dd className="cell-money">{created.order_no}</dd></div>
              <div><dt>房间</dt><dd>{selectedRoom ? `${selectedRoom.code} ${selectedRoom.name}` : '—'}</dd></div>
              <div>
                <dt>ID 卡</dt>
                <dd>{created.card ? <Tag color="blue">{created.card.code}</Tag> : '—'}</dd>
              </div>
              <div>
                <dt>状态</dt>
                <dd>
                  {step === 'draft'
                    ? <span className="pill plain">草稿</span>
                    : <span className="pill warn">待收款</span>}
                </dd>
              </div>
              <div>
                <dt>{step === 'draft' ? '预计' : '应收'}</dt>
                <dd className="cell-money">
                  {formatCNY(step === 'draft' ? estimate : created.total_amount)}
                </dd>
              </div>
            </dl>
            {step !== 'draft' && canWriteOrder ? (
              <div className="entry-pay-block">
                <div className="entry-pay-block-head">
                  <strong>收款</strong>
                  <span className="muted">应收 {formatCNY(created.total_amount)} · 可调整各方式金额</span>
                </div>
                {renderPayMethods(created.total_amount, settle.isPending)}
              </div>
            ) : null}
            <div className="entry-done-actions">
              {step === 'draft' ? (
                <>
                  <Button onClick={onClose}>关闭</Button>
                  <Button type="primary" onClick={() => { onClose(); navigate('/orders') }}>
                    去订单列表
                  </Button>
                </>
              ) : (
                <>
                  <Button onClick={onClose}>稍后收款</Button>
                  <Button
                    type="primary"
                    onClick={() => settle.mutate()}
                    disabled={activePayMethods.length === 0 || !payMatches}
                    loading={settle.isPending}
                  >
                    确认收款
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      <StaffPickerModal
        open={staffPickerOpen}
        shopId={shopId}
        staff={staffList}
        items={catalogQ.data?.data ?? []}
        onClose={() => setStaffPickerOpen(false)}
        onAdd={addFromPicker}
      />

      <StaffPickerModal
        mode="pick"
        open={staffPickTarget !== null}
        shopId={shopId}
        staff={staffList}
        items={catalogQ.data?.data ?? []}
        allowedStaffIds={staffPickAllowedIds}
        currentStaffId={staffPickTarget?.currentStaffId ?? null}
        onClose={() => setStaffPickTarget(null)}
        onAdd={() => undefined}
        onPick={onStaffPicked}
      />

      <ServicePickerModal
        open={servicePickerOpen}
        shopId={shopId}
        staff={staffList}
        items={catalogQ.data?.data ?? []}
        onClose={() => setServicePickerOpen(false)}
        onAdd={addFromPicker}
      />

      <ProductPickerModal
        open={productPickerOpen}
        staff={staffList}
        items={catalogQ.data?.data ?? []}
        onClose={() => setProductPickerOpen(false)}
        onAdd={addProductFromPicker}
      />

    </>
  )
}
