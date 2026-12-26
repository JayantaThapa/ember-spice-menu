import type {
  ActivityLogEntry,
  AdminLoginResponse,
  AdminMenuItem,
  AdminRole,
  AdminUser,
  AuthBootstrapStatus,
  CustomerDetail,
  CustomerSummary,
  DashboardOverview,
  MenuCategoryRecord,
  NotificationRecord,
  PaymentLedgerEntry,
  RestaurantSettings,
} from '../../types/admin';
import type { MenuItemAvailability, OrderStatus, ValidatedOrder } from '../../types/menu';

export class AdminApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(
  url: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const payload = (await response.json().catch(() => null)) as
    | ({ error?: string } & Record<string, unknown>)
    | null;

  if (!response.ok) {
    throw new AdminApiError(
      payload?.error || `Request failed (${response.status})`,
      response.status
    );
  }

  return payload as T;
}

export const adminApi = {
  getBootstrapStatus: () =>
    requestJson<AuthBootstrapStatus>('/api/admin/auth/status'),

  setupInitialOwner: (input: {
    name: string;
    email: string;
    password: string;
    bootstrapSecret?: string;
  }) =>
    requestJson<AdminLoginResponse>('/api/admin/auth/setup', {
      method: 'POST',
      body: input,
    }),

  login: (email: string, password: string) =>
    requestJson<AdminLoginResponse>('/api/admin/auth/login', {
      method: 'POST',
      body: { email, password },
    }),

  logout: (token: string) =>
    requestJson<{ ok: boolean }>('/api/admin/auth/logout', {
      method: 'POST',
      token,
    }),

  getOverview: (
    token: string,
    params: { preset: 'today' | '7d' | '30d' | 'custom'; from?: string; to?: string }
  ) => {
    const qs = new URLSearchParams({ preset: params.preset });
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    return requestJson<DashboardOverview>(`/api/admin/overview?${qs.toString()}`, {
      token,
    });
  },

  listOrders: (token: string) =>
    requestJson<{ orders: ValidatedOrder[] }>('/api/admin/orders', { token }),

  updateOrderStatus: (
    token: string,
    orderRef: string,
    payload: { status: OrderStatus; cancelReason?: string; note?: string }
  ) =>
    requestJson<{ order: ValidatedOrder }>(
      `/api/admin/orders/${encodeURIComponent(orderRef)}/status`,
      { method: 'POST', token, body: payload }
    ),

  listPayments: (token: string) =>
    requestJson<{ payments: PaymentLedgerEntry[] }>('/api/admin/payments', {
      token,
    }),

  markCashCollected: (token: string, orderRef: string, note?: string) =>
    requestJson<{ order: ValidatedOrder }>(
      `/api/admin/payments/${encodeURIComponent(orderRef)}/cash-collected`,
      { method: 'POST', token, body: { note } }
    ),

  getMenu: (token: string) =>
    requestJson<{ categories: MenuCategoryRecord[]; items: AdminMenuItem[] }>(
      '/api/admin/menu',
      { token }
    ),

  createCategory: (token: string, name: string) =>
    requestJson<{ category: MenuCategoryRecord }>('/api/admin/categories', {
      method: 'POST',
      token,
      body: { name },
    }),

  deleteCategory: (token: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/admin/categories/${encodeURIComponent(id)}`,
      { method: 'DELETE', token }
    ),

  createMenuItem: (
    token: string,
    input: {
      name: string;
      description: string;
      price: number;
      category: string;
      image: string;
      isVeg: boolean;
      isBestseller: boolean;
      availability: MenuItemAvailability;
    }
  ) =>
    requestJson<{ item: AdminMenuItem }>('/api/admin/menu', {
      method: 'POST',
      token,
      body: input,
    }),

  updateMenuItem: (
    token: string,
    id: string,
    patch: Partial<{
      name: string;
      description: string;
      price: number;
      category: string;
      image: string;
      isVeg: boolean;
      isBestseller: boolean;
      availability: MenuItemAvailability;
    }>
  ) =>
    requestJson<{ item: AdminMenuItem }>(
      `/api/admin/menu/${encodeURIComponent(id)}`,
      { method: 'PUT', token, body: patch }
    ),

  deleteMenuItem: (token: string, id: string) =>
    requestJson<{ ok: boolean }>(`/api/admin/menu/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      token,
    }),

  uploadImage: (token: string, dataUrl: string) =>
    requestJson<{ url: string; filename: string; mime: string; size: number }>(
      '/api/admin/upload',
      { method: 'POST', token, body: { dataUrl } }
    ),

  listCustomers: (token: string) =>
    requestJson<{ customers: CustomerSummary[] }>('/api/admin/customers', {
      token,
    }),

  getCustomerDetail: (token: string, id: string) =>
    requestJson<{ customer: CustomerDetail }>(
      `/api/admin/customers/${encodeURIComponent(id)}`,
      { token }
    ),

  getSettings: (token: string) =>
    requestJson<{ settings: RestaurantSettings }>('/api/admin/settings', {
      token,
    }),

  updateSettings: (
    token: string,
    patch: Partial<RestaurantSettings>
  ) =>
    requestJson<{ settings: RestaurantSettings }>('/api/admin/settings', {
      method: 'PUT',
      token,
      body: patch,
    }),

  listUsers: (token: string) =>
    requestJson<{ users: AdminUser[] }>('/api/admin/users', { token }),

  createUser: (
    token: string,
    input: { name: string; email: string; role: AdminRole; password: string }
  ) =>
    requestJson<{ user: AdminUser }>('/api/admin/users', {
      method: 'POST',
      token,
      body: input,
    }),

  updateUser: (
    token: string,
    id: string,
    patch: { isActive?: boolean; role?: AdminRole; newPassword?: string }
  ) =>
    requestJson<{ user: AdminUser }>(
      `/api/admin/users/${encodeURIComponent(id)}`,
      { method: 'PUT', token, body: patch }
    ),

  listNotifications: (token: string) =>
    requestJson<{ notifications: NotificationRecord[]; unreadCount: number }>(
      '/api/admin/notifications',
      { token }
    ),

  markNotificationRead: (token: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/admin/notifications/${encodeURIComponent(id)}/read`,
      { method: 'POST', token }
    ),

  markAllNotificationsRead: (token: string) =>
    requestJson<{ ok: boolean }>('/api/admin/notifications/read-all', {
      method: 'POST',
      token,
    }),

  listActivityLogs: (token: string) =>
    requestJson<{ logs: ActivityLogEntry[] }>('/api/admin/activity-logs', {
      token,
    }),
};

/**
 * Connects to authenticated SSE stream via fetch() so Bearer token stays in memory
 * and is never placed inside a URL query string.
 */
export function subscribeAdminEvents(
  token: string,
  handlers: {
    onNotification?: (notification: NotificationRecord) => void;
    onOrderUpdated?: () => void;
    onMenuUpdated?: () => void;
    onSettingsUpdated?: () => void;
  }
): () => void {
  const controller = new AbortController();
  let stopped = false;

  async function connect() {
    while (!stopped && !controller.signal.aborted) {
      try {
        const res = await fetch('/api/admin/events', {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          if (res.status === 401) break;
          await new Promise((r) => window.setTimeout(r, 4000));
          continue;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            const lines = frame.split('\n');
            let eventType = 'message';
            let dataLine = '';
            for (const line of lines) {
              if (line.startsWith('event:')) eventType = line.slice(6).trim();
              if (line.startsWith('data:')) dataLine += line.slice(5).trim();
            }
            if (!dataLine) continue;
            try {
              const parsed = JSON.parse(dataLine);
              if (eventType === 'notification:new') {
                handlers.onNotification?.(parsed as NotificationRecord);
              } else if (eventType === 'order:updated') {
                handlers.onOrderUpdated?.();
              } else if (eventType === 'menu:updated') {
                handlers.onMenuUpdated?.();
              } else if (eventType === 'settings:updated') {
                handlers.onSettingsUpdated?.();
              }
            } catch {
              // Ignore malformed SSE payload
            }
          }
        }
      } catch {
        if (stopped || controller.signal.aborted) break;
      }
      if (!stopped) {
        await new Promise((r) => window.setTimeout(r, 4000));
      }
    }
  }

  void connect();

  return () => {
    stopped = true;
    controller.abort();
  };
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read selected file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export function playNotificationChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(784, ctx.currentTime);
    osc.frequency.setValueAtTime(1046.5, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // Audio playback blocked before user gesture
  }
}
