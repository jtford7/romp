import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
function validConfig() {
  if (!url || !key) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname));
  } catch { return false; }
}
export const client = validConfig() ? createClient(url!, key!, {
  auth: { flowType: 'pkce', detectSessionInUrl: typeof location === 'undefined' || location.pathname !== '/connect-callback.html', persistSession: true },
}) : null;

export type Workspace = { id: string; name: string; time_zone: string };
export type Membership = { user_id: string; display_name: string; role: 'owner' | 'admin' | 'member'; status: string; version: number };
export type Activity = { id: string; event_type: string; recorded_at: string };

export function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message :
    typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : '';
  if (/access_denied|not authorized|permission denied/i.test(message)) return 'You no longer have permission. Refresh your workspaces or ask an administrator.';
  if (/conflict/i.test(message)) return 'This record changed. Refresh and review it before trying again.';
  if (/invalid invitation/i.test(message)) return 'This invitation is expired, already used, or belongs to another email address.';
  if (/owner protected/i.test(message)) return 'Owner access cannot be changed here.';
  if (/complete follow-up or explain closure/.test(message)) return 'Complete the follow-up tasks or explain why no further follow-up is needed before closing.';
  if (/assignee must be|task requires/.test(message)) return 'Choose an active teammate and provide a follow-up title and due date.';
  if (/reopen inquiry/.test(message)) return 'Reopen the inquiry before adding or reopening a follow-up.';
  if (/completion note required/.test(message)) return 'Add a completion note describing what was done.';
  if (/record not found/.test(message)) return 'This record is unavailable in your workspace. Return to the list and refresh.';
  if (/Failed to fetch|NetworkError/i.test(message)) return 'Romp could not reach the service. Check your connection and try again.';
  return 'The action could not be completed. Check your entries and try again.';
}
