// @vitest-environment jsdom
import { afterEach,expect,test,vi } from 'vitest';
const createClient=vi.hoisted(()=>vi.fn(()=>({auth:{}})));
vi.mock('@supabase/supabase-js',()=>({createClient}));
afterEach(()=>{vi.unstubAllEnvs();vi.resetModules();createClient.mockClear();history.replaceState({},'','/');});
async function load(path:string){vi.stubEnv('VITE_SUPABASE_URL','http://127.0.0.1:54321');vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY','synthetic-public-key');history.replaceState({},'',path);await import('../src/client');}
test('tool-authorization callback cannot be consumed as a Supabase sign-in code',async()=>{await load('/connect-callback.html?code=google-connector-code&state=synthetic-state');expect(createClient).toHaveBeenCalledWith(expect.any(String),expect.any(String),{auth:expect.objectContaining({detectSessionInUrl:false,persistSession:true})});});
test('ordinary identity sign-in retains Supabase PKCE callback handling',async()=>{await load('/?code=supabase-sign-in-code');expect(createClient).toHaveBeenCalledWith(expect.any(String),expect.any(String),{auth:expect.objectContaining({detectSessionInUrl:true,flowType:'pkce'})});});
