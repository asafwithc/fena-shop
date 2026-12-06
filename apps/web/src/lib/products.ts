import {
  type Currency,
  MAX_QUANTITY_PER_LINE,
  type PricingProduct,
  type ProductDto,
  availableQuantity,
  priceFor,
} from '@fena/shared';

// Uses the same rules as the server's pricing engine, so the shop never offers
// something checkout would reject. The server still has the final say.

export const toPricingProduct = (p: ProductDto): PricingProduct => ({
  id: p.id,
  name: p.name,
  category: p.category,
  inStock: p.inStock,
  allowSellingWhenOutOfStock: p.allowSellingWhenOutOfStock,
  priceGbpMinor: p.priceList.gbpMinor ?? null,
  priceEurMinor: p.priceList.eurMinor ?? null,
});

export type Availability =
  | { kind: 'available'; maxQuantity: number; label: string; tone: 'ok' | 'warn' }
  | { kind: 'unavailable'; label: string };

export function availability(product: ProductDto, currency: Currency | null): Availability {
  const p = toPricingProduct(product);
  if (currency && priceFor(p, currency) === null) {
    return { kind: 'unavailable', label: `Not sold in ${currency}` };
  }
  if (!currency && p.priceGbpMinor === null && p.priceEurMinor === null) {
    return { kind: 'unavailable', label: 'Not currently for sale' };
  }
  const available = availableQuantity(p);
  if (available === null) {
    return p.inStock > 0
      ? { kind: 'available', maxQuantity: MAX_QUANTITY_PER_LINE, label: 'In stock', tone: 'ok' }
      : { kind: 'available', maxQuantity: MAX_QUANTITY_PER_LINE, label: 'Backorder, ships later', tone: 'warn' };
  }
  if (available === 0) return { kind: 'unavailable', label: 'Out of stock' };
  const maxQuantity = Math.min(available, MAX_QUANTITY_PER_LINE);
  return available <= 3
    ? { kind: 'available', maxQuantity, label: `Only ${available} left`, tone: 'warn' }
    : { kind: 'available', maxQuantity, label: 'In stock', tone: 'ok' };
}

export function unitPrice(product: ProductDto, currency: Currency): number | null {
  return priceFor(toPricingProduct(product), currency);
}
