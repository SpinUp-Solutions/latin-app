import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { AdminAccessError } from '@/src/lib/admin-access-error';
import { DomainError } from '@/src/lib/domain-error';
import { firestoreDocumentIdSchema } from '@/src/lib/learning-units/schemas';

export const docId = firestoreDocumentIdSchema;

export interface McpIdentity {
  uid: string;
  grantId: string;
  client: 'claude' | 'chatgpt' | 'unknown';
}

export interface McpToolContext extends McpIdentity {
  db: Firestore;
}

export function defineTool<S extends z.ZodObject>(
  name: string,
  description: string,
  readOnly: boolean,
  schema: S,
  run: (input: z.output<S>, context: McpToolContext) => Promise<unknown>
) {
  return {
    name,
    description,
    readOnly,
    schema,
    run(args: unknown, context: McpToolContext) {
      return run(schema.parse(args), context);
    },
  };
}

export type TeacherTool = ReturnType<typeof defineTool>;

export function expectedToolError(error: unknown) {
  if (error instanceof DomainError || error instanceof AdminAccessError)
    return { code: error.code ?? 'ACCESS_DENIED', message: error.message };
  if (error instanceof z.ZodError)
    return {
      code: 'VALIDATION_ERROR',
      message: error.issues
        .slice(0, 5)
        .map(issue => [issue.path.join('.'), issue.message].filter(Boolean).join(' — '))
        .join('\n'),
    };
  return null;
}
