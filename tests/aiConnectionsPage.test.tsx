import { act, fireEvent, render, screen, within } from '@testing-library/react';
import AIConnectionsPage from '@/src/app/admin/(shell)/ai-connections/page';

const mockRevoke = jest.fn();
const mockRevokeAll = jest.fn();
const mockSettings = { enabled: false, disabledByEnvironment: true };
jest.mock('@/src/components/auth/withAdminAuth', () => ({ withAdminAuth: (page: unknown) => page }));
jest.mock('@/src/services/firebase', () => ({ auth: {} }));
jest.mock('@/src/components/admin/shell', () => ({
  ...jest.requireActual('@/src/components/admin/shell/AdminPage'),
  ...jest.requireActual('@/src/components/admin/shell/AdminPageHeader'),
}));
jest.mock('@/src/store/api/aiConnectionsApi', () => ({
  aiConnectionsApi: {
    useGetAIConnectionSettingsQuery: () => ({ data: mockSettings }),
    useGetAIConnectionsQuery: () => ({
      data: ['a', 'b', 'c'].map((grantId, i) => ({
        grantId,
        uid: 'u',
        email: 'teacher@example.org',
        clientName: 'Client ' + grantId,
        redirectHost: 'claude.ai',
        createdAt: '2026-01-01',
        lastUsedAt: null,
        revokedAt: i === 2 ? '2026-01-03' : null,
        writes: i,
      })),
    }),
    useSetAIConnectionSettingsMutation: () => [jest.fn(), {}],
    useRevokeAIConnectionMutation: () => [(id: string) => ({ unwrap: () => mockRevoke(id) })],
    useRevokeAllAIConnectionsMutation: () => [() => ({ unwrap: mockRevokeAll }), {}],
  },
}));

test('keeps concurrent disconnects scoped to their rows and links each grant to its audit history', async () => {
  let finishA!: () => void;
  let finishB!: () => void;
  mockRevoke
    .mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          finishA = resolve;
        })
    )
    .mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          finishB = resolve;
        })
    );
  render(<AIConnectionsPage />);
  expect(screen.getByRole('switch', { name: 'AI access enabled' })).toBeDisabled();
  const [a, b, c] = screen.getAllByRole('listitem').map(row => within(row));
  expect(c.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
  expect(c.getByRole('link')).toHaveAttribute('href', '/admin/ai-connections/c/audit');
  fireEvent.click(a.getByRole('button'));
  fireEvent.click(b.getByRole('button'));
  expect(mockRevoke.mock.calls).toEqual([['a'], ['b']]);
  await act(async () => finishA());
  expect(a.getByRole('button')).toBeEnabled();
  expect(b.getByRole('button')).toBeDisabled();
  await act(async () => finishB());
  expect(b.getByRole('button')).toBeEnabled();
});

test('disconnect all requires confirmation and leaves the mutation untouched on cancel', async () => {
  mockRevokeAll.mockResolvedValue({ count: 2 });
  render(<AIConnectionsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect all' }));
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
  expect(mockRevokeAll).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect all' }));
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disconnect all' }));
  expect(mockRevokeAll).toHaveBeenCalledTimes(1);
});
