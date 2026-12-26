import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AboutSection } from './components/AboutSection';
import { CartBar } from './components/CartBar';
import { CartDrawer } from './components/CartDrawer';
import { CategoryFilter } from './components/CategoryFilter';
import { CheckoutModal } from './components/CheckoutModal';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { Hero } from './components/Hero';
import { MenuGrid } from './components/MenuGrid';
import { SearchBar } from './components/SearchBar';
import { Toast } from './components/Toast';
import { MENU_CATEGORIES as DEFAULT_CATEGORIES, MENU_ITEMS as DEFAULT_MENU_ITEMS } from './data/menu';
import { restaurantConfig as DEFAULT_RESTAURANT_CONFIG } from './data/restaurant';
import { useCart } from './hooks/useCart';
import type {
  CheckoutDetails,
  DeliveryLocation,
  FilterCategory,
  MenuCategory,
  MenuItem,
  RestaurantConfig,
} from './types/menu';

export default function App() {
  const [menuItems, setMenuItems] = useState<MenuItem[]>(DEFAULT_MENU_ITEMS);
  const [categories, setCategories] = useState<MenuCategory[]>(DEFAULT_CATEGORIES);
  const [restaurant, setRestaurant] = useState<RestaurantConfig>(DEFAULT_RESTAURANT_CONFIG);

  const [selectedCategory, setSelectedCategory] = useState<FilterCategory>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [checkoutDetails, setCheckoutDetails] = useState<CheckoutDetails>({
    customerName: '',
    customerPhone: '',
    notes: '',
  });
  const [selectedLocation, setSelectedLocation] =
    useState<DeliveryLocation | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Hydrate storefront menu, categories, and restaurant settings from live SQLite backend
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/storefront', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { restaurant?: RestaurantConfig; categories?: MenuCategory[]; items?: MenuItem[] } | null) => {
        if (!data || controller.signal.aborted) return;
        if (data.restaurant) setRestaurant(data.restaurant);
        if (Array.isArray(data.categories) && data.categories.length > 0) {
          setCategories(data.categories);
        }
        if (Array.isArray(data.items)) {
          setMenuItems(data.items);
        }
      })
      .catch(() => {
        // Keep default seed menu visible if offline
      });
    return () => {
      controller.abort();
    };
  }, []);

  const {
    items: cartItems,
    addItem,
    increaseQuantity,
    decreaseQuantity,
    removeItem,
    clearCart,
    getItemQuantity,
    totalItems,
    subtotal,
    total,
  } = useCart(menuItems);

  // Listen for Google Maps Platform quota/auth failure events (Tier 1 & Tier 2)
  useEffect(() => {
    const handleQuotaExceeded = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    };
  }, []);

  // Automatically close checkout modal if cart becomes empty
  useEffect(() => {
    if (isCheckoutOpen && cartItems.length === 0) {
      setIsCheckoutOpen(false);
    }
  }, [isCheckoutOpen, cartItems.length]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((message: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(message);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2200);
  }, []);

  const handleAddToCart = useCallback(
    (item: MenuItem) => {
      addItem(item);
      showToast(`Added ${item.name} to cart`);
    },
    [addItem, showToast]
  );

  const handleResetFilters = useCallback(() => {
    setSelectedCategory('All');
    setSearchQuery('');
  }, []);

  const handleProceedToCheckout = useCallback(() => {
    setIsCartOpen(false);
    setIsCheckoutOpen(true);
  }, []);

  const handleBackToCart = useCallback(() => {
    setIsCheckoutOpen(false);
    setIsCartOpen(true);
  }, []);

  const handleCloseCheckout = useCallback(() => {
    setIsCheckoutOpen(false);
  }, []);

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return menuItems.filter((item) => {
      const matchesCategory =
        selectedCategory === 'All' || item.category === selectedCategory;

      if (!matchesCategory) {
        return false;
      }

      if (!query) {
        return true;
      }

      return (
        item.name.toLowerCase().includes(query) ||
        item.description.toLowerCase().includes(query) ||
        item.category.toLowerCase().includes(query)
      );
    });
  }, [menuItems, selectedCategory, searchQuery]);

  const isClosed = restaurant.isOpen === false;

  return (
    <div className="min-h-screen bg-[#0B0B0B] text-white">
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {isClosed && (
        <div
          role="status"
          className="border-b border-rose-400/30 bg-rose-500/15 px-4 py-2.5 text-center text-xs font-medium text-rose-100 sm:text-sm"
        >
          {restaurant.restaurantName} is currently closed and not accepting new orders. Opening hours: {restaurant.openingHours}
        </div>
      )}

      <Header
        totalItems={totalItems}
        totalPrice={total}
        onOpenCart={() => setIsCartOpen(true)}
        config={restaurant}
      />

      <main className={totalItems > 0 ? 'pb-20 md:pb-0' : ''}>
        <Hero config={restaurant} />

        {/* Menu Section */}
        <section
          id="menu"
          aria-labelledby="menu-heading"
          className="scroll-mt-16 py-10 sm:py-14"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            {/* Section Title & Count */}
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2
                  id="menu-heading"
                  className="font-display text-2xl font-bold text-white sm:text-3xl"
                >
                  Our Menu
                </h2>
                <p className="mt-1 text-sm text-[#B8B8B8]">
                  Freshly prepared starters, curries, biryanis, breads, and more.
                </p>
              </div>
              <span className="text-xs font-medium text-[#B8B8B8] tabular-nums">
                {filteredItems.length}{' '}
                {filteredItems.length === 1 ? 'dish' : 'dishes'}
              </span>
            </div>

            {/* Search & Category Controls */}
            <div className="mt-6 space-y-4">
              <SearchBar
                value={searchQuery}
                onChange={setSearchQuery}
                resultCount={filteredItems.length}
                totalCount={menuItems.length}
              />

              <CategoryFilter
                categories={categories}
                selectedCategory={selectedCategory}
                onSelectCategory={setSelectedCategory}
              />
            </div>

            {/* Menu Grid */}
            <div className="mt-7 sm:mt-8">
              <MenuGrid
                items={filteredItems}
                getItemQuantity={getItemQuantity}
                onAdd={handleAddToCart}
                onIncrease={increaseQuantity}
                onDecrease={decreaseQuantity}
                onResetFilters={handleResetFilters}
                searchQuery={searchQuery}
              />
            </div>
          </div>
        </section>

        <AboutSection />
      </main>

      <Footer config={restaurant} />

      <CartBar
        totalItems={totalItems}
        totalPrice={total}
        onOpenCart={() => setIsCartOpen(true)}
      />

      <CartDrawer
        isOpen={isCartOpen}
        items={cartItems}
        totalItems={totalItems}
        subtotal={subtotal}
        onClose={() => setIsCartOpen(false)}
        onProceedToCheckout={handleProceedToCheckout}
        onIncrease={increaseQuantity}
        onDecrease={decreaseQuantity}
        onRemove={removeItem}
        onClearCart={clearCart}
      />

      <CheckoutModal
        isOpen={isCheckoutOpen}
        items={cartItems}
        subtotal={subtotal}
        checkoutDetails={checkoutDetails}
        selectedLocation={selectedLocation}
        onChangeCheckoutDetails={setCheckoutDetails}
        onChangeLocation={setSelectedLocation}
        onIncrease={increaseQuantity}
        onDecrease={decreaseQuantity}
        onBackToCart={handleBackToCart}
        onClose={handleCloseCheckout}
      />

      <Toast message={toastMessage} hasMobileCartBar={totalItems > 0} />
    </div>
  );
}
