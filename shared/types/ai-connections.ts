export interface AIConnection {
  grantId: string;
  uid: string;
  email: string | null;
  clientName: string;
  redirectHost: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  writes: number;
}

export interface AIConnectionSettings {
  connectorUrl: string | null;
  enabled: boolean;
  disabledByEnvironment: boolean;
}

export interface AIConnectionAuditPage {
  entries: { id: string; tool: string; at: string; actorUid: string; outcome: 'pending' | 'ok' | 'error' }[];
  nextCursor: string | null;
}
