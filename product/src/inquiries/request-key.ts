/** Keep only a hash and random request ID in this tab, never inquiry contents. */
export async function captureRequestKey(storage: Storage, namespace: string, signature: string): Promise<string> {
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(signature));
  const fingerprint=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
  try {
    const saved=JSON.parse(storage.getItem(namespace) ?? 'null') as {fingerprint:string;key:string} | null;
    if (saved?.fingerprint===fingerprint && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved.key)) return saved.key;
  } catch { /* Invalid/unavailable tab storage must not expose a previous draft. */ }
  const key=crypto.randomUUID();
  try { storage.setItem(namespace,JSON.stringify({fingerprint,key})); } catch { /* The in-memory caller still retains this key for retries. */ }
  return key;
}
