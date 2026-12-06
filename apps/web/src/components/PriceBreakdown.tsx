import type { Currency, OrderLineDto } from '@fena/shared';
import { formatBps, formatMoney } from '../lib/format';

interface Props {
  currency: Currency;
  vatRateBps: number;
  coupon: { code: string; percentageBps: number; category: string | null } | null;
  lines: OrderLineDto[];
  subtotalMinor: number;
  discountMinor: number;
  vatMinor: number;
  totalMinor: number;
  totalLabel?: string;
}

/** Itemised price table used by checkout (quote) and the order page. Same shape for both. */
export function PriceBreakdown(props: Props) {
  const money = (m: number) => formatMoney(m, props.currency);
  return (
    <table className="breakdown">
      <thead>
        <tr>
          <th scope="col">Product</th>
          <th scope="col" className="num">
            Qty
          </th>
          <th scope="col" className="num">
            Unit price
          </th>
          <th scope="col" className="num">
            Amount
          </th>
        </tr>
      </thead>
      <tbody>
        {props.lines.map((l) => (
          <tr key={l.productId}>
            <td>
              {l.productName}
              {l.discountMinor > 0 && <div className="small ok-text">−{money(l.discountMinor)} discount</div>}
            </td>
            <td className="num">{l.quantity}</td>
            <td className="num">{money(l.unitPriceMinor)}</td>
            <td className="num">{money(l.subtotalMinor)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row" colSpan={3}>
            Subtotal (excl. VAT)
          </th>
          <td className="num">{money(props.subtotalMinor)}</td>
        </tr>
        {props.coupon && (
          <tr className="ok-text">
            <th scope="row" colSpan={3}>
              Discount {props.coupon.code} ({formatBps(props.coupon.percentageBps)}
              {props.coupon.category ? ` off ${props.coupon.category}` : ''})
            </th>
            <td className="num">−{money(props.discountMinor)}</td>
          </tr>
        )}
        <tr>
          <th scope="row" colSpan={3}>
            VAT ({formatBps(props.vatRateBps)})
          </th>
          <td className="num">{money(props.vatMinor)}</td>
        </tr>
        <tr className="total-row">
          <th scope="row" colSpan={3}>
            {props.totalLabel ?? 'Total'}
          </th>
          <td className="num">{money(props.totalMinor)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
