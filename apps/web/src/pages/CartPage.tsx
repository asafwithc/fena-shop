import { type FormEvent, useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { PAYMENT_WINDOW_MINUTES, type PricingError, type ProductDto } from '@fena/shared';
import { PriceBreakdown } from '../components/PriceBreakdown';
import { ErrorBanner, QuantityStepper, Spinner } from '../components/ui';
import { ApiError, api } from '../lib/api';
import { formatBps, formatMoney } from '../lib/format';
import { availability, unitPrice } from '../lib/products';
import { useDebounced } from '../lib/useDebounced';
import { useCart } from '../state/cart';
import { useCustomer } from '../state/customer';

const COUPON_ERRORS = new Set(['COUPON_NOT_FOUND', 'COUPON_EXPIRED', 'COUPON_ALREADY_USED', 'COUPON_NOT_APPLICABLE']);

export function CartPage() {
  const cart = useCart();
  const { customer } = useCustomer();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [couponInput, setCouponInput] = useState('');
  const [couponCode, setCouponCode] = useState<string | null>(null);

  const products = useQuery({ queryKey: ['products'], queryFn: api.products });
  const productsById = useMemo(() => new Map((products.data ?? []).map((p) => [p.id, p])), [products.data]);

  // Ask the server to price the basket whenever it changes: the preview always matches what will be charged.
  const request = useDebounced(
    useMemo(
      () => (customer ? { email: customer.email, items: cart.items, couponCode } : null),
      [customer, cart.items, couponCode],
    ),
  );
  const quote = useQuery({
    queryKey: ['quote', request],
    queryFn: () => api.quote(request!),
    enabled: request !== null && request.items.length > 0,
    placeholderData: keepPreviousData,
    retry: false,
  });

  const placeOrder = useMutation({
    mutationFn: () => api.createOrder({ email: customer!.email, items: cart.items, couponCode }),
    onSuccess: (order) => {
      cart.clear();
      // Stock, coupons and the order list all changed.
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['customer'] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.setQueryData(['order', order.id], order);
      navigate(`/orders/${order.id}`);
    },
    // Something changed since the preview (e.g. the last item sold): refresh stock and the quote.
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['quote'] });
    },
  });

  // Problems can come from the live quote or, if something changed meanwhile, from placing the order.
  const problem = placeOrder.error ?? (quote.isFetching ? null : quote.error);
  const pricingErrors: PricingError[] = problem instanceof ApiError ? problem.pricingErrors : [];
  const lineError = (productId: string) => pricingErrors.find((e) => e.productId === productId);
  const couponError = pricingErrors.find((e) => COUPON_ERRORS.has(e.code));
  // Errors not tied to a line or the coupon (e.g. order too large), and non-pricing failures (network, 500).
  const basketErrors = pricingErrors.filter((e) => !e.productId && !COUPON_ERRORS.has(e.code));
  const failure = problem instanceof ApiError && problem.code === 'PRICING_FAILED' ? null : problem;

  function applyCoupon(e: FormEvent) {
    e.preventDefault();
    const code = couponInput.trim();
    setCouponCode(code || null);
    placeOrder.reset();
  }

  if (cart.items.length === 0) {
    return (
      <>
        <h1>Your cart</h1>
        <div className="card empty">
          <p>Your cart is empty.</p>
          <Link to="/" className="button">
            Browse products
          </Link>
        </div>
      </>
    );
  }

  const currency = customer?.orderCurrency ?? null;
  // After a failed attempt, wait until the cart or coupon changes (which resets the error) before allowing a retry.
  const canOrder =
    !!customer && !!quote.data && !quote.isError && !quote.isFetching && !placeOrder.isPending && !placeOrder.isError;

  return (
    <>
      <h1>Your cart</h1>
      <div className="checkout-layout">
        <section className="card" aria-labelledby="items-heading">
          <h2 id="items-heading">Items</h2>
          {products.isLoading && <Spinner />}
          <ul className="cart-lines">
            {cart.items.map((item) => {
              const product = productsById.get(item.productId);
              return (
                <CartLine
                  key={item.productId}
                  product={product}
                  productId={item.productId}
                  quantity={item.quantity}
                  currency={currency}
                  error={lineError(item.productId)}
                  onChange={(q) => {
                    cart.setQuantity(item.productId, q);
                    placeOrder.reset();
                  }}
                  onRemove={() => {
                    cart.remove(item.productId);
                    placeOrder.reset();
                  }}
                />
              );
            })}
          </ul>
        </section>

        <section className="card" aria-labelledby="summary-heading">
          <h2 id="summary-heading">Order summary</h2>

          {!customer ? (
            <div className="banner banner-info">Enter your email at the top of the page to see your total and order.</div>
          ) : (
            <>
              <form className="coupon-form" onSubmit={applyCoupon}>
                <label htmlFor="coupon">Discount coupon</label>
                <div className="inline-field">
                  <input
                    id="coupon"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value)}
                    placeholder="e.g. WELCOME10"
                    autoCapitalize="characters"
                    aria-invalid={couponError ? true : undefined}
                    aria-describedby={couponError ? 'coupon-error' : undefined}
                  />
                  <button type="submit" className="button button-secondary">
                    Apply
                  </button>
                </div>
                {couponCode && !couponError && quote.data?.quote.coupon && (
                  <p className="small ok-text">
                    {quote.data.quote.coupon.code} applied.{' '}
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => {
                        setCouponCode(null);
                        setCouponInput('');
                      }}
                    >
                      Remove
                    </button>
                  </p>
                )}
                {couponError && (
                  <p id="coupon-error" className="field-error" role="alert">
                    {couponError.message}
                  </p>
                )}
                {customer.coupons.length > 0 && (
                  <div className="coupon-chips" aria-label="Your coupons">
                    {customer.coupons.map((c) => {
                      const unusable = c.expired || c.used;
                      return (
                        <button
                          key={c.code}
                          type="button"
                          className="chip"
                          disabled={unusable}
                          onClick={() => {
                            setCouponInput(c.code);
                            setCouponCode(c.code);
                            placeOrder.reset();
                          }}
                        >
                          {c.code} · {formatBps(c.percentageBps)}
                          {c.category ? ` ${c.category}` : ''}
                          {c.expired ? ' (expired)' : c.used ? ' (used)' : ''}
                        </button>
                      );
                    })}
                  </div>
                )}
              </form>

              {quote.isLoading && <Spinner label="Calculating…" />}
              {quote.data && !quote.isError && !placeOrder.isError && (
                <div className={quote.isFetching ? 'is-updating' : undefined} aria-busy={quote.isFetching}>
                  <PriceBreakdown {...quote.data.quote} totalLabel="Total to pay" />
                </div>
              )}

              <ErrorBanner error={failure} />
              {basketErrors.map((e) => (
                <div key={e.code} className="banner banner-error" role="alert">
                  {e.message}
                </div>
              ))}
              {pricingErrors.some((e) => e.productId) && (
                <div className="banner banner-error" role="alert">
                  Please fix the highlighted items before ordering.
                </div>
              )}

              <button
                type="button"
                className="button button-primary button-block"
                disabled={!canOrder}
                onClick={() => placeOrder.mutate()}
              >
                {placeOrder.isPending
                  ? 'Placing order…'
                  : quote.data && !quote.isError
                    ? `Place order · ${formatMoney(quote.data.quote.totalMinor, quote.data.quote.currency)}`
                    : 'Place order'}
              </button>
              <p className="small muted">You'll have {PAYMENT_WINDOW_MINUTES} minutes to pay after placing the order.</p>
            </>
          )}
        </section>
      </div>
    </>
  );
}

function CartLine(props: {
  product: ProductDto | undefined;
  productId: string;
  quantity: number;
  currency: 'GBP' | 'EUR' | null;
  error: PricingError | undefined;
  onChange: (quantity: number) => void;
  onRemove: () => void;
}) {
  const { product, quantity, currency, error } = props;
  const status = product ? availability(product, currency) : null;
  const max = status?.kind === 'available' ? Math.max(status.maxQuantity, quantity) : quantity;
  const price = product && currency ? unitPrice(product, currency) : null;

  return (
    <li className={`cart-line${error ? ' has-error' : ''}`}>
      <div className="cart-line-info">
        <strong>{product?.name ?? props.productId}</strong>
        {price !== null && currency && <span className="small muted">{formatMoney(price, currency)} each, excl. VAT</span>}
        {error && (
          <span className="field-error" role="alert">
            {error.message}
          </span>
        )}
      </div>
      <div className="cart-line-actions">
        <QuantityStepper value={quantity} max={max} onChange={props.onChange} label={`Quantity of ${product?.name ?? 'item'}`} />
        <button type="button" className="link-button" onClick={props.onRemove}>
          Remove
        </button>
      </div>
    </li>
  );
}
