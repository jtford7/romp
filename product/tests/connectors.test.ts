import { describe, expect, test } from 'vitest';
import { connectorCatalog } from '../src/connectors/catalog';
import { AdapterRegistry, productionRegistry, sourceObjectKey, validateSelection, type ConnectorAdapter, type Selection, type SourceChange } from '../server/connectors/contract';
import { importVaultKey, sealTokens, openTokens, mergeRefreshedTokens, type TokenMaterial } from '../server/security/token-vault';

const source = { resourceId: 'resource-1', objectId: 'object-1', version: '18446744073709551615', occurredAt: null, sourceUrl: null };
const selection: Selection = { connector: 'gmail', labelId: 'INBOX', from: '2026-09-07T00:00:00Z', until: '2026-10-07T00:00:00Z' };

describe('provider-neutral foundation (synthetic adapters only)', () => {
  test('calendar and email adapters return the common source/change envelope', async () => {
    const event: SourceChange = { operation: 'upsert', objectType: 'event', source, context: {
      title: 'Test event', start: {kind:'all-day',date:'2026-10-07'}, end: {kind:'all-day',date:'2026-10-08'},
      calendarTimeZone: 'America/New_York', status:'confirmed', recurringEventId:null, originalStart:null, organizerEmail:null, attendeeEmails:[],
    } };
    const message: SourceChange = { operation: 'upsert', objectType: 'message', source, context: {
      threadId:'thread-1',labelIds:['INBOX'],subject:'Test message',from:null,to:[],cc:[],dateHeader:null,messageIdHeader:null,snippet:'Test preview',
    } };
    const registry = new AdapterRegistry();
    for (const [id,change] of [['google-calendar',event],['gmail',message]] as const) {
      const fixture: ConnectorAdapter = { id, version:'fixture-1', async readPage() { return { changes:[change], nextPageToken:null, finalCheckpoint:'opaque-checkpoint' }; } };
      registry.register(fixture);
      const page = await registry.get(id).readPage({connectionId:'test-only',selection,checkpoint:null,pageToken:null,signal:new AbortController().signal});
      expect(page.changes[0].source.version).toBe('18446744073709551615');
      expect(sourceObjectKey(page.changes[0].source)).toBe('["resource-1","object-1"]');
      expect(page.changes[0].operation).toBe('upsert');
      expect(page.nextPageToken).toBeNull();
    }
  });
  test('implemented catalog entries remain unavailable until configured', () => {
    expect(connectorCatalog.map(c=>c.id)).toEqual(['google-calendar','gmail']);
    for (const item of connectorCatalog) {
      expect(item.status).toBe('implemented');
      expect(()=>productionRegistry.get(item.id)).toThrow('Connector not implemented');
    }
  });
  test('source identity cannot collide across calendars or delimiter-containing IDs', () => {
    expect(sourceObjectKey({resourceId:'a:b',objectId:'c'})).not.toBe(sourceObjectKey({resourceId:'a',objectId:'b:c'}));
    expect(sourceObjectKey({...source,resourceId:'calendar-a'})).not.toBe(sourceObjectKey({...source,resourceId:'calendar-b'}));
    expect(()=>sourceObjectKey({...source,objectId:''})).toThrow('Invalid source identity');
  });
  test('validates bounded resource selection and rejects empty or outgoing-only resources', () => {
    expect(()=>validateSelection(selection)).not.toThrow();
    expect(()=>validateSelection({...selection,labelId:'SENT'})).toThrow('Select an incoming label');
    expect(()=>validateSelection({...selection,until:'2028-10-07'})).toThrow('Invalid import window');
    expect(()=>validateSelection({...selection,from:'invalid'})).toThrow('Invalid import window');
    expect(()=>validateSelection({...selection,until:'2026-09-07T01:00:00Z'})).toThrow('Invalid import window');
    expect(()=>validateSelection({connector:'google-calendar',calendarIds:[],from:selection.from,until:selection.until})).toThrow('Select distinct calendars');
    expect(()=>validateSelection({connector:'google-calendar',calendarIds:['a','a'],from:selection.from,until:selection.until})).toThrow('Select distinct calendars');
  });
});

describe('server credential envelopes', () => {
  const material: TokenMaterial = {accessToken:'synthetic-access',refreshToken:'synthetic-refresh',expiresAt:'2026-10-08T01:00:00Z'};
  const binding = {workspaceId:'workspace-a',connectionId:'connection-a'};
  async function keys() { return new Map([['v1',await importVaultKey(crypto.getRandomValues(new Uint8Array(32)))]]); }
  test('encrypts with randomized IVs and round trips without exposing plaintext', async () => {
    const keyring = await keys();
    const first = await sealTokens(material,binding,'v1',keyring);
    const second = await sealTokens(material,binding,'v1',keyring);
    expect(first.sealed).not.toEqual(second.sealed);
    expect(new TextDecoder().decode(first.sealed)).not.toContain('synthetic-access');
    expect(await openTokens(first,binding,keyring)).toEqual(material);
  });
  test('prevents moving encrypted credentials to another workspace or connection', async () => {
    const keyring = await keys(); const envelope = await sealTokens(material,binding,'v1',keyring);
    await expect(openTokens(envelope,{...binding,workspaceId:'workspace-b'},keyring)).rejects.toThrow('Unable to decrypt');
    await expect(openTokens(envelope,{...binding,connectionId:'connection-b'},keyring)).rejects.toThrow('Unable to decrypt');
  });
  test('rejects ciphertext tampering and wrong keys without disclosing token content', async () => {
    const keyring = await keys(); const envelope = await sealTokens(material,binding,'v1',keyring);
    await expect(openTokens(envelope,binding,await keys())).rejects.toThrow('Unable to decrypt connection credentials');
    envelope.sealed[15] ^= 1;
    await expect(openTokens(envelope,binding,keyring)).rejects.toThrow('Unable to decrypt connection credentials');
  });
  test('supports decrypt-and-reseal key rotation with explicit versions', async () => {
    const keyring = await keys(); keyring.set('v2',await importVaultKey(crypto.getRandomValues(new Uint8Array(32))));
    const old = await sealTokens(material,binding,'v1',keyring);
    const rotated = await sealTokens(await openTokens(old,binding,keyring),binding,'v2',keyring);
    keyring.delete('v1');
    expect(await openTokens(rotated,binding,keyring)).toEqual(material);
    await expect(openTokens(old,binding,keyring)).rejects.toThrow('Vault key unavailable');
  });
  test('refresh without a replacement preserves the retained refresh token', () => {
    expect(mergeRefreshedTokens(material,{accessToken:'new-access',expiresAt:material.expiresAt}).refreshToken).toBe('synthetic-refresh');
    expect(mergeRefreshedTokens(material,{...material,refreshToken:'replacement'}).refreshToken).toBe('replacement');
    expect(()=>mergeRefreshedTokens(material,{...material,refreshToken:''})).toThrow('Invalid token material');
  });
  test('requires a 256-bit key and valid token material', async () => {
    await expect(importVaultKey(new Uint8Array(16))).rejects.toThrow('256-bit key');
    await expect(sealTokens({...material,accessToken:''},binding,'v1',await keys())).rejects.toThrow('Invalid token material');
  });
});
