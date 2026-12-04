'use client';

import {
  VocabularyReviewLayout,
  VocabularyReviewRow,
} from '@/src/components/ui/admin/vocabulary/VocabularyReviewLayout';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle, ChevronLeft, ChevronRight, Clock, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/src/components/ui/button';
import { Badge } from '@/src/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import { WordEditPanel, type SaveAndNext } from '@/src/components/ui/admin/vocabulary/WordEditPanel';
import { AIAssistantProvider } from '@/src/components/ui/admin/vocabulary/aiAssistantStore';
import { VocabularyAIRulesDialog } from '@/src/components/ui/admin/vocabulary/VocabularyAIRulesDialog';
import { useLearnedAIRules } from '@/src/store/api/vocabularyAIGuidanceApi';
import { WordUpdateReview } from '@/src/components/ui/admin/vocabulary/WordUpdateReview';
import { withAdminAuth } from '@/src/components/auth/withAdminAuth';
import { WordDiffPanel } from '@/src/components/ui/admin/vocabulary/WordDiffPanel';
import { existingHeadwordConflict } from '@/src/store/api/vocabularyApi';
import { ExistingHeadwordNotice } from '@/src/components/ui/admin/vocabulary/ExistingHeadword';
import { getApiErrorMessage } from '@/src/store/api/baseQuery';
import { AdminPillPicker } from '@/src/components/admin/shell';
import { ConfirmationDialog } from '@/src/components/ui/core/ConfirmationDialog';
import { useUnsavedNavigationGuard } from '@/src/hooks/useUnsavedNavigationGuard';
import {
  useApproveVocabularyWordRequestMutation,
  useDismissVocabularyWordRequestMutation,
  useGetVocabularyWordRequestsQuery,
  useUpdateVocabularyWordRequestMutation,
} from '@/src/store/api/vocabularyWordRequestsApi';
import { useGetVocabularyWordUpdateRequestsQuery } from '@/src/store/api/vocabularyWordUpdateRequestsApi';
import {
  VOCABULARY_WORD_REQUEST_PAGE_SIZE,
  type VocabularyWordRequestStatus,
} from '@/shared/types/vocabulary/requests';
import type { HeadwordMatch, VocabularyWord, VocabularyWordWithId } from '@/shared/types/vocabulary/schemas';

const STATUS_LABELS: Record<VocabularyWordRequestStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  dismissed: 'Dismissed',
};

const statusIcon = {
  pending: Clock,
  approved: CheckCircle,
  dismissed: XCircle,
};

/** AI-generated drafts of words that do not exist yet. */
function NewWordRequestsReview({
  draftDirty,
  onDirtyChange,
  requestNavigation,
}: {
  draftDirty: boolean;
  onDirtyChange: (dirty: boolean) => void;
  requestNavigation: (go: () => void) => void;
}) {
  const learnedRules = useLearnedAIRules();
  const [status, setStatus] = useState<VocabularyWordRequestStatus>('pending');
  const [page, setPage] = useState(0);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const listRef = useRef<HTMLElement>(null);

  const {
    currentData: listing,
    data: lastListing,
    isFetching,
    error: requestError,
  } = useGetVocabularyWordRequestsQuery({ status, page });
  const requests = listing?.requests ?? [];
  // The server serves the last page when the one asked for has emptied, so its page number leads.
  const servedPage = listing?.page ?? page;
  const pageSize = listing?.pageSize ?? VOCABULARY_WORD_REQUEST_PAGE_SIZE;
  const total = listing?.total ?? 0;
  const hasNextPage = (servedPage + 1) * pageSize < total;
  const hasPreviousPage = servedPage > 0;
  // Kept in place while another page loads, so the controls do not jump.
  const showPager = ((listing ?? lastListing)?.total ?? 0) > pageSize;
  const firstShown = servedPage * pageSize + 1;
  const lastShown = servedPage * pageSize + requests.length;
  const [updateRequest, { isLoading: updating }] = useUpdateVocabularyWordRequestMutation();
  const [approveRequest, { isLoading: approving }] = useApproveVocabularyWordRequestMutation();
  const [dismissRequest, { isLoading: dismissing }] = useDismissVocabularyWordRequestMutation();
  const [duplicate, setDuplicate] = useState<{ id: string; word: string; matches: HeadwordMatch[] } | null>(null);
  const requestErrorMessage = requestError
    ? getApiErrorMessage(requestError, 'Could not load vocabulary requests')
    : null;
  const selectedRequest = requests.find(request => request.id === selectedRequestId) ?? requests[0] ?? null;
  // Pin even the implicit first selection: refreshing a reordered list must not replace its editor.
  if (selectedRequest && selectedRequest.id !== selectedRequestId) setSelectedRequestId(selectedRequest.id);

  const editorWord: VocabularyWordWithId | null = selectedRequest
    ? ({ id: selectedRequest.id, ...selectedRequest.draftWord } as VocabularyWordWithId)
    : null;

  /** Opens a page, on a given request or else its first, with the list scrolled back to the top. */
  const goToPage = (target: number, requestId: string | null = null) => {
    setPage(target);
    setSelectedRequestId(requestId);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  // "Save and next" saves this draft and opens the next request in the list: after the last on a page, the
  // first on the next page. The order does not change as drafts are saved, so that page can open on its first
  // request even before it has loaded; loading it early only names that request and opens it at once.
  const selectedIndex = selectedRequest ? requests.findIndex(request => request.id === selectedRequest.id) : -1;
  const nextRequest = selectedIndex >= 0 ? requests[selectedIndex + 1] : undefined;
  const { currentData: followingPage } = useGetVocabularyWordRequestsQuery(
    { status, page: servedPage + 1 },
    { skip: !(selectedIndex >= 0 && !nextRequest && hasNextPage) }
  );
  const firstOnFollowingPage = followingPage?.requests[0];
  const next: SaveAndNext | undefined =
    selectedIndex < 0
      ? undefined
      : nextRequest
        ? { word: nextRequest.draftWord.word, open: () => setSelectedRequestId(nextRequest.id) }
        : hasNextPage
          ? {
              word: firstOnFollowingPage?.draftWord.word ?? 'the first request on the next page',
              open: () => goToPage(servedPage + 1, firstOnFollowingPage?.id ?? null),
            }
          : { unavailable: 'This is the last request in the list.' };

  const handleSaveDraft = async (updates: Partial<VocabularyWord>) => {
    if (selectedRequest?.status !== 'pending') return false;

    try {
      await updateRequest({
        id: selectedRequest.id,
        draftWord: updates as VocabularyWord,
      }).unwrap();
      toast.success('Pending draft saved');
      return true;
    } catch (error) {
      console.error('Save pending draft error:', error);
      toast.error(getApiErrorMessage(error, 'Could not save pending draft'));
      return false;
    }
  };

  const handleApprove = async (confirmedHeadword?: string) => {
    if (selectedRequest?.status !== 'pending' || draftDirty) return;

    try {
      const result = await approveRequest({ id: selectedRequest.id, confirmedHeadword }).unwrap();
      toast.success(`Approved and created word ${result.wordId}`);
    } catch (error) {
      const conflict = existingHeadwordConflict(error);
      if (conflict?.headword) {
        setDuplicate({ id: selectedRequest.id, word: conflict.headword, matches: conflict.words });
        return;
      }
      console.error('Approve vocabulary request error:', error);
      toast.error(getApiErrorMessage(error, 'Could not approve request'));
    }
  };

  const handleDismiss = async () => {
    if (!selectedRequest) return;

    try {
      await dismissRequest({ id: selectedRequest.id }).unwrap();
      toast.success('Request dismissed');
    } catch (error) {
      console.error('Dismiss vocabulary request error:', error);
      toast.error(getApiErrorMessage(error, 'Could not dismiss request'));
    }
  };

  return (
    <VocabularyReviewLayout
      listRef={listRef}
      list={
        <>
          <div className="sticky top-0 z-10 bg-white border-b border-gray-200 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <Select
                value={status}
                onValueChange={value =>
                  value !== status &&
                  requestNavigation(() => {
                    setStatus(value as VocabularyWordRequestStatus);
                    goToPage(0);
                  })
                }>
                <SelectTrigger className="h-9 w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="approved">Approved</SelectItem>
                  <SelectItem value="dismissed">Dismissed</SelectItem>
                </SelectContent>
              </Select>
              <Badge variant="secondary">{isFetching ? 'Loading...' : `${total} ${STATUS_LABELS[status]}`}</Badge>
            </div>
            {showPager && (
              <nav aria-label="Request pages" className="flex items-center justify-between gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => requestNavigation(() => goToPage(servedPage - 1))}
                  disabled={isFetching || !hasPreviousPage}>
                  <ChevronLeft className="h-4 w-4" />
                  Previous
                </Button>
                <span className="text-sm text-gray-600">
                  {isFetching || !listing ? 'Loading...' : `${firstShown}–${lastShown} of ${total}`}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => requestNavigation(() => goToPage(servedPage + 1))}
                  disabled={isFetching || !hasNextPage}>
                  Next
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </nav>
            )}
          </div>

          {requestErrorMessage ? (
            <div className="p-6 text-sm text-red-700">Could not load requests: {requestErrorMessage}</div>
          ) : !listing ? (
            <div className="p-6 text-sm text-gray-500">Loading requests...</div>
          ) : requests.length === 0 ? (
            <div className="p-6 text-sm text-gray-500">No {STATUS_LABELS[status].toLowerCase()} requests.</div>
          ) : (
            <div className="divide-y divide-gray-100">
              {requests.map(request => {
                const Icon = statusIcon[request.status];
                const isSelected = request.id === selectedRequest?.id;

                return (
                  <VocabularyReviewRow
                    key={request.id}
                    selected={isSelected}
                    onSelect={() => !isSelected && requestNavigation(() => setSelectedRequestId(request.id))}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-gray-900 truncate">{request.draftWord.word}</p>
                        <p className="text-sm text-gray-500 truncate">{request.draftWord.translation}</p>
                      </div>
                      <Icon className="h-4 w-4 text-gray-500 mt-1 flex-shrink-0" />
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <Badge variant="outline">{request.draftWord.part_of_speech}</Badge>
                      <span className="text-xs text-gray-500">{new Date(request.updatedAt).toLocaleString()}</span>
                    </div>
                  </VocabularyReviewRow>
                );
              })}
            </div>
          )}
        </>
      }>
      {selectedRequest && (
        <div className="border-b border-gray-200 px-6 py-3 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm text-gray-500 truncate">Source: {selectedRequest.sourceText}</p>
            <p className="text-xs text-gray-400 truncate">
              Candidate: {selectedRequest.selectedCandidate.word} ({selectedRequest.selectedCandidate.confidence})
            </p>
          </div>
          <div className="flex items-center gap-2">
            <VocabularyAIRulesDialog />
            {selectedRequest.status === 'pending' && (
              <>
                <Button
                  variant="outline"
                  onClick={() => requestNavigation(() => void handleDismiss())}
                  disabled={dismissing || approving || updating}>
                  {dismissing ? 'Dismissing...' : 'Dismiss'}
                </Button>
                <Button
                  onClick={() => void handleApprove()}
                  disabled={approving || dismissing || updating || draftDirty}
                  title={
                    draftDirty ? 'Save the draft first: Approve creates the word from the saved draft.' : undefined
                  }>
                  {approving ? 'Approving...' : 'Approve'}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-hidden" inert={approving || dismissing}>
        {selectedRequest && selectedRequest.status !== 'pending' ? (
          <WordDiffPanel after={selectedRequest.draftWord} />
        ) : (
          <WordEditPanel
            word={editorWord}
            onSave={handleSaveDraft}
            updating={updating}
            learnedRules={learnedRules}
            next={next}
            onDirtyChange={onDirtyChange}
          />
        )}
      </div>
      <ConfirmationDialog
        isOpen={!!duplicate && duplicate.id === selectedRequest?.id}
        onClose={() => setDuplicate(null)}
        onConfirm={() => {
          if (duplicate && duplicate.id === selectedRequest?.id) void handleApprove(duplicate.word);
          setDuplicate(null);
        }}
        title="This word is already in the vocabulary"
        description={`Approve “${duplicate?.word ?? ''}” anyway only if it is a different word with the same spelling.`}
        confirmText="Approve homograph"
        cancelText="Keep reviewing">
        {duplicate && <ExistingHeadwordNotice headword={duplicate.word} words={duplicate.matches} />}
      </ConfirmationDialog>
    </VocabularyReviewLayout>
  );
}

type PendingTab = 'new' | 'updates';

function PendingVocabularyPage() {
  const [tab, setTab] = useState<PendingTab>('new');
  const [proposalDirty, setProposalDirty] = useState(false);
  const [draftDirty, setDraftDirty] = useState(false);
  const navigationGuard = useUnsavedNavigationGuard(
    tab === 'new' ? draftDirty : proposalDirty,
    tab === 'new'
      ? 'You have unsaved edits to this draft. Leave it without saving?'
      : 'You have unsaved edits to this proposal. Leave it without saving?'
  );
  const { data: newWords } = useGetVocabularyWordRequestsQuery({ status: 'pending', page: 0 });
  const { data: updates } = useGetVocabularyWordUpdateRequestsQuery({ status: 'pending' });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-roman-marble">
      <header className="bg-white border-b border-border px-4 py-3 flex items-center justify-between gap-4 flex-shrink-0">
        <div className="flex items-center gap-6">
          <div>
            <h1 className="text-xl font-serif tracking-wide">Pending Vocabulary</h1>
            <p className="text-sm text-roman-stone">Review new words and changes to existing words</p>
          </div>
          <AdminPillPicker<PendingTab>
            label="Pending vocabulary"
            value={tab}
            onValueChange={next => next !== tab && navigationGuard.requestNavigation(() => setTab(next))}
            options={[
              { value: 'new', label: 'New words', count: newWords?.total },
              {
                value: 'updates',
                label: 'Updates',
                count: updates && `${updates.requests.length}${updates.truncated ? '+' : ''}`,
              },
            ]}
          />
        </div>
        <Button asChild size="sm" variant="outline">
          <Link href="/admin/vocabulary">View All Words</Link>
        </Button>
      </header>

      {tab === 'new' ? (
        <AIAssistantProvider>
          <NewWordRequestsReview
            draftDirty={draftDirty}
            onDirtyChange={setDraftDirty}
            requestNavigation={navigationGuard.requestNavigation}
          />
        </AIAssistantProvider>
      ) : (
        <WordUpdateReview requestNavigation={navigationGuard.requestNavigation} onDirtyChange={setProposalDirty} />
      )}

      <ConfirmationDialog
        isOpen={navigationGuard.isOpen}
        onClose={navigationGuard.stayOnPage}
        onConfirm={navigationGuard.leavePage}
        title="Leave without saving?"
        description={navigationGuard.message}
        confirmText="Leave without saving"
        confirmVariant="destructive"
      />
    </div>
  );
}

export default withAdminAuth(PendingVocabularyPage);
