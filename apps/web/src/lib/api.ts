import type {
  ApiErrorBody,
  BasketItem,
  CustomerDto,
  EmailDto,
  OrderDto,
  OrderListResponse,
  PaymentOutcome,
  PricingError,
  ProductDto,
  QuoteResponse,
} from '@fena/shared';

/** An error response from the API, with its machine-readable code and any per-item details. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: ApiErrorBody['error']['details'] = [],
  ) {
    super(message);
  }

  /** Pricing problems (stock, coupon, currency...) returned with a 422. */
  get pricingErrors(): PricingError[] {
    return (this.details ?? []).filter((d): d is PricingError => 'code' in d);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers },
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach the server. Check your connection and try again.');
  }

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'UNKNOWN', err?.message ?? `Request failed (${res.status})`, err?.details);
  }
  return body as T;
}

const post = <T>(path: string, body: unknown, headers?: Record<string, string>) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(body), headers });

export interface OrderRequest {
  email: string;
  items: BasketItem[];
  couponCode?: string | null;
}

export const api = {
  products: () => request<ProductDto[]>('/products'),
  lookupCustomer: (email: string) => post<CustomerDto>('/customers/lookup', { email }),
  quote: (body: OrderRequest) => post<QuoteResponse>('/orders/quote', body),
  createOrder: (body: OrderRequest) => post<OrderDto>('/orders', body),
  listOrders: (params: { email?: string; before?: number; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params.email) qs.set('email', params.email);
    if (params.before) qs.set('before', String(params.before));
    qs.set('limit', String(params.limit ?? 20));
    return request<OrderListResponse>(`/orders?${qs}`);
  },
  order: (id: string) => request<OrderDto>(`/orders/${encodeURIComponent(id)}`),
  orderEmails: (id: string) => request<EmailDto[]>(`/orders/${encodeURIComponent(id)}/emails`),
  pay: (id: string, outcome: PaymentOutcome, idempotencyKey: string) =>
    post<OrderDto>(`/orders/${encodeURIComponent(id)}/payments`, { outcome }, { 'idempotency-key': idempotencyKey }),
  refund: (id: string) => post<OrderDto>(`/orders/${encodeURIComponent(id)}/refund`, {}),
};
