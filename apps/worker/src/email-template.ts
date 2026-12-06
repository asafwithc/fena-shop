import type { OrderDto } from '@fena/orders';
import { formatBps, formatMoney } from '@fena/shared';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Builds the order confirmation email in plain text and HTML. */
export function renderOrderConfirmation(order: OrderDto): { subject: string; text: string; html: string } {
  const money = (minor: number) => formatMoney(minor, order.currency);
  const vatLabel = `VAT (${formatBps(order.vatRateBps)})`;
  const discountLabel = order.coupon ? `Discount (${order.coupon.code}, ${formatBps(order.coupon.percentageBps)})` : null;
  const subject = `Your order #${order.number} is confirmed`;

  const totals: [string, string][] = [
    ['Subtotal', money(order.subtotalMinor)],
    ...(discountLabel ? [[discountLabel, `−${money(order.discountMinor)}`] as [string, string]] : []),
    [vatLabel, money(order.vatMinor)],
    ['Total paid', money(order.totalMinor)],
  ];

  const text = [
    `Thank you for your order!`,
    ``,
    `Order #${order.number}`,
    `Delivery to: ${order.deliveryCountry === 'GB' ? 'United Kingdom' : 'Ireland'}`,
    ``,
    ...order.lines.map((l) => `${l.quantity} × ${l.productName} @ ${money(l.unitPriceMinor)} = ${money(l.subtotalMinor)}`),
    ``,
    ...totals.map(([label, value]) => `${label}: ${value}`),
  ].join('\n');

  const html = `<!doctype html>
<html><body style="font-family: system-ui, sans-serif; max-width: 560px; margin: 0 auto; padding: 16px; color: #222">
  <h1 style="font-size: 20px">Thank you for your order!</h1>
  <p>Order <strong>#${order.number}</strong> has been paid and confirmed.</p>
  <table style="width: 100%; border-collapse: collapse">
    <thead><tr><th align="left">Product</th><th align="right">Qty</th><th align="right">Price</th><th align="right">Amount</th></tr></thead>
    <tbody>
${order.lines
  .map(
    (l) =>
      `      <tr><td>${escapeHtml(l.productName)}</td><td align="right">${l.quantity}</td><td align="right">${money(l.unitPriceMinor)}</td><td align="right">${money(l.subtotalMinor)}</td></tr>`,
  )
  .join('\n')}
    </tbody>
    <tfoot>
${totals.map(([label, value]) => `      <tr><td colspan="3" align="right">${escapeHtml(label)}</td><td align="right">${value}</td></tr>`).join('\n')}
    </tfoot>
  </table>
</body></html>`;

  return { subject, text, html };
}
