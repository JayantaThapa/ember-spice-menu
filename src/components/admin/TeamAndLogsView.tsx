import React, { useMemo, useState } from 'react';
import { Search, UserPlus, X } from 'lucide-react';
import type {
  ActivityLogEntry,
  AdminRole,
  AdminUser,
} from '../../types/admin';
import { adminApi, AdminApiError } from './adminApi';
import { formatDateTime } from './format';

interface TeamViewProps {
  token: string;
  currentUserId: string;
  users: AdminUser[];
  onRefresh: () => Promise<void>;
}

export const TeamView: React.FC<TeamViewProps> = ({
  token,
  currentUserId,
  users,
  onRefresh,
}) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AdminRole>('staff');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (password.length < 10) {
      setError('Temporary password must be at least 10 characters.');
      return;
    }
    setSubmitting(true);
    try {
      await adminApi.createUser(token, {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        role,
        password,
      });
      setName('');
      setEmail('');
      setPassword('');
      setRole('staff');
      await onRefresh();
      setSuccess('Team account created.');
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Could not create user.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (user: AdminUser) => {
    setError(null);
    setSuccess(null);
    try {
      await adminApi.updateUser(token, user.id, { isActive: !user.isActive });
      await onRefresh();
      setSuccess(
        `${user.name} ${user.isActive ? 'deactivated' : 'reactivated'}.`
      );
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Could not update account.'
      );
    }
  };

  const handleRoleChange = async (user: AdminUser, nextRole: AdminRole) => {
    setError(null);
    setSuccess(null);
    try {
      await adminApi.updateUser(token, user.id, { role: nextRole });
      await onRefresh();
      setSuccess(`Updated role for ${user.name} to ${nextRole}.`);
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Could not update role.'
      );
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setError(null);
    setSuccess(null);
    if (newPassword.length < 10) {
      setError('New password must be at least 10 characters.');
      return;
    }
    try {
      await adminApi.updateUser(token, resetTarget.id, { newPassword });
      setSuccess(`Password reset for ${resetTarget.name}. Active sessions revoked.`);
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Password reset failed.'
      );
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-['Playfair_Display'] text-2xl sm:text-3xl font-semibold text-white">
          Team Accounts
        </h1>
        <p className="text-sm text-neutral-400 mt-1">
          Owner-only access control for restaurant Owner and Staff accounts.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
        >
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          {success}
        </div>
      )}

      {/* Create Account */}
      <form
        onSubmit={handleCreateUser}
        className="bg-[#141414] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-center gap-2">
          <UserPlus className="w-4 h-4 text-[#E59B3B]" />
          <h2 className="text-base font-semibold text-white">
            Create Team Account
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <input
            type="text"
            required
            placeholder="Full name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3.5 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
          />
          <input
            type="email"
            required
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3.5 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as AdminRole)}
            className="min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3 text-sm text-white focus:outline-none focus:border-[#E59B3B]"
          >
            <option value="staff">Staff</option>
            <option value="owner">Owner</option>
          </select>
          <input
            type="password"
            required
            minLength={10}
            placeholder="Temp password (10+ chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3.5 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="min-h-[42px] px-5 rounded-xl bg-[#E59B3B] hover:bg-[#F5C16C] disabled:opacity-50 text-xs font-semibold text-[#0B0B0B]"
        >
          {submitting ? 'Creating…' : 'Add Account'}
        </button>
      </form>

      {/* Accounts List */}
      <section className="bg-[#141414] border border-white/[0.08] rounded-2xl divide-y divide-white/[0.06]">
        {users.map((u) => (
          <div
            key={u.id}
            className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <div>
              <p className="text-sm font-semibold text-white">
                {u.name}{' '}
                {u.id === currentUserId && (
                  <span className="text-[11px] font-normal text-[#F5C16C]">
                    · You
                  </span>
                )}
              </p>
              <p className="text-xs text-neutral-400">{u.email}</p>
              <p className="text-[11px] text-neutral-500 tabular-nums mt-0.5">
                {u.isActive ? 'Active' : 'Disabled'} · Last login{' '}
                {formatDateTime(u.lastLoginAt)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={u.role}
                aria-label={`Role for ${u.name}`}
                onChange={(e) =>
                  void handleRoleChange(u, e.target.value as AdminRole)
                }
                className="min-h-[38px] rounded-lg bg-[#0B0B0B] border border-white/[0.1] px-2.5 text-xs text-neutral-200 focus:outline-none focus:border-[#E59B3B]"
              >
                <option value="owner">Owner</option>
                <option value="staff">Staff</option>
              </select>

              <button
                type="button"
                onClick={() => {
                  setResetTarget(u);
                  setNewPassword('');
                }}
                className="min-h-[38px] px-3 rounded-lg bg-[#202020] border border-white/[0.08] text-xs text-neutral-200 hover:text-white"
              >
                Reset password
              </button>

              <button
                type="button"
                onClick={() => void handleToggleActive(u)}
                className={`min-h-[38px] px-3 rounded-lg border text-xs font-medium ${
                  u.isActive
                    ? 'border-rose-500/30 text-rose-300 hover:bg-rose-500/10'
                    : 'border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/10'
                }`}
              >
                {u.isActive ? 'Disable' : 'Enable'}
              </button>
            </div>
          </div>
        ))}
      </section>

      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/75"
            onClick={() => setResetTarget(null)}
          />
          <form
            onSubmit={handlePasswordReset}
            className="relative w-full max-w-sm bg-[#171717] border border-white/[0.1] rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">
                Reset password for {resetTarget.name}
              </h3>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                aria-label="Close"
                className="text-neutral-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="password"
              required
              minLength={10}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 10 chars)"
              className="w-full min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3.5 text-sm text-white focus:outline-none focus:border-[#E59B3B]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="min-h-[40px] px-4 rounded-xl border border-white/[0.1] text-xs text-neutral-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-xl bg-[#E59B3B] text-xs font-semibold text-[#0B0B0B]"
              >
                Update Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

interface ActivityLogsViewProps {
  logs: ActivityLogEntry[];
}

export const ActivityLogsView: React.FC<ActivityLogsViewProps> = ({ logs }) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (log) =>
        log.summary.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        log.adminName.toLowerCase().includes(q) ||
        log.entityId.toLowerCase().includes(q)
    );
  }, [logs, query]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-['Playfair_Display'] text-2xl sm:text-3xl font-semibold text-white">
          Activity Logs
        </h1>
        <p className="text-sm text-neutral-400 mt-1 tabular-nums">
          {logs.length} immutable audit records across menu, orders, payments, settings, and team actions.
        </p>
      </div>

      <div className="relative">
        <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search actions, admin name, or entity ID…"
          className="w-full min-h-[44px] rounded-xl bg-[#141414] border border-white/[0.08] pl-10 pr-4 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
        />
      </div>

      <section className="bg-[#141414] border border-white/[0.08] rounded-2xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-16 px-6 text-center text-sm text-neutral-400">
            No matching activity log entries.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {filtered.map((log) => (
              <div key={log.id} className="p-4 sm:px-5 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-[#F5C16C]">{log.action}</span>
                  <span className="text-neutral-500 tabular-nums">
                    {formatDateTime(log.createdAt)}
                  </span>
                </div>
                <p className="text-sm text-neutral-200">{log.summary}</p>
                <p className="text-[11px] text-neutral-500">
                  {log.adminName} ({log.adminRole}) · {log.entityType} ·{' '}
                  <span className="font-mono">{log.entityId}</span>
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
