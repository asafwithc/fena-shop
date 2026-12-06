import { useEffect, useState } from 'react';

// Phase 1 placeholder: proves web -> API -> database works end to end.
// The real shop, checkout and order pages arrive in Phase 5.

interface Product {
  id: string;
  name: string;
  inStock: number;
  category: string | null;
  priceList: { gbpMinor?: number; eurMinor?: number };
}

const money = (minor: number | undefined, currency: 'GBP' | 'EUR') =>
  minor === undefined
    ? '—'
    : new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(minor / 100);

export function App() {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/products')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then(setProducts)
      .catch((err: Error) => setError(err.message));
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 800, margin: '0 auto', padding: 16 }}>
      <h1>Fena Shop</h1>
      {error && <p role="alert">Could not load products: {error}</p>}
      {!products && !error && <p>Loading…</p>}
      {products && (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left' }}>
              <th>Product</th>
              <th>Category</th>
              <th>Stock</th>
              <th>GBP</th>
              <th>EUR</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.category ?? '—'}</td>
                <td>{p.inStock}</td>
                <td>{money(p.priceList.gbpMinor, 'GBP')}</td>
                <td>{money(p.priceList.eurMinor, 'EUR')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
