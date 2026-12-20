/** Shop-scoped payment-method dictionary API (porch-os ADR-0033). */
import { api } from './client'
import type {
  ApiEnvelope,
  CreatePaymentMethodRequest,
  PaymentMethodConfig,
  UpdatePaymentMethodRequest,
} from './types'

const base = (shopId: string) => `/api/v1/shops/${encodeURIComponent(shopId)}`

export const paymentMethodsApi = {
  list: (shopId: string) =>
    api.get<ApiEnvelope<PaymentMethodConfig[]>>(`${base(shopId)}/payment-methods`, { shopId }),
  create: (shopId: string, body: CreatePaymentMethodRequest) =>
    api.post<ApiEnvelope<PaymentMethodConfig>>(`${base(shopId)}/payment-methods`, body, { shopId }),
  update: (shopId: string, methodId: string, body: UpdatePaymentMethodRequest) =>
    api.patch<ApiEnvelope<PaymentMethodConfig>>(
      `${base(shopId)}/payment-methods/${encodeURIComponent(methodId)}`, body, { shopId },
    ),
  remove: (shopId: string, methodId: string) =>
    api.delete<ApiEnvelope<{ deleted: boolean }>>(
      `${base(shopId)}/payment-methods/${encodeURIComponent(methodId)}`, { shopId },
    ),
}
