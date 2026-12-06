import type { ConnectorId } from '../../src/connectors/catalog';

export type SourceReference = {
  // Calendar ID for events; stable mailbox ID for Gmail, never the selected label.
  resourceId: string;
  objectId: string;
  // Opaque provider versions: neither ETags nor Gmail history IDs are JS numbers.
  version: string | null;
  occurredAt: string | null;
  providerUpdatedAt?: string | null;
  sourceUrl: string | null;
};
export type EventTime =
  | { kind: 'all-day'; date: string }
  | { kind: 'timed'; dateTime: string; timeZone: string | null };
export type AppointmentContext = {
  title: string | null;
  start: EventTime;
  end: EventTime;
  calendarTimeZone: string;
  status: 'confirmed' | 'tentative';
  recurringEventId: string | null;
  originalStart: EventTime | null;
  organizerEmail: string | null;
  attendeeEmails: string[];
};
export type MessageContext = {
  threadId: string;
  labelIds: string[];
  subject: string | null;
  from: string | null;
  to: string[];
  cc: string[];
  dateHeader: string | null;
  messageIdHeader: string | null;
  snippet: string | null;
};
export type SourceChange =
  | { operation: 'upsert'; objectType: 'event'; source: SourceReference; context: AppointmentContext }
  | { operation: 'upsert'; objectType: 'message'; source: SourceReference; context: MessageContext }
  | { operation: 'remove'; objectType: 'event' | 'message'; source: SourceReference; reason: 'cancelled' | 'deleted' | 'out_of_scope' };

export type Selection =
  | { connector: 'google-calendar'; calendarIds: string[]; from: string; until: string }
  | { connector: 'gmail'; labelId: string; from: string; until: string };
export type SyncRequest = {
  // Supplied by a worker after loading and authorizing the stored connection.
  connectionId: string;
  selection: Selection;
  checkpoint: string | null;
  pageToken: string | null;
  signal: AbortSignal;
};
export type SyncPage = {
  changes: SourceChange[];
  nextPageToken: string | null;
  // A checkpoint can be committed only after ALL pages are durably applied.
  finalCheckpoint: string | null;
};
export interface ConnectorAdapter {
  readonly id: ConnectorId;
  readonly version: string;
  readPage(request: SyncRequest): Promise<SyncPage>;
}

export function sourceObjectKey(source: Pick<SourceReference, 'resourceId' | 'objectId'>): string {
  if (!source.resourceId.trim() || !source.objectId.trim()) throw new Error('Invalid source identity');
  // JSON tuple prevents delimiter collisions, and namespaces event IDs by calendar.
  return JSON.stringify([source.resourceId, source.objectId]);
}

export function validateSelection(selection: Selection): void {
  const from = Date.parse(selection.from);
  const until = Date.parse(selection.until);
  const maxDays = selection.connector === 'gmail' ? 90 : 365;
  if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from || until - from > maxDays * 86400000) {
    throw new Error('Invalid import window');
  }
  if (selection.connector === 'gmail' && until - from < 86400000) throw new Error('Invalid import window');
  if (selection.connector === 'google-calendar') {
    if (!selection.calendarIds.length || selection.calendarIds.length > 50 ||
        selection.calendarIds.some(id => !id.trim()) || new Set(selection.calendarIds).size !== selection.calendarIds.length) {
      throw new Error('Select distinct calendars');
    }
  } else if (!selection.labelId.trim() || ['SENT', 'DRAFT', 'TRASH', 'SPAM'].includes(selection.labelId)) {
    throw new Error('Select an incoming label');
  }
}

export class AdapterRegistry {
  private readonly adapters = new Map<ConnectorId, ConnectorAdapter>();
  register(adapter: ConnectorAdapter) {
    if (this.adapters.has(adapter.id)) throw new Error('Adapter already registered');
    this.adapters.set(adapter.id, adapter);
  }
  get(id: ConnectorId): ConnectorAdapter {
    const adapter = this.adapters.get(id);
    if (!adapter) throw new Error('Connector not implemented');
    return adapter;
  }
}

// Deliberately empty until real providers pass live qualification. Synthetic
// adapters are registered only in tests; catalog selection is not availability.
export const productionRegistry = new AdapterRegistry();
