import { TriangleAlert } from 'lucide-react';
import { consentDetails } from '@/src/lib/oauth/enrollment.server';
import { OAuthError } from '@/src/lib/oauth/protocol.server';
import { AuthScreen } from '@/src/app/(auth)/auth-screen';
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
      <AuthScreen
        title="Can’t connect right now"
        description="This AI connection request couldn’t be completed."
        showLogo
        footer="You can close this window and try connecting again from Claude or ChatGPT.">
        <div
          role="alert"
          className="flex gap-3 rounded-lg border border-primary/25 bg-primary/5 px-4 py-3 text-sm text-foreground">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <p>{consent.error}</p>
        </div>
      </AuthScreen>
    );
  }
  return <Consent {...consent} />;
}
