'use client';

import { use, useState } from 'react';
import { ChevronLeft, ChevronRight, History } from 'lucide-react';
import { withAdminAuth } from '@/src/components/auth/withAdminAuth';
import { AdminPage, AdminPageHeader } from '@/src/components/admin/shell';
import { AdminEmptyState } from '@/src/components/admin/shell/AdminEmptyState';
import { AdminErrorState, AdminLoadingState } from '@/src/components/admin/shell/AdminCollectionPrimitives';
import { AdminStatusBadge, type AdminStatusTone } from '@/src/components/admin/shell/AdminStatusBadge';
import { Button } from '@/src/components/ui/button';
import { RomanCard } from '@/src/components/ui/core/roman-card';
import { aiConnectionsApi } from '@/src/store/api/aiConnectionsApi';
import { getApiErrorMessage } from '@/src/store/api/baseQuery';
import type { AIConnection, AIConnectionAuditPage } from '@/shared/types/ai-connections';

const outcomes: Record<AIConnectionAuditPage['entries'][number]['outcome'], { label: string; tone: AdminStatusTone }> =
  {
    pending: { label: 'Pending', tone: 'warning' },
    ok: { label: 'Succeeded', tone: 'success' },
    error: { label: 'Failed', tone: 'danger' },
  };

/** `create_word` → "Create word", `admin.killSwitch` → "Admin kill switch". */
function describeTool(tool: string) {
  const words = tool
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[._\s]+/)
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function AuditEntries({ grantId, connection }: { grantId: string; connection?: AIConnection }) {
  const [pages, setPages] = useState<(string | null)[]>([null]);
  const result = aiConnectionsApi.useGetAIConnectionAuditQuery({ grantId, cursor: pages[pages.length - 1] });
  const page = result.currentData;

  if (result.isError) {
    return <AdminErrorState message={getApiErrorMessage(result.error, 'Could not load audit entries.')} />;
  }
  if (!page) return <AdminLoadingState label="Loading audit entries…" />;

  return (
    <>
      <RomanCard>
        {page.entries.length === 0 ? (
          <AdminEmptyState
            icon={History}
            title="No changes yet"
            description="Every create or edit made through this connection will be listed here."
          />
        ) : (
          <ul className="divide-y divide-border">
            {page.entries.map(row => {
              const outcome = outcomes[row.outcome];
              const actor = connection?.uid === row.actorUid && connection.email ? connection.email : row.actorUid;
              return (
                <li key={row.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">{describeTool(row.tool)}</p>
                      <code className="rounded bg-roman-parchment px-1.5 py-0.5 text-xs text-roman-stone">
                        {row.tool}
                      </code>
                    </div>
                    <p className="mt-0.5 truncate text-sm text-roman-stone">{actor}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3 sm:flex-row-reverse">
                    <AdminStatusBadge tone={outcome.tone}>{outcome.label}</AdminStatusBadge>
                    <time dateTime={row.at} className="text-sm tabular-nums text-roman-stone">
                      {new Date(row.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })}
                    </time>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </RomanCard>
      {(pages.length > 1 || page.nextCursor) && (
        <div className="mt-4 flex items-center justify-between gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={pages.length === 1 || result.isFetching}
            onClick={() => setPages(previous => previous.slice(0, -1))}>
            <ChevronLeft className="mr-1 h-4 w-4" aria-hidden="true" />
            Newer entries
          </Button>
          <span className="text-sm text-roman-stone">Page {pages.length}</span>
          <Button
            variant="outline"
            size="sm"
            disabled={!page.nextCursor || result.isFetching}
            onClick={() => page.nextCursor && setPages(previous => [...previous, page.nextCursor])}>
            Older entries
            <ChevronRight className="ml-1 h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      )}
    </>
  );
}

function ConnectionAuditPage({ params }: { params: Promise<{ grantId: string }> }) {
  const { grantId } = use(params);
  const connection = aiConnectionsApi.useGetAIConnectionsQuery().data?.find(row => row.grantId === grantId);
  return (
    <AdminPage>
      <AdminPageHeader
        title="Audit log"
        description={
          connection ? (
            <>
              Changes made by <strong className="text-foreground">{connection.clientName}</strong> as{' '}
              {connection.email ?? connection.uid}
              {connection.revokedAt && ' (disconnected)'}
            </>
          ) : (
            'Changes made through this AI connection.'
          )
        }
      />
      <AuditEntries key={grantId} grantId={grantId} connection={connection} />
    </AdminPage>
  );
}
export default withAdminAuth(ConnectionAuditPage);
