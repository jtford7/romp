import { existsSync, writeFileSync } from 'node:fs';
import { Pool } from 'pg';
import type { DB, Transaction } from '../connectors/store.ts';
import type { Selection } from '../connectors/contract.ts';
import { ConnectionsService, type CredentialRow } from '../connectors/service.ts';
import { CalendarAdapter, GmailAdapter, googleGet } from '../connectors/google.ts';
import { importVaultKey } from '../security/token-vault.ts';
import { MILESTONES, onboardingReport } from './onboarding.ts';
import { buildLedger, effectiveSelection, nativeLedger, sourceSnapshot, toCsv } from './ledger.ts';
// Usage (from product/, settings in .env.server). Reads Google and Romp; the only write is the normal
// encrypted access-token refresh when the stored token has expired.
//   npm run qualify -- source <connectionId> [ledger.csv]   reconcile a connection's live source with Romp
//   npm run qualify -- native <workspaceId> [ledger.csv]    inquiry/follow-up coverage for a workspace
//   npm run qualify -- onboarding [since-date] [report.csv] self-service funnel and hosting capacity, all workspaces
// Exit code 0 only when the ledger passes.
const required=(key:string)=>{const value=process.env[key];if(!value)throw new Error(`Missing setting: ${key}`);return value;};
const [command,id,out]=process.argv.slice(2);
const pool=new Pool({connectionString:required('DATABASE_URL'),max:2});
const tx:Transaction=async work=>{const client=await pool.connect();try{await client.query('begin');const value=await work(client as DB);await client.query('commit');return value;}catch(e){await client.query('rollback');throw e;}finally{client.release();}};
const save=(rows:Record<string,unknown>[])=>{if(!out)return;if(existsSync(out))throw new Error('Refusing to overwrite an existing ledger file.');writeFileSync(out,toCsv(rows),{mode:0o600});console.log(`Ledger rows written to ${out}. It contains record identifiers; keep it with qualification evidence only.`);};
try{
 if(command==='onboarding'){
  if(id&&!Number.isFinite(Date.parse(id)))throw new Error('Give the start date as YYYY-MM-DD.');
  const report=await tx(db=>onboardingReport(db,{since:id}));const s=report.summary;
  console.log(`Workspaces ${s.workspaces}. Reached each milestone without help from us:`);
  for(const [name,count] of Object.entries(s.reached))console.log(`- ${name}: ${count} (median ${s.medianHours[name]??'n/a'} h after creation)`);
  console.log(`Database ${Math.round(s.databaseBytes/1048576)} MB; median workspace ~${s.medianWorkspaceBytes===null?'n/a':Math.ceil(s.medianWorkspaceBytes/1024)+' KB'}; rough capacity at 80% of 500 MB: ${s.estimatedWorkspaceCapacity??'n/a'} workspaces like these.`);
  save(report.rows.map(r=>({workspace:r.workspace,createdAt:r.createdAt,bytes:r.bytes,...Object.fromEntries(MILESTONES.map(([m])=>[`hours_to_${m}`,r.hoursTo[m]??null]))})));
 }else if(!id||!/^[0-9a-f-]{36}$/i.test(id))throw new Error('Supply a connection or workspace UUID.');
 else if(command==='source'){
  const keys=new Map([['v1',await importVaultKey(new Uint8Array(Buffer.from(required('ROMP_VAULT_KEY_BASE64'),'base64')))]]);
  const service=new ConnectionsService(tx,{clientId:required('GOOGLE_CONNECTOR_CLIENT_ID'),clientSecret:required('GOOGLE_CONNECTOR_CLIENT_SECRET'),redirectUri:`${new URL(required('ROMP_APP_ORIGIN')).origin}/connect-callback.html`,keyVersion:'v1',keys,enabled:[]});
  const row=await tx(async db=>(await db.query<CredentialRow&{selection:Selection}>(`select c.*,s.encrypted_tokens,s.key_version,s.external_account_id,s.selection from public.connections c join private.connection_credentials s on s.connection_id=c.id where c.id=$1 and c.status in ('connected','stale','failed') and s.selection is not null`,[id])).rows[0]);
  if(!row)throw new Error('No active connection with a confirmed selection has that ID.');
  const get=googleGet(await service.token(row));
  const adapter=row.provider==='gmail'?new GmailAdapter(get,row.external_account_id):new CalendarAdapter(get);
  const source=await sourceSnapshot(adapter,id,effectiveSelection(row.selection));
  const ledger=await tx(db=>buildLedger(db,id,source));
  const s=ledger.summary;
  console.log(`${ledger.provider} ledger at ${ledger.checkedAt} (last successful sync ${ledger.lastSuccessfulSync??'never'})`);
  console.log(`Source records ${s.sourceRecords}: reconciled ${s.reconciled}, missing ${s.missing}, outdated ${s.outdated}, pending ${s.pending}, extra in Romp ${s.extra}, duplicates ${s.duplicates}.`);
  console.log(`Sync delay seconds: p50 ${s.delayP50??'n/a'}, p95 ${s.delayP95??'n/a'}, max ${s.delayMax??'n/a'}.`);
  console.log(s.passed?'PASS: every in-scope source record reconciles.':s.pending&&!s.missing&&!s.outdated&&!s.extra&&!s.duplicates?'WAIT: source changed after the last sync. Run again after the next completed sync.':'FAIL: investigate rows that are not reconciled.');
  save(ledger.rows);process.exitCode=s.passed?0:1;
 }else if(command==='native'){
  const ledger=await tx(db=>nativeLedger(db,id));const s=ledger.summary;
  console.log(`Inquiries ${s.inquiries}: without person ${s.withoutPerson}, open without follow-up ${s.withoutFollowUp}, person corrections ${s.corrections}.`);
  console.log(`Open follow-ups ${s.openTasks}; active owner and due date on ${Math.round(s.ownerDateCoverage*100)}%.`);
  save(ledger.rows);process.exitCode=s.withoutFollowUp||s.ownerDateCoverage<1?1:0;
 }else throw new Error('Commands: source <connectionId> [file] | native <workspaceId> [file] | onboarding [since] [file]');
}catch(e){console.error(e instanceof Error?e.message:'Qualification check failed.');process.exitCode=1;}
finally{await pool.end();}
