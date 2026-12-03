'use client';
import { useState, type FormEvent } from 'react';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth } from '@/src/services/firebase';
import { useAuth } from '@/src/hooks/useAuth';
import { getAuthErrorMessage } from '@/src/lib/auth-errors';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { PageLoading } from '@/src/components/ui/page-loading';
import type { Authorization } from '@/src/lib/oauth/protocol.server';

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
      } else {
        setError(result.error_description ?? 'Approval failed.');
      }
    } catch {
      setError('Unable to approve this connection. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  if (loading) return <PageLoading />;
  return (
    <main className="mx-auto max-w-md space-y-5 p-8">
      <h1 className="text-2xl font-semibold">Connect to the Latin App</h1>
      <p>
        <strong>{clientName}</strong> ({redirectHost}) requests permission to view and edit Latin App content.
      </p>
      {!user ? (
        <form onSubmit={signIn} className="space-y-4">
          <label>
            Email
            <Input name="email" type="email" autoComplete="username" required />
          </label>
          <label>
            Password
            <Input name="password" type="password" autoComplete="current-password" required />
          </label>
          <Button disabled={busy} type="submit">
            Sign in
          </Button>
        </form>
      ) : isAdmin ? (
        <>
          <p>
            Allow access as <strong>{user.email}</strong>?
          </p>
          <Button onClick={allow} disabled={busy}>
            Allow access
          </Button>
        </>
      ) : (
        <p>Administrator access is required.</p>
      )}
      <a className="block underline" href={denyUrl}>
        Deny access
      </a>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
