export type Kind = 'inquiry' | 'person' | 'company';
export type Focus = { kind: Kind; id: string };
export type Row = {
  id: string; version: number; name?: string; email?: string | null; phone?: string | null;
  company_id?: string | null; company_name?: string; lead_status?: string; domain?: string | null;
  person_id?: string | null; inquiry_id?: string | null; message?: string; status?: string;
  disposition?: string | null; follow_up_waiver?: string | null; title?: string; assignee_id?: string;
  due_date?: string; completion_note?: string | null; completed_at?: string | null; completed_by?: string | null;
  body?: string; author_id?: string; created_at?: string; owner_name?: string; owner_status?: string;
};
export type Context = {
  record: Row; person: Row | null; company: Row | null; people: Row[]; inquiries: Row[]; tasks: Row[]; notes: Row[];
  task_revisions: {id:string;task_id:string;version:number;state:Row;edited_by:string;recorded_at:string}[];
  note_revisions: {id:string;note_id:string;version:number;body:string;edited_by:string;recorded_at:string}[];
  members: {user_id:string;display_name:string;status:string;role:string}[];
  activities: {id:string;event_type:string;actor_id:string|null;recorded_at:string}[];
};
export const eventNames: Record<string,string> = {
  source_imported:'Source context imported',source_removed:'Source context removed',connection_authorized:'Google account authorized',connection_sharing_confirmed:'Connection sharing confirmed',connection_disconnected:'Connection disconnected',connection_data_deleted:'Imported context deleted',external_identity_reviewed:'Identity link reviewed',
  workspace_created:'Workspace created', invitation_created:'Teammate invited', member_joined:'Teammate joined',
  member_revoked:'Member access revoked',member_role_changed:'Member role updated',member_restored:'Member access restored',
  inquiry_captured:'Inquiry captured',inquiry_person_corrected:'Inquiry person corrected',inquiry_status_changed:'Inquiry status updated',
  task_created:'Follow-up assigned',task_updated:'Follow-up updated',task_completed:'Follow-up completed',task_reopened:'Follow-up reopened',
  note_added:'Note added',note_edited:'Note edited',person_updated:'Person context updated',company_created:'Company added',workspace_exported:'Workspace exported',invitation_cancelled:'Invitation cancelled',ownership_transferred:'Workspace ownership transferred',company_updated:'Company updated',
};
