/** Server-only AES-GCM envelope primitives. No key is generated or stored here. */
export type TokenMaterial = { accessToken: string; refreshToken?: string; expiresAt: string };
export type TokenEnvelope = { keyVersion: string; sealed: Uint8Array<ArrayBuffer> };
export type TokenBinding = { workspaceId: string; connectionId: string };
export type Keyring = ReadonlyMap<string, CryptoKey>;
const encoder = new TextEncoder();

function assertServer() {
  if (typeof window !== 'undefined') throw new Error('Token vault is server-only');
}
function validate(material: TokenMaterial) {
  if (typeof material.accessToken !== 'string' || !material.accessToken.trim() ||
      typeof material.expiresAt !== 'string' || !Number.isFinite(Date.parse(material.expiresAt)) ||
      (material.refreshToken !== undefined && (typeof material.refreshToken !== 'string' || !material.refreshToken.trim()))) {
    throw new Error('Invalid token material');
  }
}
function bindingBytes(binding: TokenBinding, keyVersion: string) {
  if (!binding.workspaceId || !binding.connectionId || !keyVersion) throw new Error('Invalid token binding');
  return encoder.encode(JSON.stringify(['romp-token-v1', binding.workspaceId, binding.connectionId, keyVersion]));
}
export async function importVaultKey(bytes: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  assertServer();
  if (bytes.byteLength !== 32) throw new Error('Vault requires a 256-bit key');
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt','decrypt']);
}
export async function sealTokens(material: TokenMaterial, binding: TokenBinding, keyVersion: string, keys: Keyring): Promise<TokenEnvelope> {
  assertServer(); validate(material);
  const key = keys.get(keyVersion);
  if (!key) throw new Error('Vault key unavailable');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  // Serialize an explicit allowlist, never an arbitrary provider response.
  const payload = encoder.encode(JSON.stringify({ accessToken: material.accessToken, refreshToken: material.refreshToken, expiresAt: material.expiresAt }));
  try {
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bindingBytes(binding,keyVersion) }, key, payload));
    const sealed = new Uint8Array(iv.length + ciphertext.length);
    sealed.set(iv); sealed.set(ciphertext,iv.length);
    return { keyVersion, sealed };
  } finally { payload.fill(0); }
}
export async function openTokens(envelope: TokenEnvelope, binding: TokenBinding, keys: Keyring): Promise<TokenMaterial> {
  assertServer();
  const key = keys.get(envelope.keyVersion);
  if (!key) throw new Error('Vault key unavailable');
  let plaintext: Uint8Array | undefined;
  try {
    if (envelope.sealed.byteLength < 29) throw new Error('Invalid envelope');
    plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: envelope.sealed.slice(0,12), additionalData: bindingBytes(binding,envelope.keyVersion) }, key, envelope.sealed.slice(12)));
    const value = JSON.parse(new TextDecoder().decode(plaintext)) as TokenMaterial;
    validate(value);
    return { accessToken: value.accessToken, refreshToken: value.refreshToken, expiresAt: value.expiresAt };
  } catch {
    // Do not leak token content or cryptographic/provider exception details.
    throw new Error('Unable to decrypt connection credentials');
  } finally { plaintext?.fill(0); }
}
export function mergeRefreshedTokens(previous: TokenMaterial, refreshed: TokenMaterial): TokenMaterial {
  assertServer(); validate(previous); validate(refreshed);
  return { accessToken: refreshed.accessToken, expiresAt: refreshed.expiresAt, refreshToken: refreshed.refreshToken ?? previous.refreshToken };
}
