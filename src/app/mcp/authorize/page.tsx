import { consentDetails } from '@/src/lib/oauth/enrollment.server';
import { OAuthError } from '@/src/lib/oauth/protocol.server';
import { Consent } from '@/src/app/mcp/authorize/Consent';

export default async function Authorize({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const consent = await consentDetails(await searchParams).catch((error: unknown) => {
    if (!(error instanceof OAuthError)) throw error;
    return { error: error.message };
  });
  if ('error' in consent) {
    return (
      <main className="mx-auto max-w-md space-y-4 p-8">
        <h1 className="text-xl font-semibold">AI connection</h1>
        <p role="alert">{consent.error}</p>
      </main>
    );
  }
  return <Consent {...consent} />;
}
