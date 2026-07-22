'use client';

import { FormEvent, useState } from 'react';
import { LockKeyhole, Mail, UserRound } from 'lucide-react';
import { supabase } from '@/src/lib/supabase';

type AuthMode = 'login' | 'signup' | 'forgot';

export default function AuthScreen() {
  const [mode, setMode] = useState<AuthMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError('');
    setMessage('');
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    setLoading(true);

    try {
      if (mode === 'forgot') {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin,
        });
        if (resetError) throw resetError;
        setMessage('Password reset link sent. Check your inbox.');
      } else if (mode === 'signup') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { display_name: displayName.trim() } },
        });
        if (signUpError) throw signUpError;
        if (!data.session) {
          setMessage('Account created. Check your email to confirm your address, then sign in.');
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
        if (signInError) throw signInError;
      }
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Authentication failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="game-shell min-h-screen flex items-center justify-center p-4">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 -left-20 h-96 w-96 rounded-full bg-cyan-400/10 blur-3xl" />
        <div className="absolute bottom-0 right-0 h-[30rem] w-[30rem] rounded-full bg-fuchsia-500/10 blur-3xl" />
      </div>

      <div className="relative w-full max-w-md">
        <div className="mb-8 text-center">
          <h1 className="text-5xl font-black uppercase tracking-tight text-cyan-300">Tuff Luck</h1>
          <p className="mt-2 text-sm uppercase tracking-[0.22em] text-slate-300">Your table. Your record.</p>
        </div>

        <form onSubmit={handleSubmit} className="neon-panel space-y-5 rounded-3xl border border-cyan-400/25 p-7 md:p-9">
          <div>
            <h2 className="text-2xl font-black text-white">
              {mode === 'login' ? 'Welcome back' : mode === 'signup' ? 'Create account' : 'Reset password'}
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              {mode === 'forgot' ? 'We will email you a secure reset link.' : 'Sign in to play and keep your game history.'}
            </p>
          </div>

          {mode === 'signup' && (
            <label className="block">
              <span className="mb-2 block text-xs font-bold uppercase tracking-[0.16em] text-cyan-200">Display name</span>
              <span className="relative block">
                <UserRound className="absolute left-3 top-3.5 h-5 w-5 text-slate-500" />
                <input required minLength={2} maxLength={30} value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Your table name" className="w-full rounded-xl border border-cyan-400/30 bg-slate-950/70 py-3 pl-11 pr-4 text-white outline-none transition-colors placeholder:text-slate-600 focus:border-cyan-300" />
              </span>
            </label>
          )}

          <label className="block">
            <span className="mb-2 block text-xs font-bold uppercase tracking-[0.16em] text-cyan-200">Email</span>
            <span className="relative block">
              <Mail className="absolute left-3 top-3.5 h-5 w-5 text-slate-500" />
              <input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" className="w-full rounded-xl border border-cyan-400/30 bg-slate-950/70 py-3 pl-11 pr-4 text-white outline-none transition-colors placeholder:text-slate-600 focus:border-cyan-300" />
            </span>
          </label>

          {mode !== 'forgot' && (
            <label className="block">
              <span className="mb-2 block text-xs font-bold uppercase tracking-[0.16em] text-cyan-200">Password</span>
              <span className="relative block">
                <LockKeyhole className="absolute left-3 top-3.5 h-5 w-5 text-slate-500" />
                <input required type="password" minLength={6} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 6 characters" className="w-full rounded-xl border border-cyan-400/30 bg-slate-950/70 py-3 pl-11 pr-4 text-white outline-none transition-colors placeholder:text-slate-600 focus:border-cyan-300" />
              </span>
            </label>
          )}

          {error && <p role="alert" className="rounded-xl border border-red-500/50 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
          {message && <p role="status" className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-200">{message}</p>}

          <button disabled={loading} className="w-full rounded-xl bg-gradient-to-r from-cyan-400 to-cyan-500 py-3.5 font-black uppercase tracking-[0.12em] text-slate-950 shadow-[0_0_24px_rgba(56,189,248,0.35)] transition-transform hover:scale-[1.01] disabled:cursor-not-allowed disabled:opacity-60">
            {loading ? 'Please wait...' : mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'}
          </button>

          <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm">
            {mode !== 'login' && <button type="button" onClick={() => switchMode('login')} className="text-cyan-300 hover:text-cyan-200">Sign in</button>}
            {mode !== 'signup' && <button type="button" onClick={() => switchMode('signup')} className="text-cyan-300 hover:text-cyan-200">Create account</button>}
            {mode === 'login' && <button type="button" onClick={() => switchMode('forgot')} className="text-slate-400 hover:text-slate-300">Forgot password?</button>}
          </div>
        </form>
      </div>
    </main>
  );
}

export function PasswordRecoveryScreen({ onComplete }: { onComplete: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const updatePassword = async (event: FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (updateError) setError(updateError.message);
    else onComplete();
  };

  return (
    <main className="game-shell min-h-screen flex items-center justify-center p-4">
      <form onSubmit={updatePassword} className="neon-panel w-full max-w-md space-y-5 rounded-3xl border border-cyan-400/25 p-8">
        <h1 className="text-2xl font-black text-white">Choose a new password</h1>
        <input required type="password" minLength={6} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="New password" className="w-full rounded-xl border border-cyan-400/30 bg-slate-950/70 px-4 py-3 text-white outline-none focus:border-cyan-300" />
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <button disabled={loading} className="w-full rounded-xl bg-cyan-400 py-3 font-black uppercase tracking-wider text-slate-950 disabled:opacity-60">{loading ? 'Updating...' : 'Update password'}</button>
      </form>
    </main>
  );
}
