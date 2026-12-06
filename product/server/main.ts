import { createServer } from 'node:http';
import { Pool } from 'pg';
import { createClient } from '@supabase/supabase-js';
import { importVaultKey } from './security/token-vault.ts';
import { ConnectionsService } from './connectors/service.ts';
import { requireAdmin, enqueue, type Actor, type DB, type Transaction } from './connectors/store.ts';
import { runOne, schedule } from './connectors/worker.ts';
import { connectorCatalog, type ConnectorId } from '../src/connectors/catalog.ts';
import { assertCompatibleSchema, checkAndNotify, evaluate, healthStatus, webhookNotifier } from './ops/health.ts';
const required=(key:string)=>{const value=process.env[key];if(!value)throw new Error(`Missing server setting: ${key}`);return value;};
const appOrigin=new URL(required('ROMP_APP_ORIGIN')).origin;
const redirectUri=`${appOrigin}/connect-callback.html`;
const pool=new Pool({connectionString:required('DATABASE_URL'),max:5});
const tx:Transaction=async work=>{const client=await pool.connect();try{await client.query('begin');const value=await work(client as DB);await client.query('commit');return value;}catch(e){await client.query('rollback');throw e;}finally{client.release();}};
// Refuse to start against a database missing this release's migrations (see phase-5 rollback runbook).
await tx(assertCompatibleSchema);
const keys=new Map([['v1',await importVaultKey(new Uint8Array(Buffer.from(required('ROMP_VAULT_KEY_BASE64'),'base64')))]]);
const enabled=(process.env.ROMP_ENABLED_CONNECTORS??'').split(',').filter((x):x is ConnectorId=>connectorCatalog.some(c=>c.id===x));
const service=new ConnectionsService(tx,{clientId:required('GOOGLE_CONNECTOR_CLIENT_ID'),clientSecret:required('GOOGLE_CONNECTOR_CLIENT_SECRET'),redirectUri,keyVersion:'v1',keys,enabled});
const auth=createClient(required('SUPABASE_URL'),required('SUPABASE_PUBLISHABLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
async function actorFor(header:string|undefined):Promise<Actor>{
 if(!header?.startsWith('Bearer '))throw new Error('access_denied');
 const token=header.slice(7);const {data,error}=await auth.auth.getUser(token);
 if(error||!data.user)throw new Error('access_denied');
 // getUser verifies this exact token remotely before we read its session claim.
 const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());
 if(typeof claims.session_id!=='string'||!claims.session_id)throw new Error('access_denied');
 return {userId:data.user.id,sessionId:claims.session_id};
}
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');res.setHeader('X-Content-Type-Options','nosniff');
 // Loopback-only liveness for a local monitor. Reports alert keys, never workspace data.
 if(req.method==='GET'&&req.url==='/healthz'){
  try{const alerts=await tx(db=>evaluate(db));res.end(JSON.stringify({status:healthStatus(alerts),alerts:alerts.map(a=>a.key)}));}
  catch{res.statusCode=503;res.end(JSON.stringify({status:'down'}));}
  return;
 }
 try{
  if(req.method!=='POST'||req.headers.origin!==appOrigin||!req.headers['content-type']?.startsWith('application/json')){res.statusCode=403;res.end(JSON.stringify({error:'Request not allowed.'}));return;}
  const actor=await actorFor(req.headers.authorization);let raw='';
  for await(const chunk of req){raw+=chunk.toString();if(Buffer.byteLength(raw)>16384)throw new Error('Request too large');}
  const body=JSON.parse(raw);const workspace=String(body.workspaceId??'');const id=String(body.connectionId??'');
  let result:unknown;
  switch(req.url){
   case '/api/connections/catalog': result={enabled};break;
   case '/api/connections/begin': result=await service.begin(workspace,actor,body.connector,body.connectionId);break;
   case '/api/connections/callback': result=await service.callback(actor,body.state,body.code,Boolean(body.denied));break;
   case '/api/connections/resources': result=await service.listResources(workspace,actor,id);break;
   case '/api/connections/confirm': await service.confirm(workspace,actor,id,body.selection,body.shared);result={ok:true};break;
   case '/api/connections/disconnect': result=await service.disconnect(workspace,actor,id,body.erase===true);break;
   case '/api/connections/retry': await tx(async db=>{await requireAdmin(db,workspace,actor);const c=await db.query("select id from public.connections where id=$1 and workspace_id=$2 and status in ('connected','stale','failed') for update",[id,workspace]);if(!c.rows.length)throw new Error('access_denied');await enqueue(db,id,true);});result={ok:true};break;
   default:res.statusCode=404;result={error:'Not found'};
  }
  res.end(JSON.stringify(result));
 }catch(error){
  const message=error instanceof Error?error.message:'';
  // Only application-authored messages reach the browser. Provider/SQL errors may contain sensitive data.
  const safe=['access_denied','Authorization expired or was already used.','Google authorization was not completed.','Google did not grant all required permissions.','Unable to verify the selected Google account.','Reconnect using the original Google account.','Offline access was not granted. Start authorization again.','Confirm workspace-wide sharing.','Select resources from the authorized account.','Reconnect with the original resource selection.','Reconnect your Google account.','Invalid import window','Select distinct calendars','Select an incoming label'];
  res.statusCode=message==='access_denied'?403:400;res.end(JSON.stringify({error:safe.includes(message)?message:'The connection request could not be completed. Please try again.'}));
 }
});
server.requestTimeout=30000;
server.listen(Number(process.env.ROMP_CONNECTOR_PORT??8787),'127.0.0.1',()=>console.log('Romp connector server ready on loopback.'));
let running=false;
const timer=setInterval(async()=>{if(running)return;running=true;try{await schedule(tx);for(let i=0;i<10&&await runOne(service);i++){/* bounded batch */}}catch{console.error('Connector worker unavailable; check database and server configuration.');}finally{running=false;}},5000);
const notify=webhookNotifier(process.env.ROMP_ALERT_WEBHOOK_URL);
let checking=false,databaseDown=false;
// Database outages cannot be stored in alert_state, so this process deduplicates them in memory.
const runChecks=async()=>{if(checking)return;checking=true;try{await checkAndNotify(tx,notify);if(databaseDown){databaseDown=false;await notify('RESOLVED: database.unreachable');}}catch{if(!databaseDown){databaseDown=true;await notify('CRITICAL: Romp health check could not reach the database.');}}finally{checking=false;}};
const healthTimer=setInterval(()=>{void runChecks();},60000);void runChecks();
async function stop(){clearInterval(timer);clearInterval(healthTimer);server.close();await pool.end();}
process.on('SIGTERM',()=>{void stop();});process.on('SIGINT',()=>{void stop();});
