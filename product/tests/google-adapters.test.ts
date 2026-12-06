import { describe, expect, test } from 'vitest';
import { CalendarAdapter, GmailAdapter, ProviderError, googleGet, resources, type GoogleGet } from '../server/connectors/google';
import type { Selection, SyncRequest } from '../server/connectors/contract';
const gmail:Selection={connector:'gmail',labelId:'INBOX',from:'2026-09-08T00:00:00Z',until:'2026-10-08T00:00:00Z'};
const calendar:Selection={connector:'google-calendar',calendarIds:['calendar/a','second'],from:gmail.from,until:gmail.until};
const request=(selection:Selection,extra:Partial<SyncRequest>={}):SyncRequest=>({connectionId:'c',selection,checkpoint:null,pageToken:null,signal:new AbortController().signal,...extra});
const message={id:'m',threadId:'thread',historyId:'18446744073709551615',internalDate:String(Date.parse('2026-10-07T12:00:00Z')),labelIds:['INBOX'],snippet:'x'.repeat(600),payload:{headers:[{name:'Subject',value:'<script>subject</script>'},{name:'Bcc',value:'secret@example.test'},{name:'From',value:'"Last, First" <sender@example.test>'},{name:'To',value:'"Doe, Jane" <jane@example.test>'}],body:{data:'PRIVATE BODY'},parts:[{body:{attachmentId:'PRIVATE ATTACHMENT'}}]}};
function fake(routes:(path:string,query:Record<string,string>)=>unknown):GoogleGet{return async<T>(path:string,query:Record<string,string>={})=>routes(path,query) as T;}
describe('Google adapters',()=>{
 test('calendar pagination stays within selected resources; preserves all-day, zones, recurrence and ID-only cancellation',async()=>{
  const calls:{path:string;query:Record<string,string>}[]=[];
  const adapter=new CalendarAdapter(fake((path,query)=>{calls.push({path,query});return {timeZone:'America/New_York',items:query.pageToken?[{id:'cancel',status:'cancelled'}]:[{id:'event',etag:'v1',summary:'Visit',description:'EXCLUDED',location:'EXCLUDED',status:'confirmed',start:{date:'2026-10-07'},end:{date:'2026-10-08'},recurringEventId:'parent',originalStartTime:{date:'2026-10-07'},attendees:[{email:'A@EXAMPLE.TEST'}]}],nextPageToken:query.pageToken?undefined:'page2'};}));
  const first=await adapter.readPage(request(calendar));expect(first.nextPageToken).toBe(JSON.stringify({index:0,page:'page2'}));
  expect(first.changes[0]).toMatchObject({context:{start:{kind:'all-day',date:'2026-10-07'},end:{kind:'all-day',date:'2026-10-08'},calendarTimeZone:'America/New_York',recurringEventId:'parent',attendeeEmails:['a@example.test']}});
  expect(JSON.stringify(first)).not.toContain('EXCLUDED');
  const second=await adapter.readPage(request(calendar,{pageToken:first.nextPageToken}));expect(second.changes[0]).toMatchObject({operation:'remove',reason:'cancelled',source:{objectId:'cancel'}});expect(second.nextPageToken).toBe(JSON.stringify({index:1}));
  expect(calls[0].path).toContain('calendar%2Fa');expect(calls[0].query).toMatchObject({singleEvents:'true',showDeleted:'true',timeMin:calendar.from,timeMax:calendar.until});expect(calls[0].query).not.toHaveProperty('syncToken');
 });
 test('timed events preserve daylight-saving offsets and original time zones',async()=>{
  const adapter=new CalendarAdapter(fake(()=>({items:[{id:'e',start:{dateTime:'2026-11-01T01:30:00-04:00',timeZone:'America/New_York'},end:{dateTime:'2026-11-01T01:30:00-05:00',timeZone:'America/New_York'}}],timeZone:'America/New_York'})));
  const page=await adapter.readPage(request(calendar));expect(page.changes[0]).toMatchObject({context:{start:{kind:'timed',dateTime:'2026-11-01T01:30:00-04:00'},end:{dateTime:'2026-11-01T01:30:00-05:00'}}});
 });
 test('Gmail backfill captures a pre-list checkpoint and excludes raw bodies, attachments, Bcc and arbitrary headers',async()=>{
  const calls:string[]=[];const get=fake((path,q)=>{calls.push(path);if(path.endsWith('profile'))return {historyId:'18446744073709551614'};if(path.endsWith('/messages')){expect(q.labelIds).toBe('INBOX');expect(q.q).toContain('-in:sent');return {messages:[{id:'m'},{id:'m'}]};}expect(q.format).toBe('metadata');return message;});
  const result=await new GmailAdapter(get,'stable-subject').readPage(request(gmail));expect(calls[0]).toContain('profile');expect(result.finalCheckpoint).toBe('18446744073709551614');expect(result.changes).toHaveLength(1);
  expect(result.changes[0]).toMatchObject({source:{resourceId:'stable-subject',version:'18446744073709551615',sourceUrl:null},context:{subject:'<script>subject</script>',snippet:'x'.repeat(500),to:['"Doe, Jane" <jane@example.test>']}});
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE|secret@example|attachmentId|Bcc/);
 });
 test.each(['SENT','DRAFT','TRASH','SPAM'])('Gmail drops selected-label messages also labelled %s',async forbidden=>{
  const adapter=new GmailAdapter(fake(path=>path.endsWith('profile')?{historyId:'9'}:path.endsWith('/messages')?{messages:[{id:'m'}]}:{...message,labelIds:['INBOX',forbidden]}),'account');
  expect((await adapter.readPage(request(gmail))).changes[0]).toMatchObject({operation:'remove',reason:'out_of_scope'});
 });
 test('Gmail history re-fetches label removals and deletions, retaining opaque checkpoint strings',async()=>{
  const get=fake((path,q)=>{if(path.endsWith('/history')){expect(q.startHistoryId).toBe('18446744073709551614');expect(q).not.toHaveProperty('labelId');return {history:[{labelsRemoved:[{message:{id:'m'}}],messagesDeleted:[{message:{id:'gone'}}]}],historyId:'18446744073709551615'};}if(path.endsWith('gone'))throw new ProviderError(404);return {...message,labelIds:[]};});
  const result=await new GmailAdapter(get,'account').readPage(request(gmail,{checkpoint:'18446744073709551614'}));expect(result.changes.map(c=>c.operation)).toEqual(['remove','remove']);expect(result.finalCheckpoint).toBe('18446744073709551615');
 });
 test('Gmail checkpoint is withheld until all backfill pages commit',async()=>{
  const adapter=new GmailAdapter(fake((path,q)=>path.endsWith('profile')?{historyId:'100'}:path.endsWith('/messages')?{messages:[],nextPageToken:q.pageToken?undefined:'page-two'}:message),'account');
  const first=await adapter.readPage(request(gmail));expect(first.finalCheckpoint).toBeNull();const last=await adapter.readPage(request(gmail,{pageToken:first.nextPageToken}));expect(last.finalCheckpoint).toBe('100');
 });
 test('stale history is surfaced for full reconciliation, not treated as an empty mailbox',async()=>{
  const adapter=new GmailAdapter(fake(()=>{throw new ProviderError(404);}), 'account');await expect(adapter.readPage(request(gmail,{checkpoint:'old'}))).rejects.toMatchObject({status:404});
 });
 test('resource catalog excludes free-busy-only calendars and outgoing labels',async()=>{
  const get=fake(path=>path.includes('calendar')?{items:[{id:'yes',summary:'Team',timeZone:'UTC',accessRole:'reader'},{id:'no',summary:'Busy',accessRole:'freeBusyReader'}]}:{labels:[{id:'INBOX',name:'Inbox'},{id:'SENT',name:'Sent'}]});
  expect(await resources(get,'google-calendar')).toEqual([{id:'yes',name:'Team',timeZone:'UTC'}]);expect(await resources(get,'gmail')).toEqual([{id:'INBOX',name:'Inbox'}]);
 });
 test('HTTP failures sanitize provider content and honor bounded Retry-After',async()=>{
  const get=googleGet('synthetic-token',async(input,init)=>{expect(String(input)).not.toContain('synthetic-token');expect(init?.headers).toMatchObject({Authorization:'Bearer synthetic-token'});return new Response('SECRET PROVIDER RESPONSE',{status:429,headers:{'Retry-After':'60'}});});
  await expect(get('/gmail/v1/users/me/profile')).rejects.toMatchObject({status:429,retryAfter:60000});await expect(get('/other')).rejects.toThrow('Invalid provider path');
 });
});
