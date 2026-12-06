import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ErrorBanner, PaymentStatusBadge, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { formatDateTime, formatMoney } from '../lib/format';
import { useCustomer } from '../state/customer';

export function OrdersPage() {
  const { customer } = useCustomer();
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const email = scope === 'mine' ? customer?.email : undefined;

  const orders = useInfiniteQuery({
    queryKey: ['orders', email ?? 'all'],
    queryFn: ({ pageParam }) => api.listOrders({ email, before: pageParam }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Statuses change on their own (expiry, refunds), so refresh while any are in flux.
    refetchInterval: (q) =>
      q.state.data?.pages.some((p) => p.orders.some((o) => o.paymentStatus === 'pending' || o.paymentStatus === 'refund_pending'))
        ? 5000
        : false,
  });

  const rows = orders.data?.pages.flatMap((p) => p.orders) ?? [];

  return (
    <>
      <div className="page-title">
        <h1>Orders</h1>
        {customer && (
          <div className="segmented" role="group" aria-label="Which orders">
            <button type="button" aria-pressed={scope === 'mine'} onClick={() => setScope('mine')}>
              My orders
            </button>
            <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
              All orders
            </button>
          </div>
        )}
      </div>
      {!customer && (
        <p className="small muted">
          Showing all orders. Enter your email at the top to see only yours. (There is no login in this demo.)
        </p>
      )}

      {orders.isLoading && <Spinner label="Loading orders…" />}
      <ErrorBanner error={orders.error} />

      {orders.data && rows.length === 0 && (
        <div className="card empty">
          <p>No orders yet.</p>
          <Link to="/" className="button">
            Start shopping
          </Link>
        </div>
      )}

      {rows.length > 0 && (
        <table className="orders-table">
          <thead>
            <tr>
              <th scope="col">Order</th>
              <th scope="col">Placed</th>
              {scope === 'all' && <th scope="col">Customer</th>}
              <th scope="col" className="num">
                Items
              </th>
              <th scope="col" className="num">
                Total
              </th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id}>
                <td data-label="Order">
                  <Link to={`/orders/${o.id}`}>#{o.number}</Link>
                </td>
                <td data-label="Placed">{formatDateTime(o.createdAt)}</td>
                {scope === 'all' && <td data-label="Customer">{o.customerEmail}</td>}
                <td data-label="Items" className="num">
                  {o.itemCount}
                </td>
                <td data-label="Total" className="num">
                  {formatMoney(o.totalMinor, o.currency)}
                </td>
                <td data-label="Status">
                  <PaymentStatusBadge status={o.paymentStatus} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {orders.hasNextPage && (
        <button type="button" className="button button-secondary" disabled={orders.isFetchingNextPage} onClick={() => orders.fetchNextPage()}>
          {orders.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </>
  );
}
