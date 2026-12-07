import { serializeVocabularyWord } from '@/src/lib/vocabulary/word-serialization.server';
import { z } from 'zod';
import { VOCABULARY_WORD_REQUEST_STATUSES, type VocabularyWordRequest } from '@/shared/types/vocabulary/requests';
import { createVocabularyPoolFromPoolsRequestSchema } from '@/shared/types/vocabulary/pool-requests';
import {
  PartOfSpeechSchema,
  WordTypeSchema,
  WordFormSchema,
  GenderSchema,
  NounDeclensionSchema,
  AdjectiveDeclensionSchema,
  VerbConjugationSchema,
  PronounTypeSchema,
  PronounPersonSchema,
  PrepositionCaseSchema,
  VocabularyWordSchema,
  BaseWordSchema,
} from '@/shared/types/vocabulary/schemas';
import {
  VOCABULARY_WORD_UPDATE_NOTE_MAX_LENGTH,
  type VocabularyWordUpdateRequestDetail,
} from '@/shared/types/vocabulary/update-requests';
import { RequestError } from '@/src/lib/domain-error';
import { defineTool, docId } from '@/src/lib/mcp/tool.server';
import { createPool, duplicatePool, listPools } from '@/src/lib/vocabulary-pools/authoring.server';
import { getPool, getPoolSummary, getPoolParadigmSummary, updatePool } from '@/src/lib/vocabulary-pools/detail.server';
import { createLinkedVocabularyPool } from '@/src/lib/vocabulary-pools/linked-pools.server';
import { scanVocabularyPoolUsages } from '@/src/lib/vocabulary-pools/usage.server';
import {
  createVocabularyWord,
  getVocabularyWord,
  searchVocabularyWords,
  updateVocabularyWord,
} from '@/src/lib/vocabulary/words.server';
import {
  CandidateSchema,
  createWordRequest,
  saveWordRequest,
  approveWordRequest,
  listRequestPage,
} from '@/src/lib/vocabulary/word-requests.server';
import {
  addWordUpdateNote,
  approveWordUpdate,
  getWordUpdateRequestDetail,
  listWordUpdateNotes,
  listWordUpdateRequests,
  saveWordUpdateProposal,
  stageWordUpdate,
} from '@/src/lib/vocabulary/word-update-requests.server';
import { buildEmptyWord } from '@/src/utils/vocabulary-defaults';

const poolById = z.object({ poolId: docId });
const requestById = z.object({ requestId: docId });
const status = z.enum(VOCABULARY_WORD_REQUEST_STATUSES).default('pending');
const limit = z.number().int().min(1).max(100).default(20);
const shortText = z.string().trim().min(1).max(200);
const difficulty = z.enum(['beginner', 'intermediate', 'advanced']);
const poolFields = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(500),
  tags: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  difficulty: difficulty.optional(),
});
const wordIds = z.array(docId);
const createPoolInput = poolFields.extend({ wordDocIds: wordIds.optional() });
const changes = BaseWordSchema.omit({ sort_key: true, random_index: true, createdAt: true, updatedAt: true })
  .partial()
  .extend({
    gender: GenderSchema.nullable().optional(),
    declension: z.union([NounDeclensionSchema, AdjectiveDeclensionSchema]).nullable().optional(),
    conjugation: VerbConjugationSchema.nullable().optional(),
    is_deponent: z.boolean().nullable().optional(),
    pronoun_type: PronounTypeSchema.optional(),
    person: PronounPersonSchema.nullable().optional(),
    case: PrepositionCaseSchema.optional(),
    declension_table: z.record(z.string(), z.unknown()).optional(),
    conjugation_table: z.record(z.string(), z.unknown()).optional(),
    degrees_table: z.record(z.string(), z.unknown()).optional(),
    nominative_singular: WordFormSchema.nullable().optional(),
    genitive_singular: WordFormSchema.nullable().optional(),
    principal_parts: z.array(WordFormSchema).nullable().optional(),
    dictionary_forms: z.array(WordFormSchema).nullable().optional(),
  })
  .describe('Authored fields to set. Supply a complete value for each table or list you change.');

function queryParams(input: Record<string, unknown>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) if (value !== undefined) params.set(key, String(value));
  return params;
}

function publicWord(word: Record<string, unknown>) {
  const schema = VocabularyWordSchema.options.find(s => s.shape.part_of_speech.value === word.part_of_speech);
  const parsed = schema?.partial().safeParse(serializeVocabularyWord(word));
  if (!parsed?.success) throw new RequestError(409, 'INVALID_STORED_WORD', 'The saved vocabulary word is invalid.');
  return { ...parsed.data, ...(typeof word.id === 'string' ? { id: word.id } : {}) };
}

const poolView = z.object({
  id: docId,
  name: z.string(),
  description: z.string(),
  wordDocIds: wordIds.optional(),
  sourcePoolIds: wordIds.optional(),
  directWordDocIds: wordIds.optional(),
  inheritedWordDocIds: wordIds.optional(),
  sources: z.array(z.object({ id: docId, name: z.string() })).optional(),
  metadata: z.object({
    difficulty: difficulty.optional(),
    tags: z.array(z.string()).optional(),
    isActive: z.boolean().optional(),
    wordCount: z.number(),
  }),
});

const requestView = z.object({
  id: docId,
  status: z.enum(VOCABULARY_WORD_REQUEST_STATUSES),
  sourceText: z.string(),
  approvedWordId: docId.nullish(),
  createdAt: z.string(),
  updatedAt: z.string(),
  selectedCandidate: CandidateSchema.optional(),
  candidates: z.array(CandidateSchema).max(5).optional(),
});

function publicRequest(request: VocabularyWordRequest) {
  const view = requestView.safeParse(request);
  if (!view.success) throw new RequestError(409, 'INVALID_STORED_WORD_REQUEST', 'The saved word request is invalid.');
  return { ...view.data, draftWord: publicWord(request.draftWord) };
}

function publicUpdate({ request, liveWord, liveFingerprint }: VocabularyWordUpdateRequestDetail) {
  return {
    id: request.id,
    wordId: request.wordId,
    status: request.status,
    reason: request.reason,
    changes: request.changes,
    version: request.version,
    baseFingerprint: request.baseFingerprint,
    liveFingerprint,
    proposedWord: publicWord(request.proposedWord),
    baseWord: publicWord(request.baseWord),
    liveWord: liveWord && publicWord(liveWord),
  };
}

export const vocabularyTools = [
  defineTool(
    'search_words',
    'Search Latin headwords by prefix or exact headword, filter by part of speech, or request word counts.',
    true,
    z.object({
      search: shortText.optional(),
      headword: shortText.optional(),
      countsOnly: z.boolean().optional(),
      wordType: PartOfSpeechSchema.optional(),
      coreType: WordTypeSchema.optional(),
      limit,
      lastWordId: docId.optional(),
      verbConjugation: VerbConjugationSchema.optional(),
      isDeponent: z.boolean().optional(),
      nounDeclension: NounDeclensionSchema.optional(),
      adjectiveDeclension: AdjectiveDeclensionSchema.optional(),
      pronounType: PronounTypeSchema.optional(),
      pronounPerson: PronounPersonSchema.optional(),
    }),
    async (input, { db }) => {
      const params = queryParams(input);
      params.set('select', 'word,translation,part_of_speech,dictionary_entry,_deletionPending');
      const page = await searchVocabularyWords(db, params);
      if (!page.words) return page;
      return {
        ...page,
        words: page.words.filter((word: Record<string, unknown>) => !word._deletionPending).map(publicWord),
      };
    }
  ),
  defineTool(
    'get_word',
    'Read the authored fields and inflection tables of one vocabulary word.',
    true,
    z.object({ wordId: docId }),
    async ({ wordId }, { db }) => publicWord(await getVocabularyWord(db, wordId))
  ),
  defineTool(
    'create_word',
    'Create a vocabulary word. A confirmed homograph may share an existing headword.',
    false,
    z.object({
      word: changes.extend({ word: shortText, translation: z.string().min(1), part_of_speech: PartOfSpeechSchema }),
      allowDuplicate: z.boolean().default(false),
    }),
    async ({ word, allowDuplicate }, { db, uid }) =>
      publicWord(
        await createVocabularyWord(db, uid, { ...buildEmptyWord(word.part_of_speech), ...word }, allowDuplicate)
      )
  ),
  defineTool(
    'update_word',
    'Change selected authored fields on a vocabulary word.',
    false,
    z.object({ wordId: docId, changes }),
    async ({ wordId, changes }, { db, uid }) => publicWord(await updateVocabularyWord(db, uid, wordId, changes))
  ),
  defineTool(
    'list_pools',
    'List vocabulary pools with their effective word counts. Search by name or filter by difficulty or tags.',
    true,
    z.object({
      limit,
      search: shortText.optional(),
      tags: z.array(shortText).max(30).optional(),
      difficulty: difficulty.optional(),
      isActive: z.boolean().optional(),
      sortBy: z.enum(['createdAt', 'name', 'wordCount']).optional(),
      sortOrder: z.enum(['asc', 'desc']).optional(),
      lastPoolId: docId.optional(),
    }),
    async (input, { db }) => {
      const page = await listPools(db, queryParams(input));
      return { ...page, pools: page.pools.map(pool => poolView.parse(pool)) };
    }
  ),
  defineTool(
    'get_pool',
    'Read a pool with its direct and inherited words.',
    true,
    poolById,
    async ({ poolId }, { db }) => {
      const { pool, ...counts } = await getPool(db, poolId);
      return { ...counts, pool: { ...poolView.parse(pool), words: pool.words.map(word => publicWord({ ...word })) } };
    }
  ),
  defineTool(
    'get_pool_summary',
    'Get a pool description, tags, difficulty and word count.',
    true,
    poolById,
    async ({ poolId }, { db }) => poolView.parse((await getPoolSummary(db, poolId)).pool)
  ),
  defineTool(
    'get_pool_paradigm_summary',
    'Count words in a pool by inflection paradigm and part of speech.',
    true,
    poolById,
    async ({ poolId }, { db }) => {
      const result = await getPoolParadigmSummary(db, poolId);
      if (!result) throw new RequestError(404, 'VOCABULARY_POOL_NOT_FOUND', 'Pool not found.');
      return result;
    }
  ),
  defineTool(
    'find_pool_usages',
    'Find lessons, tests and other pools that use a vocabulary pool. Omit the pool ID for all usages.',
    true,
    poolById.partial(),
    async ({ poolId }, { db }) => {
      const scan = await scanVocabularyPoolUsages(db);
      return scan.status === 'available'
        ? { status: scan.status, usages: poolId ? scan.usages.filter(row => row.poolId === poolId) : scan.usages }
        : scan;
    }
  ),
  defineTool(
    'create_pool',
    'Create a vocabulary pool from selected words.',
    false,
    createPoolInput,
    async (input, { db, uid }) => poolView.parse(await createPool(db, uid, input))
  ),
  defineTool(
    'create_pool_from_pools',
    'Create a pool linked to source pools, with optional direct words. Reuse the request ID on retry.',
    false,
    createPoolInput.extend({ sourcePoolIds: z.array(docId).min(1).max(100), requestId: docId.max(200) }),
    async (input, { db, uid }) =>
      poolView.parse(await createLinkedVocabularyPool(db, uid, createVocabularyPoolFromPoolsRequestSchema.parse(input)))
  ),
  defineTool(
    'duplicate_pool',
    'Copy the current words and settings into a new inactive pool.',
    false,
    poolById.extend({ name: poolFields.shape.name.optional() }),
    async ({ poolId, name }, { db, uid }) => poolView.parse(await duplicatePool(db, uid, poolId, name))
  ),
  defineTool(
    'update_pool',
    'Edit pool metadata and add or remove direct words. Change inherited membership at the source pool.',
    false,
    poolFields.partial().extend({ poolId: docId, addWordIds: wordIds.default([]), removeWordIds: wordIds.default([]) }),
    async ({ poolId, addWordIds, removeWordIds, ...fields }, { db, uid }) =>
      poolView.parse(
        (await updatePool(db, uid, poolId, { ...fields, wordDelta: { add: addWordIds, remove: removeWordIds } })).pool
      )
  ),
  defineTool(
    'list_word_requests',
    'Page through proposed new words by review status.',
    true,
    z.object({ status, page: z.number().int().min(0).default(0) }),
    async ({ status, page }, { db }) => {
      const result = await listRequestPage(db, status, page);
      return { ...result, requests: result.requests.map(publicRequest) };
    }
  ),
  defineTool(
    'create_word_request',
    'Propose a new word for review from a source passage and candidate headword.',
    false,
    z.object({ sourceText: z.string().trim().min(1), candidate: CandidateSchema, fields: changes.optional() }),
    async ({ sourceText, candidate, fields }, { db, uid }) =>
      publicRequest(
        await createWordRequest(db, uid, {
          sourceText,
          selectedCandidate: candidate,
          candidates: [candidate],
          autocompleteData: fields,
        })
      )
  ),
  defineTool(
    'update_word_request',
    'Edit selected fields in a pending new-word draft.',
    false,
    requestById.extend({ changes }),
    async ({ requestId, changes }, { db, uid }) =>
      publicRequest(await saveWordRequest(db, uid, requestId, changes, true))
  ),
  defineTool(
    'approve_word_request',
    'Approve a pending draft and add it to the vocabulary. Confirm the exact headword only for an intentional homograph.',
    false,
    requestById.extend({ confirmedHeadword: shortText.optional() }),
    async ({ requestId, confirmedHeadword }, { db, uid }) => {
      const { wordId, request } = await approveWordRequest(db, uid, requestId, confirmedHeadword);
      return { wordId, request: publicRequest(request) };
    }
  ),
  defineTool(
    'list_word_update_requests',
    'List proposed changes to existing words by review status.',
    true,
    z.object({ status }),
    async ({ status }, { db }) => listWordUpdateRequests(db, status)
  ),
  defineTool(
    'get_word_update_request',
    'Review a proposed edit against the current word and obtain the versions needed to save or approve.',
    true,
    requestById,
    async ({ requestId }, { db }) => publicUpdate(await getWordUpdateRequestDetail(db, requestId))
  ),
  defineTool(
    'create_word_update_request',
    'Stage changes to selected fields on a current word for review.',
    false,
    z.object({ wordId: docId, changes, reason: z.string().max(2000).optional() }),
    async ({ wordId, changes, reason }, { db, uid, client }) =>
      stageWordUpdate(db, uid, { wordId, proposedWord: changes, reason, source: client }, true)
  ),
  defineTool(
    'update_word_update_request',
    'Edit selected fields in the proposal using the version last reviewed.',
    false,
    requestById.extend({ changes, version: shortText }),
    async ({ requestId, changes, version }, { db, uid }) =>
      publicUpdate(await saveWordUpdateProposal(db, uid, requestId, { proposedWord: changes, version }, true))
  ),
  defineTool(
    'approve_word_update_request',
    'Apply the reviewed proposal. Supply its version and the live word fingerprint from get_word_update_request.',
    false,
    requestById.extend({ version: shortText, wordFingerprint: shortText }),
    async ({ requestId, ...versions }, { db, uid }) =>
      publicUpdate(await approveWordUpdate(db, uid, requestId, versions))
  ),
  defineTool(
    'list_update_request_notes',
    'Read review notes on one proposed word change.',
    true,
    requestById,
    async ({ requestId }, { db, uid }) => {
      const { notes, truncated } = await listWordUpdateNotes(db, uid, requestId);
      return { truncated, notes: notes.map(({ id, text, createdAt }) => ({ id, text, createdAt })) };
    }
  ),
  defineTool(
    'add_update_request_note',
    'Add a review note to a proposed word change.',
    false,
    requestById.extend({ text: z.string().trim().min(1).max(VOCABULARY_WORD_UPDATE_NOTE_MAX_LENGTH) }),
    async ({ requestId, text }, { db, uid }) => {
      const note = await addWordUpdateNote(db, uid, requestId, { text });
      return { id: note.id, text: note.text, createdAt: note.createdAt };
    }
  ),
];
