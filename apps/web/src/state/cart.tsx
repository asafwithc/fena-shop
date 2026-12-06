import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { BasketItem } from '@fena/shared';

const STORAGE_KEY = 'fena.cart';

/** productId → quantity, in the order products were added. */
type Lines = [string, number][];

interface CartState {
  items: BasketItem[];
  totalQuantity: number;
  quantityOf: (productId: string) => number;
  add: (productId: string, quantity: number) => void;
  setQuantity: (productId: string, quantity: number) => void;
  remove: (productId: string) => void;
  clear: () => void;
}

const CartContext = createContext<CartState | null>(null);

function load(): Lines {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter((l): l is [string, number] => typeof l?.[0] === 'string' && Number.isInteger(l?.[1]) && l[1] > 0)
      : [];
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<Lines>(load);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
  }, [lines]);

  const setQuantity = useCallback((productId: string, quantity: number) => {
    setLines((prev) => {
      if (quantity <= 0) return prev.filter(([id]) => id !== productId);
      return prev.some(([id]) => id === productId)
        ? prev.map(([id, q]) => [id, id === productId ? quantity : q])
        : [...prev, [productId, quantity]];
    });
  }, []);

  const add = useCallback((productId: string, quantity: number) => {
    setLines((prev) => {
      const current = prev.find(([id]) => id === productId)?.[1] ?? 0;
      const next = current + quantity;
      return current
        ? prev.map(([id, q]) => [id, id === productId ? next : q])
        : [...prev, [productId, next]];
    });
  }, []);

  const value = useMemo<CartState>(
    () => ({
      items: lines.map(([productId, quantity]) => ({ productId, quantity })),
      totalQuantity: lines.reduce((sum, [, q]) => sum + q, 0),
      quantityOf: (productId) => lines.find(([id]) => id === productId)?.[1] ?? 0,
      add,
      setQuantity,
      remove: (productId) => setQuantity(productId, 0),
      clear: () => setLines([]),
    }),
    [lines, add, setQuantity],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartState {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
