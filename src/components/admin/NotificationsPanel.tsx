import React from 'react';
import { Bell, CheckCheck, Volume2, VolumeX, X } from 'lucide-react';
import type { NotificationRecord } from '../../types/admin';
import { formatDateTime } from './format';

interface NotificationsPanelProps {
  open: boolean;
  notifications: NotificationRecord[];
  unreadCount: number;
  soundEnabled: boolean;
  onClose: () => void;
  onToggleSound: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onSelectOrder: (orderRef: string) => void;
}

function typeLabel(type: NotificationRecord['type']): string {
  switch (type) {
    case 'new_order':
      return 'New order';
    case 'payment_verified':
      return 'Payment verified';
    case 'payment_failed':
      return 'Payment failed';
    case 'cod_advance_received':
      return 'COD advance';
    case 'order_cancelled':
      return 'Cancelled';
  }
}

function typeAccent(type: NotificationRecord['type']): string {
  switch (type) {
    case 'payment_verified':
    case 'cod_advance_received':
      return 'text-emerald-400';
    case 'payment_failed':
    case 'order_cancelled':
      return 'text-rose-400';
    default:
      return 'text-[#F5C16C]';
  }
}

export const NotificationsPanel: React.FC<NotificationsPanelProps> = ({
  open,
  notifications,
  unreadCount,
  soundEnabled,
  onClose,
  onToggleSound,
  onMarkRead,
  onMarkAllRead,
  onSelectOrder,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <aside className="relative w-full max-w-md bg-[#141414] border-l border-white/[0.08] h-full flex flex-col">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Bell className="w-4 h-4 text-[#E59B3B]" />
            <h2 className="text-base font-semibold text-white">Notifications</h2>
            {unreadCount > 0 && (
              <span className="text-xs font-semibold text-[#F5C16C] tabular-nums">
                {unreadCount} unread
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notifications"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.06]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-b border-white/[0.06] bg-[#111111]">
          <button
            type="button"
            onClick={onToggleSound}
            className="inline-flex items-center gap-2 text-xs font-medium text-neutral-300 hover:text-white min-h-[36px]"
          >
            {soundEnabled ? (
              <Volume2 className="w-4 h-4 text-[#E59B3B]" />
            ) : (
              <VolumeX className="w-4 h-4 text-neutral-500" />
            )}
            Sound chime {soundEnabled ? 'on' : 'off'}
          </button>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E59B3B] hover:text-[#F5C16C] min-h-[36px]"
            >
              <CheckCheck className="w-4 h-4" />
              Mark all read
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
          {notifications.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <p className="text-sm font-medium text-neutral-300">
                No notifications yet
              </p>
              <p className="text-xs text-neutral-500 mt-1">
                New orders, verified UPI payments, COD advances, and cancellations will alert here live.
              </p>
            </div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                className={`px-5 py-4 transition-colors ${
                  n.isRead ? 'bg-transparent' : 'bg-[#E59B3B]/[0.04]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium flex items-center gap-2">
                      <span className={typeAccent(n.type)}>
                        {typeLabel(n.type)}
                      </span>
                      {!n.isRead && (
                        <span className="w-1.5 h-1.5 rounded-full bg-[#E59B3B]" />
                      )}
                    </p>
                    <p className="text-sm font-medium text-white mt-0.5">
                      {n.title}
                    </p>
                    <p className="text-xs text-neutral-400 mt-1 leading-relaxed">
                      {n.message}
                    </p>
                    <div className="flex flex-wrap items-center gap-3 mt-2.5 text-[11px]">
                      <span className="text-neutral-500 tabular-nums">
                        {formatDateTime(n.createdAt)}
                      </span>
                      {n.orderRef && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!n.isRead) onMarkRead(n.id);
                            onSelectOrder(n.orderRef!);
                            onClose();
                          }}
                          className="text-[#E59B3B] hover:text-[#F5C16C] font-medium"
                        >
                          Open {n.orderRef}
                        </button>
                      )}
                      {!n.isRead && (
                        <button
                          type="button"
                          onClick={() => onMarkRead(n.id)}
                          className="text-neutral-400 hover:text-white"
                        >
                          Mark read
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
};
