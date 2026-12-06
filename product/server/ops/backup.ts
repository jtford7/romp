import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { DB, Transaction } from '../connectors/store.ts';
// Logical backup of every application table. Works through the ordinary pg driver, so it needs no
// pg_dump/Docker install and runs within free-tier database access. Supabase-managed auth data is not
// copied; only the user identifiers that application rows reference are recorded for restore checks.
export const BACKUP_SCHEMAS=['public','private'];
const MAGIC=Buffer.from('ROMPBK1\n');
export type TableManifest={name:string;rowCount:number;sha256:string};
export type Manifest={format:'romp-backup';formatVersion:1;createdAt:string;schemaFingerprint:string;tables:TableManifest[];identities:{id:string;email:string|null}[]};
export type Archive={manifest:Manifest;rows:Record<string,string[]>};
type TableInfo={oid:number;name:string};
const quote=(name:string)=>name.split('.').map(part=>`"${part.replaceAll('"','""')}"`).join('.');
const hashRows=(rows:string[])=>{const h=createHash('sha256');for(const row of rows)h.update(row).update('\n');return h.digest('hex');};

export async function schemaFingerprint(db:DB):Promise<string>{
 const r=await db.query<{line:string}>(`select n.nspname||'.'||c.relname||'.'||a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull||':'||a.attgenerated::text as line
  from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
  where n.nspname=any($1) and c.relkind in ('r','p') and a.attnum>0 and not a.attisdropped order by 1`,[BACKUP_SCHEMAS]);
 return hashRows(r.rows.map(x=>x.line));
}
// Parents before children, so inserts also succeed where trigger suppression is unavailable for FK checks.
async function tables(db:DB):Promise<TableInfo[]>{
 const list=(await db.query<{oid:number;name:string}>(`select c.oid::int as oid,n.nspname||'.'||c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname=any($1) and c.relkind in ('r','p') and not c.relispartition order by 2`,[BACKUP_SCHEMAS])).rows;
 const edges=(await db.query<{child:number;parent:number}>(`select conrelid::int as child,confrelid::int as parent from pg_constraint where contype='f' and conrelid<>confrelid`)).rows;
 const ordered:TableInfo[]=[];const placed=new Set<number>();
 while(ordered.length<list.length){
  const ready=list.filter(t=>!placed.has(t.oid)&&edges.every(e=>e.child!==t.oid||placed.has(e.parent)||!list.some(x=>x.oid===e.parent)));
  // A cycle falls back to name order; restore disables triggers, so deferred FK order is not required.
  for(const t of ready.length?ready:list.filter(t=>!placed.has(t.oid)).slice(0,1)){ordered.push(t);placed.add(t.oid);}
 }
 return ordered;
}
async function tableRows(db:DB,t:TableInfo):Promise<string[]>{
 const pk=(await db.query<{col:string}>(`select a.attname as col from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid=$1 and i.indisprimary order by array_position(i.indkey,a.attnum)`,[t.oid])).rows.map(r=>quote(r.col));
 // Canonical jsonb text; primary-key order makes the digest reproducible after restore.
 const order=pk.length?pk.join(','):'1';
 const r=await db.query<{row:string}>(`select to_jsonb(t)::text as row from ${quote(t.name)} t order by ${pk.length?order:'to_jsonb(t)::text'}`);
 return r.rows.map(x=>x.row);
}
async function referencedIdentities(db:DB):Promise<{id:string;email:string|null}[]>{
 if(!(await db.query<{ok:boolean}>("select to_regclass('auth.users') is not null as ok")).rows[0].ok)return [];
 const refs=(await db.query<{tbl:string;col:string}>(`select n.nspname||'.'||c.relname as tbl,a.attname as col from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
  join pg_attribute a on a.attrelid=k.conrelid and a.attnum=k.conkey[1] where k.contype='f' and k.confrelid='auth.users'::regclass and n.nspname=any($1) and array_length(k.conkey,1)=1`,[BACKUP_SCHEMAS])).rows;
 if(!refs.length)return [];
 const union=refs.map(r=>`select ${quote(r.col)}::uuid as id from ${quote(r.tbl)}`).join(' union ');
 return (await db.query<{id:string;email:string|null}>(`select u.id::text as id,u.email from auth.users u where u.id in (${union}) order by 1`)).rows;
}

export async function createBackup(tx:Transaction,now=new Date()):Promise<Archive>{
 return tx(async db=>{
  // One snapshot for every table: records and history reconcile as of a single instant.
  await db.query('set transaction isolation level repeatable read, read only');
  const schema=await schemaFingerprint(db);const rows:Record<string,string[]>={};const manifest:TableManifest[]=[];
  for(const t of await tables(db)){const data=await tableRows(db,t);rows[t.name]=data;manifest.push({name:t.name,rowCount:data.length,sha256:hashRows(data)});}
  return {manifest:{format:'romp-backup',formatVersion:1,createdAt:now.toISOString(),schemaFingerprint:schema,tables:manifest,identities:await referencedIdentities(db)},rows};
 });
}
export function sealArchive(archive:Archive,key:Uint8Array):Buffer{
 if(key.length!==32)throw new Error('Backup key must be 32 bytes.');
 const iv=randomBytes(12);const cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(MAGIC);
 const body=Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(archive)))),cipher.final()]);
 return Buffer.concat([MAGIC,iv,body,cipher.getAuthTag()]);
}
export function openArchive(file:Uint8Array,key:Uint8Array):Archive{
 const data=Buffer.from(file);
 if(key.length!==32)throw new Error('Backup key must be 32 bytes.');
 if(data.length<MAGIC.length+28||!data.subarray(0,MAGIC.length).equals(MAGIC))throw new Error('Not a Romp backup archive.');
 const iv=data.subarray(MAGIC.length,MAGIC.length+12);const tag=data.subarray(data.length-16);
 const decipher=createDecipheriv('aes-256-gcm',key,iv);decipher.setAAD(MAGIC);decipher.setAuthTag(tag);
 let plain:Buffer;try{plain=Buffer.concat([decipher.update(data.subarray(MAGIC.length+12,data.length-16)),decipher.final()]);}catch{throw new Error('Backup archive is damaged or the key is wrong.');}
 const archive=JSON.parse(gunzipSync(plain).toString()) as Archive;
 verifyArchive(archive);return archive;
}
export function verifyArchive(archive:Archive){
 if(archive.manifest?.format!=='romp-backup'||archive.manifest.formatVersion!==1)throw new Error('Unsupported backup format.');
 for(const t of archive.manifest.tables){const rows=archive.rows[t.name];if(!rows||rows.length!==t.rowCount||hashRows(rows)!==t.sha256)throw new Error(`Backup table failed verification: ${t.name}`);}
 if(Object.keys(archive.rows).length!==archive.manifest.tables.length)throw new Error('Backup contains unlisted tables.');
}
export const archiveDigest=(file:Uint8Array)=>createHash('sha256').update(file).digest('hex');

export type RestoreOptions={createIdentityStubs?:boolean;chunkSize?:number};
export async function restoreBackup(tx:Transaction,archive:Archive,options:RestoreOptions={}):Promise<{rowTotal:number}>{
 verifyArchive(archive);
 return tx(async db=>{
  if(await schemaFingerprint(db)!==archive.manifest.schemaFingerprint)throw new Error('Target schema differs from the backup. Apply the same migrations as the source, then restore.');
  const order=await tables(db);
  if(order.length!==archive.manifest.tables.length||order.some(t=>!(t.name in archive.rows)))throw new Error('Target tables differ from the backup.');
  for(const t of order){if((await db.query<{n:number}>(`select count(*)::int as n from (select 1 from ${quote(t.name)} limit 1) x`)).rows[0].n)throw new Error(`Restore target must be empty; ${t.name} has rows.`);}
  const ids=archive.manifest.identities;
  if(ids.length){
   const present=new Set((await db.query<{id:string}>('select id::text as id from auth.users where id=any($1::uuid[])',[ids.map(i=>i.id)])).rows.map(r=>r.id));
   const missing=ids.filter(i=>!present.has(i.id));
   if(missing.length&&!options.createIdentityStubs)throw new Error(`${missing.length} signed-in user identities are missing from the target. Restore Supabase Auth first, or use identity stubs for an isolated drill.`);
   for(const m of missing)await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[m.id,m.email]);
  }
  // Restored rows are historical facts: skip insert triggers (e.g. active-assignee checks) and FK re-checks.
  await db.query("set local session_replication_role = replica");
  let rowTotal=0;const size=options.chunkSize??500;
  for(const t of order){
   const cols=(await db.query<{col:string}>("select attname as col from pg_attribute where attrelid=$1 and attnum>0 and not attisdropped and attgenerated='' order by attnum",[t.oid])).rows.map(r=>quote(r.col)).join(',');
   const rows=archive.rows[t.name];
   for(let i=0;i<rows.length;i+=size){
    await db.query(`insert into ${quote(t.name)}(${cols}) overriding system value select ${cols} from jsonb_populate_recordset(null::${quote(t.name)},$1::jsonb)`,[`[${rows.slice(i,i+size).join(',')}]`]);
   }
   const seqs=(await db.query<{seq:string;col:string}>(`select pg_get_serial_sequence($1,attname) as seq,attname as col from pg_attribute where attrelid=$2 and attnum>0 and not attisdropped and pg_get_serial_sequence($1,attname) is not null`,[quote(t.name),t.oid])).rows;
   for(const s of seqs)await db.query(`select setval($1,coalesce((select max(${quote(s.col)}) from ${quote(t.name)}),0)+1,false)`,[s.seq]);
   rowTotal+=rows.length;
  }
  await db.query("set local session_replication_role = origin");
  const mismatch=await reconcile(db,archive);
  if(mismatch.length)throw new Error(`Restored data did not reconcile: ${mismatch.join(', ')}`);
  return {rowTotal};
 });
}
// Compares live tables with the manifest. Empty result means every row and value matches.
export async function reconcile(db:DB,archive:Archive):Promise<string[]>{
 const bad:string[]=[];
 for(const t of await tables(db)){const expected=archive.manifest.tables.find(m=>m.name===t.name);const rows=await tableRows(db,t);if(!expected||expected.rowCount!==rows.length||expected.sha256!==hashRows(rows))bad.push(t.name);}
 return bad;
}
export async function recordRun(tx:Transaction,kind:'backup'|'restore_drill',status:'succeeded'|'failed',fingerprint:string,digest:string|null,rowTotal:number,detail:string|null){
 await tx(db=>db.query('insert into private.backup_runs(kind,status,schema_fingerprint,archive_sha256,row_total,detail) values($1,$2,$3,$4,$5,$6)',[kind,status,fingerprint,digest,rowTotal,detail]));
}
