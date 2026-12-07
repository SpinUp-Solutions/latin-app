'use client';
import { useState, type FormEvent, type ReactNode } from 'react';
import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { Ban, Check, Globe, Loader2, Pencil, ShieldAlert, Sparkles } from 'lucide-react';
import { auth } from '@/src/services/firebase';
import { useAuth } from '@/src/hooks/useAuth';
import { getAuthErrorMessage } from '@/src/lib/auth-errors';
import { AuthScreen } from '@/src/app/(auth)/auth-screen';
import { Alert, AlertDescription } from '@/src/components/ui/alert';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { PageLoading } from '@/src/components/ui/page-loading';
import type { Authorization } from '@/src/lib/oauth/protocol.server';

function Permission({ icon, children, muted }: { icon: ReactNode; children: ReactNode; muted?: boolean }) {
  return (
    <li className={muted ? 'flex gap-3 text-muted-foreground' : 'flex gap-3'}>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span>{children}</span>
    </li>
  );
}

export function Consent({
  params,
  clientName,
  redirectHost,
  denyUrl,
}: {
  params: Authorization;
  clientName: string;
  redirectHost: string;
  denyUrl: string;
}) {
  const { loading, user, isAdmin } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await signInWithEmailAndPassword(auth, String(form.get('email')), String(form.get('password')));
    } catch (failure) {
      setError(getAuthErrorMessage(failure, 'sign-in'));
    } finally {
      setBusy(false);
    }
  }
  async function switchAccount() {
    setError('');
    await signOut(auth).catch(() => setError('Could not sign out. Please try again.'));
  }
  async function allow() {
    setBusy(true);
    setError('');
    try {
      const current = auth.currentUser;
      if (!user || !current || current.uid !== user.uid) throw new Error();
      const response = await fetch('/api/oauth/authorize/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await current.getIdToken()) },
        body: JSON.stringify(params),
        cache: 'no-store',
      });
      const result = await response.json();
      if (response.ok && typeof result.redirectUrl === 'string') {
        window.location.assign(result.redirectUrl);
        return;
      }
      setError(result.error_description ?? 'Approval failed.');
    } catch {
      setError('Unable to approve this connection. Please try again.');
    }
    setBusy(false);
  }
  if (loading) return <PageLoading />;

  const requester = (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-roman-parchment/60 px-4 py-3 text-left">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Sparkles className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="truncate font-semibold">{clientName}</p>
        <p className="flex items-center gap-1 text-sm text-muted-foreground">
          <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{redirectHost}</span>
        </p>
      </div>
    </div>
  );

  return (
    <AuthScreen
      title={user ? 'Connect your AI assistant' : 'Sign in to connect'}
      description={
        user
          ? 'An AI assistant is asking to work with Latin App content on your behalf.'
          : 'Sign in with your Latin App account to connect this AI assistant.'
      }
      showLogo
      footer={
        user && isAdmin ? (
          'You can disconnect at any time from Admin → AI connections.'
        ) : (
          <>
            Not expecting this?{' '}
            <a href={denyUrl} className="font-medium text-primary hover:underline">
              Deny access
            </a>
          </>
        )
      }>
      <div className="space-y-5">
        {requester}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {!user ? (
          <form onSubmit={signIn} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="mcp-email">Email</Label>
              <Input
                id="mcp-email"
                name="email"
                type="email"
                autoComplete="username"
                placeholder="name@example.com"
                className="bg-background"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="mcp-password">Password</Label>
              <Input
                id="mcp-password"
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="••••••••"
                className="bg-background"
                required
              />
            </div>
            <Button className="w-full" disabled={busy} type="submit">
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Sign in
            </Button>
          </form>
        ) : isAdmin ? (
          <>
            <div>
              <p className="mb-2 text-sm font-semibold">It will be able to:</p>
              <ul className="space-y-2 text-sm">
                <Permission icon={<Check className="h-4 w-4 text-roman-green" aria-hidden="true" />}>
                  Look up words, pools, lessons, tests and student feedback
                </Permission>
                <Permission icon={<Pencil className="h-4 w-4 text-roman-green" aria-hidden="true" />}>
                  Create and edit content. Every change is recorded in the audit log
                </Permission>
                <Permission muted icon={<Ban className="h-4 w-4" aria-hidden="true" />}>
                  It can’t delete records, publish lessons, or see student accounts and results
                </Permission>
              </ul>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-border pt-4 text-sm">
              <p className="min-w-0 text-muted-foreground">
                Signed in as <strong className="break-all text-foreground">{user.email}</strong>
              </p>
              <button
                type="button"
                onClick={switchAccount}
                disabled={busy}
                className="shrink-0 text-muted-foreground transition-colors hover:text-primary disabled:opacity-50">
                Switch account
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button variant="outline" asChild>
                <a href={denyUrl}>Deny</a>
              </Button>
              <Button onClick={allow} disabled={busy}>
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                Allow access
              </Button>
            </div>
          </>
        ) : (
          <>
            <Alert>
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>
                <p className="font-semibold">Administrator access is required.</p>
                <p className="text-muted-foreground">
                  {user.email} isn’t an administrator. Sign in with an administrator account to continue.
                </p>
              </AlertDescription>
            </Alert>
            <Button variant="outline" className="w-full" onClick={switchAccount}>
              Use a different account
            </Button>
          </>
        )}
      </div>
    </AuthScreen>
  );
}
