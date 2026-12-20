/**
 * Home overview (frontend ADR-0005, amended by ADR-0006 / ADR-0031): the
 * dispatch board's queues and the shop's rooms. There is one room entry point —
 * the order-entry page. Clicking a billable room opens it (form + card groups);
 * a reader on an occupied room opens it in view mode. Nothing is priced on the
 * client.
 */
import { useMemo, useState } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarOutlined, DashboardOutlined, MoreOutlined } from '@ant-design/icons'
import { Button, Card, Dropdown, Input, message, Space, Switch } from 'antd'
import { useNavigate } from 'react-router-dom'
import { queryKeys } from '../api/keys'
import { queuesApi, staffApi } from '../api/queues'
import { roomsApi } from '../api/rooms'
import type { Room, StaffSummary } from '../api/types'
import PageHeader from '../components/PageHeader'
import OrderEntryModal from '../components/OrderEntryModal'
import { EmptyHint, ErrorState, PageLoading } from '../components/RequestState'
import { sortQueueViews } from '../shop/queueSort'
import { STAFF_STATE_TONES, stateToneOf } from '../shop/staffStatus'
import { floorLabel, groupByType } from '../shop/roomGroup'
import {
  canEditRoomState, finalRoomState, MANUAL_ROOM_STATES,
  ROOM_STATE_LEGEND, roomClickMode, roomStateLabel,
} from '../shop/roomState'
import type { ManualRoomState } from '../shop/roomState'
import { hasPermission, useAuthStore } from '../stores/authStore'
import { useShopStore } from '../stores/shopStore'

/**
 * ADR-0017 still reserves the remaining-minutes field: no live service start
 * exists yet, so never turn null into a number. A plain dash is the honest
 * placeholder; a future ADR can replace this formatter without touching JSX.
 */
function remainingLabel(minutes: number | null | undefined): string {
  return minutes == null ? '—' : `${minutes} 分钟`
}

/** Value-only mode strips the field labels but keeps every value and tooltip. */
function StaffField({ label, value, valueOnly, title }: {
  label: string
  value: string
  valueOnly: boolean
  title?: string
}) {
  if (valueOnly) return <span title={title}>{value}</span>
  return <span title={title}>{label} <b>{value}</b></span>
}

const VALUE_ONLY_KEY = 'porch-home-queue-value-only'

export default function HomePage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const shopId = useShopStore((state) => state.currentShopId)
  const permissions = useAuthStore((state) => state.permissions)
  const canWriteOrder = hasPermission(permissions, 'order.write')
  const canReadOrder = hasPermission(permissions, 'order.read')
  const canWriteRoom = hasPermission(permissions, 'room.write')
  const [entryRoom, setEntryRoom] = useState<Room | null>(null)
  const [entryOpen, setEntryOpen] = useState(false)
  const [valueOnly, setValueOnly] = useState(
    () => localStorage.getItem(VALUE_ONLY_KEY) === '1',
  )
  const [roomQuery, setRoomQuery] = useState('')
  const toggleValueOnly = (checked: boolean) => {
    setValueOnly(checked)
    localStorage.setItem(VALUE_ONLY_KEY, checked ? '1' : '0')
  }

  const openEntry = (room: Room) => {
    setEntryRoom(room)
    setEntryOpen(true)
  }

  // ADR-0031 (amended): one entry point. Every clickable room opens the same
  // order-entry page; existing orders appear there as card groups, so "view
  // orders" and "open an order" are no longer two different popups.
  const handleRoomClick = (room: Room) => {
    openEntry(room)
  }

  const queuesQuery = useQuery({
    queryKey: queryKeys.queues(shopId ?? ''),
    queryFn: () => queuesApi.list(shopId!),
    enabled: Boolean(shopId),
  })
  // One flat list supplies alias, code, shift and the reserved remaining-minutes
  // field for every lane. Joined by public id in memory (DA-01: no N+1).
  const staffQuery = useQuery({
    queryKey: queryKeys.staff(shopId ?? ''),
    queryFn: () => staffApi.list(shopId!),
    enabled: Boolean(shopId),
  })
  const roomsQuery = useQuery({
    queryKey: queryKeys.rooms(shopId ?? ''),
    queryFn: () => roomsApi.list(shopId!),
    enabled: Boolean(shopId),
  })

  // ADR-0030 §3: change a room's manual state straight from the card. The
  // backend rejects occupied rooms with 409 ROOM_IN_USE; the UI disables the
  // dropdown in that case, but this error branch covers a race with a settle.
  const setState = useMutation({
    mutationFn: ({ room, state }: { room: Room; state: ManualRoomState }) =>
      roomsApi.update(shopId!, room.public_id, { room_state: state, version: room.version }),
    onSuccess: () => {
      message.success('房间状态已更新')
      if (shopId) void queryClient.invalidateQueries({ queryKey: queryKeys.rooms(shopId) })
    },
    onError: (error) => message.error((error as Error).message || '状态修改失败'),
  })

  const queueViews = useMemo(
    () => sortQueueViews(queuesQuery.data?.data ?? []),
    [queuesQuery.data],
  )
  // The queue list carries only a count; the names come from each lane detail.
  const detailQueries = useQueries({
    queries: queueViews.map((queue) => ({
      queryKey: queryKeys.queue(shopId ?? '', queue.public_id),
      queryFn: () => queuesApi.get(shopId!, queue.public_id),
      enabled: Boolean(shopId),
    })),
  })
  const staffById = useMemo(() => {
    const map = new Map<string, StaffSummary>()
    for (const staff of staffQuery.data?.data ?? []) map.set(staff.public_id, staff)
    return map
  }, [staffQuery.data])

  const allRooms = useMemo(() => roomsQuery.data?.data ?? [], [roomsQuery.data])
  const filteredRooms = useMemo(() => {
    const q = roomQuery.trim().toLowerCase()
    if (!q) return allRooms
    return allRooms.filter((room) =>
      room.code.toLowerCase().includes(q) || room.name.toLowerCase().includes(q))
  }, [allRooms, roomQuery])
  const roomTypeGroups = useMemo(() => groupByType(filteredRooms), [filteredRooms])

  if (!shopId) return <EmptyHint>请先选择一个门店</EmptyHint>
  if (queuesQuery.isPending) return <PageLoading />
  if (queuesQuery.error) {
    return <ErrorState error={queuesQuery.error} onRetry={() => void queuesQuery.refetch()} />
  }

  return (
    <div className="page">
      <PageHeader
        eyebrow="Workspace / Home"
        title="首页"
        description="当前门店的队列在列情况与房间状态一览；点击启用中的房间可直接开单，其余内容只读。"
        actions={
          <Space wrap>
            <Button icon={<DashboardOutlined />} onClick={() => navigate('/board')}>
              调度看板
            </Button>
            <Button type="primary" icon={<CalendarOutlined />} onClick={() => navigate('/queues')}>
              队列看板
            </Button>
          </Space>
        }
      />

      <Card className="panel">
        <div className="panel-head">
          <h2>调度看板队列</h2>
          <div className="home-queue-meta">
            <label className="home-value-toggle">
              <Switch size="small" checked={valueOnly} onChange={toggleValueOnly} aria-label="卡片仅显示值" />
              仅显示值
            </label>
            <span className="muted">队列按序号竖向分组，组内人员横向排列，最多两行，超出可滚动查看；颜色对应下方状态</span>
            <div className="home-state-legend" role="group" aria-label="人员状态颜色说明">
              {STAFF_STATE_TONES.map((entry) => (
                <span className="home-state-chip" data-tone={entry.tone} key={entry.state}>
                  {entry.label}
                </span>
              ))}
            </div>
          </div>
        </div>
        {queueViews.length === 0 ? (
          <EmptyHint>该门店还没有队列，可先到「队列看板」新建</EmptyHint>
        ) : (
          <div className="home-queue-grid">
            {queueViews.map((queue, index) => {
              const detailQuery = detailQueries[index]
              const lane = detailQuery?.data?.data
              const sorted = [...(lane?.staff ?? [])].sort((a, b) => a.position - b.position)
              return (
                <section
                  className="home-queue-card"
                  key={queue.public_id}
                  aria-label={`队列 ${queue.seq} ${queue.name}`}
                >
                  <header className="home-queue-head">
                    <span className="queue-seq">{queue.seq}</span>
                    <strong title={queue.name}>{queue.name}</strong>
                    <span className="home-queue-count">{queue.staff_count} 人在列</span>
                    <span className={`pill ${queue.status === 'active' ? 'on' : 'off'}`}>
                      {queue.status === 'active' ? '启用' : '停用'}
                    </span>
                    <Button type="link" size="small" onClick={() => navigate('/queues')}>
                      查看队列
                    </Button>
                  </header>
                  <div className={`home-queue-members${valueOnly ? ' is-compact' : ''}`}>
                    {detailQuery?.isPending ? (
                      <span className="home-queue-empty">成员加载中…</span>
                    ) : detailQuery?.isError ? (
                      <span className="home-queue-empty">成员加载失败</span>
                    ) : sorted.length === 0 ? (
                      <span className="home-queue-empty">暂无服务人员</span>
                    ) : (
                      <>
                        {sorted.map((member) => {
                          const summary = staffById.get(member.public_id)
                          const dutyOn = (summary?.duty_status ?? member.duty_status) === 'on'
                          const tone = stateToneOf(summary?.state ?? (dutyOn ? 'available' : 'off_duty'))
                          const remaining = remainingLabel(summary?.service_remaining_minutes)
                          const room = summary?.current_room
                          const roomTitle = room
                            ? `${room.name} · ${floorLabel(room.floor)}`
                            : '当前无在途房间'
                          return (
                            <article
                              className={`home-staff-cell${valueOnly ? ' is-compact' : ''}`}
                              data-duty={dutyOn ? 'on' : 'off'}
                              data-state={tone.state}
                              data-tone={tone.tone}
                              key={member.public_id}
                              title={`位次 ${member.position} · ${tone.label} · ${dutyOn ? '在岗' : '离岗'}`}
                            >
                              <div className="home-staff-top">
                                <strong title={summary?.alias || undefined}>
                                  {summary?.alias?.trim() || '—'}
                                </strong>
                                <span
                                  className="home-remaining-badge"
                                  title="服务剩余时间由订单域提供，当前暂无在途服务计时"
                                >
                                  {remaining}
                                </span>
                              </div>
                              <div className={`home-staff-rows${valueOnly ? ' is-value-only' : ''}`}>
                                <StaffField
                                  label="分类"
                                  value={summary?.category?.name?.trim() || '—'}
                                  valueOnly={valueOnly}
                                />
                                <StaffField label="编码" value={summary?.code || '—'} valueOnly={valueOnly} />
                                <StaffField
                                  label="班次"
                                  value={summary?.shift_template?.name || '未分配'}
                                  valueOnly={valueOnly}
                                />
                                <StaffField
                                  label="房间"
                                  value={room?.code || '—'}
                                  valueOnly={valueOnly}
                                  title={roomTitle}
                                />
                              </div>
                            </article>
                          )
                        })}
                      </>
                    )}
                  </div>
                </section>
              )
            })}
          </div>
        )}
      </Card>

      <Card className="panel">
        <div className="panel-head">
          <h2>房间</h2>
          <div className="home-room-toolbar">
            <span className="muted">按类型分组 · 共 {allRooms.length} 间</span>
            <Input
              allowClear
              size="small"
              placeholder="房间号"
              value={roomQuery}
              onChange={(event) => setRoomQuery(event.target.value)}
              style={{ width: 140 }}
              aria-label="按房间号搜索"
            />
            <div className="home-state-legend" role="group" aria-label="房间状态颜色说明">
              {ROOM_STATE_LEGEND.map((entry) => (
                <span className="home-room-legend-chip" data-tone={entry.tone} key={entry.tone}>
                  {entry.label}
                </span>
              ))}
            </div>
          </div>
        </div>
        {roomsQuery.isPending ? (
          <PageLoading />
        ) : roomsQuery.error ? (
          <ErrorState error={roomsQuery.error} onRetry={() => void roomsQuery.refetch()} />
        ) : allRooms.length === 0 ? (
          <EmptyHint>该门店还没有房间，可先到「房间管理」新建</EmptyHint>
        ) : roomTypeGroups.length === 0 ? (
          <EmptyHint>没有匹配的房间</EmptyHint>
        ) : (
          <div className="home-room-groups">
            {roomTypeGroups.map((group) => (
              <section className="home-room-group" key={group.type} aria-label={`房间类型 ${group.label}`}>
                <header className="home-room-group-head">
                  <strong>{group.label}</strong>
                  <span className="muted">空 {group.free}/{group.total}</span>
                </header>
                <div className="home-room-grid">
                  {group.rooms.map((room) => {
                    const state = finalRoomState(room)
                    const clickMode = roomClickMode(room, canReadOrder, canWriteOrder)
                    const clickable = clickMode !== 'none'
                    const editable = canEditRoomState(room, canWriteRoom)
                    const editDisabledHint = !canWriteRoom
                      ? '没有房间维护权限'
                      : room.occupied ? '使用中，不能改状态' : ''
                    const hint = clickMode !== 'none' ? ''
                      : room.status !== 'active' ? '房间已停用'
                      : state === 'cleaning' ? '待清理，不能开单'
                      : room.occupied ? '使用中 · 无权限查看订单'
                      : !canReadOrder && !canWriteOrder ? '没有订单权限'
                      : '没有开单权限'
                    const clickHint = clickMode === 'view' ? '查看订单' : '开单 / 查看订单'
                    return (
                      <article
                        className={[
                          'home-room-card',
                          `is-${state}`,
                          room.pinned ? 'is-pinned' : '',
                          clickable ? 'is-clickable' : '',
                        ].filter(Boolean).join(' ')}
                        data-state={state}
                        key={room.public_id}
                        role={clickable ? 'button' : undefined}
                        tabIndex={clickable ? 0 : undefined}
                        aria-label={`房间 ${room.code} ${room.name}，${roomStateLabel(state)}${room.pinned ? '，置顶' : ''}${clickable ? `，点击${clickHint}` : ''}`}
                        onClick={clickable ? () => handleRoomClick(room) : undefined}
                        onKeyDown={clickable ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            handleRoomClick(room)
                          }
                        } : undefined}
                      >
                        <Dropdown
                          trigger={['click']}
                          disabled={!editable}
                          menu={{
                            items: MANUAL_ROOM_STATES.map((s) => ({
                              key: s,
                              label: roomStateLabel(s),
                            })),
                            selectedKeys: [room.room_state],
                            onClick: ({ key }) =>
                              setState.mutate({ room, state: key as ManualRoomState }),
                          }}
                        >
                          <button
                            type="button"
                            className="home-room-edit"
                            disabled={!editable}
                            title={editable ? '修改房间状态' : editDisabledHint}
                            aria-label={`修改房间 ${room.code} 状态${editable ? '' : `：${editDisabledHint}`}`}
                            onClick={(event) => event.stopPropagation()}
                            onKeyDown={(event) => event.stopPropagation()}
                          >
                            <MoreOutlined />
                          </button>
                        </Dropdown>
                        {room.pinned ? <span className="home-room-pin">置顶</span> : null}
                        <div className="home-room-name" title={room.name}>{room.name}</div>
                        <div className="home-room-meta">
                          <span className="home-room-code">{room.code}</span>
                          <span className="home-room-floor">{floorLabel(room.floor)}</span>
                          <span className="home-room-state-pill">{roomStateLabel(state)}</span>
                        </div>
                        {clickMode !== 'none' && !hint ? (
                          <span className="home-room-action">{clickHint}</span>
                        ) : hint ? (
                          <span className="home-room-note">{hint}</span>
                        ) : null}
                      </article>
                    )
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </Card>

      <OrderEntryModal
        open={entryOpen}
        shopId={shopId}
        room={entryRoom}
        onClose={() => setEntryOpen(false)}
        onCreated={() => void roomsQuery.refetch()}
      />
    </div>
  )
}
