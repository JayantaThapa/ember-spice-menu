import React, { useEffect, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import type { AdminLoginResponse, AuthBootstrapStatus } from '../../types/admin';
import { adminApi, AdminApiError } from './adminApi';

interface AdminAuthScreenProps {
  onAuthenticated: (session: AdminLoginResponse) => void;
}

export const AdminAuthScreen: React.FC<AdminAuthScreenProps> = ({
  onAuthenticated,
}) => {
  const [status, setStatus] = useState<AuthBootstrapStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    adminApi
      .getBootstrapStatus()
      .then((res) => {
        if (active) setStatus(res);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : 'Could not reach admin authentication service.'
          );
        }
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const isSetup = Boolean(status?.needsSetup);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !password) {
      setError('Please enter your email address and password.');
      return;
    }

    if (isSetup) {
      if (name.trim().length < 2) {
        setError('Please enter the owner display name.');
        return;
      }
      if (password.length < 10) {
        setError('Use a strong password of at least 10 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      if (status?.requiresBootstrapSecret && !bootstrapSecret.trim()) {
        setError('Bootstrap secret is required to claim the owner account.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const session = isSetup
        ? await adminApi.setupInitialOwner({
            name: name.trim(),
            email: trimmedEmail,
            password,
            bootstrapSecret: status?.requiresBootstrapSecret
              ? bootstrapSecret.trim()
              : undefined,
          })
        : await adminApi.login(trimmedEmail, password);

      onAuthenticated(session);
    } catch (err) {
      if (err instanceof AdminApiError) {
        setError(err.message);
        if (err.status === 409 && isSetup) {
          setStatus({ needsSetup: false, requiresBootstrapSecret: false });
        }
      } else {
        setError('Authentication failed. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0B0B] text-neutral-100 flex flex-col justify-center px-4 py-10">
      <div className="w-full max-w-md mx-auto">
        <a
          href="/"
          className="inline-flex items-center gap-2 text-sm text-neutral-400 hover:text-[#F5C16C] transition-colors mb-8 min-h-[44px]"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Ember &amp; Spice menu
        </a>

        <div className="bg-[#141414] border border-white/[0.08] rounded-2xl p-6 sm:p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 rounded-xl bg-[#E59B3B]/15 text-[#E59B3B] flex items-center justify-center shrink-0">
              {isSetup ? (
                <ShieldCheck className="w-5 h-5" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </div>
            <div>
              <p className="font-['Playfair_Display'] text-xl font-semibold text-white leading-tight">
                Ember &amp; Spice
              </p>
              <p className="text-xs text-neutral-400 tracking-wide">
                Restaurant Management Console
              </p>
            </div>
          </div>

          {loadingStatus ? (
            <div className="py-12 text-center text-sm text-neutral-400">
              Checking workspace access…
            </div>
          ) : (
            <>
              <h1 className="text-xl font-semibold text-white mb-1.5">
                {isSetup ? 'Create Owner Account' : 'Admin Sign In'}
              </h1>
              <p className="text-sm text-neutral-400 mb-6 leading-relaxed">
                {isSetup
                  ? 'No admin account exists yet. Complete this one-time setup to claim the Owner role. Once created, this screen locks permanently.'
                  : 'Sign in with your authorized Owner or Staff credentials. Sessions are kept strictly in memory for security.'}
              </p>

              {error && (
                <div
                  role="alert"
                  className="mb-5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {isSetup && (
                  <div>
                    <label
                      htmlFor="admin-name"
                      className="block text-xs font-medium text-neutral-300 mb-1.5"
                    >
                      Owner full name
                    </label>
                    <input
                      id="admin-name"
                      type="text"
                      autoComplete="name"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Rajesh Sharma"
                      className="w-full min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3.5 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="admin-email"
                    className="block text-xs font-medium text-neutral-300 mb-1.5"
                  >
                    Email address
                  </label>
                  <input
                    id="admin-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@emberandspice.in"
                    className="w-full min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3.5 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="admin-password"
                    className="block text-xs font-medium text-neutral-300 mb-1.5"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="admin-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={
                        isSetup ? 'new-password' : 'current-password'
                      }
                      required
                      minLength={isSetup ? 10 : undefined}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        isSetup ? 'Minimum 10 characters' : 'Enter password'
                      }
                      className="w-full min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] pl-3.5 pr-11 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={
                        showPassword ? 'Hide password' : 'Show password'
                      }
                      className="absolute right-0 top-0 h-[44px] w-[44px] flex items-center justify-center text-neutral-400 hover:text-white"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {isSetup && (
                  <div>
                    <label
                      htmlFor="admin-confirm-password"
                      className="block text-xs font-medium text-neutral-300 mb-1.5"
                    >
                      Confirm password
                    </label>
                    <input
                      id="admin-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3.5 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
                    />
                  </div>
                )}

                {isSetup && status?.requiresBootstrapSecret && (
                  <div>
                    <label
                      htmlFor="admin-bootstrap-secret"
                      className="block text-xs font-medium text-neutral-300 mb-1.5"
                    >
                      Setup secret (ADMIN_BOOTSTRAP_SECRET)
                    </label>
                    <input
                      id="admin-bootstrap-secret"
                      type="password"
                      required
                      value={bootstrapSecret}
                      onChange={(e) => setBootstrapSecret(e.target.value)}
                      placeholder="Enter server bootstrap secret"
                      className="w-full min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3.5 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[46px] rounded-xl bg-[#E59B3B] hover:bg-[#F5C16C] disabled:opacity-60 disabled:cursor-not-allowed text-[#0B0B0B] text-sm font-semibold transition-colors mt-2"
                >
                  {submitting
                    ? isSetup
                      ? 'Creating Owner Account…'
                      : 'Signing in…'
                    : isSetup
                      ? 'Claim Owner Account'
                      : 'Sign In to Dashboard'}
                </button>
              </form>
            </>
          )}
        </div>

        <p className="text-center text-xs text-neutral-500 mt-6">
          Protected with scrypt password hashing and server-verified sessions.
        </p>
      </div>
    </div>
  );
};
