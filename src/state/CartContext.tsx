import { createContext, useContext, useEffect, useMemo, useReducer, type ReactNode } from "react";
import { products } from "../data/products";
import type { CartItem } from "../types";
import { cartReducer, parseStoredCart, summarizeCart, type CartAction, type CartSummary } from "../lib/cart";

const STORAGE_KEY = "zerno-cart";

interface CartContextValue extends CartSummary {
  items: CartItem[];
  dispatch: (action: CartAction) => void;
  quantityOf: (productId: string) => number;
}

const CartContext = createContext<CartContextValue | null>(null);

function loadCart() {
  try {
    return parseStoredCart(localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, dispatch] = useReducer(cartReducer, undefined, loadCart);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // localStorage может быть недоступен (приватный режим) — корзина работает в памяти.
    }
  }, [items]);

  const value = useMemo<CartContextValue>(() => {
    const summary = summarizeCart(items, products);
    return {
      ...summary,
      items,
      dispatch,
      quantityOf: (id) => items.find((i) => i.productId === id)?.quantity ?? 0,
    };
  }, [items]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart должен использоваться внутри CartProvider");
  return ctx;
}
