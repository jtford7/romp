import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Pool } from 'pg';
import type { DB, Transaction } from '../connectors/store.ts';
import { archiveDigest, createBackup, openArchive, recordRun, restoreBackup, schemaFingerprint, sealArchive } from './backup.ts';
import { checkAndNotify, evaluate, healthStatus, webhookNotifier } from './health.ts';
// Usage (from product/, settings in .env.server):
//   npm run ops -- backup <file>      encrypted snapshot of DATABASE_URL
//   npm run ops -- verify <file>      decrypt and check every table digest offline
//   npm run ops -- restore <file>     restore into an EMPTY ROMP_RESTORE_DATABASE_URL and reconcile
//   npm run ops -- health             print current alerts and send state changes
const required=(key:string)=>{const value=process.env[key];if(!value)throw new Error(`Missing setting: ${key}`);return value;};
const backupKey=()=>{const key=new Uint8Array(Buffer.from(required('ROMP_BACKUP_KEY_BASE64'),'base64'));if(key.length!==32)throw new Error('ROMP_BACKUP_KEY_BASE64 must encode 32 bytes.');return key;};
function connect(url:string){
 const pool=new Pool({connectionString:url,max:2});
 const tx:Transaction=async work=>{const client=await pool.connect();try{await client.query('begin');const value=await work(client as DB);await client.query('commit');return value;}catch(e){await client.query('rollback');throw e;}finally{client.release();}};
 return {pool,tx};
}
const [command,file]=process.argv.slice(2);
try{
 if(command==='backup'){
  if(!file)throw new Error('Name the output file.');if(existsSync(file))throw new Error('Refusing to overwrite an existing backup file.');
  const {pool,tx}=connect(required('DATABASE_URL'));
  try{
   const archive=await createBackup(tx);const sealed=sealArchive(archive,backupKey());
   writeFileSync(file,sealed,{mode:0o600});
   openArchive(readFileSync(file),backupKey());
   const total=archive.manifest.tables.reduce((s,t)=>s+t.rowCount,0);const digest=archiveDigest(sealed);
   await recordRun(tx,'backup','succeeded',archive.manifest.schemaFingerprint,digest,total,null);
   console.log(`Backup written and verified: ${archive.manifest.tables.length} tables, ${total} rows, sha256 ${digest}. Copy it off this machine.`);
  }catch(e){await recordRun(tx,'backup','failed','unknown',null,0,'Backup failed.').catch(()=>{});throw e;}finally{await pool.end();}
 }else if(command==='verify'){
  if(!file)throw new Error('Name the backup file.');
  const archive=openArchive(readFileSync(file),backupKey());
  console.log(`Backup verified: created ${archive.manifest.createdAt}, ${archive.manifest.tables.length} tables, ${archive.manifest.tables.reduce((s,t)=>s+t.rowCount,0)} rows, schema ${archive.manifest.schemaFingerprint.slice(0,12)}.`);
 }else if(command==='restore'){
  if(!file)throw new Error('Name the backup file.');
  const target=required('ROMP_RESTORE_DATABASE_URL');
  if(target===process.env.DATABASE_URL)throw new Error('Restore target must differ from DATABASE_URL. Restore into an isolated database, verify it, then switch over deliberately.');
  const raw=readFileSync(file);const archive=openArchive(raw,backupKey());
  const {pool,tx}=connect(target);
  try{
   const {rowTotal}=await restoreBackup(tx,archive,{createIdentityStubs:process.env.ROMP_RESTORE_IDENTITY_STUBS==='1'});
   await recordRun(tx,'restore_drill','succeeded',await tx(schemaFingerprint),archiveDigest(raw),rowTotal,null);
   console.log(`Restore reconciled: ${rowTotal} rows across ${archive.manifest.tables.length} tables match the backup.`);
  }finally{await pool.end();}
  // Record the drill on the source as well, so its health check sees a recent restore exercise.
  if(process.env.DATABASE_URL){const source=connect(process.env.DATABASE_URL);try{await recordRun(source.tx,'restore_drill','succeeded',archive.manifest.schemaFingerprint,archiveDigest(raw),archive.manifest.tables.reduce((s,t)=>s+t.rowCount,0),null);}finally{await source.pool.end();}}
 }else if(command==='health'){
  const {pool,tx}=connect(required('DATABASE_URL'));
  try{
   const alerts=await tx(db=>evaluate(db));
   console.log(`Status: ${healthStatus(alerts)}`);for(const a of alerts)console.log(`- ${a.severity}: ${a.summary}`);
   await checkAndNotify(tx,webhookNotifier(process.env.ROMP_ALERT_WEBHOOK_URL));
  }finally{await pool.end();}
 }else throw new Error('Commands: backup <file> | verify <file> | restore <file> | health');
}catch(e){console.error(e instanceof Error?e.message:'Operation failed.');process.exitCode=1;}
