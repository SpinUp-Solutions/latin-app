'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { withAdminAuth } from '@/src/components/auth/withAdminAuth';
import { AdminPage, AdminPageHeader } from '@/src/components/admin/shell';
import { Button } from '@/src/components/ui/button';
import { aiConnectionsApi } from '@/src/store/api/aiConnectionsApi';
import { getApiErrorMessage } from '@/src/store/api/baseQuery';

const outcomeLabel = { pending: 'Pending', ok: 'Succeeded', error: 'Failed' };

function AuditEntries({ grantId }: { grantId: string }) {
  const [pages, setPages] = useState<(string | null)[]>([null]);
  const result = aiConnectionsApi.useGetAIConnectionAuditQuery({ grantId, cursor: pages[pages.length - 1] });
  const page = result.currentData;
  return (
    <>
      {result.isError && <p role="alert">{getApiErrorMessage(result.error, 'Could not load audit entries.')}</p>}
      {!page && result.isFetching && <p role="status">Loading audit entries…</p>}
      {page?.entries.length === 0 && <p>No audit entries for this connection.</p>}
      <ul className="divide-y">
        {page?.entries.map(row => (
          <li key={row.id} className="py-3">
            <p className="font-semibold">
              {row.tool} · {outcomeLabel[row.outcome]}
            </p>
            <p className="text-sm">
              {new Date(row.at).toLocaleString()} · User {row.actorUid}
            </p>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex gap-2">
        {pages.length > 1 && (
          <Button variant="outline" onClick={() => setPages(previous => previous.slice(0, -1))}>
            Newer entries
          </Button>
        )}
        {page?.nextCursor && (
          <Button variant="outline" onClick={() => setPages(previous => [...previous, page.nextCursor])}>
            Older entries
          </Button>
        )}
      </div>
    </>
  );
}

function ConnectionAuditPage({ params }: { params: Promise<{ grantId: string }> }) {
  const { grantId } = use(params);
  return (
    <AdminPage>
      <AdminPageHeader
        title="Connection audit log"
        description={grantId}
        actions={
          <Link className="underline" href="/admin/ai-connections">
            Back to AI connections
          </Link>
        }
      />
      <AuditEntries key={grantId} grantId={grantId} />
    </AdminPage>
  );
}
export default withAdminAuth(ConnectionAuditPage);
