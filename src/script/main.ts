// Runs the playlist rules on Google's servers on an Apps Script timer, so they work while
// YTailor is closed. YTailor sends the rules to this script's web app address together with a
// secret; the script keeps them in its own properties and answers with what it has done.
// `npm run build:script` bundles this, `npm run deploy:script` uploads it.
import { fetchChannelVideos, mergeVideos } from '../api/feed';
import { addToPlaylist, isInPlaylist } from '../api/playlists';
import { mergeBookkeeping, runRules, summarise } from '../rules';
import {
  MAX_RULES,
  RECENT_CAP,
  type AddedVideo,
  type RunReport,
  type ScriptReply,
  type ScriptState,
} from '../schedule';
import { parseSettings } from '../store/settings';
import type { Rule, Video } from '../types';

declare const PropertiesService: any;
declare const LockService: any;
declare const ContentService: any;
declare const Utilities: any;
declare const ScriptApp: any;

const SECRET = 'secret';
/** { updatedAt, order }: when YTailor last edited the rules, and their order. */
const META = 'meta';
const STATE = 'state';
const RUNNING = 'running';
const RULE = 'rule:';
/** A run that has not finished after this long has died; the next one may start. */
const STALE_RUN_MS = 10 * 60_000;
/** Script properties hold at most 9 kB per value. */
const VALUE_MAX = 8500;

const props = () => PropertiesService.getScriptProperties();

function readJson<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(props().getProperty(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

/** Untrusted rules (from a request or storage) checked the same way YTailor checks its settings. */
const parseRules = (rules: unknown): Rule[] => parseSettings(JSON.stringify({ rules })).rules;

function readMeta(): { updatedAt: number; order: string[] } {
  const m = readJson<any>(META, {});
  return { updatedAt: Number(m.updatedAt) || 0, order: Array.isArray(m.order) ? m.order : [] };
}

function storedRules(): Rule[] {
  const all = props().getProperties();
  const raw = Object.keys(all)
    .filter((k) => k.startsWith(RULE))
    .map((k) => {
      try {
        return JSON.parse(all[k]);
      } catch {
        return null;
      }
    });
  const byId = new Map(parseRules(raw).map((r) => [r.id, r]));
  const order = readMeta().order.filter((id) => byId.has(id));
  return [...new Set([...order, ...byId.keys()])].map((id) => byId.get(id)!);
}

function utf8Length(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

/** A rule as stored. If it would not fit in one property, its oldest handled videos are dropped. */
function serialise(rule: Rule): string {
  let r = rule;
  let json = JSON.stringify(r);
  while (utf8Length(json) > VALUE_MAX && r.handled.length > 0) {
    r = { ...r, handled: r.handled.slice(50) };
    json = JSON.stringify(r);
  }
  return json;
}

function saveRules(rules: Rule[]): void {
  if (rules.length) props().setProperties(Object.fromEntries(rules.map((r) => [RULE + r.id, serialise(r)])));
}

function withLock<T>(f: () => T): T {
  const lock = LockService.getScriptLock();
  lock.waitLock(20_000);
  try {
    return f();
  } finally {
    lock.releaseLock();
  }
}

/** Constant-time comparison, so the time taken does not hint at how much of a guess was right. */
function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Takes the rules YTailor sent. A copy edited later than the stored one replaces it, keeping
 * what the script already handled; an older copy (a device that has not synced yet) only adds
 * the videos it handled, so it cannot bring back rules changed elsewhere.
 */
function receiveRules(incoming: Rule[], updatedAt: number): void {
  const meta = readMeta();
  const stored = new Map(storedRules().map((r) => [r.id, r]));
  if (updatedAt >= meta.updatedAt) {
    const next = incoming.map((r) => {
      const s = stored.get(r.id);
      return s ? mergeBookkeeping(r, s) : r;
    });
    const keep = new Set(next.map((r) => r.id));
    for (const id of stored.keys()) if (!keep.has(id)) props().deleteProperty(RULE + id);
    saveRules(next);
    props().setProperty(META, JSON.stringify({ updatedAt, order: next.map((r) => r.id) }));
  } else {
    saveRules(incoming.flatMap((r) => (stored.has(r.id) ? [mergeBookkeeping(stored.get(r.id)!, r)] : [])));
  }
}

function readState(): ScriptState {
  const s = readJson<any>(STATE, {});
  return { lastRun: s.lastRun, recent: Array.isArray(s.recent) ? s.recent : [] };
}

const fail = (error: string): ScriptReply => ({ ok: false, error });

/** Answers one request from YTailor. */
export function handle(body: string): ScriptReply {
  let req: any;
  try {
    req = JSON.parse(body);
  } catch {
    return fail('That was not a request from YTailor.');
  }
  const secret = props().getProperty(SECRET);
  if (!secret) return fail('The script has no secret yet: run "setup" in the Apps Script editor.');
  if (typeof req?.secret !== 'string' || !sameSecret(req.secret, secret)) {
    return fail('Wrong secret. Run "setup" in the Apps Script editor again and paste the new one.');
  }
  if (req.rules !== undefined) {
    if (!Array.isArray(req.rules) || req.rules.length > MAX_RULES) return fail(`Send at most ${MAX_RULES} rules.`);
    const rules = parseRules(req.rules);
    withLock(() => receiveRules(rules, Number(req.updatedAt) || 0));
  }
  return { ok: true, rules: storedRules(), state: readState() };
}

const json = (value: unknown) =>
  ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);

export function doPost(e: any) {
  try {
    return json(handle(e?.postData?.contents ?? ''));
  } catch (err) {
    return json(fail(err instanceof Error ? err.message : String(err)));
  }
}

/** Opening the address in a browser shows this, which confirms it is the right one. */
export function doGet() {
  return ContentService.createTextOutput('YTailor rule runner. Connect it in YTailor: Settings → Rules.');
}

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Entry point for the timer trigger. */
export async function run(): Promise<void> {
  const started = Number(props().getProperty(RUNNING));
  if (started && Date.now() - started < STALE_RUN_MS) return console.log('Another run is still going.');
  props().setProperty(RUNNING, String(Date.now()));
  try {
    await runOnce();
  } finally {
    props().deleteProperty(RUNNING);
  }
}

async function runOnce(): Promise<void> {
  const report: RunReport = { at: Date.now(), added: 0, remaining: 0 };
  let ran: Rule[] = [];
  let added: AddedVideo[] = [];
  let failure: unknown;
  try {
    const rules = storedRules().filter((r) => r.enabled);
    if (rules.length === 0) console.log('No enabled rules. Add some in YTailor and connect it to this script.');
    else {
      const channels = [...new Map(rules.map((r) => [r.channelId, r.channelTitle]))];
      const found: Video[] = [];
      await fetchChannelVideos(
        channels.map(([id, title]) => ({ id, title, thumb: '' })),
        new Map(),
        (batch) => found.push(...batch),
      );
      const result = await runRules(rules, mergeVideos([], found), { isInPlaylist, add: addToPlaylist });
      ran = result.rules;
      report.added = result.added.length;
      report.remaining = result.remaining;
      added = result.added.map(({ rule, video }) => ({
        at: report.at,
        videoId: video.id,
        title: video.title.slice(0, 100),
        playlistTitle: rule.playlistTitle.slice(0, 100),
      }));
      failure = result.error;
      console.log(result.added.length ? `Added ${summarise(result.added)}.` : 'Nothing new to add.');
      if (result.remaining) console.log(`${result.remaining} more next run.`);
    }
  } catch (e) {
    failure = e;
  }
  if (failure) {
    report.error = describe(failure);
    console.error(report.error);
  }

  // YTailor may have sent new rules while this ran: merge into what is stored now, and skip
  // rules it has deleted meanwhile.
  withLock(() => {
    const current = new Map(storedRules().map((r) => [r.id, r]));
    saveRules(
      ran.flatMap((r) => {
        const cur = current.get(r.id);
        // The stored settings win; the run's videos go last, as the newest handled.
        return cur ? [mergeBookkeeping({ ...cur, handled: r.handled, lastRun: r.lastRun }, cur)] : [];
      }),
    );
    const recent = [...added.reverse(), ...readState().recent].slice(0, RECENT_CAP);
    props().setProperty(STATE, JSON.stringify({ lastRun: report, recent }));
  });

  // Marks the execution as failed, so Google's trigger failure email goes out too.
  if (failure) throw failure;
}

/** Makes a new secret (any old one stops working) and prints what to paste into YTailor. */
export function setup(): void {
  const secret = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  props().setProperty(SECRET, secret);
  let url = '';
  try {
    url = ScriptApp.getService().getUrl() ?? '';
  } catch {
    // Not deployed yet, or the address is not available to this script.
  }
  console.log(
    [
      'Paste these into YTailor: Settings → Rules → Run on a schedule.',
      url.endsWith('/exec')
        ? `Address: ${url}`
        : 'Address: the web app URL that `npm run deploy:script` printed (or Deploy → Manage deployments here).',
      `Secret: ${secret}`,
    ].join('\n'),
  );
}
