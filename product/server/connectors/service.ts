import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { OAuth2Client, CodeChallengeMethod } from 'google-auth-library';
import { connectorCatalog, type ConnectorId } from '../../src/connectors/catalog.ts';
import { validateSelection, type Selection } from './contract.ts';
import { googleGet, resources } from './google.ts';
import { audit, enqueue, removeImported, requireAdmin, type Actor, type DB, type Transaction } from './store.ts';
import { openTokens, sealTokens, mergeRefreshedTokens, type Keyring, type TokenEnvelope, type TokenMaterial } from '../security/token-vault.ts';
export type Config={clientId:string;clientSecret:string;redirectUri:string;keyVersion:string;keys:Keyring;enabled:ConnectorId[]};
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const encode=(e:TokenEnvelope)=>({keyVersion:e.keyVersion,sealed:Buffer.from(e.sealed).toString('base64')});
const decode=(e:{keyVersion:string;sealed:string}):TokenEnvelope=>({keyVersion:e.keyVersion,sealed:new Uint8Array(Buffer.from(e.sealed,'base64'))});
export type CredentialRow=Record<string,unknown>&{id:string;workspace_id:string;connected_by:string;provider:ConnectorId;status:string;encrypted_tokens:Uint8Array;key_version:string;external_account_id:string;selection:Selection|null;account_label:string;version:number};
export class ConnectionsService {
 constructor(readonly tx:Transaction,readonly config:Config) {}
 oauth(){return new OAuth2Client(this.config.clientId,this.config.clientSecret,this.config.redirectUri);}
 async begin(workspace:string,actor:Actor,connector:ConnectorId,reconnect?:string){
  if(!this.config.enabled.includes(connector))throw new Error('Connector is not enabled for this environment.');
  const item=connectorCatalog.find(c=>c.id===connector);if(!item)throw new Error('Invalid connector');
  const client=this.oauth();const pkce=await client.generateCodeVerifierAsync();
  const state=randomBytes(32).toString('base64url');const id=reconnect??randomUUID();
  const envelope=await sealTokens({accessToken:pkce.codeVerifier,expiresAt:new Date(Date.now()+600000).toISOString()},{workspaceId:workspace,connectionId:id},this.config.keyVersion,this.config.keys);
  await this.tx(async db=>{
   await requireAdmin(db,workspace,actor);
   if(reconnect){const c=await db.query('select id from public.connections where id=$1 and workspace_id=$2 and provider=$3 for update',[id,workspace,connector]);if(!c.rows.length)throw new Error('access_denied');}
   await db.query(`insert into private.connector_oauth(state_hash,workspace_id,user_id,session_id,connector,connection_id,verifier) values($1,$2,$3,$4,$5,$6,$7)`,[digest(state),workspace,actor.userId,actor.sessionId,connector,id,JSON.stringify(encode(envelope))]);
  });
  return {url:client.generateAuthUrl({access_type:'offline',prompt:'consent select_account',scope:['openid','email',...item.requiredScopes],state,nonce:digest(state),code_challenge:pkce.codeChallenge,code_challenge_method:CodeChallengeMethod.S256,include_granted_scopes:false})};
 }
 async callback(actor:Actor,state:string,code:string|undefined,denied=false){
  if(!state||state.length>200)throw new Error('Invalid authorization state');
  // Consume even on denial. A failed exchange requires a fresh authorization flow.
  const row=await this.tx(async db=>{
   const result=await db.query<Record<string,unknown>&{workspace_id:string;connection_id:string;connector:ConnectorId;verifier:{keyVersion:string;sealed:string}}>(`update private.connector_oauth set consumed_at=now() where state_hash=$1 and user_id=$2 and session_id=$3 and consumed_at is null and expires_at>now() returning *`,[digest(state),actor.userId,actor.sessionId]);
   const r=result.rows[0];if(!r)throw new Error('Authorization expired or was already used.');
   await requireAdmin(db,r.workspace_id,actor);return r;
  });
  if(denied||!code)throw new Error('Google authorization was not completed.');
  const client=this.oauth();const binding={workspaceId:row.workspace_id,connectionId:row.connection_id};
  const verifier=await openTokens(decode(row.verifier),binding,this.config.keys);
  const {tokens}=await client.getToken({code,codeVerifier:verifier.accessToken,redirect_uri:this.config.redirectUri});
  const scopes=(tokens.scope??'').split(/\s+/);
  const required=connectorCatalog.find(c=>c.id===row.connector)!.requiredScopes;
  if(!required.every(s=>scopes.includes(s))||!tokens.access_token||!tokens.id_token||!tokens.expiry_date)throw new Error('Google did not grant all required permissions.');
  const payload=(await client.verifyIdToken({idToken:tokens.id_token,audience:this.config.clientId})).getPayload();
  if(!payload?.sub||!payload.email||!payload.email_verified||(payload as unknown as {nonce:string}).nonce!==digest(state))throw new Error('Unable to verify the selected Google account.');
  const material:TokenMaterial={accessToken:tokens.access_token,refreshToken:tokens.refresh_token??undefined,expiresAt:new Date(tokens.expiry_date).toISOString()};
  const envelope=await sealTokens(material,binding,this.config.keyVersion,this.config.keys);
  await this.tx(async db=>{
   await requireAdmin(db,row.workspace_id,actor);
   const previous=await db.query<{external_account_id:string;encrypted_tokens:Uint8Array;key_version:string}>(`select s.external_account_id,s.encrypted_tokens,s.key_version from public.connections c join private.connection_credentials s on s.connection_id=c.id where c.id=$1 for update of c`,[row.connection_id]);
   if(previous.rows[0]&&previous.rows[0].external_account_id!==payload.sub)throw new Error('Reconnect using the original Google account.');
   let sealed=envelope;
   if(!material.refreshToken&&previous.rows[0]){
    const p=previous.rows[0];const old=await openTokens({keyVersion:p.key_version,sealed:new Uint8Array(p.encrypted_tokens)},binding,this.config.keys);
    sealed=await sealTokens(mergeRefreshedTokens(old,material),binding,this.config.keyVersion,this.config.keys);
   } else if(!material.refreshToken)throw new Error('Offline access was not granted. Start authorization again.');
   await db.query(`insert into public.connections(id,workspace_id,provider,adapter_version,connected_by,status,account_label) values($1,$2,$3,'1',$4,'pending',$5)
    on conflict(id) do update set status='pending',connected_by=excluded.connected_by,account_label=excluded.account_label,last_error=null,sharing_confirmed_at=null,version=connections.version+1,updated_at=now()`,[row.connection_id,row.workspace_id,row.connector,actor.userId,payload.email]);
   await db.query(`insert into private.connection_credentials(connection_id,encrypted_tokens,key_version,expires_at,external_account_id,granted_scopes) values($1,$2,$3,$4,$5,$6)
    on conflict(connection_id) do update set encrypted_tokens=excluded.encrypted_tokens,key_version=excluded.key_version,expires_at=excluded.expires_at,granted_scopes=excluded.granted_scopes,sharing_confirmed_at=null,checkpoint=null`,[row.connection_id,Buffer.from(sealed.sealed),sealed.keyVersion,material.expiresAt,payload.sub,scopes]);
   await db.query("update private.sync_jobs set status='failed',lease_token=null,sanitized_failure='Authorization changed.' where connection_id=$1 and status in ('pending','processing','retry_scheduled')",[row.connection_id]);
   await audit(db,row.workspace_id,actor.userId,'connection_authorized',row.connection_id);
  });
  return {connectionId:row.connection_id,workspaceId:row.workspace_id};
 }
 async load(db:DB,workspace:string,actor:Actor,id:string):Promise<CredentialRow>{
  await requireAdmin(db,workspace,actor);
  const r=await db.query<CredentialRow>('select c.*,s.encrypted_tokens,s.key_version,s.external_account_id,s.selection from public.connections c join private.connection_credentials s on s.connection_id=c.id where c.id=$1 and c.workspace_id=$2 for update of c',[id,workspace]);
  if(!r.rows[0])throw new Error('access_denied');return r.rows[0];
 }
 async token(row:CredentialRow):Promise<string>{
  const binding={workspaceId:row.workspace_id,connectionId:row.id};
  const previous=await openTokens({keyVersion:row.key_version,sealed:new Uint8Array(row.encrypted_tokens)},binding,this.config.keys);
  if(Date.parse(previous.expiresAt)>Date.now()+60000)return previous.accessToken;
  if(!previous.refreshToken)throw new Error('Reconnect your Google account.');
  const client=this.oauth();client.setCredentials({refresh_token:previous.refreshToken});
  const {credentials}=await client.refreshAccessToken();
  if(!credentials.access_token||!credentials.expiry_date)throw new Error('Reconnect your Google account.');
  const material=mergeRefreshedTokens(previous,{accessToken:credentials.access_token,refreshToken:credentials.refresh_token??undefined,expiresAt:new Date(credentials.expiry_date).toISOString()});
  const sealed=await sealTokens(material,binding,this.config.keyVersion,this.config.keys);
  // Compare-and-swap prevents a late refresh from replacing a reconnect or disconnect.
  await this.tx(async db=>{await db.query(`update private.connection_credentials s set encrypted_tokens=$2,key_version=$3,expires_at=$4 where connection_id=$1 and encrypted_tokens=$5 and exists(select 1 from public.connections c where c.id=s.connection_id and c.status not in ('disconnected','suspended'))`,[row.id,Buffer.from(sealed.sealed),sealed.keyVersion,material.expiresAt,Buffer.from(row.encrypted_tokens)]);});
  return material.accessToken;
 }
 async listResources(workspace:string,actor:Actor,id:string){
  const row=await this.tx(db=>this.load(db,workspace,actor,id));
  if(['disconnected','suspended'].includes(row.status))throw new Error('Reconnect your Google account.');
  const available=await resources(googleGet(await this.token(row)),row.provider);
  await this.tx(db=>this.load(db,workspace,actor,id));
  return {resources:available,selection:row.selection,account:row.account_label,connector:row.provider,version:row.version};
 }
 async confirm(workspace:string,actor:Actor,id:string,selection:Selection,shared:boolean){
  if(shared!==true)throw new Error('Confirm workspace-wide sharing.');validateSelection(selection);
  const available=await this.listResources(workspace,actor,id);
  if(available.connector!==selection.connector)throw new Error('Wrong connector');
  const ids=selection.connector==='gmail'?[selection.labelId]:selection.calendarIds;
  if(!ids.every(id=>available.resources.some(r=>r.id===id)))throw new Error('Select resources from the authorized account.');
  // Reconnection keeps the original resource boundary. New boundaries use a separate connection.
  if(available.selection){const old=available.selection;const oldIds=old.connector==='gmail'?[old.labelId]:old.calendarIds;if(JSON.stringify([...oldIds].sort())!==JSON.stringify([...ids].sort()))throw new Error('Reconnect with the original resource selection.');}
  await this.tx(async db=>{
   const row=await this.load(db,workspace,actor,id);if(row.version!==available.version)throw new Error('Connection changed. Reload and try again.');if(row.status!=='pending')throw new Error('Start authorization before confirming sharing.');
   await db.query('update private.connection_credentials set selection=$2,sharing_confirmed_at=now(),checkpoint=null where connection_id=$1',[id,JSON.stringify(selection)]);
   await db.query("update public.connections set status='connected',sharing_confirmed_at=now(),last_error=null,updated_at=now(),version=version+1 where id=$1",[id]);
   await enqueue(db,id,true);await audit(db,workspace,actor.userId,'connection_sharing_confirmed',id);
  });
 }
 async disconnect(workspace:string,actor:Actor,id:string,erase:boolean){
  const row=await this.tx(async db=>{
   const r=await this.load(db,workspace,actor,id);
   await db.query("update public.connections set status='disconnected',last_error=null,updated_at=now(),version=version+1 where id=$1",[id]);
   await db.query("update private.sync_jobs set status='failed',lease_token=null,sanitized_failure='Connection disconnected.' where connection_id=$1 and status in ('pending','processing','retry_scheduled')",[id]);
   if(erase)await removeImported(db,id);
   await audit(db,workspace,actor.userId,erase?'connection_data_deleted':'connection_disconnected',id);return r;
  });
  let revoked=false;
  try{const tokens=await openTokens({keyVersion:row.key_version,sealed:new Uint8Array(row.encrypted_tokens)},{workspaceId:workspace,connectionId:id},this.config.keys);await this.oauth().revokeToken(tokens.refreshToken??tokens.accessToken);revoked=true;}catch{/* Report a safe recovery action; never persist provider error payloads. */}
  // Retain encrypted account identity/selection for safe reconnect, destroy credential material.
  await this.tx(async db=>{await db.query("update private.connection_credentials set encrypted_tokens='\\x'::bytea,checkpoint=null where connection_id=$1 and exists(select 1 from public.connections where id=$1 and status='disconnected')",[id]);});
  return {revoked};
 }
}
