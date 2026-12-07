import type { AIConnection, AIConnectionAuditPage, AIConnectionSettings } from '@/shared/types/ai-connections';
import { appApi } from '@/src/store/api/appApi';

const base = '/admin/ai-connections';
const list = { type: 'AIConnections' as const, id: 'list' };
const settings = { type: 'AIConnections' as const, id: 'settings' };
const audit = { type: 'AIConnections' as const, id: 'audit' };

export const aiConnectionsApi = appApi.injectEndpoints({
  endpoints: builder => ({
    getAIConnections: builder.query<AIConnection[], void>({
      query: () => base,
      providesTags: [list],
    }),
    getAIConnectionSettings: builder.query<AIConnectionSettings, void>({
      query: () => base + '/settings',
      providesTags: [settings],
    }),
    setAIConnectionSettings: builder.mutation<AIConnectionSettings, boolean>({
      query: enabled => ({ url: base + '/settings', method: 'PUT', body: { enabled } }),
      invalidatesTags: [settings],
    }),
    revokeAIConnection: builder.mutation<{ revoked: boolean }, string>({
      query: grantId => ({ url: base + '/' + encodeURIComponent(grantId) + '/revoke', method: 'POST' }),
      invalidatesTags: [list, audit],
    }),
    revokeAllAIConnections: builder.mutation<{ count: number }, void>({
      query: () => ({ url: base + '/revoke-all', method: 'POST' }),
      invalidatesTags: [list, audit],
    }),
    getAIConnectionAudit: builder.query<AIConnectionAuditPage, { grantId: string; cursor: string | null }>({
      query: ({ grantId, cursor }) => ({
        url: base + '/' + encodeURIComponent(grantId) + '/audit',
        params: cursor ? { cursor } : undefined,
      }),
      providesTags: [audit],
    }),
  }),
});
