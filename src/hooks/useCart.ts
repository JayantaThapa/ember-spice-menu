import { useCallback, useEffect, useMemo, useState } from 'react';
import { MENU_ITEMS } from '../data/menu';
import type { CartItem, MenuItem } from '../types/menu';

const CART_STORAGE_KEY = 'ember_spice_cart_v1';

function readStoredCartRaw(): Array<{ id: string; quantity: number }> {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: Array<{ id: string; quantity: number }> = [];
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) continue;
      const quantity = (entry as CartItem).quantity;
      const itemId = (entry as CartItem).item?.id;
      if (
        typeof itemId === 'string' &&
        typeof quantity === 'number' &&
        Number.isInteger(quantity) &&
        quantity > 0
      ) {
        out.push({ id: itemId, quantity });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function hydrateWithCatalog(
  rawEntries: Array<{ id: string; quantity: number }>,
  catalog: MenuItem[]
): CartItem[] {
  const byId = new Map<string, MenuItem>(catalog.map((item) => [item.id, item]));
  const hydrated: CartItem[] = [];
  for (const entry of rawEntries) {
    const liveItem = byId.get(entry.id);
    if (liveItem && liveItem.availability !== 'unavailable' && liveItem.availability !== 'sold_out') {
      hydrated.push({ item: liveItem, quantity: entry.quantity });
    }
  }
  return hydrated;
}

export function useCart(liveMenu: MenuItem[] = MENU_ITEMS) {
  const [items, setItems] = useState<CartItem[]>(() =>
    hydrateWithCatalog(readStoredCartRaw(), liveMenu)
  );

  // Re-sync cart prices & availability whenever live server menu updates
  useEffect(() => {
    setItems((prev) => {
      if (prev.length === 0) return prev;
      const byId = new Map<string, MenuItem>(liveMenu.map((m) => [m.id, m]));
      let changed = false;
      const next: CartItem[] = [];
      for (const entry of prev) {
        const liveItem = byId.get(entry.item.id);
        if (!liveItem || liveItem.availability === 'unavailable' || liveItem.availability === 'sold_out') {
          changed = true;
          continue;
        }
        if (
          liveItem.price !== entry.item.price ||
          liveItem.name !== entry.item.name ||
          liveItem.image !== entry.item.image
        ) {
          changed = true;
          next.push({ item: liveItem, quantity: entry.quantity });
        } else {
          next.push(entry);
        }
      }
      return changed ? next : prev;
    });
  }, [liveMenu]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignore storage quota or private browsing errors cleanly
    }
  }, [items]);

  const addItem = useCallback((menuItem: MenuItem) => {
    if (menuItem.availability === 'sold_out' || menuItem.availability === 'unavailable') {
      return;
    }
    setItems((prev) => {
      const existingIndex = prev.findIndex((entry) => entry.item.id === menuItem.id);
      if (existingIndex === -1) {
        return [...prev, { item: menuItem, quantity: 1 }];
      }
      return prev.map((entry, idx) =>
        idx === existingIndex ? { ...entry, quantity: entry.quantity + 1 } : entry
      );
    });
  }, []);

  const increaseQuantity = useCallback((itemId: string) => {
    setItems((prev) =>
      prev.map((entry) =>
        entry.item.id === itemId ? { ...entry, quantity: entry.quantity + 1 } : entry
      )
    );
  }, []);

  const decreaseQuantity = useCallback((itemId: string) => {
    setItems((prev) =>
      prev
        .map((entry) =>
          entry.item.id === itemId ? { ...entry, quantity: entry.quantity - 1 } : entry
        )
        .filter((entry) => entry.quantity > 0)
    );
  }, []);

  const removeItem = useCallback((itemId: string) => {
    setItems((prev) => prev.filter((entry) => entry.item.id !== itemId));
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
  }, []);

  const quantityMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of items) {
      map.set(entry.item.id, entry.quantity);
    }
    return map;
  }, [items]);

  const getItemQuantity = useCallback(
    (itemId: string) => quantityMap.get(itemId) ?? 0,
    [quantityMap]
  );

  const totalItems = useMemo(
    () => items.reduce((sum, entry) => sum + entry.quantity, 0),
    [items]
  );

  const subtotal = useMemo(
    () => items.reduce((sum, entry) => sum + entry.item.price * entry.quantity, 0),
    [items]
  );

  const total = subtotal;

  return {
    items,
    addItem,
    increaseQuantity,
    decreaseQuantity,
    removeItem,
    clearCart,
    getItemQuantity,
    totalItems,
    subtotal,
    total,
  };
}
