#!/usr/bin/env node
// talalevel — Tala Level from the command line, with a workspace's key. Two kinds of command, and neither is listed here:
//  - Every operation of the API (docs/api-contract.md §8 "The doors people use"): `deals.move` is `talalevel deals move`.
//    What it takes, the short words for its fields and whether it sends come from GET /api/v1/operations/<name>, so an
//    operation added tomorrow is a command tomorrow, in the version of this file somebody installed today.
//  - The AI apps' tools by their own names (`talalevel search_leads`), as since 0.1 (MCP plan §5c, task 10; Bassel,
//    2026-11-08: "all four liked"). They answer in words; --json gives the fields.
// No dependencies and one file, so `npx talalevel` starts at once. Coding agents learn it from `talalevel commands` and
// `talalevel help <command>`.
import { spawn, spawnSync } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const VERSION = "0.2.0";
const BASE = (process.env.TALALEVEL_URL || "https://app.talalevel.com").replace(/\/+$/, "");
const KEY_FILE = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "talalevel", "key");

const USAGE = `talalevel ${VERSION} — Tala Level from the command line, with a workspace's API key.

Usage:
  talalevel login                       Get a key: an owner says yes in the app, and it is saved here
  talalevel commands [words]            What this key may do, one line each; with words, what fits them
  talalevel help <command>              What a command does, its options and an example
  talalevel <command> [--option value]  Run it
  talalevel api [METHOD] <address>      Call any address: talalevel api "/leads?limit=2"
  talalevel types                       Your statuses, fields, stages and call outcomes as TypeScript
  talalevel tools                       The AI apps' tools, which are commands too and answer in words

Examples:
  talalevel me get
  talalevel deals move --deal 12 --stage 9
  talalevel leads list --status Interested --all
  talalevel api POST /leads/123/notes --body '{"text":"Owner back Monday"}'
  talalevel search_leads --query "acme"

Options take text, numbers, true/false, null to empty a field, and lists as 1,2,3 or as JSON.
  --all              Every page of a list, one record on a line
  --try              Say what a change would do, and do nothing
  --yes              Yes to a command that reaches a person, charges, changes the account or deletes for good.
                     Without it you are asked. An agent passes it only once its person has
                     said yes. Stopping a batch or the AI caller asks nothing
  --json             A tool's fields in place of its words (an operation always answers JSON)
  --out <file>       Save a file it answers
  --idempotency-key  Your own word for one change, so running it again never does it twice
  --client <id>      For an agency: the client it is for, by its id in talalevel clients list

Client: --client, else TALALEVEL_CLIENT, else your own workspace.
Key: TALALEVEL_KEY, else the one saved by login (${KEY_FILE}). Owners make keys in Settings → Connections → API and webhooks.
App: TALALEVEL_URL (default ${BASE}).
Exit: 0 done, 1 failed, 2 not run because nobody said yes, 3 refused.`;

/** An end with words on stderr. Thrown, never `process.exit`: lines already on their way to a pipe are not lost. */
class Stop extends Error { constructor(words, code = 1, answer = {}) { super(words); this.code = code; this.answer = answer; } }
const fail = (words, code, answer) => { throw new Stop(words, code, answer); };
/** A reader that went away (`| head`) is not a failure. */
process.stdout.on("error", (error) => { if (error.code === "EPIPE") process.exit(0); throw error; });
const out = (text) => new Promise((resolve) => { if (process.stdout.write(text)) resolve(); else process.stdout.once("drain", resolve); });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pretty = (value) => `${JSON.stringify(value, null, 2)}\n`;

function key() {
  const fromEnv = process.env.TALALEVEL_KEY?.trim();
  if (fromEnv) return fromEnv;
  if (existsSync(KEY_FILE)) return readFileSync(KEY_FILE, "utf8").trim();
  return fail("No key. Run `talalevel login` to ask an owner for one, or set TALALEVEL_KEY.");
}

/** The client every call of this run is for: an agency's key works in each that let it. */
let client = process.env.TALALEVEL_CLIENT?.trim() || null;

const TRIES = 4;
/** The longest it sits and waits because it was told to. */
const LONGEST_WAIT_S = 65;
/**
 * One request. `again`: asking twice is safe, because it only reads or because `repeat` (its Idempotency-Key) stays the
 * same through every try. A tool run by its name has neither, so it is asked once, as it always was.
 */
async function send(method, path, { body, repeat, again = method === "GET", headers } = {}) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(`${BASE}/api/v1${path}`, { method, headers: { authorization: `Bearer ${key()}`, ...(body === undefined ? {} : { "content-type": "application/json" }), "user-agent": `talalevel-cli/${VERSION}`, ...(client ? { "talalevel-client": client } : {}), ...(repeat ? { "idempotency-key": repeat } : {}), ...headers }, body });
    } catch (error) {
      if (error instanceof Stop) throw error;
      if (again && attempt < TRIES) { await wait(500 * 2 ** attempt); continue; }
      const lost = repeat ? `\nThe change may have gone through. The same command with --idempotency-key ${repeat} never does it twice.` : "";
      return fail(`Could not reach ${BASE}: ${error instanceof Error ? error.cause?.message ?? error.message : String(error)}${lost}`);
    }
    if (res.ok) return res;
    const answer = await res.json().catch(() => ({})), told = Number(res.headers.get("retry-after"));
    const passing = res.status === 429 || (res.status >= 500 && answer.retry !== "after_looking") || answer.code === "still_running";
    if (again && passing && attempt < TRIES && !(told > LONGEST_WAIT_S)) { await wait(told > 0 ? told * 1000 : 500 * 2 ** attempt); continue; }
    if (res.status === 429) return fail(`Too many calls; try again in ${res.headers.get("retry-after") ?? "a minute"} seconds.`);
    const more = (answer.fields ?? []).slice(1).map((one) => `\n${one.field}: ${one.problem}`).join("");
    return fail(answer.error ? `${answer.error}${answer.needs ? ` (the key needs ${answer.area} at ${answer.needs})` : ""}${more}${res.status >= 500 && answer.retry === "after_looking" ? "\nThe change may have gone through, so look before you run it again." : ""}${answer.request_id ? `\n(${[answer.code, answer.request_id].filter(Boolean).join(", ")})` : ""}` : `The app answered ${res.status}.`, res.status === 422 ? 3 : 1, answer);
  }
}
const read = async (path) => (await send("GET", path)).json();
/** An operation in full, or null when there is none of that name. */
const operation = (name) => read(`/operations/${encodeURIComponent(name)}`).catch((error) => { if (error.answer?.code === "no_such_operation") return null; throw error; });
const withQuery = (path, more) => { const [bare, query] = path.split("?"), params = new URLSearchParams(query); for (const [name, value] of Object.entries(more)) params.set(name, value); return params.size ? `${bare}?${params}` : bare; };

async function ask(question) {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const answer = await new Promise((resolve) => rl.question(`${question} [y/N] `, resolve));
  rl.close();
  return /^y(es)?$/i.test(String(answer).trim());
}
async function yes(question) {
  if (!(await ask(question))) fail(process.stdin.isTTY ? "Not run." : `${question}\nNot run. Pass --yes once the person has said yes.`, 2);
}
async function stdin() { let text = ""; for await (const part of process.stdin.setEncoding("utf8")) text += part; return text; }

// ---- what was typed -----------------------------------------------------------------------------------------------

/** `--name value` and `--name=value` pairs, the bare flags among them, and the words that are neither. */
function typedIn(argv, isFlag) {
  const given = [], flags = new Set(), words = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "-y") { flags.add("yes"); continue; }
    const [, name, joined] = /^--([A-Za-z][\w-]*)(?:=([\s\S]*))?$/.exec(argv[i]) ?? [];
    if (!name) { if (argv[i].startsWith("--")) fail(`Not an option: ${argv[i]}. Options look like --lead_id 123.`); words.push(argv[i]); continue; }
    const field = name.replace(/-/g, "_");
    if (joined === undefined && isFlag(field)) { flags.add(field); continue; }
    const next = argv[i + 1];
    if (joined !== undefined) given.push([field, joined]);
    else if (next === undefined || next.startsWith("--")) given.push([field, "true"]);
    else { given.push([field, next]); i++; }
  }
  return { given, flags, words };
}

const at = (schema, root) => (typeof schema?.$ref === "string" ? root.$defs?.[schema.$ref.split("/").at(-1)] ?? {} : schema ?? {});
/** The schema and everything it may be instead, flat. */
const kindsOf = (schema, root) => { const one = at(schema, root); return [one, ...[...(one.anyOf ?? []), ...(one.oneOf ?? []), ...(one.allOf ?? [])].flatMap((part) => kindsOf(part, root))]; };

/** A value as the input's schema says it should be: a number, true or false, a list, nothing, or text. */
function typed(raw, schema, root) {
  const all = kindsOf(schema, root), kinds = new Set(all.flatMap((one) => one.type ?? []));
  const json = () => { try { return JSON.parse(raw); } catch { return fail(`Expected JSON, like '[1,2]', got ${raw}`); } };
  if (raw === "null" && kinds.has("null")) return null;
  if (kinds.has("array") && !kinds.has("string")) {
    if (/^\s*\[/.test(raw)) return json();
    if (/^\s*\{/.test(raw)) return [json()];
    const items = all.find((one) => one.items)?.items ?? {};
    return raw.split(",").map((part) => part.trim()).filter(Boolean).map((part) => typed(part, items, root));
  }
  if (kinds.has("object") && (/^\s*\{/.test(raw) || !kinds.has("string"))) return json();
  if ((kinds.has("integer") || kinds.has("number")) && /^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  if (kinds.has("boolean") && /^(true|false)$/.test(raw)) return raw === "true";
  return raw;
}
const kindWords = (schema, root) => [...new Set(kindsOf(schema, root).flatMap((one) => one.enum ? one.enum.map(String) : one.const !== undefined ? [String(one.const)] : one.type === "array" ? "list" : one.type === "object" ? "json" : one.type ?? []))].filter((word) => word !== "null").join("|") || "value";
const optionLines = (rows) => rows.map(([word, one, root, required]) => `  --${word} <${kindWords(one, root)}>${required ? " (required)" : ""}${one.default !== undefined ? ` (default ${JSON.stringify(one.default)})` : ""}${one.description ? `\n      ${one.description}` : ""}`);

// ---- an answer ----------------------------------------------------------------------------------------------------

/** Server-sent events, a line of JSON each, until the server says it is over. A connection that drops, or that the
 *  server closes to be opened again, goes on after the last event that came. */
async function stream(open, first) {
  let last = null, pause = 1000, quiet = 0;
  for (let res = first; ; res = await open(last)) {
    if (res.status === 204 || !res.body) return;
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let left = "", event = "", data = [], came = false;
    try {
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        const lines = (left + part.value).split(/\r\n|\n|\r(?!$)/);
        left = lines.pop();
        for (const line of lines) {
          const [, name, value] = /^([^:]*):? ?(.*)$/s.exec(line);
          if (name === "data") data.push(value); else if (name === "event") event = value; else if (name === "id") last = value; else if (name === "retry") pause = Number(value) || pause;
          if (line !== "") continue;
          const said = data.join("\n"), kind = event || "message";
          event = ""; data = [];
          if (!said) continue;
          let body = said; try { body = JSON.parse(said); } catch { /* words, not JSON */ }
          came = true;
          if (kind === "end" && body?.join_again === true) break;
          await out(`${JSON.stringify({ event: kind, id: last, data: body })}\n`);
          if (kind === "end") return;
        }
      }
    } catch (error) { if (error instanceof Stop) throw error; /* cut: taken up again below */ }
    await reader.cancel().catch(() => {});
    quiet = came ? 0 : quiet + 1;
    if (quiet > 10) return fail("The stream keeps closing with nothing in it.");
    await wait(pause);
  }
}

/** What came back, as it came: JSON to read, words as words, a stream as it runs, and a file where it was asked for. */
async function show(res, saveTo, open) {
  const kind = res.headers.get("content-type") ?? "";
  if (kind.startsWith("text/event-stream")) return stream(open, res);
  if (saveTo) { const bytes = Buffer.from(await res.arrayBuffer()); writeFileSync(saveTo, bytes); return out(`Saved ${saveTo} (${bytes.length} bytes).\n`); }
  if (kind.includes("json")) return out(pretty(await res.json()));
  if (kind.startsWith("text/") || !kind) { const text = await res.text(); return out(text && !text.endsWith("\n") ? `${text}\n` : text); }
  if (process.stdout.isTTY) return fail("That is a file. Say where to save it: --out <file>.");
  return out(Buffer.from(await res.arrayBuffer()));
}
/** The records of an answer: the one list in it. */
const recordsOf = (answer) => { const lists = Object.values(answer ?? {}).filter(Array.isArray); return lists.length === 1 ? lists[0] : null; };
/** Every page of a list, a record on a line, so a long one can be read as it comes. */
async function everyPage(path) {
  let cursor = null, count = 0;
  for (;;) {
    let answer;
    try { answer = await read(cursor ? withQuery(path, { cursor }) : path); }
    catch (error) { if (cursor && error instanceof Stop) error.message += `\nStopped after ${count}. --cursor ${cursor} goes on from there.`; throw error; }
    const records = recordsOf(answer) ?? [answer];
    for (const one of records) await out(`${JSON.stringify(one)}\n`);
    count += records.length;
    if (!answer.has_more || !answer.next_cursor) return;
    cursor = answer.next_cursor;
  }
}

/** One read, shown; a list whole when every page was asked for. */
async function get(path, all, saveTo) {
  if (all) return everyPage(path);
  const open = (last) => send("GET", path, { headers: last ? { "last-event-id": last } : {} });
  return show(await open(null), saveTo, open);
}

// ---- an operation -------------------------------------------------------------------------------------------------

const DOES = { reads: "", changes: " (changes)", sends: " (reaches a person or charges: asks first)" };
const wordsOf = (name) => name.replace(".", " ").replace(/_/g, "-");
const short = (says) => says.split(/(?<=[.!?;]) /)[0].replace(/;$/, ".");
/** What it will be run with, a line each, for the person who is asked. */
const withWords = (input) => Object.entries(input).map(([name, value]) => `  ${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`).join("\n");
const FLAGS = new Set(["all", "try", "yes", "json", "help"]);

async function listed(rows, none) {
  if (!rows.length) return fail(none);
  const width = Math.min(34, Math.max(...rows.map((row) => row.name.length)));
  return out(`${rows.map((row) => `${wordsOf(row.name).padEnd(width)}  ${short(row.says)}${row.does === "sends" ? " (sends)" : row.does === "changes" ? " (changes)" : ""}`).join("\n")}\n`);
}
async function commands(words) {
  const { operations } = await read(`/operations${words ? `?find=${encodeURIComponent(words)}` : ""}`);
  return listed(operations.filter((one) => !one.old), `Nothing this key may do matches "${words}".`);
}
async function noSuch(name) {
  const [found, all] = await Promise.all([read(`/operations?find=${encodeURIComponent(name.replace(/[._]/g, " "))}`), read("/operations")]);
  // A slip of a letter first: the same group, beginning the same way.
  const near = [...all.operations.filter((one) => one.name.startsWith(name.slice(0, name.indexOf(".") + 3))), ...found.operations].map((one) => wordsOf(one.name));
  return fail(`There is no command ${wordsOf(name)}.${near.length ? ` Perhaps: ${[...new Set(near)].slice(0, 3).join(", ")}.` : ""} \`talalevel commands\` lists them.`);
}

function describeOperation(op) {
  const { properties = {}, required = [] } = op.input, field = op.command.options;
  const rows = Object.entries(field).filter(([, name]) => properties[name]).map(([word, name]) => [word, at(properties[name], op.input), op.input, required.includes(name)]);
  const paged = "cursor" in properties;
  return [
    `${wordsOf(op.name)}${DOES[op.does]}`, "", op.says, "", ...(rows.length ? optionLines(rows) : ["No options."]),
    ...(paged ? ["  --all\n      Every page, one record on a line"] : []), ...(op.can_try ? ["  --try\n      Say what it would do, and do nothing"] : []),
    "", "Example:", `  ${op.command.example}`, ...(op.old ? ["", `Kept for scripts already on it: use ${wordsOf(op.old)}.`] : []), "",
  ].join("\n");
}

async function runOperation(op, argv) {
  const { properties = {}, required = [] } = op.input;
  // A field of the operation's own wins over a flag of ours by the same name.
  const { given, flags, words } = typedIn(argv, (name) => FLAGS.has(name) && !(name in properties));
  if (flags.has("help")) return out(describeOperation(op));
  const parts = [...op.path.matchAll(/\{(\w+)\}/g)].map((one) => one[1]);
  const input = {}, wordOf = new Map(Object.entries(op.command.options).map(([word, name]) => [name, `--${word}`]));
  let repeat = null, saveTo = null;
  for (const [name, raw] of given) {
    const field = name in properties ? name : op.command.options[name];
    if (!field && name === "idempotency_key") { repeat = raw; continue; }
    if (!field && name === "out") { saveTo = raw; continue; }
    if (!field) fail(`${wordsOf(op.name)} takes no --${name}. It takes: ${[...wordOf.values()].join(", ") || "nothing"}.`);
    const value = typed(raw, properties[field], op.input);
    // The same option again adds to a list, as `--lead 1 --lead 2`.
    input[field] = Array.isArray(input[field]) && Array.isArray(value) ? [...input[field], ...value] : value;
  }
  // `talalevel leads get 5123`: a bare word is the next part of the address.
  for (const word of words) {
    const part = parts.find((name) => !(name in input));
    if (!part) fail(`Not an option: ${word}. Options look like --name value.`);
    input[part] = typed(word, properties[part], op.input);
  }
  const missing = required.filter((name) => !(name in input));
  if (missing.length) fail(`${wordsOf(op.name)} needs ${missing.map((name) => wordOf.get(name) ?? `--${name}`).join(" and ")}.`);

  const reads = op.method === "GET", rest = Object.fromEntries(Object.entries(input).filter(([name]) => !parts.includes(name)));
  const path = op.path.replace(/^\/api\/v1/, "").replace(/\{(\w+)\}/g, (_, name) => encodeURIComponent(String(input[name])));
  if (reads) {
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(rest)) for (const one of [value].flat()) if (one !== null) query.append(name, typeof one === "object" ? JSON.stringify(one) : String(one));
    return get(query.size ? `${path}?${query}` : path, flags.has("all"), saveTo);
  }

  const body = JSON.stringify(rest);
  const attempt = async () => (await send(op.method, `${path}?try=true`, { body, again: true })).json();
  if (flags.has("try")) return op.can_try ? out(pretty(await attempt())) : fail(`${wordsOf(op.name)} cannot say first what it would do. Nothing was done.`);
  if ((op.ask_first ?? op.does === "sends") && !flags.has("yes")) {
    const would = op.can_try ? await attempt() : null;
    await yes(`${would ? [would.would, ...(would.warnings ?? [])].join("\n") : `${wordsOf(op.name)}: ${short(op.says)}\n${withWords(input)}`}\n${op.does === "sends" ? "This reaches a person or charges" : "This changes the account, or cannot be taken back"}. Go ahead?`);
  }
  repeat ??= op.idempotent ? crypto.randomUUID() : null;
  return show(await send(op.method, path, { body, repeat, again: op.idempotent }), saveTo);
}

// ---- any address --------------------------------------------------------------------------------------------------

/** The operation at an address, a fixed word before a part of any value, as the app itself chooses. */
function operationAt(operations, method, path) {
  const fits = (one) => one.method === method && new RegExp(`^${one.path.replace(/[.]/g, "\\.").replace(/\{\w+\}/g, "[^/]+")}$`).test(`/api/v1${path}`);
  return operations.filter(fits).sort((a, b) => a.path.split("{").length - b.path.split("{").length)[0] ?? null;
}
async function api(argv) {
  const { given, flags, words } = typedIn(argv, (name) => ["all", "yes", "json"].includes(name));
  const options = Object.fromEntries(given);
  const named = /^(get|post|put|patch|delete)$/i.test(words[0] ?? "") ? words.shift().toUpperCase() : null;
  const unknown = Object.keys(options).find((name) => !["body", "out", "idempotency_key"].includes(name));
  if (words.length !== 1 || unknown) return fail(`${unknown ? `api takes no --${unknown}.` : "One address is needed."} As: talalevel api POST /leads/123/notes --body '{"text":"Hello"}'`);
  const address = words[0].startsWith(`${BASE}/`) ? words[0].slice(BASE.length) : words[0];
  // The key goes to our own app and nowhere else.
  if (/^[a-z]+:\/\//i.test(address)) return fail(`Only addresses of ${BASE}.`);
  const path = address.replace(/^\/?(?:api\/v1(?=\/|$))?\/?/, "/");
  const body = options.body === "-" ? await stdin() : options.body;
  const method = named ?? (body === undefined ? "GET" : "POST");
  if (body !== undefined) { try { JSON.parse(body); } catch { return fail("--body is not JSON."); } }
  if (method === "GET") return get(path, flags.has("all"), options.out);
  // Whether it sends, and whether asking twice is safe, is the operation's to say; a tool's is said with the tools.
  const [bare, query = ""] = path.split("?"), { operations } = await read("/operations");
  const line = operationAt(operations, method, bare), op = line ? await operation(line.name) : null;
  const tool = op?.name === "tools.run" ? (await read("/tools")).tools.find((one) => one.name === bare.split("/").at(-1)) : null;
  if (((op?.ask_first ?? op?.does === "sends") || tool?.sends) && !flags.has("yes") && new URLSearchParams(query).get("try") !== "true") await yes(`${tool?.title ?? short(op.says)}\n${body ?? ""}\n${op?.does === "changes" ? "This changes the account, or cannot be taken back" : "This reaches a person or charges"}. Go ahead?`);
  const repeat = op?.idempotent ? options.idempotency_key ?? crypto.randomUUID() : null;
  return show(await send(method, path, { body, repeat, again: !!repeat }), options.out);
}

// ---- the workspace's own words, as types ---------------------------------------------------------------------------

async function types() {
  const me = await read("/me"), { operations } = await read("/operations");
  const left = [];
  const rows = async (name, what) => {
    const one = operations.find((row) => row.name === name);
    if (one) return recordsOf(await read(one.path.replace(/^\/api\/v1/, ""))) ?? [];
    left.push(`// ${what} are not here: this key cannot read ${name}.`);
    return null;
  };
  const text = JSON.stringify, line = (words) => String(words).replace(/[\r\n]+/g, " ").replace(/\*\//g, "* /");
  // Two of one name are told apart by their ids: an object cannot hold a name twice.
  const named = (list, value) => { const seen = new Set(); return `{ ${list.map((one) => { const name = seen.has(one.name) ? `${one.name} (${one.id})` : one.name; seen.add(one.name); return `${text(name)}: ${value(one)}`; }).join(", ")} }`; };
  const either = (values) => values.join(" | ") || "never";
  const statuses = await rows("statuses.list", "Lead statuses"), fields = await rows("fields.list", "Lead fields"), pipelines = await rows("pipelines.list", "Pipelines and stages"), outcomes = await rows("outcomes.list", "Call outcomes");
  const parts = [`// The words ${line(me.workspace.name)} uses in Tala Level, written by \`talalevel types\` on ${new Date().toISOString().slice(0, 10)}. Write it again when they change.`, ...left];
  if (statuses) parts.push(`/** What a lead's status can be. */\nexport const LEAD_STATUSES = [${statuses.map((one) => text(one.name)).join(", ")}] as const;\nexport type LeadStatus = (typeof LEAD_STATUSES)[number];`);
  if (fields) parts.push(`/** The workspace's own fields on a lead, as \`fields\` takes and gives them. */\nexport type LeadFields = {\n${fields.map((one) => `  /** ${line(one.name)}: ${line(one.type)}. */\n  ${text(one.key)}?: ${one.type === "choice" && one.options?.length ? either(one.options.map(text)) : "string"};`).join("\n")}\n};`);
  if (pipelines) parts.push(`/** Each pipeline's stages by name, with the ids a deal opens at and moves to. */\nexport const STAGES = {\n${pipelines.map((one, i) => `  ${text(pipelines.findIndex((other) => other.name === one.name) === i ? one.name : `${one.name} (${one.id})`)}: ${named(one.stages, (stage) => stage.id)},`).join("\n")}\n} as const;\nexport type StageId = ${either(pipelines.flatMap((one) => one.stages.map((stage) => stage.id)))};\n/** Each pipeline's id. */\nexport const PIPELINES = ${named(pipelines, (one) => one.id)} as const;`);
  if (outcomes) parts.push(`/** What a call is marked with, by name. */\nexport const CALL_OUTCOMES = ${named(outcomes, (one) => one.id)} as const;\nexport type CallOutcome = keyof typeof CALL_OUTCOMES;`);
  return out(`${parts.join("\n\n")}\n`);
}

// ---- an AI apps' tool, by its own name, as since 0.1 ------------------------------------------------------------------

function describeTool(tool) {
  const props = tool.input?.properties ?? {}, required = new Set(tool.input?.required ?? []);
  const rows = Object.entries(props).map(([name, one]) => [name, one, tool.input, required.has(name)]);
  return `${[`${tool.name} — ${tool.title}${tool.sends ? " (sends: asks first)" : tool.changes ? " (changes)" : ""}`, "", tool.description, "", ...(rows.length ? optionLines(rows) : ["No options."])].join("\n")}\n`;
}
async function runTool(tool, argv) {
  const props = tool.input?.properties ?? {};
  const { given, flags, words } = typedIn(argv, (name) => ["json", "yes", "help"].includes(name) && !(name in props));
  if (flags.has("help")) return out(describeTool(tool));
  if (words.length) return fail(`Not an option: ${words[0]}. Options look like --lead_id 123.`);
  const input = Object.fromEntries(given.map(([name, raw]) => {
    if (!props[name]) fail(`${tool.name} takes no --${name}. \`talalevel help ${tool.name}\` lists its options.`);
    return [name, typed(raw, props[name], tool.input)];
  }));
  if (tool.sends && !flags.has("yes")) await yes(`${tool.title}: this reaches a merchant or starts something that does. Go ahead?`);
  const answer = await (await send("POST", `/tools/${tool.name}`, { body: JSON.stringify(input) })).json();
  return out(flags.has("json") ? pretty(answer.data ?? answer) : `${answer.text}\n`);
}

// ---- a key of its own ---------------------------------------------------------------------------------------------
// The program asks, an owner says yes in the app, and the key goes from the app into a file: it is never on a screen or
// in a conversation with an AI (docs/api-contract.md §8 "An agent asks").

const LOGIN = `talalevel login — Get a key for this computer.

An owner of the workspace opens a link, checks a short code and chooses what the key may do. The key is then saved here by
itself, and never shown.

Options:
  --name <words>            Who is asking, as the owner will read it
  --may <read|write|send>   What it needs (default write). send also texts, emails and calls people
  --spend-credits           It also finds companies and looks people up
  --env [file]              Save it in this settings file as TALALEVEL_KEY, for a program that reads it there (default .env)
  --no-open                 Do not open the link in a browser
  --paste                   Save a key you already have, read from stdin
`;
/** Where a request waits between two runs: an agent's command is often stopped long before a person has answered. */
const ASKING_FILE = join(KEY_FILE, "..", "asking");
/** How long it waits for the yes when no person is at the keyboard, under the two minutes agents give a command. */
const AGENT_WAIT_MS = 90_000;
/** The coding agents that say so where they run a command. Anything else gives its own --name. */
const AGENTS = [["CLAUDECODE", "Claude Code"], ["CURSOR_AGENT", "Cursor"], ["CODEX_THREAD_ID", "Codex"], ["CODEX_SANDBOX", "Codex"], ["GEMINI_CLI", "Gemini CLI"]];

const keepPrivate = (file, text) => { mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, text, { mode: 0o600 }); chmodSync(file, 0o600); };
const readJson = (file) => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; } };

/** Whether the key can be kept where it is wanted, found out before anybody is asked: a key is given once. */
function mustTake(file, env) {
  const folder = dirname(file);
  try {
    if (!env) mkdirSync(folder, { recursive: true });
    accessSync(existsSync(file) ? file : folder, constants.W_OK);
  } catch { fail(`Cannot write to ${file}.`); }
  if (!env) return;
  if (statSync(file, { throwIfNoEntry: false })?.isDirectory()) fail(`${file} is a folder. Name the settings file, as --env .env.`);
  // 0: git ignores it. 1: it does not, or it is already kept in git. Anything else: no repository here, or no git.
  if (spawnSync("git", ["check-ignore", "-q", "--", file], { cwd: folder, stdio: "ignore" }).status === 1) fail(`Git does not ignore ${file}, so the key could end up in your repository. Add it to .gitignore, then run this again.`);
}
/** The key in a settings file: in its line's place where there is one, else on a line of its own. */
function putInEnv(file, value) {
  if (!existsSync(file)) return keepPrivate(file, `TALALEVEL_KEY=${value}\n`);
  const text = readFileSync(file, "utf8"), line = /^([ \t]*(?:export[ \t]+)?TALALEVEL_KEY[ \t]*=).*$/gm, end = text.includes("\r\n") ? "\r\n" : "\n";
  writeFileSync(file, line.test(text) ? text.replace(line, (_, name) => `${name}${value}`) : `${text}${text === "" || text.endsWith("\n") ? "" : end}TALALEVEL_KEY=${value}${end}`);
}
/** Kept, then tried: the first call made with a key is what tells its owner it arrived. */
async function saved(value, env) {
  const other = !env && process.env.TALALEVEL_KEY?.trim();
  if (env) putInEnv(env, value); else keepPrivate(KEY_FILE, `${value}\n`);
  process.env.TALALEVEL_KEY = value;
  const me = await read("/me").catch((error) => fail(`The key is saved, but its first call failed: ${error.message}`));
  return out(`Saved${env ? ` in ${env} as TALALEVEL_KEY` : ""}. It works in ${me.workspace.name}; \`talalevel commands\` lists what it may do.\n${other ? "TALALEVEL_KEY is set here too, and is used in its place until you unset it.\n" : ""}`);
}

/** Opens the link where a browser can be seen; whether it tried. */
function openLink(url) {
  if (process.env.CI || process.env.SSH_CONNECTION || process.env.SSH_TTY || !/^https?:\/\/[^\s"'`]+$/.test(url)) return false;
  const [program, ...args] = process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler"] : process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? ["xdg-open"] : [];
  if (!program) return false;
  spawn(program, [...args, url], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  return true;
}
/** One call that needs no key: the answer, or null where none came. */
async function knock(path, body) {
  const res = await fetch(`${BASE}/api/v1${path}`, { method: "POST", headers: { "content-type": "application/json", "user-agent": `talalevel-cli/${VERSION}` }, body: JSON.stringify(body) }).catch(() => null);
  return res && { status: res.status, after: Number(res.headers.get("retry-after")) || 0, answer: await res.json().catch(() => ({})) };
}
async function askFor(asked) {
  const res = await knock("/keys/ask", asked);
  if (!res) fail(`Could not reach ${BASE}.`);
  if (res.status === 201) return { base: BASE, asked, ...res.answer };
  if (res.status === 401 || res.status === 404) fail(`${BASE} cannot be asked for a key. Make one in Settings → Connections → API and webhooks, then: talalevel login --paste`);
  return fail(res.answer.error ?? `The app answered ${res.status}.`);
}
/** The key once somebody says yes; null when nobody has within `patience`. `ended`: the request is no longer there. */
async function collect({ id, secret, ask_every: every }, patience) {
  const until = Date.now() + patience;
  for (let missed = 0; ;) {
    const res = await knock("/keys/claim", { id, secret });
    if (res?.status === 200) return { key: res.answer.key };
    if (res?.answer.code === "ask_refused") return { refused: true };
    if (res && [404, 410].includes(res.status)) return { ended: res.answer.error };
    missed = res && res.status < 500 ? 0 : missed + 1;
    if (missed > 5) fail(`Could not reach ${BASE}. Run this again to go on with the same request.`);
    const pause = Math.max(res?.after ?? 0, every || 3) * 1000;
    if (Date.now() + pause > until) return null;
    await wait(pause);
  }
}

async function login(argv) {
  const { given, flags, words } = typedIn(argv, (name) => ["paste", "spend_credits", "no_open", "help"].includes(name)), typed = Object.fromEntries(given);
  if (flags.has("help")) return out(LOGIN);
  const strange = Object.keys(typed).find((name) => !["name", "may", "env"].includes(name));
  if (strange || words.length) return fail(`login takes no ${strange ? `--${strange.replace(/_/g, "-")}` : `“${words[0]}”`}.${words.some((word) => word.startsWith("tl_")) ? " A key typed there is kept in your shell's history: revoke it, and use talalevel login on its own." : ""}\n\n${LOGIN}`);
  const env = typed.env === undefined ? null : resolve(typed.env === "true" ? ".env" : typed.env);
  mustTake(env ?? KEY_FILE, env !== null);
  if (flags.has("paste")) return paste(env);

  const asked = { name: typed.name ?? AGENTS.find(([sign]) => process.env[sign])?.[1] ?? "Command line", device: hostname(), may: typed.may ?? "write", spend_credits: flags.has("spend_credits") };
  // The same command again goes on with the request it made; another, or one that is over, is a new one.
  const kept = readJson(ASKING_FILE), same = kept?.base === BASE && JSON.stringify(kept.asked) === JSON.stringify(asked);
  let request = same ? kept : null, answer = request && await collect(request, 0);
  if (answer?.ended) request = null;
  const fresh = !request;
  if (!request) { request = await askFor(asked); keepPrivate(ASKING_FILE, JSON.stringify(request)); answer = null; }
  if (!answer) {
    const person = Boolean(process.stdin.isTTY && process.stderr.isTTY), opened = fresh && !flags.has("no_open") && openLink(request.url);
    process.stderr.write(`An owner of the workspace opens this link, checks the code and says what the key may do:\n\n  ${request.url}\n  Code: ${request.code}\n\n${person ? `${opened ? "It is opening in your browser. " : ""}Waiting for the yes…\n` : ""}`);
    // An agent can only show the link once its command has ended, so it waits where the person already has it.
    answer = await collect(request, person ? Infinity : opened || !fresh ? AGENT_WAIT_MS : 0);
    if (!answer) return fail("Nobody has said yes yet. Show the person the link and the code, and once they have answered run the same command again: it saves the key.", 2);
  }
  rmSync(ASKING_FILE, { force: true });
  if (answer.refused) return fail("The owner said no, so there is no key.", 2);
  if (answer.ended) return fail(answer.ended, 2);
  return saved(answer.key, env);
}

async function paste(env) {
  process.stderr.write("Paste the key (Settings → Connections → API and webhooks), then Enter: ");
  const line = await new Promise((done) => { const rl = createInterface({ input: process.stdin }); rl.once("line", (text) => { done(text.trim()); rl.close(); }); rl.once("close", () => done("")); });
  if (!/^tl_(live|test)_\S+$/.test(line)) return fail("That is not a Tala Level key (they start tl_live_).");
  // Asked before it is kept, so a key that does not work never takes the place of one that does.
  const before = process.env.TALALEVEL_KEY;
  process.env.TALALEVEL_KEY = line;
  await read("/me");
  if (before === undefined) delete process.env.TALALEVEL_KEY; else process.env.TALALEVEL_KEY = before;
  return saved(line, env);
}

// -------------------------------------------------------------------------------------------------------------------

async function main() {
  const typed = process.argv.slice(2), at = typed.findIndex((word) => word === "--client" || word.startsWith("--client="));
  if (at >= 0) {
    const [one, joined] = typed[at].split(/=(.*)/s);
    client = joined ?? typed[at + 1] ?? "";
    if (!/^[1-9]\d*$/.test(client)) return fail(`${one} takes a client's id, a whole number: \`talalevel clients list\` has them.`);
    typed.splice(at, joined === undefined ? 2 : 1);
  }
  const [command, ...rest] = typed;
  if (!command || command === "--help" || command === "-h" || (command === "help" && !rest[0])) return out(`${USAGE}\n`);
  if (command === "--version" || command === "-v") return out(`${VERSION}\n`);
  if (command === "login" || (command === "help" && rest[0] === "login")) return login(command === "help" ? ["--help"] : rest);
  if (command === "commands") return commands(rest.join(" "));
  if (command === "api") return api(rest);
  if (command === "types") return types();
  if (command === "tools" && (!rest[0] || rest[0].startsWith("-"))) {
    const { tools } = await read("/tools"), width = Math.max(...tools.map((tool) => tool.name.length));
    return out(`${tools.map((tool) => `${tool.name.padEnd(width)}  ${tool.title}${tool.sends ? " (sends)" : tool.changes ? " (changes)" : ""}`).join("\n")}\n`);
  }
  const help = command === "help", [first, ...after] = help ? rest : [command, ...rest];
  // Two words, or one with a dot, are an operation; one word is a tool, or a group of operations to look through.
  const second = !first.includes(".") && after[0] !== undefined && !after[0].startsWith("-") ? after.shift() : null;
  const name = (second ? `${first}.${second}` : first).replace(/-/g, "_");
  if (name.includes(".")) {
    const op = await operation(name);
    return !op ? noSuch(name) : help ? out(describeOperation(op)) : runOperation(op, after);
  }
  const { tools } = await read("/tools"), tool = tools.find((one) => one.name === name);
  if (tool) return help ? out(describeTool(tool)) : runTool(tool, after);
  const { operations } = await read("/operations");
  return listed(operations.filter((one) => one.name.startsWith(`${name}.`)), `No command ${first} for this key (its grant may not allow it). \`talalevel commands\` and \`talalevel tools\` list them.`);
}

main().catch((error) => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = error instanceof Stop ? error.code : 1; });
