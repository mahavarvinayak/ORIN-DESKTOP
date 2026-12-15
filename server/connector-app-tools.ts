import { isReadOnlyAction } from "../shared/connector-scopes.ts";

export const APP_TOOLS_ENV = "ORIN_CONNECTOR_APP_TOOLS";
export const APP_TOOL_NAMES_ENV = "ORIN_CONNECTOR_APP_TOOL_NAMES";
const MULTI_EXECUTE = "COMPOSIO_MULTI_EXECUTE_TOOL";
const ACCOUNT = { type: "string", description: "Connected account id to use. Needed when this bot may use only certain accounts of the app." };

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : typeof value === "number" ? String(value) : undefined;

const count = (value: unknown, fallback: number, max: number): number => {
  const n = typeof value === "string" ? Number.parseInt(value, 10) : Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), max) : fallback;
};

const addresses = (value: unknown): string[] | undefined => {
  const out = (Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,;]/) : [])
    .map((item) => String(item).trim())
    .filter(Boolean);
  return out.length ? out : undefined;
};

const when = (value: unknown): string | undefined => {
  const raw = text(value);
  if (!raw) return undefined;
  const at = Date.parse(raw);
  return Number.isFinite(at) ? new Date(at).toISOString() : raw;
};

function toolData(slug: string, frame: unknown): unknown {
  const f = record(frame);
  if (!f) throw new Error(`${slug}: no answer`);
  const rpcError = record(f.error)?.message;
  if (typeof rpcError === "string") throw new Error(rpcError.slice(0, 300));
  const result = record(f.result);
  const text2 = (Array.isArray(result?.content) ? result.content : [])
    .map(record)
    .find((part) => typeof part?.text === "string")?.text as string | undefined;
  if (result?.isError === true) throw new Error(text2?.slice(0, 300) || `${slug} failed`);
  if (text2 === undefined) throw new Error(`${slug}: the answer had no text`);
  let body: Record<string, unknown> | undefined;
  try { body = record(JSON.parse(text2)); } catch { throw new Error(`${slug}: the answer was not JSON`); }
  if (!body) throw new Error(`${slug}: the answer was not an object`);
  if (body.successful === false) throw new Error(String(body.error ?? `${slug} failed`).slice(0, 300));
  const results = record(body.data)?.results;
  if (Array.isArray(results)) {
    const response = record(results.map(record).find((item) => item?.tool_slug === slug)?.response);
    if (!response) throw new Error(`${slug}: missing from the answer`);
    if (response.successful === false) throw new Error(String(response.error ?? `${slug} failed`).slice(0, 300));
    if (!("data" in response)) throw new Error(`${slug}: the answer had no data`);
    return response.data;
  }
  if (!("data" in body)) throw new Error(`${slug}: the answer had no data`);
  return body.data;
}

interface AppToolDef {
  name: string;
  slug: string;
  description: string;
  properties: Record<string, unknown>;
  required?: string[];
  args: (input: Record<string, any>) => Record<string, unknown>;
}

const APP_TOOLS: AppToolDef[] = [{name:"gmail.search_emails",slug:"GMAIL_FETCH_EMAILS",description:"Search the person's Gmail. query takes Gmail search words (from:ada@exa\
mple.com, subject:invoice, is:unread, newer_than:7d, after:2026/10/01, in:inbox); leave it out for the newest mail. Returns each message's id, thread id, sender, subject, date and a preview. Read one with gmail.read_email, or its whole conversation with gmail.read_email_thread.",properties:{query:{type:"string",description:'Gmail search, e.g. "from:ada@example.com newer_than:7d".'},max_results:{type:"integer",minimum:1,maximum:50,description:"How many messages, 1 to 50. Default 10."},page_token:{
type:"string",description:"The nextPageToken of an earlier search, for the next page."}},args:input=>({user_id:"me",query:text(input.query??input.q)??"",max_results:count(input.max_results??input.limit,10,50),include_payload:!1,verbose:!1,...text(input.page_token)?{page_token:text(input.page_token)}:{}})},{name:"gmail.read_email",slug:"GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",description:"Read one Gmail message in full: headers, text and attachment names. message_id comes from gmail.search_emails.",properties:{
message_id:{type:"string",description:"The message id."}},required:["message_id"],args:input=>({user_id:"me",message_id:text(input.message_id??input.id)??"",format:"full"})},{name:"gmail.read_email_thread",slug:"GMAIL_FETCH_MESSAGE_BY_THREAD_ID",description:"Read a whole Gmail conversation, every message in it. thread_id comes from gmail.search_emails.",properties:{thread_id:{type:"string",description:"The thread id."}},required:["thread_id"],args:input=>({user_id:"me",thread_id:text(input.thread_id??
input.id)??""})},{name:"gmail.create_draft",slug:"GMAIL_CREATE_EMAIL_DRAFT",description:"Create a new Gmail draft without sending. For a reply, read the original thread, pass its thread_id and leave the subject out: a subject on a reply starts a new thread and the draft leaves the conversation. Each call creates a separate draft: first check gmail.list_drafts; revise an existing draft with gmail.update_draft and its draft ID. Never use send_email or a reply/send action to save a draft.",properties:{
to:{type:"string",description:"The recipient's address; several separated by commas."},subject:{type:"string",description:"The subject of a new draft. Leave out for a reply: with thread_id, a subject starts a new thread instead."},body:{type:"string",description:"The text of the email."},thread_id:{type:"string",description:"For a reply: the conversation's thread id."}},required:["to","body"],args:input=>{let[first,...rest]=addresses(input.to??input.recipient_email)??[],subject=text(input.subject);
return{user_id:"me",recipient_email:first??"",body:String(input.body??""),...subject?{subject}:{},...rest.length?{extra_recipients:rest}:{},...text(input.thread_id)?{thread_id:text(input.thread_id)}:{}}}},{name:"gmail.list_drafts",slug:"GMAIL_LIST_DRAFTS",description:"List Gmail drafts with draft IDs and message/thread IDs. Find the intended draft before creating or revising a reply. Follow nextPageToken when needed; read its full content with gmail.read_draft.",properties:{query:{type:"string",
description:"Gmail search, for example subject:invoice."},max_results:{type:"integer",minimum:1,maximum:100},page_token:{type:"string"}},args:input=>({user_id:"me",max_results:count(input.max_results,20,100),...text(input.query)?{q:text(input.query)}:{},...text(input.page_token)?{page_token:text(input.page_token)}:{}})},{name:"gmail.read_draft",slug:"GMAIL_GET_DRAFT",description:"Read an existing Gmail draft by draft ID, including its content and thread. A draft ID is different from a message ID\
. Preserve the existing recipients, subject and thread when revising.",properties:{draft_id:{type:"string"}},required:["draft_id"],args:input=>({user_id:"me",draft_id:text(input.draft_id)??"",format:"full"})},{name:"gmail.update_draft",slug:"GMAIL_UPDATE_DRAFT",description:"Replace an existing Gmail draft in place without sending. Use its draft_id from creation or gmail.list_drafts, not a message ID. Read it first and provide the complete revised content, preserving recipients and thread_id, and\
 the subject only when the draft has one. Never create a replacement if this fails. Verify the result before claiming success.",properties:{draft_id:{type:"string"},to:{type:"string"},subject:{type:"string"},body:{type:"string"},thread_id:{type:"string"},cc:{type:"string"},bcc:{type:"string"},is_html:{type:"boolean"}},required:["draft_id","to","subject","body"],args:input=>{let[first,...rest]=addresses(input.to)??[];return{user_id:"me",draft_id:text(input.draft_id)??"",recipient_email:first??"",
extra_recipients:rest,subject:String(input.subject??""),body:String(input.body??""),...text(input.thread_id)?{thread_id:text(input.thread_id)}:{},...input.cc!==void 0?{cc:addresses(input.cc)??[]}:{},...input.bcc!==void 0?{bcc:addresses(input.bcc)??[]}:{},is_html:input.is_html===!0}}},{name:"gmail.send_email",slug:"GMAIL_SEND_EMAIL",description:"Send an email immediately from the person's Gmail. This is not a draft tool. Only use when the person explicitly asks to send; for a draft use gmail.crea\
te_draft or gmail.update_draft.",properties:{to:{type:"string",description:"The recipient's address; several separated by commas."},subject:{type:"string"},body:{type:"string",description:"The text of the email."},cc:{type:"string",description:"Addresses to copy, separated by commas."}},required:["to","subject","body"],args:input=>{let[first,...rest]=addresses(input.to??input.recipient_email)??[],cc=addresses(input.cc);return{user_id:"me",recipient_email:first??"",subject:String(input.subject??""),
body:String(input.body??""),...rest.length?{extra_recipients:rest}:{},...cc?{cc}:{}}}},{name:"googlecalendar.list_events",slug:"GOOGLECALENDAR_EVENTS_LIST",description:"List the events on the person's Google Calendar between two times, earliest first. Times are ISO 8601, e.g. 2026-10-28T09:00:00+01:00.",properties:{time_min:{type:"string",description:"Start of the window. Default now."},time_max:{type:"string",description:"End of the window."},calendar_id:{type:"string",description:"A calendar i\
d from googlecalendar.list_calendars. Default the primary calendar."},max_results:{type:"integer",minimum:1,maximum:250,description:"Default 50."}},args:input=>({calendarId:text(input.calendar_id??input.calendarId)??"primary",timeMin:when(input.time_min??input.timeMin)??new Date().toISOString(),...when(input.time_max??input.timeMax)?{timeMax:when(input.time_max??input.timeMax)}:{},singleEvents:!0,orderBy:"startTime",maxResults:count(input.max_results,50,250)})},{name:"googlecalendar.list_calenda\
rs",slug:"GOOGLECALENDAR_LIST_CALENDARS",description:"List the person's Google calendars, with each one's id.",properties:{},args:()=>({})}] as AppToolDef[];

export function parseAppToolsEnv(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((name): name is string => typeof name === "string" && APP_TOOLS.some((tool) => tool.name === name)) : [];
  } catch { return []; }
}

const plainName = (name: string) => name.replace(".", "_");
const BY_NAME = new Map<string, AppToolDef>(APP_TOOLS.flatMap((tool) => [[tool.name, tool], [plainName(tool.name), tool]]));
const appOf = (tool: AppToolDef) => tool.name.slice(0, tool.name.indexOf("."));

export function appToolEntries(names: string[], style: "dotted" | "plain") {
  return APP_TOOLS.filter((tool) => names.includes(tool.name)).map((tool) => ({
    name: style === "dotted" ? tool.name : plainName(tool.name),
    description: tool.description,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { ...tool.properties, account: ACCOUNT },
      ...(tool.required ? { required: tool.required } : {}),
    },
    annotations: { readOnlyHint: isReadOnlyAction(tool.slug, appOf(tool)) },
  }));
}

export function appToolCall(name: string, input: unknown) {
  const tool = BY_NAME.get(name.trim().toLowerCase());
  if (!tool) return null;
  const fields = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const args = tool.args(fields);
  const account = text(fields.account);
  return {
    slug: tool.slug,
    frame: (id: unknown) => ({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: MULTI_EXECUTE, arguments: { tools: [{ tool_slug: tool.slug, arguments: args, ...(account ? { account } : {}) }] } },
    }),
  };
}

export function appToolAnswer<T>(slug: string, frame: T): T {
  let data: unknown;
  try { data = toolData(slug, frame); } catch { return frame; }
  return { ...(frame as Record<string, unknown>), result: { content: [{ type: "text", text: JSON.stringify(data) }] } } as T;
}
