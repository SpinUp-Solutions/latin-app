import React from 'react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockBaseQuery = jest.fn();

jest.mock('@/src/store/api/baseQuery', () => ({
  createAuthenticatedBaseQuery:
    () =>
    (...args: unknown[]) =>
      mockBaseQuery(...args),
  getApiErrorMessage: (_error: unknown, fallback: string) => fallback,
}));
jest.mock('@/src/components/auth/withAdminAuth', () => ({ withAdminAuth: (Component: unknown) => Component }));
jest.mock('@/src/components/ui/admin/vocabulary/AIAutocompleteButton', () => ({ AIAutocompleteButton: () => null }));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() } }));

import { appApi } from '@/src/store/api/appApi';
import PendingVocabularyPage from '@/src/app/admin/(shell)/vocabulary/pending/page';
import { VOCABULARY_WORD_REQUEST_PAGE_SIZE } from '@/shared/types/vocabulary/requests';

const createStore = () =>
  configureStore({
    reducer: { [appApi.reducerPath]: appApi.reducer },
    middleware: getDefaultMiddleware => getDefaultMiddleware({ serializableCheck: false }).concat(appApi.middleware),
  });

const draftWord = (name: string) => ({
  word: name,
  part_of_speech: 'adverb',
  translation: `meaning of ${name}`,
  definitions: ['an adverb'],
  etymology: null,
  pronunciation: null,
  type: 'core',
  alternate_form: null,
  dictionary_entry: name,
  sort_key: name,
  random_index: 0.5,
});

const pendingRequest = (n: number) => ({
  id: `r${n}`,
  status: 'pending',
  sourceText: `source ${n}`,
  selectedCandidate: { word: `verbum${n}`, part_of_speech: 'adverb', confidence: 'high' },
  candidates: [{ word: `verbum${n}`, part_of_speech: 'adverb', confidence: 'high' }],
  draftWord: draftWord(`verbum${n}`),
  createdBy: 'admin',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
});

type Request = string | { url: string; method?: string; body?: unknown };
const BASE = '/admin/vocabulary-word-requests';

/**
 * Serves the request routes from memory, in list order, a page at a time. A page in `held` is answered
 * only once its promise resolves, as a slow server would.
 */
function serveRequests(count: number, held: Record<number, Promise<void>> = {}) {
  const requests = Array.from({ length: count }, (_, index) => pendingRequest(index + 1));
  mockBaseQuery.mockImplementation(async (request: Request) => {
    const url = typeof request === 'string' ? request : request.url;
    const method = typeof request === 'string' ? 'GET' : (request.method ?? 'GET');
    const listing = url.match(/^\/admin\/vocabulary-word-requests\?status=(\w+)&page=(\d+)$/);
    if (method === 'GET' && listing) {
      await held[Number(listing[2])];
      const matching = listing[1] === 'pending' ? requests : [];
      const pageSize = VOCABULARY_WORD_REQUEST_PAGE_SIZE;
      const page = Math.min(Number(listing[2]), Math.max(0, Math.ceil(matching.length / pageSize) - 1));
      return {
        data: {
          success: true,
          data: {
            requests: matching.slice(page * pageSize, (page + 1) * pageSize),
            total: matching.length,
            page,
            pageSize,
          },
        },
      };
    }
    const approvedIndex = requests.findIndex(item => url === `${BASE}/${item.id}/approve`);
    if (method === 'POST' && approvedIndex !== -1) {
      const [request] = requests.splice(approvedIndex, 1);
      return { data: { success: true, data: { request: { ...request, status: 'approved' }, wordId: request.id } } };
    }
    const saved = method === 'PATCH' && requests.find(item => url === `${BASE}/${item.id}`);
    if (saved) return { data: { success: true, data: { request: saved } } };
    return { error: { status: 404, data: null } };
  });
}

const renderPage = () =>
  render(
    <Provider store={createStore()}>
      <PendingVocabularyPage />
    </Provider>
  );

const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}\\b`) });
const pager = () => screen.getByRole('navigation', { name: 'Request pages' });
/** Waits for the page controls to show a range, as they do once that page has loaded. */
const findRange = async (range: string) =>
  within(await screen.findByRole('navigation', { name: 'Request pages' })).findByText(range);

beforeEach(() => {
  mockBaseQuery.mockReset();
});

it('pages through every pending request instead of stopping at the first page', async () => {
  serveRequests(120);
  renderPage();

  expect(await findRange('1–50 of 120')).toBeInTheDocument();
  expect(screen.getByText('120 Pending')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /New words/, pressed: true })).toHaveTextContent('120');
  expect(row('verbum1')).toHaveAttribute('aria-current', 'true');
  expect(within(pager()).getByRole('button', { name: 'Previous' })).toBeDisabled();

  await userEvent.click(within(pager()).getByRole('button', { name: 'Next' }));
  expect(await findRange('51–100 of 120')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^verbum1\b/ })).not.toBeInTheDocument();
  expect(row('verbum51')).toHaveAttribute('aria-current', 'true');

  await userEvent.click(within(pager()).getByRole('button', { name: 'Next' }));
  expect(await findRange('101–120 of 120')).toBeInTheDocument();
  expect(row('verbum120')).toBeInTheDocument();
  expect(within(pager()).getByRole('button', { name: 'Next' })).toBeDisabled();

  await userEvent.click(within(pager()).getByRole('button', { name: 'Previous' }));
  expect(await findRange('51–100 of 120')).toBeInTheDocument();
});

it('saves the last request on a page and opens the first request of the next page', async () => {
  serveRequests(60);
  renderPage();
  await findRange('1–50 of 60');

  await userEvent.click(row('verbum50'));
  const save = await screen.findByTitle(/then open verbum51$/);
  fireEvent.keyDown(save.closest('form')!, { key: 'Enter', ctrlKey: true });

  expect(await findRange('51–60 of 60')).toBeInTheDocument();
  expect(row('verbum51')).toHaveAttribute('aria-current', 'true');
  expect(mockBaseQuery).toHaveBeenCalledWith(
    expect.objectContaining({ url: `${BASE}/r50`, method: 'PATCH' }),
    expect.anything(),
    undefined
  );
});

it('saves and moves on from the last request on a page before the next page has loaded', async () => {
  let releaseNextPage = () => {};
  serveRequests(60, { 1: new Promise<void>(resolve => (releaseNextPage = resolve)) });
  renderPage();
  await findRange('1–50 of 60');

  await userEvent.click(row('verbum50'));
  const save = await screen.findByTitle(/then open the first request on the next page$/);
  fireEvent.keyDown(save.closest('form')!, { key: 'Enter', ctrlKey: true });

  await waitFor(() =>
    expect(mockBaseQuery).toHaveBeenCalledWith(
      expect.objectContaining({ url: `${BASE}/r50`, method: 'PATCH' }),
      expect.anything(),
      undefined
    )
  );
  releaseNextPage();
  expect(await findRange('51–60 of 60')).toBeInTheDocument();
  expect(row('verbum51')).toHaveAttribute('aria-current', 'true');
});

it('asks before leaving an unsaved draft for another page', async () => {
  serveRequests(60);
  renderPage();
  await findRange('1–50 of 60');

  await userEvent.type(screen.getByDisplayValue('meaning of verbum1'), ' and more');
  await userEvent.click(within(pager()).getByRole('button', { name: 'Next' }));

  const dialog = await screen.findByRole('alertdialog');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(within(pager()).getByText('1–50 of 60')).toBeInTheDocument();
  expect(row('verbum1')).toHaveAttribute('aria-current', 'true');

  await userEvent.click(within(pager()).getByRole('button', { name: 'Next' }));
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave without saving' })
  );
  expect(await findRange('51–60 of 60')).toBeInTheDocument();
});

it('shows no page controls when one page holds every request', async () => {
  serveRequests(3);
  renderPage();

  expect(await screen.findByText('3 Pending')).toBeInTheDocument();
  expect(row('verbum3')).toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Request pages' })).not.toBeInTheDocument();
});

it('says when the last request of the last page has no next one', async () => {
  serveRequests(60);
  renderPage();
  await findRange('1–50 of 60');
  await userEvent.click(within(pager()).getByRole('button', { name: 'Next' }));
  await findRange('51–60 of 60');

  await userEvent.click(row('verbum60'));

  await waitFor(() => expect(row('verbum60')).toHaveAttribute('aria-current', 'true'));
  expect(screen.queryByTitle(/then open/)).not.toBeInTheDocument();
});

it('returns to the first editor when approving the only request on the last page', async () => {
  serveRequests(51);
  renderPage();
  await findRange('1–50 of 51');
  await userEvent.click(within(pager()).getByRole('button', { name: 'Next' }));
  await findRange('51–51 of 51');
  expect(screen.getByDisplayValue('meaning of verbum51')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
  expect(await screen.findByText('50 Pending')).toBeInTheDocument();
  expect(await screen.findByDisplayValue('meaning of verbum1')).toBeInTheDocument();
  expect(row('verbum1')).toHaveAttribute('aria-current', 'true');
  expect(screen.queryByRole('navigation', { name: 'Request pages' })).not.toBeInTheDocument();
});
