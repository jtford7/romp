import type { ConnectorAdapter, EventTime, Selection, SourceChange, SourceReference, SyncRequest, SyncPage } from './contract.ts';
import { validateSelection } from './contract.ts';
export class ProviderError extends Error {
  constructor(public readonly status: number, public readonly retryAfter = 0) { super(status === 401 ? 'Reconnect your Google account.' : status === 404 ? 'Source checkpoint expired.' : 'Google could not complete the import.'); }
}
export type GoogleGet = <T>(path: string, query?: Record<string,string>, signal?: AbortSignal) => Promise<T>;
export function googleGet(token: string, transport: typeof fetch = fetch): GoogleGet {
  return async <T>(path: string, query: Record<string,string> = {}, signal?: AbortSignal) => {
    if (!/^\/(calendar\/v3|gmail\/v1)\//.test(path)) throw new Error('Invalid provider path');
    const url = new URL(path, 'https://www.googleapis.com');
    Object.entries(query).forEach(([key,value])=>url.searchParams.set(key,value));
    const response = await transport(url, {headers:{Authorization:`Bearer ${token}`}, signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])])});
    if (!response.ok) {
      const retry = response.headers.get('retry-after');
      const delay = retry ? (/^\d+$/.test(retry) ? Number(retry)*1000 : Date.parse(retry)-Date.now()) : 0;
      throw new ProviderError(response.status, Math.min(3600000,Math.max(0,delay||0)));
    }
    return await response.json() as T;
  };
}
const clipped = (v: unknown, limit = 2000): string|null => typeof v==='string' ? v.replace(/\u0000/g,'').slice(0,limit) : null;
const list = (v: unknown): string[] => Array.isArray(v) ? v.filter((s):s is string=>typeof s==='string').slice(0,500).map(s=>s.slice(0,1000)) : [];
function time(v?: {date?:string;dateTime?:string;timeZone?:string}): EventTime {
  if(v?.date && /^\d{4}-\d{2}-\d{2}$/.test(v.date)) return {kind:'all-day',date:v.date};
  if(v?.dateTime && Number.isFinite(Date.parse(v.dateTime))) return {kind:'timed',dateTime:v.dateTime,timeZone:clipped(v.timeZone)};
  throw new Error('Google returned an invalid event time.');
}
export type Resource = {id:string;name:string;timeZone?:string};
export async function resources(get:GoogleGet, connector: Selection['connector']): Promise<Resource[]> {
  if(connector==='gmail') {
    const data=await get<{labels?:{id:string;name:string}[]}>('/gmail/v1/users/me/labels',{fields:'labels(id,name)'});
    return (data.labels??[]).filter(l=>!['SENT','DRAFT','TRASH','SPAM'].includes(l.id));
  }
  const result:Resource[]=[]; let pageToken='';
  do {
    const page=await get<{items?:{id:string;summary:string;timeZone:string;accessRole:string}[];nextPageToken?:string}>('/calendar/v3/users/me/calendarList',{maxResults:'250',fields:'items(id,summary,timeZone,accessRole),nextPageToken',...(pageToken?{pageToken}:{})});
    result.push(...(page.items??[]).filter(c=>['reader','writer','owner'].includes(c.accessRole)).map(c=>({id:c.id,name:c.summary,timeZone:c.timeZone})));
    pageToken=page.nextPageToken??'';
  } while(pageToken);
  return result;
}
type CalendarEvent={id:string;etag?:string;updated?:string;htmlLink?:string;summary?:string;status?:string;start?:Parameters<typeof time>[0];end?:Parameters<typeof time>[0];recurringEventId?:string;originalStartTime?:Parameters<typeof time>[0];organizer?:{email?:string};attendees?:{email?:string}[]};
export class CalendarAdapter implements ConnectorAdapter {
 readonly id='google-calendar' as const; readonly version='1';
 constructor(private get:GoogleGet) {}
 async readPage(request:SyncRequest):Promise<SyncPage> {
  validateSelection(request.selection); if(request.selection.connector!==this.id) throw new Error('Wrong adapter');
  const selection=request.selection;
  const cursor=request.pageToken ? JSON.parse(request.pageToken) as {index:number;page?:string} : {index:0};
  if(!Number.isInteger(cursor.index)||cursor.index<0||cursor.index>=selection.calendarIds.length) throw new Error('Invalid calendar cursor');
  const calendar=selection.calendarIds[cursor.index];
  const data=await this.get<{items?:CalendarEvent[];timeZone:string;nextPageToken?:string}>(`/calendar/v3/calendars/${encodeURIComponent(calendar)}/events`,{
   timeMin:selection.from,timeMax:selection.until,singleEvents:'true',showDeleted:'true',maxResults:'100',
   fields:'items(id,etag,updated,htmlLink,summary,status,start,end,recurringEventId,originalStartTime,organizer/email,attendees/email),timeZone,nextPageToken',...(cursor.page?{pageToken:cursor.page}:{}),
  },request.signal);
  const changes:SourceChange[]=(data.items??[]).map(event=>{
   if(!event.id) throw new Error('Missing event ID');
   const source:SourceReference={resourceId:calendar,objectId:event.id,version:event.etag??null,occurredAt:event.start?.dateTime??null,providerUpdatedAt:event.updated??null,sourceUrl:event.htmlLink?.startsWith('https://www.google.com/calendar/')||event.htmlLink?.startsWith('https://calendar.google.com/') ? event.htmlLink : null};
   if(event.status==='cancelled') return {operation:'remove',objectType:'event',source,reason:'cancelled'};
   return {operation:'upsert',objectType:'event',source,context:{title:clipped(event.summary),start:time(event.start),end:time(event.end),calendarTimeZone:data.timeZone??'UTC',status:event.status==='tentative'?'tentative':'confirmed',recurringEventId:clipped(event.recurringEventId),originalStart:event.originalStartTime?time(event.originalStartTime):null,organizerEmail:clipped(event.organizer?.email,320),attendeeEmails:(event.attendees??[]).flatMap(a=>a.email?[a.email.toLowerCase().slice(0,320)]:[]).slice(0,500)}};
  });
  const next=data.nextPageToken ? JSON.stringify({index:cursor.index,page:data.nextPageToken}) : cursor.index+1<selection.calendarIds.length ? JSON.stringify({index:cursor.index+1}) : null;
  return {changes,nextPageToken:next,finalCheckpoint:null};
 }
}
type GmailMessage={id:string;threadId?:string;historyId?:string;internalDate?:string;labelIds?:string[];snippet?:string;payload?:{headers?:{name:string;value:string}[]}};
export class GmailAdapter implements ConnectorAdapter {
 readonly id='gmail' as const; readonly version='1';
 constructor(private get:GoogleGet,private accountId:string) {}
 private async message(id:string,selection:Extract<Selection,{connector:'gmail'}>,signal:AbortSignal):Promise<SourceChange> {
  let m:GmailMessage;
  const source:SourceReference={resourceId:this.accountId,objectId:id,version:null,occurredAt:null,sourceUrl:null};
  try {
   m=await this.get<GmailMessage>(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}`,{format:'metadata',fields:'id,threadId,historyId,internalDate,labelIds,snippet,payload/headers'},signal);
  } catch(e) { if(e instanceof ProviderError && e.status===404) return {operation:'remove',objectType:'message',source,reason:'deleted'}; throw e; }
  source.version=m.historyId??null;
  const timestamp=Number(m.internalDate);
  source.occurredAt=Number.isFinite(timestamp)&&m.internalDate ? new Date(timestamp).toISOString() : null;
  const labels=list(m.labelIds);
  if(!labels.includes(selection.labelId)||labels.some(l=>['SENT','DRAFT','TRASH','SPAM'].includes(l))||!source.occurredAt||timestamp<Date.parse(selection.from)||timestamp>=Date.parse(selection.until)) return {operation:'remove',objectType:'message',source,reason:'out_of_scope'};
  if(!m.threadId) throw new Error('Missing message thread');
  const header=(name:string)=>clipped(m.payload?.headers?.find(h=>h.name.toLowerCase()===name)?.value);
  // Header strings stay plain data. Never interpret HTML or split quoted display names on commas.
  return {operation:'upsert',objectType:'message',source,context:{threadId:m.threadId,labelIds:labels,subject:header('subject'),from:header('from'),to:header('to')?[header('to')!]:[],cc:header('cc')?[header('cc')!]:[],dateHeader:header('date'),messageIdHeader:header('message-id'),snippet:clipped(m.snippet,500)}};
 }
 async readPage(request:SyncRequest):Promise<SyncPage> {
  validateSelection(request.selection); if(request.selection.connector!==this.id) throw new Error('Wrong adapter');
  const cursor=request.pageToken ? JSON.parse(request.pageToken) as {page?:string;baseline?:string} : {};
  let ids:string[],next:string|undefined,checkpoint:string;
  if(request.checkpoint) {
   const page=await this.get<{history?:{messages?:{id:string}[];messagesAdded?:{message:{id:string}}[];messagesDeleted?:{message:{id:string}}[];labelsAdded?:{message:{id:string}}[];labelsRemoved?:{message:{id:string}}[]}[];nextPageToken?:string;historyId:string}>('/gmail/v1/users/me/history',{startHistoryId:request.checkpoint,maxResults:'100',...(cursor.page?{pageToken:cursor.page}:{})},request.signal);
   ids=[...new Set((page.history??[]).flatMap(h=>[...(h.messages??[]).map(m=>m.id),...[...(h.messagesAdded??[]),...(h.messagesDeleted??[]),...(h.labelsAdded??[]),...(h.labelsRemoved??[])].map(x=>x.message.id)]))];
   next=page.nextPageToken;checkpoint=page.historyId;
  } else {
   // Capture before listing: changes during backfill are replayed in the next history poll.
   checkpoint=cursor.baseline??(await this.get<{historyId:string}>('/gmail/v1/users/me/profile',{fields:'historyId'},request.signal)).historyId;
   const page=await this.get<{messages?:{id:string}[];nextPageToken?:string}>('/gmail/v1/users/me/messages',{labelIds:request.selection.labelId,q:`after:${Math.floor(Date.parse(request.selection.from)/1000)-1} before:${Math.ceil(Date.parse(request.selection.until)/1000)} -in:sent -in:drafts -in:trash -in:spam`,maxResults:'100',includeSpamTrash:'false',...(cursor.page?{pageToken:cursor.page}:{})},request.signal);
   ids=[...new Set((page.messages??[]).map(m=>m.id))];next=page.nextPageToken;
  }
  if(!checkpoint||typeof checkpoint!=='string') throw new Error('Invalid history checkpoint');
  const changes:SourceChange[]=[];
  for(const id of ids) changes.push(await this.message(id,request.selection,request.signal));
  return {changes,nextPageToken:next?JSON.stringify({page:next,baseline:checkpoint}):null,finalCheckpoint:next?null:checkpoint};
 }
}
