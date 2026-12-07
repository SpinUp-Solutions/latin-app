import { auth } from '@/src/services/firebase';

export async function getSignedAudioUrl(audioPath: string, signal?: AbortSignal): Promise<string> {
  const token = await auth.currentUser?.getIdToken();
  if (signal?.aborted) throw new DOMException('Audio request cancelled', 'AbortError');
  if (!token) throw new Error('Not authenticated');

  const response = await fetch('/api/get-signed-audio-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ audioPath }),
    signal,
  });
  if (!response.ok) throw new Error('Failed to fetch signed audio URL');
  const data: unknown = await response.json();
  if (!data || typeof data !== 'object' || !('signedUrl' in data) || typeof data.signedUrl !== 'string') {
    throw new Error('Invalid signed audio URL response');
  }
  const url = new URL(data.signedUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Invalid signed audio URL protocol');
  return data.signedUrl;
}
