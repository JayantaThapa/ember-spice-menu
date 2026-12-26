import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CreditCard,
  ExternalLink,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShoppingBag,
  Truck,
  Users,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  AdminLoginResponse,
  AdminMenuItem,
  AdminUser,
  CustomerSummary,
  DashboardOverview,
  MenuCategoryRecord,
  NotificationRecord,
  PaymentLedgerEntry,
  RestaurantSettings,
} from '../../types/admin';
import type { ValidatedOrder } from '../../types/menu';
import {
  adminApi,
  AdminApiError,
  playNotificationChime,
  subscribeAdminEvents,
} from './adminApi';
import { AdminAuthScreen } from './AdminAuthScreen';
import { OverviewView } from './OverviewView';
import { OrdersView } from './OrdersView';
import { MenuView } from './MenuView';
import { PaymentsView } from './PaymentsView';
import { DeliveryView } from './DeliveryView';
import { CustomersView } from './CustomersView';
import { SettingsView } from './SettingsView';
import { ActivityLogsView, TeamView } from './TeamAndLogsView';
import { NotificationsPanel } from './NotificationsPanel';

type AdminSection =
  | 'overview'
  | 'orders'
  | 'menu'
  | 'payments'
  | 'delivery'
  | 'customers'
  | 'settings'
  | 'team'
  | 'logs';

function pathToSection(pathname: string): AdminSection {
  const clean = pathname.replace(/\/+$/, '');
  const suffix = clean.replace(/^\/admin\/?/, '').split('/')[0] ?? '';
  switch (suffix) {
    case 'orders':
    case 'menu':
    case 'payments':
    case 'delivery':
    case 'customers':
    case 'settings':
    case 'team':
    case 'logs':
      return suffix;
    default:
      return 'overview';
  }
}

function sectionToPath(section: AdminSection): string {
  return section === 'overview' ? '/admin' : `/admin/${section}`;
}

interface NavItem {
  id: AdminSection;
  label: string;
  icon: React.FC<{ className?: string }>;
  ownerOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'orders', label: 'Orders', icon: ShoppingBag },
  { id: 'menu', label: 'Menu', icon: UtensilsCrossed },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'delivery', label: 'Delivery', icon: Truck },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'team', label: 'Team', icon: Users, ownerOnly: true },
  { id: 'logs', label: 'Activity Logs', icon: History, ownerOnly: true },
];

export const AdminApp: React.FC = () => {
  // Security rule: admin bearer token lives strictly in React memory (never localStorage/sessionStorage).
  const [session, setSession] = useState<AdminLoginResponse | null>(null);
  const [section, setSection] = useState<AdminSection>(() =>
    pathToSection(window.location.pathname)
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [selectedOrderRef, setSelectedOrderRef] = useState<string | null>(null);

  // Dashboard data state
  const [preset, setPreset] = useState<'today' | '7d' | '30d' | 'custom'>('7d');
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return d.toISOString().slice(0, 10);
  });
  const [customTo, setCustomTo] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );

  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [orders, setOrders] = useState<ValidatedOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);

  const [payments, setPayments] = useState<PaymentLedgerEntry[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);

  const [categories, setCategories] = useState<MenuCategoryRecord[]>([]);
  const [menuItems, setMenuItems] = useState<AdminMenuItem[]>([]);

  const [customers, setCustomers] = useState<CustomerSummary[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const token = session?.token ?? null;
  const user = session?.user ?? null;
  const isOwner = user?.role === 'owner';

  const handleAuthError = useCallback((err: unknown) => {
    if (err instanceof AdminApiError && err.status === 401) {
      setSession(null);
    }
  }, []);

  const navigate = useCallback((next: AdminSection) => {
    setSection(next);
    setMobileMenuOpen(false);
    const targetPath = sectionToPath(next);
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setSection(pathToSection(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const loadOverview = useCallback(async () => {
    if (!token) return;
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const data = await adminApi.getOverview(token, {
        preset,
        from: preset === 'custom' ? customFrom : undefined,
        to: preset === 'custom' ? customTo : undefined,
      });
      setOverview(data);
    } catch (err) {
      handleAuthError(err);
      setOverviewError(
        err instanceof Error ? err.message : 'Failed to load overview metrics.'
      );
    } finally {
      setOverviewLoading(false);
    }
  }, [token, preset, customFrom, customTo, handleAuthError]);

  const loadOrders = useCallback(async () => {
    if (!token) return;
    setOrdersLoading(true);
    try {
      const res = await adminApi.listOrders(token);
      setOrders(res.orders);
    } catch (err) {
      handleAuthError(err);
    } finally {
      setOrdersLoading(false);
    }
  }, [token, handleAuthError]);

  const loadPayments = useCallback(async () => {
    if (!token) return;
    setPaymentsLoading(true);
    try {
      const res = await adminApi.listPayments(token);
      setPayments(res.payments);
    } catch (err) {
      handleAuthError(err);
    } finally {
      setPaymentsLoading(false);
    }
  }, [token, handleAuthError]);

  const loadMenu = useCallback(async () => {
    if (!token) return;
    try {
      const res = await adminApi.getMenu(token);
      setCategories(res.categories);
      setMenuItems(res.items);
    } catch (err) {
      handleAuthError(err);
    }
  }, [token, handleAuthError]);

  const loadCustomers = useCallback(async () => {
    if (!token) return;
    try {
      const res = await adminApi.listCustomers(token);
      setCustomers(res.customers);
    } catch (err) {
      handleAuthError(err);
    }
  }, [token, handleAuthError]);

  const loadSettings = useCallback(async () => {
    if (!token) return;
    try {
      const res = await adminApi.getSettings(token);
      setSettings(res.settings);
    } catch (err) {
      handleAuthError(err);
    }
  }, [token, handleAuthError]);

  const loadNotifications = useCallback(async () => {
    if (!token) return;
    try {
      const res = await adminApi.listNotifications(token);
      setNotifications(res.notifications);
      setUnreadCount(res.unreadCount);
    } catch (err) {
      handleAuthError(err);
    }
  }, [token, handleAuthError]);

  const loadOwnerRecords = useCallback(async () => {
    if (!token || !isOwner) return;
    try {
      const [usersRes, logsRes] = await Promise.all([
        adminApi.listUsers(token),
        adminApi.listActivityLogs(token),
      ]);
      setUsers(usersRes.users);
      setLogs(logsRes.logs);
    } catch (err) {
      handleAuthError(err);
    }
  }, [token, isOwner, handleAuthError]);

  // Initial load after sign in (runs once per session token)
  useEffect(() => {
    if (!token) return;
    void Promise.all([
      loadOrders(),
      loadPayments(),
      loadMenu(),
      loadCustomers(),
      loadSettings(),
      loadNotifications(),
      loadOwnerRecords(),
    ]);
  }, [
    token,
    loadOrders,
    loadPayments,
    loadMenu,
    loadCustomers,
    loadSettings,
    loadNotifications,
    loadOwnerRecords,
  ]);

  // Reload overview metrics when token or date filter changes
  useEffect(() => {
    if (!token) return;
    void loadOverview();
  }, [token, loadOverview]);

  // Real-time SSE notifications & automatic refresh
  useEffect(() => {
    if (!token) return;
    return subscribeAdminEvents(token, {
      onNotification: (notification) => {
        setNotifications((prev) => [notification, ...prev]);
        setUnreadCount((prev) => prev + 1);
        if (soundEnabled) playNotificationChime();
      },
      onOrderUpdated: () => {
        void loadOrders();
        void loadPayments();
        void loadOverview();
        void loadCustomers();
      },
      onMenuUpdated: () => {
        void loadMenu();
      },
      onSettingsUpdated: () => {
        void loadSettings();
      },
    });
  }, [
    token,
    soundEnabled,
    loadOrders,
    loadPayments,
    loadOverview,
    loadCustomers,
    loadMenu,
    loadSettings,
  ]);

  const handleLogout = async () => {
    if (token) {
      await adminApi.logout(token).catch(() => undefined);
    }
    setSession(null);
  };

  const handleOpenOrder = useCallback(
    (orderRef: string) => {
      setSelectedOrderRef(orderRef);
      navigate('orders');
    },
    [navigate]
  );

  const handleMarkNotificationRead = async (id: string) => {
    if (!token) return;
    await adminApi.markNotificationRead(token, id).catch(() => undefined);
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );
    setUnreadCount((prev) => Math.max(0, prev - 1));
  };

  const handleMarkAllRead = async () => {
    if (!token) return;
    await adminApi.markAllNotificationsRead(token).catch(() => undefined);
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setUnreadCount(0);
  };

  if (!session || !token || !user) {
    return <AdminAuthScreen onAuthenticated={setSession} />;
  }

  const visibleNav = NAV_ITEMS.filter((item) => !item.ownerOnly || isOwner);
  const currentNavLabel =
    visibleNav.find((n) => n.id === section)?.label ?? 'Overview';

  const SidebarContent = (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 border-b border-white/[0.08] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-['Playfair_Display'] text-lg font-semibold text-white truncate">
            {settings?.restaurantName ?? 'Ember & Spice'}
          </p>
          <p className="text-[11px] text-[#E59B3B] font-medium tracking-wide">
            Admin Console
          </p>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-neutral-400 hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors ${
                active
                  ? 'bg-[#E59B3B]/15 text-[#F5C16C]'
                  : 'text-neutral-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-white/[0.08] space-y-3">
        <a
          href="/"
          className="w-full min-h-[40px] px-3 rounded-xl border border-white/[0.08] text-xs font-medium text-neutral-300 hover:text-white hover:border-white/20 flex items-center justify-between"
        >
          <span>View customer menu</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white truncate">
              {user.name}
            </p>
            <p className="text-[11px] text-neutral-500 capitalize">
              {user.role} · {user.email}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            aria-label="Sign out"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-neutral-400 hover:text-rose-300 hover:bg-rose-500/10 shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0B0B0B] text-neutral-100 flex overflow-x-hidden">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[240px] lg:fixed lg:inset-y-0 lg:left-0 bg-[#111111] border-r border-white/[0.08] z-30">
        {SidebarContent}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="absolute inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-[264px] max-w-[85vw] bg-[#111111] border-r border-white/[0.08] h-full">
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-[240px]">
        <header className="sticky top-0 z-20 h-16 bg-[#0B0B0B]/95 backdrop-blur border-b border-white/[0.08] px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl bg-[#141414] border border-white/[0.08] text-neutral-200"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-neutral-500 hidden sm:inline">Admin</span>
              <span className="text-neutral-600 hidden sm:inline">/</span>
              <span className="font-medium text-white truncate">
                {currentNavLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`hidden sm:inline text-xs font-medium mr-2 ${
                settings?.isOpen === false
                  ? 'text-rose-400'
                  : 'text-emerald-400'
              }`}
            >
              {settings?.isOpen === false ? 'Store closed' : 'Accepting orders'}
            </span>

            <button
              type="button"
              onClick={() => setSoundEnabled((prev) => !prev)}
              aria-label={soundEnabled ? 'Mute alert sound' : 'Unmute alert sound'}
              className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl bg-[#141414] border border-white/[0.08] text-neutral-300 hover:text-white"
            >
              {soundEnabled ? (
                <Volume2 className="w-4 h-4 text-[#E59B3B]" />
              ) : (
                <VolumeX className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setNotificationsOpen(true)}
              aria-label={`Open notifications (${unreadCount} unread)`}
              className="relative min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl bg-[#141414] border border-white/[0.08] text-neutral-300 hover:text-white"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#E59B3B] text-[#0B0B0B] text-[10px] font-bold tabular-nums flex items-center justify-center">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {section === 'overview' && (
            <OverviewView
              overview={overview}
              loading={overviewLoading}
              error={overviewError}
              preset={preset}
              customFrom={customFrom}
              customTo={customTo}
              onPresetChange={setPreset}
              onCustomRangeChange={(from, to) => {
                setCustomFrom(from);
                setCustomTo(to);
              }}
              onRefresh={() => void loadOverview()}
              onOpenOrder={handleOpenOrder}
              onNavigateOrders={() => navigate('orders')}
            />
          )}

          {section === 'orders' && (
            <OrdersView
              token={token}
              orders={orders}
              loading={ordersLoading}
              selectedOrderRef={selectedOrderRef}
              onSelectOrder={setSelectedOrderRef}
              onRefresh={async () => {
                await Promise.all([
                  loadOrders(),
                  loadPayments(),
                  loadOverview(),
                  loadCustomers(),
                  loadOwnerRecords(),
                ]);
              }}
            />
          )}

          {section === 'menu' && (
            <MenuView
              token={token}
              isOwner={isOwner}
              categories={categories}
              items={menuItems}
              onRefresh={async () => {
                await Promise.all([loadMenu(), loadOwnerRecords()]);
              }}
            />
          )}

          {section === 'payments' && (
            <PaymentsView
              token={token}
              payments={payments}
              loading={paymentsLoading}
              onRefresh={async () => {
                await Promise.all([
                  loadPayments(),
                  loadOrders(),
                  loadOverview(),
                  loadOwnerRecords(),
                ]);
              }}
              onOpenOrder={handleOpenOrder}
            />
          )}

          {section === 'delivery' && (
            <DeliveryView
              token={token}
              isOwner={isOwner}
              settings={settings}
              orders={orders}
              onRefreshSettings={async () => {
                await Promise.all([loadSettings(), loadOwnerRecords()]);
              }}
              onOpenOrder={handleOpenOrder}
            />
          )}

          {section === 'customers' && (
            <CustomersView
              token={token}
              customers={customers}
              onOpenOrder={handleOpenOrder}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              token={token}
              isOwner={isOwner}
              settings={settings}
              onRefresh={async () => {
                await Promise.all([loadSettings(), loadOwnerRecords()]);
              }}
            />
          )}

          {section === 'team' && isOwner && (
            <TeamView
              token={token}
              currentUserId={user.id}
              users={users}
              onRefresh={loadOwnerRecords}
            />
          )}

          {section === 'logs' && isOwner && <ActivityLogsView logs={logs} />}
        </main>
      </div>

      <NotificationsPanel
        open={notificationsOpen}
        notifications={notifications}
        unreadCount={unreadCount}
        soundEnabled={soundEnabled}
        onClose={() => setNotificationsOpen(false)}
        onToggleSound={() => setSoundEnabled((prev) => !prev)}
        onMarkRead={(id) => void handleMarkNotificationRead(id)}
        onMarkAllRead={() => void handleMarkAllRead()}
        onSelectOrder={handleOpenOrder}
      />
    </div>
  );
};

export default AdminApp;
