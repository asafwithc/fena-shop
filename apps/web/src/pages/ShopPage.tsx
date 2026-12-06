import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { Currency, ProductDto } from '@fena/shared';
import { Badge, ErrorBanner, QuantityStepper, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { formatMoney } from '../lib/format';
import { availability, unitPrice } from '../lib/products';
import { useCart } from '../state/cart';
import { useCustomer } from '../state/customer';

export function ShopPage() {
  const { customer } = useCustomer();
  const products = useQuery({ queryKey: ['products'], queryFn: api.products });
  const currency = customer?.orderCurrency ?? null;

  return (
    <>
      <div className="page-title">
        <h1>Products</h1>
        <Link to="/cart" className="button button-secondary">
          Go to cart
        </Link>
      </div>

      {!customer && (
        <div className="banner banner-info">
          Enter your email at the top to see prices in your currency. Prices shown exclude VAT, which is added at
          checkout.
        </div>
      )}

      {products.isLoading && <Spinner label="Loading products…" />}
      <ErrorBanner error={products.error} title="Could not load products." />

      {products.data && (
        <ul className="product-grid">
          {products.data.map((p) => (
            <li key={p.id}>
              <ProductCard product={p} currency={currency} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ProductCard({ product, currency }: { product: ProductDto; currency: Currency | null }) {
  const cart = useCart();
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);
  const status = availability(product, currency);
  const inCart = cart.quantityOf(product.id);
  const canAddMore = status.kind === 'available' ? status.maxQuantity - inCart : 0;

  const price = currency ? unitPrice(product, currency) : null;
  const priceText = currency
    ? price !== null
      ? formatMoney(price, currency)
      : '—'
    : [
        product.priceList.gbpMinor !== undefined && formatMoney(product.priceList.gbpMinor, 'GBP'),
        product.priceList.eurMinor !== undefined && formatMoney(product.priceList.eurMinor, 'EUR'),
      ]
        .filter(Boolean)
        .join(' / ') || '—';

  function add() {
    cart.add(product.id, Math.min(quantity, canAddMore));
    setQuantity(1);
    setAdded(true);
    setTimeout(() => setAdded(false), 1500);
  }

  return (
    <article className={`card product-card${status.kind === 'unavailable' ? ' is-unavailable' : ''}`}>
      <div className="product-meta">
        <span className="small muted product-category">{product.category ?? 'General'}</span>
        {status.kind === 'available' ? (
          <Badge tone={status.tone}>{status.label}</Badge>
        ) : (
          <Badge tone="neutral">{status.label}</Badge>
        )}
      </div>
      <h2 className="product-name">{product.name}</h2>
      <p className="muted small">{product.shortDescription}</p>
      <p className="price">
        {priceText} <span className="small muted">excl. VAT</span>
      </p>

      {status.kind === 'available' && (
        <div className="product-actions">
          {canAddMore > 0 ? (
            <>
              <QuantityStepper
                value={Math.min(quantity, canAddMore)}
                max={canAddMore}
                onChange={setQuantity}
                label={`Quantity of ${product.name}`}
              />
              <button type="button" className="button" onClick={add}>
                {added ? 'Added ✓' : 'Add to cart'}
              </button>
            </>
          ) : (
            <span className="small muted">Maximum quantity in cart</span>
          )}
        </div>
      )}
      {inCart > 0 && (
        <p className="small">
          <Link to="/cart">{inCart} in cart</Link>
        </p>
      )}
    </article>
  );
}
