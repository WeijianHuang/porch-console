/**
 * Home overview (frontend ADR-0005, amended by ADR-0006): the dispatch board's
 * queues and the shop's rooms. Everything is read-only except one entry point —
 * clicking an active room opens the order-entry modal, which then writes
 * through the ordinary order endpoints.
 */
import { useMemo, useState } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { CalendarOutlined, DashboardOutlined } from '@ant-design/icons'
import { Button, Card, Space, Switch } from 'antd'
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
import { floorLabel, groupByFloor } from '../shop/roomGroup'
import { hasPermission, useAuthStore } from '../stores/authStore'
import { useShopStore } from '../stores/shopStore'

/** How many staff cells fit in a queue card before the rest collapse into "+N". */
const MEMBER_PREVIEW = 6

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
  const shopId = useShopStore((state) => state.currentShopId)
  const permissions = useAuthStore((state) => state.permissions)
  const canWriteOrder = hasPermission(permissions, 'order.write')
  const [entryRoom, setEntryRoom] = useState<Room | null>(null)
  const [entryOpen, setEntryOpen] = useState(false)
  const [valueOnly, setValueOnly] = useState(
    () => localStorage.getItem(VALUE_ONLY_KEY) === '1',
  )
  const toggleValueOnly = (checked: boolean) => {
    setValueOnly(checked)
    localStorage.setItem(VALUE_ONLY_KEY, checked ? '1' : '0')
  }

  const openEntry = (room: Room) => {
    setEntryRoom(room)
    setEntryOpen(true)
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

  const rooms = useMemo(
    () => groupByFloor(roomsQuery.data?.data ?? []).flatMap((group) => group.rooms),
    [roomsQuery.data],
  )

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
            <span className="muted">队列按序号竖向分组，组内人员横向排列，最多显示 {MEMBER_PREVIEW} 人；颜色对应下方状态</span>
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
              const visible = sorted.slice(0, MEMBER_PREVIEW)
              const hidden = sorted.length - visible.length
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
                        {visible.map((member) => {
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
                                {valueOnly ? (
                                  <span
                                    className="home-remaining-badge"
                                    title="服务剩余时间由订单域提供，当前暂无在途服务计时"
                                  >
                                    {remaining}
                                  </span>
                                ) : (
                                  <span className="home-state-chip" data-tone={tone.tone}>
                                    {tone.label}
                                  </span>
                                )}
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
                                {valueOnly ? (
                                  <StaffField
                                    label="房间"
                                    value={room?.code || '—'}
                                    valueOnly
                                    title={roomTitle}
                                  />
                                ) : (
                                  <StaffField
                                    label="剩余"
                                    value={remaining}
                                    valueOnly={false}
                                    title="服务剩余时间由订单域提供，当前暂无在途服务计时"
                                  />
                                )}
                              </div>
                            </article>
                          )
                        })}
                        {hidden > 0 ? (
                          <span className="home-queue-empty is-more">+{hidden} 人未显示</span>
                        ) : null}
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
          <span className="muted">按楼层降序、房号升序排列，共 {rooms.length} 间</span>
        </div>
        {roomsQuery.isPending ? (
          <PageLoading />
        ) : roomsQuery.error ? (
          <ErrorState error={roomsQuery.error} onRetry={() => void roomsQuery.refetch()} />
        ) : rooms.length === 0 ? (
          <EmptyHint>该门店还没有房间，可先到「房间管理」新建</EmptyHint>
        ) : (
          <div className="home-room-grid">
            {rooms.map((room) => {
              // Only an active room can be billed against (the backend rejects
              // an inactive one with 409 ROOM_INACTIVE), so the card is inert
              // instead of promising a modal that would fail on submit.
              const bookable = canWriteOrder && room.status === 'active'
              const hint = room.status !== 'active'
                ? '房间已停用，不能开单'
                : !canWriteOrder ? '没有开单权限' : ''
              return (
                <article
                  className={[
                    'home-room-card',
                    room.status === 'active' ? '' : 'is-inactive',
                    bookable ? 'is-clickable' : '',
                  ].filter(Boolean).join(' ')}
                  key={room.public_id}
                  role={bookable ? 'button' : undefined}
                  tabIndex={bookable ? 0 : undefined}
                  aria-label={bookable ? `为房间 ${room.code} ${room.name} 开单` : undefined}
                  onClick={bookable ? () => openEntry(room) : undefined}
                  onKeyDown={bookable ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      openEntry(room)
                    }
                  } : undefined}
                >
                  <div className="home-room-name" title={room.name}>{room.name}</div>
                  <div className="home-room-meta">
                    <span className="home-room-code">{room.code}</span>
                    <span className="home-room-floor">{floorLabel(room.floor)}</span>
                    <span className={`pill ${room.status === 'active' ? 'on' : 'off'}`}>
                      {room.status === 'active' ? '启用' : '停用'}
                    </span>
                  </div>
                  {bookable ? (
                    <span className="home-room-action">开单</span>
                  ) : hint ? (
                    <span className="home-room-note">{hint}</span>
                  ) : null}
                </article>
              )
            })}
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
