/**
 * Shop-scoped payment-channel dictionary management (porch-os ADR-0033).
 * Built-in channels (cash/card/balance) are seeded per shop: their code is
 * immutable and they cannot be deleted — only renamed / reordered / disabled.
 * Shop-defined channels can be edited freely, but a channel already used by a
 * payment cannot be deleted (use disable instead). This is a bookkeeping label
 * only; no third-party account is bound (ADR-0007 R1).
 */
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { Button, Input, InputNumber, Popconfirm, Space, Table, Tag, Tooltip, message } from 'antd'
import { paymentMethodsApi } from '../api/paymentMethods'
import { queryKeys } from '../api/keys'
import type { PaymentMethodConfig } from '../api/types'

export default function PaymentMethodsPanel({ shopId, canWrite }: {
  shopId: string
  canWrite: boolean
}) {
  const queryClient = useQueryClient()
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [sortOrder, setSortOrder] = useState(40)

  const query = useQuery({
    queryKey: queryKeys.paymentMethods(shopId),
    queryFn: () => paymentMethodsApi.list(shopId),
  })
  const rows = useMemo(() => query.data?.data ?? [], [query.data])

  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: queryKeys.paymentMethods(shopId) })

  const create = useMutation({
    mutationFn: () => paymentMethodsApi.create(shopId, {
      code: code.trim(), name: name.trim(), sort_order: sortOrder,
    }),
    onSuccess: () => {
      setCode(''); setName(''); setSortOrder((prev) => prev + 10)
      refresh(); message.success('收款方式已添加')
    },
    onError: (error) => message.error((error as Error).message || '添加失败'),
  })

  const update = useMutation({
    mutationFn: (vars: { id: string; version: number; patch: {
      name?: string; sort_order?: number; status?: 'active' | 'disabled'
    } }) => paymentMethodsApi.update(shopId, vars.id, { ...vars.patch, version: vars.version }),
    onSuccess: () => { refresh(); message.success('已更新') },
    onError: (error) => message.error((error as Error).message || '更新失败'),
  })

  const remove = useMutation({
    mutationFn: (id: string) => paymentMethodsApi.remove(shopId, id),
    onSuccess: () => { refresh(); message.success('已删除') },
    onError: (error) => message.error((error as Error).message || '删除失败'),
  })

  const busy = create.isPending || update.isPending || remove.isPending
  const canCreate = canWrite && code.trim() !== '' && name.trim() !== ''

  return (
    <div className="pm-panel">
      <div className="pm-add-row">
        <Input
          className="pm-code-input"
          placeholder="编码（如 wechat）"
          value={code}
          maxLength={40}
          disabled={!canWrite}
          onChange={(e) => setCode(e.target.value)}
        />
        <Input
          className="pm-name-input"
          placeholder="显示名称（如 微信）"
          value={name}
          maxLength={40}
          disabled={!canWrite}
          onChange={(e) => setName(e.target.value)}
        />
        <InputNumber
          className="pm-sort-input"
          min={0}
          max={9999}
          value={sortOrder}
          disabled={!canWrite}
          onChange={(v) => setSortOrder(v ?? 0)}
          aria-label="排序"
        />
        <Button
          type="primary"
          icon={<PlusOutlined />}
          disabled={!canCreate || busy}
          loading={create.isPending}
          onClick={() => create.mutate()}
        >添加</Button>
      </div>
      <p className="pm-hint muted">
        内置方式（现金 / 刷卡 / 会员余额）由系统提供，可改名 / 排序 / 停用，但不可删除或改编码。
        自定义方式仅作记账标签，不对接第三方；已被收款使用的方式不可删除，请改用「停用」。
      </p>
      <Table<PaymentMethodConfig>
        className="data-table pm-table"
        rowKey="public_id"
        size="small"
        pagination={false}
        loading={query.isPending}
        dataSource={rows}
        locale={{ emptyText: '尚未配置收款方式' }}
        columns={[
          {
            title: '编码', dataIndex: 'code', width: 150,
            render: (value: string) => <code>{value}</code>,
          },
          {
            title: '显示名称', dataIndex: 'name',
            render: (value: string, row) => (
              canWrite ? (
                <Input
                  size="small"
                  className="pm-inline-name"
                  defaultValue={value}
                  key={`${row.public_id}:${value}`}
                  maxLength={40}
                  disabled={busy}
                  onBlur={(e) => {
                    const next = e.target.value.trim()
                    if (next && next !== value) {
                      update.mutate({ id: row.public_id, version: row.version, patch: { name: next } })
                    }
                  }}
                />
              ) : value
            ),
          },
          {
            title: '排序', dataIndex: 'sort_order', width: 90, align: 'right',
            render: (value: number, row) => (
              canWrite ? (
                <InputNumber
                  size="small"
                  className="pm-inline-sort"
                  defaultValue={value}
                  key={`${row.public_id}:sort:${value}`}
                  min={0}
                  max={9999}
                  disabled={busy}
                  onBlur={(e) => {
                    const raw = (e.target as HTMLInputElement).value
                    const next = Number(raw)
                    if (Number.isFinite(next) && next !== value) {
                      update.mutate({ id: row.public_id, version: row.version, patch: { sort_order: next } })
                    }
                  }}
                />
              ) : value
            ),
          },
          {
            title: '类型', dataIndex: 'builtin', width: 90,
            render: (builtin: boolean) => builtin
              ? <Tag color="blue">内置</Tag> : <Tag>自定义</Tag>,
          },
          {
            title: '状态', dataIndex: 'status', width: 100,
            render: (status: string) => (
              <Tag color={status === 'active' ? 'green' : 'default'}>
                {status === 'active' ? '启用' : '停用'}
              </Tag>
            ),
          },
          {
            title: '操作', key: 'actions', width: 150,
            render: (_: unknown, row) => {
              if (!canWrite) return null
              const toggle = () => update.mutate({
                id: row.public_id, version: row.version,
                patch: { status: row.status === 'active' ? 'disabled' : 'active' },
              })
              return (
                <Space size={4}>
                  <Button type="link" size="small" disabled={busy} onClick={toggle}>
                    {row.status === 'active' ? '停用' : '启用'}
                  </Button>
                  {row.builtin ? (
                    <Tooltip title="内置方式不可删除，可改用停用">
                      <span><Button type="link" size="small" danger disabled>删除</Button></span>
                    </Tooltip>
                  ) : (
                    <Popconfirm
                      title="删除该收款方式？"
                      description="已被收款使用的方式无法删除；如要停用请改用「停用」。"
                      okText="删除" cancelText="取消" okButtonProps={{ danger: true }}
                      onConfirm={() => remove.mutate(row.public_id)}
                    >
                      <Button type="link" size="small" danger icon={<DeleteOutlined />} disabled={busy} />
                    </Popconfirm>
                  )}
                </Space>
              )
            },
          },
        ]}
      />
    </div>
  )
}
