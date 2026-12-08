'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Check, Clock, Copy, History, Plug, PlugZap, Power, Sparkles, Unplug, User } from 'lucide-react';
import { withAdminAuth } from '@/src/components/auth/withAdminAuth';
import { AdminPage, AdminPageHeader } from '@/src/components/admin/shell';
import { AdminEmptyState } from '@/src/components/admin/shell/AdminEmptyState';
import { AdminErrorState, AdminLoadingState } from '@/src/components/admin/shell/AdminCollectionPrimitives';
import { AdminStatusBadge } from '@/src/components/admin/shell/AdminStatusBadge';
import { Input } from '@/src/components/ui/input';
import { Button } from '@/src/components/ui/button';
import { RomanCard } from '@/src/components/ui/core/roman-card';
import { Switch } from '@/src/components/ui/switch';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/src/components/ui/alert-dialog';
import { aiConnectionsApi } from '@/src/store/api/aiConnectionsApi';
import { getApiErrorMessage } from '@/src/store/api/baseQuery';
import { cn } from '@/src/lib/utils';

const formatDate = (value: string) =>
  new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      toast.error('Unable to copy. Select the address and copy it manually.');
    }
  }
  return (
    <Button type="button" variant="outline" className="shrink-0" onClick={() => void copy()}>
      {copied ? (
        <Check className="mr-2 h-4 w-4 text-roman-green" aria-hidden="true" />
      ) : (
        <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
      )}
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

function AIConnectionsPage() {
  const connections = aiConnectionsApi.useGetAIConnectionsQuery();
  const settings = aiConnectionsApi.useGetAIConnectionSettingsQuery();
  const [toggle, toggleState] = aiConnectionsApi.useSetAIConnectionSettingsMutation();
  const [revoke] = aiConnectionsApi.useRevokeAIConnectionMutation();
  const [revokeAll, allState] = aiConnectionsApi.useRevokeAllAIConnectionsMutation();
  const [pending, setPending] = useState(new Set<string>());

  async function disconnect(id: string) {
    setPending(previous => new Set(previous).add(id));
    try {
      await revoke(id).unwrap();
      toast.success('Connection disconnected.');
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not disconnect the connection.'));
    } finally {
      setPending(previous => {
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
    }
  }

  async function disconnectAll() {
    try {
      const { count } = await revokeAll().unwrap();
      toast.success(`Disconnected ${count} ${count === 1 ? 'connection' : 'connections'}.`);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not finish disconnecting all connections.'));
    }
  }

  async function changeAccess(enabled: boolean) {
    try {
      await toggle(enabled).unwrap();
      toast.success(enabled ? 'AI access enabled.' : 'AI access disabled.');
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not change AI access.'));
    }
  }

  const activeCount = connections.data?.filter(row => row.revokedAt === null).length ?? 0;
  const access = settings.data;
  const accessStatus = !access ? null : access.disabledByEnvironment ? (
    <AdminStatusBadge tone="danger">Disabled by server</AdminStatusBadge>
  ) : access.enabled ? (
    <AdminStatusBadge tone="success">On</AdminStatusBadge>
  ) : (
    <AdminStatusBadge tone="warning">Paused</AdminStatusBadge>
  );

  return (
    <AdminPage>
      <AdminPageHeader
        title="AI connections"
        description="Let administrators manage content from Claude or ChatGPT. You can pause or disconnect access at any time."
        actions={
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                variant="destructive"
                disabled={
                  allState.isLoading ||
                  pending.size > 0 ||
                  (!connections.isError && connections.data?.every(row => row.revokedAt !== null))
                }>
                {allState.isLoading ? 'Disconnecting…' : 'Disconnect all'}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Disconnect all AI connections?</AlertDialogTitle>
                <AlertDialogDescription>
                  Every connected user will need to sign in through their connector again.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={disconnectAll}>Disconnect all</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        }
      />

      <RomanCard className="mb-8 grid divide-y divide-border md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:divide-x md:divide-y-0">
        <section className="p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Power className="h-4 w-4 text-primary" aria-hidden="true" />
              Access
            </div>
            {accessStatus}
          </div>
          <div className="mt-4 flex items-center gap-3">
            <Switch
              id="ai-access"
              checked={access?.enabled ?? false}
              onCheckedChange={changeAccess}
              disabled={
                !access ||
                settings.isFetching ||
                settings.isError ||
                access.disabledByEnvironment ||
                toggleState.isLoading
              }
            />
            <label htmlFor="ai-access" className="font-semibold">
              AI access enabled
            </label>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-roman-stone">
            {access?.disabledByEnvironment
              ? 'AI access is disabled by the MCP_DISABLED environment setting.'
              : 'Turning access off pauses all connections. Turning it back on restores active connections.'}
          </p>
          {settings.isError && (
            <p role="alert" className="mt-2 text-sm text-primary">
              {getApiErrorMessage(settings.error, 'Could not load access settings.')}
            </p>
          )}
        </section>
        <section className="p-5 sm:p-6">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <PlugZap className="h-4 w-4 text-primary" aria-hidden="true" />
            <label htmlFor="mcp-url">Connector URL</label>
          </div>
          {access?.connectorUrl ? (
            <>
              <div className="mt-4 flex gap-2">
                <Input
                  id="mcp-url"
                  readOnly
                  value={access.connectorUrl}
                  className="bg-roman-parchment/50 font-mono text-sm"
                  onFocus={event => event.currentTarget.select()}
                />
                <CopyButton value={access.connectorUrl} />
              </div>
              <p className="mt-2 text-sm leading-relaxed text-roman-stone">
                In Claude or ChatGPT, add a custom connector with this address, then sign in with an administrator
                account.
              </p>
            </>
          ) : (
            access &&
            !access.disabledByEnvironment && (
              <p className="mt-4 text-sm leading-relaxed text-roman-stone">
                Set the server’s MCP_ORIGIN to the public app address to connect a client.
              </p>
            )
          )}
        </section>
      </RomanCard>

      <div className="mb-3 flex items-baseline gap-2">
        <h2 className="font-serif text-xl">Connections</h2>
        {connections.data && connections.data.length > 0 && (
          <span className="text-sm text-roman-stone">{activeCount} active</span>
        )}
      </div>
      {connections.isLoading && <AdminLoadingState label="Loading connections…" />}
      {connections.isError && (
        <AdminErrorState message={getApiErrorMessage(connections.error, 'Could not load connections.')} />
      )}
      {connections.data?.length === 0 && (
        <RomanCard>
          <AdminEmptyState
            icon={Plug}
            title="No connections yet"
            description="Connections appear here once someone adds the connector URL in Claude or ChatGPT and signs in. Disconnected ones stay listed for 30 days."
          />
        </RomanCard>
      )}
      {connections.data && connections.data.length > 0 && (
        <RomanCard>
          <ul className="divide-y divide-border">
            {connections.data.map(row => {
              const revoked = row.revokedAt !== null;
              return (
                <li
                  key={row.grantId}
                  className={cn(
                    'flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:gap-5 sm:p-5',
                    revoked && 'bg-muted/40'
                  )}>
                  <span
                    className={cn(
                      'hidden h-11 w-11 shrink-0 items-center justify-center rounded-xl sm:flex',
                      revoked ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary'
                    )}>
                    <Sparkles className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div className={cn('min-w-0 flex-1', revoked && 'text-muted-foreground')}>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold">{row.clientName}</h3>
                      <span className="rounded-full border border-border bg-roman-parchment px-2 py-0.5 font-mono text-xs text-roman-stone">
                        {row.redirectHost}
                      </span>
                    </div>
                    <p className="mt-0.5 flex items-center gap-1.5 text-sm">
                      <User className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{row.email ?? row.uid}</span>
                    </p>
                    <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-roman-stone">
                      <span>Connected {formatDate(row.createdAt)}</span>
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        Last used {row.lastUsedAt ? formatDate(row.lastUsedAt) : 'never'}
                      </span>
                      <Link
                        className="flex items-center gap-1 font-medium text-primary hover:underline"
                        href={'/admin/ai-connections/' + encodeURIComponent(row.grantId) + '/audit'}>
                        <History className="h-3 w-3" aria-hidden="true" />
                        {row.writes} {row.writes === 1 ? 'write' : 'writes'} · View audit log
                      </Link>
                    </div>
                  </div>
                  <div className="shrink-0">
                    {row.revokedAt ? (
                      <p className="text-sm text-muted-foreground">Disconnected {formatDate(row.revokedAt)}</p>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pending.has(row.grantId) || allState.isLoading}
                        onClick={() => disconnect(row.grantId)}>
                        <Unplug className="mr-2 h-4 w-4" aria-hidden="true" />
                        {pending.has(row.grantId) ? 'Disconnecting…' : 'Disconnect'}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </RomanCard>
      )}
    </AdminPage>
  );
}
export default withAdminAuth(AIConnectionsPage);
