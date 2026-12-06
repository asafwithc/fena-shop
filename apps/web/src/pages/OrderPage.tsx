import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import type { BackgroundTaskDto, EmailDto, OrderDto, PaymentOutcome } from '@fena/shared';
import { PriceBreakdown } from '../components/PriceBreakdown';
import { Badge, ErrorBanner, PaymentStatusBadge, Spinner } from '../components/ui';
import { api } from '../lib/api';
import {
  countryName,
  formatCountdown,
  formatDateTime,
  formatMoney,
  formatRelative,
  orderStatusLabel,
} from '../lib/format';
import { useNow } from '../lib/useNow';

const POLL_MS = 2000;

/** Keep refreshing while something can still change without the user doing anything. */
function isChanging(order: OrderDto): boolean {
  return (
    order.paymentStatus === 'pending' ||
    order.paymentStatus === 'refund_pending' ||
    order.backgroundTasks.some((t) => t.status === 'pending' || t.status === 'running')
  );
}

export function OrderPage() {
  const { id = '' } = useParams();
  const order = useQuery({
    queryKey: ['order', id],
    queryFn: () => api.order(id),
    refetchInterval: (q) => (q.state.data && isChanging(q.state.data) ? POLL_MS : false),
    retry: (count, err) => !(err instanceof Error && 'status' in err && err.status === 404) && count < 2,
  });

  if (order.isLoading) return <Spinner label="Loading order…" />;
  if (order.error || !order.data) {
    return (
      <>
        <ErrorBanner error={order.error ?? new Error('Order not found.')} />
        <Link to="/orders">Back to orders</Link>
      </>
    );
  }
  return <OrderView order={order.data} />;
}

function OrderView({ order }: { order: OrderDto }) {
  const queryClient = useQueryClient();
  const now = useNow(1000, order.paymentStatus === 'pending');
  const msLeft = Date.parse(order.expiresAt) - now;
  const money = (m: number) => formatMoney(m, order.currency);

  const onOrderChanged = (updated?: OrderDto) => {
    if (updated) queryClient.setQueryData(['order', order.id], updated);
    else void queryClient.invalidateQueries({ queryKey: ['order', order.id] });
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
    void queryClient.invalidateQueries({ queryKey: ['customer'] });
    void queryClient.invalidateQueries({ queryKey: ['products'] });
  };

  const pay = useMutation({
    // A fresh idempotency key per click; the buttons are disabled while a request is in flight.
    mutationFn: (outcome: PaymentOutcome) => api.pay(order.id, outcome, crypto.randomUUID()),
    onSuccess: onOrderChanged,
    onError: () => onOrderChanged(), // e.g. it just expired: show the real state
  });

  const [confirmingRefund, setConfirmingRefund] = useState(false);
  const refund = useMutation({
    mutationFn: () => api.refund(order.id),
    onSuccess: (o) => {
      setConfirmingRefund(false);
      onOrderChanged(o);
    },
    onError: () => onOrderChanged(),
  });

  const canPay = order.availableActions.includes('pay') && msLeft > 0;
  const lastAttempt = order.paymentAttempts.at(-1);

  return (
    <>
      <p className="small">
        <Link to="/orders">← All orders</Link>
      </p>
      <div className="page-title">
        <h1>Order #{order.number}</h1>
        <div className="badges">
          <PaymentStatusBadge status={order.paymentStatus} />
          <Badge tone="neutral">{orderStatusLabel[order.status]}</Badge>
        </div>
      </div>
      <p className="muted small">
        Placed {formatDateTime(order.createdAt)} by {order.customerEmail} · Delivery to {countryName(order.deliveryCountry)}
      </p>

      <div className="order-layout">
        <div className="stack">
          {order.paymentStatus === 'pending' && (
            <section className="card highlight" aria-labelledby="pay-heading">
              <h2 id="pay-heading">Payment</h2>
              {msLeft > 0 ? (
                <p>
                  Pay <strong>{money(order.totalMinor)}</strong> within{' '}
                  <strong className="countdown" aria-live="off">
                    {formatCountdown(msLeft)}
                  </strong>{' '}
                  or the order will expire and the items go back on sale.
                </p>
              ) : (
                <p>The payment window has closed. Updating…</p>
              )}
              {lastAttempt?.outcome === 'failed' && (
                <div className="banner banner-error">
                  Last attempt failed: {lastAttempt.failureReason}. You can try again.
                </div>
              )}
              <p className="small muted">No real payment is taken. Choose the outcome to simulate:</p>
              <div className="button-row">
                <button type="button" className="button button-primary" disabled={!canPay || pay.isPending} onClick={() => pay.mutate('succeeded')}>
                  {pay.isPending && pay.variables === 'succeeded' ? 'Paying…' : 'Simulate successful payment'}
                </button>
                <button type="button" className="button button-secondary" disabled={!canPay || pay.isPending} onClick={() => pay.mutate('failed')}>
                  {pay.isPending && pay.variables === 'failed' ? 'Paying…' : 'Simulate failed payment'}
                </button>
              </div>
              <ErrorBanner error={pay.error} />
            </section>
          )}

          {order.paymentStatus === 'expired' && (
            <div className="banner banner-neutral">
              This order expired at {formatDateTime(order.expiredAt ?? order.expiresAt)} because it wasn't paid within 10 minutes.
              Its items were returned to stock.
            </div>
          )}

          {order.availableActions.includes('refund') && (
            <section className="card" aria-labelledby="refund-heading">
              <h2 id="refund-heading">Refund</h2>
              {!confirmingRefund ? (
                <button type="button" className="button button-secondary" onClick={() => setConfirmingRefund(true)}>
                  Request full refund
                </button>
              ) : (
                <>
                  <p>
                    Refund the full <strong>{money(order.totalMinor)}</strong> and cancel this order?
                  </p>
                  <div className="button-row">
                    <button type="button" className="button button-danger" disabled={refund.isPending} onClick={() => refund.mutate()}>
                      {refund.isPending ? 'Requesting…' : 'Yes, refund'}
                    </button>
                    <button type="button" className="button button-secondary" onClick={() => setConfirmingRefund(false)}>
                      Keep order
                    </button>
                  </div>
                </>
              )}
              <ErrorBanner error={refund.error} />
            </section>
          )}

          <section className="card" aria-labelledby="items-heading">
            <h2 id="items-heading">Items</h2>
            <PriceBreakdown {...order} totalLabel={order.paymentStatus === 'pending' ? 'Total to pay' : 'Total'} />
          </section>
        </div>

        <div className="stack">
          <section className="card" aria-labelledby="timeline-heading">
            <h2 id="timeline-heading">History</h2>
            <Timeline order={order} />
          </section>

          {order.backgroundTasks.length > 0 && (
            <section className="card" aria-labelledby="tasks-heading">
              <h2 id="tasks-heading">Background processing</h2>
              <ul className="plain-list">
                {order.backgroundTasks.map((t) => (
                  <TaskRow key={t.type} task={t} />
                ))}
              </ul>
            </section>
          )}

          {order.backgroundTasks.some((t) => t.type === 'send_order_confirmation') && <Emails order={order} />}
        </div>
      </div>
    </>
  );
}

function Timeline({ order }: { order: OrderDto }) {
  const events: [string, string][] = [
    [order.createdAt, 'Order placed'],
    ...order.paymentAttempts.map(
      (a): [string, string] => [a.createdAt, a.outcome === 'succeeded' ? 'Payment succeeded' : `Payment failed: ${a.failureReason}`],
    ),
    ...(order.expiredAt ? [[order.expiredAt, 'Expired: not paid in time'] as [string, string]] : []),
    ...(order.refundRequestedAt ? [[order.refundRequestedAt, 'Refund requested'] as [string, string]] : []),
    ...(order.refundedAt ? [[order.refundedAt, 'Refund completed'] as [string, string]] : []),
  ];
  // A free order (100% coupon) is paid without an attempt.
  if (order.paidAt && !order.paymentAttempts.some((a) => a.outcome === 'succeeded')) {
    events.push([order.paidAt, 'Confirmed (nothing to pay)']);
  }
  events.sort((a, b) => a[0].localeCompare(b[0]));
  return (
    <ol className="timeline">
      {events.map(([at, label], i) => (
        <li key={i}>
          <span className="small muted">{formatDateTime(at)}</span>
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}

function TaskRow({ task }: { task: BackgroundTaskDto }) {
  const now = useNow(1000, task.status === 'pending');
  const name = task.type === 'send_order_confirmation' ? 'Confirmation email' : 'Refund';
  const done = task.type === 'send_order_confirmation' ? 'Sent' : 'Completed';
  const after = task.attempts > 1 ? ` after ${task.attempts} attempts` : '';

  let badge: React.ReactNode;
  let detail: string | null = null;
  switch (task.status) {
    case 'completed':
      badge = <Badge tone="ok">{done}</Badge>;
      detail = after ? `${done}${after}.` : null;
      break;
    case 'running':
      badge = <Badge tone="info">In progress</Badge>;
      break;
    case 'dead':
      badge = <Badge tone="bad">Failed</Badge>;
      detail = `Gave up after ${task.attempts} attempts (${task.lastError}). Needs manual attention; the order itself is unaffected.`;
      break;
    case 'pending':
      if (task.attempts === 0) {
        badge = <Badge tone="info">Queued</Badge>;
      } else {
        badge = <Badge tone="warn">Retrying</Badge>;
        const next = task.nextAttemptAt ? formatRelative(Date.parse(task.nextAttemptAt) - now) : 'soon';
        detail = `Attempt ${task.attempts} of ${task.maxAttempts} failed: ${task.lastError}. Next try ${next}.`;
      }
      break;
  }

  return (
    <li className="task-row">
      <div className="task-head">
        <span>{name}</span>
        {badge}
      </div>
      {detail && <p className="small muted">{detail}</p>}
    </li>
  );
}

function Emails({ order }: { order: OrderDto }) {
  const emailTask = order.backgroundTasks.find((t) => t.type === 'send_order_confirmation');
  const waiting = emailTask?.status === 'pending' || emailTask?.status === 'running';
  const emails = useQuery({
    // The task status is part of the key, so the list is fetched again the moment the
    // task changes (e.g. to "completed"), even if the last poll ran just before the email was stored.
    queryKey: ['order', order.id, 'emails', emailTask?.status],
    queryFn: () => api.orderEmails(order.id),
    refetchInterval: waiting ? POLL_MS : false,
    placeholderData: keepPreviousData,
  });
  const [open, setOpen] = useState<string | null>(null);

  return (
    <section className="card" aria-labelledby="emails-heading">
      <h2 id="emails-heading">Emails sent</h2>
      <p className="small muted">Delivery is simulated: this is what the customer received.</p>
      {emails.data?.length === 0 && <p className="muted">None yet.</p>}
      <ul className="plain-list">
        {emails.data?.map((e) => (
          <li key={e.id}>
            <button type="button" className="link-button" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>
              {e.subject}
            </button>
            <div className="small muted">
              To {e.to} · {formatDateTime(e.sentAt)}
            </div>
            {open === e.id && <EmailPreview email={e} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function EmailPreview({ email }: { email: EmailDto }) {
  // sandbox="" blocks scripts and navigation inside the email HTML.
  return <iframe className="email-preview" title={`Email: ${email.subject}`} sandbox="" srcDoc={email.html} />;
}
