'use client';

import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { withAdminAuth } from '@/src/components/auth/withAdminAuth';
import { AdminPage, AdminPageHeader } from '@/src/components/admin/shell';
import { Input } from '@/src/components/ui/input';
import { Button } from '@/src/components/ui/button';
import { RomanCard, RomanCardContent } from '@/src/components/ui/core/roman-card';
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

  return (
    <AdminPage>
      <AdminPageHeader title="AI connections" />
      <RomanCard className="mb-6">
        <RomanCardContent>
          {settings.data?.connectorUrl ? (
            <div className="mb-5">
              <label htmlFor="mcp-url" className="font-semibold">
                Connector URL
              </label>
              <Input
                id="mcp-url"
                readOnly
                value={settings.data.connectorUrl}
                onFocus={event => event.currentTarget.select()}
              />
            </div>
          ) : (
            settings.data &&
            !settings.data.disabledByEnvironment && (
              <p className="mb-5">Set the server’s MCP_ORIGIN to the public app address to connect a client.</p>
            )
          )}
          <div className="flex items-center gap-3">
            <Switch
              id="ai-access"
              checked={settings.data?.enabled ?? false}
              onCheckedChange={changeAccess}
              disabled={
                !settings.data ||
                settings.isFetching ||
                settings.isError ||
                settings.data.disabledByEnvironment ||
                toggleState.isLoading
              }
            />
            <label htmlFor="ai-access" className="font-semibold">
              AI access enabled
            </label>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {settings.data?.disabledByEnvironment
              ? 'AI access is disabled by the MCP_DISABLED environment setting.'
              : 'Turning access off pauses all connections. Turning it back on restores active connections.'}
          </p>
          {settings.isError && (
            <p role="alert">{getApiErrorMessage(settings.error, 'Could not load access settings.')}</p>
          )}
        </RomanCardContent>
      </RomanCard>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-serif text-xl">Connections</h2>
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
      </div>
      {connections.isLoading && <p role="status">Loading connections…</p>}
      {connections.isError && (
        <p role="alert">{getApiErrorMessage(connections.error, 'Could not load connections.')}</p>
      )}
      {connections.data?.length === 0 && <p>No active connections or disconnections in the past 30 days.</p>}
      <ul className="space-y-3">
        {connections.data?.map(row => (
          <li key={row.grantId}>
            <RomanCard className={row.revokedAt ? 'bg-muted text-muted-foreground' : undefined}>
              <RomanCardContent>
                <div className="flex flex-wrap justify-between gap-3">
                  <div>
                    <h3 className="font-semibold">
                      {row.clientName} <span className="font-normal">({row.redirectHost})</span>
                    </h3>
                    <p>{row.email ?? row.uid}</p>
                  </div>
                  {row.revokedAt ? (
                    <p>Disconnected {new Date(row.revokedAt).toLocaleString()}</p>
                  ) : (
                    <Button
                      variant="outline"
                      disabled={pending.has(row.grantId) || allState.isLoading}
                      onClick={() => disconnect(row.grantId)}>
                      {pending.has(row.grantId) ? 'Disconnecting…' : 'Disconnect'}
                    </Button>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
                  <span>Connected {new Date(row.createdAt).toLocaleString()}</span>
                  <span>Last used {row.lastUsedAt ? new Date(row.lastUsedAt).toLocaleString() : '—'}</span>
                  <Link
                    className="underline"
                    href={'/admin/ai-connections/' + encodeURIComponent(row.grantId) + '/audit'}>
                    {row.writes} {row.writes === 1 ? 'write' : 'writes'} · View audit log
                  </Link>
                </div>
              </RomanCardContent>
            </RomanCard>
          </li>
        ))}
      </ul>
    </AdminPage>
  );
}
export default withAdminAuth(AIConnectionsPage);
