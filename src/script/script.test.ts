// Runs the built Code.js, not the sources, against fake Google services: what is uploaded to
// Apps Script is what gets tested.
import { build } from 'vite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ScriptReply } from '../schedule';
import type { Rule } from '../types';

let code = '';
let manifest: any;
beforeAll(async () => {
  const out: any = await build({ configFile: 'vite.script.config.ts', logLevel: 'silent', build: { write: false } });
  const files = out[0].output;
  code = files.find((f: any) => f.fileName === 'Code.js').code;
  manifest = JSON.parse(files.find((f: any) => f.fileName === 'appsscript.json').source);
}, 30_000);

const SECRET = 'a'.repeat(64);
const HOUR = 3_600_000;
const iso = (hoursAgo: number) => new Date(Date.now() - hoursAgo * HOUR).toISOString();

const rule = (extra: Partial<Rule> = {}): Rule => ({
  id: 'r1',
  enabled: true,
  channelId: 'UCaaa',
  channelTitle: 'Chan',
  prefixes: [],
  playlistId: 'PL1',
  playlistTitle: 'Listen2',
  where: 'top',
  since: Date.now() - 24 * HOUR,
  handled: [],
  ...extra,
});

let store: Record<string, string>;
let inserted: any[];
let listed: string[];
let inPlaylist: string[];
let onInsert: () => void;
let locks: number;
let logs: string[];

beforeEach(() => {
  [store, inserted, listed, inPlaylist, onInsert, locks, logs] = [{ secret: SECRET }, [], [], [], () => {}, 0, []];
});

/** Two recent videos, v-old and v-new, plus a live one. Channels have no streams playlist (404). */
const YouTube = {
  PlaylistItems: {
    list: (_part: string, p: any) => {
      if (p.videoId) return { items: inPlaylist.includes(p.videoId) ? [{ id: 'x' }] : [] };
      listed.push(p.playlistId);
      if (p.playlistId.startsWith('UULV')) {
        throw Object.assign(new Error('not found'), { details: { code: 404, message: 'not found' } });
      }
      return {
        items: ['v-new', 'v-old', 'v-live'].map((videoId) => ({ contentDetails: { videoId, videoPublishedAt: iso(1) } })),
      };
    },
    insert: (body: any, part: string) => {
      onInsert();
      inserted.push({ part, ...body.snippet });
    },
  },
  Videos: {
    list: (_part: string, p: any) => ({
      items: p.id.split(',').map((id: string) => ({
        id,
        snippet: {
          title: `Title ${id}`,
          channelId: 'UCaaa',
          channelTitle: 'Chan',
          publishedAt: iso(id === 'v-old' ? 5 : 1),
          liveBroadcastContent: id === 'v-live' ? 'live' : 'none',
        },
        contentDetails: { duration: 'PT10M' },
      })),
    }),
  },
};

function call<T>(fn: string, ...args: unknown[]): T {
  const env = {
    YouTube,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => store[k] ?? null,
        setProperty: (k: string, v: string) => {
          expect(v.length).toBeLessThanOrEqual(9000);
          store[k] = v;
        },
        setProperties: (o: Record<string, string>) => Object.assign(store, o),
        deleteProperty: (k: string) => delete store[k],
        getProperties: () => ({ ...store }),
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock: () => locks++, releaseLock: () => locks-- }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text: string) => ({ text, setMimeType: (m: string) => ({ text, mime: m }) }),
    },
    Utilities: { getUuid: () => '0123abcd-0000-4000-8000-' + Math.random().toString(16).slice(2, 14).padEnd(12, '0') },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/AKfycbX/exec' }) },
    console: { log: (s: string) => logs.push(s), error: (s: string) => logs.push(s) },
    // Not available in Apps Script; using one would fail here as it would there.
    fetch: undefined,
    localStorage: undefined,
    window: undefined,
    document: undefined,
    URL: undefined,
    URLSearchParams: undefined,
    setTimeout: undefined,
    crypto: undefined,
  };
  return new Function(...Object.keys(env), '__args', `${code}\nreturn ${fn}(...__args);`)(...Object.values(env), args);
}

/** A request as YTailor sends it, through doPost. */
function post(body: unknown): ScriptReply {
  const out = call<{ text: string; mime: string }>('doPost', { postData: { contents: JSON.stringify(body) } });
  expect(out.mime).toBe('json');
  return JSON.parse(out.text);
}

const send = (rules: Rule[], updatedAt = 1) => post({ secret: SECRET, rules, updatedAt });
const status = () => post({ secret: SECRET }) as Extract<ScriptReply, { ok: true }>;
const run = () => call<Promise<void>>('runYTailorRules');

describe('Apps Script web app', () => {
  it('refuses requests without the right secret, and changes nothing', () => {
    for (const body of [{ rules: [rule()] }, { secret: 'b'.repeat(64), rules: [rule()] }, { secret: SECRET.slice(1), rules: [] }]) {
      expect(post(body)).toEqual({ ok: false, error: expect.stringMatching(/Wrong secret/) });
    }
    expect(call<any>('doPost', { postData: { contents: 'not json' } }).text).toMatch(/not a request from YTailor/);
    expect(Object.keys(store)).toEqual(['secret']);
  });

  it('refuses everything until setup has made a secret', () => {
    delete store.secret;
    expect(post({ secret: '', rules: [] })).toMatchObject({ ok: false, error: expect.stringMatching(/run "setup"/) });
  });

  it('stores the rules it is sent and returns them with its state', () => {
    const reply = send([rule(), rule({ id: 'r2', playlistId: 'PL2' })]);
    expect(reply).toMatchObject({ ok: true, state: { recent: [] } });
    expect(status().rules.map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('replaces rules with a newer copy, keeping what it already handled', () => {
    send([rule({ handled: ['a'] }), rule({ id: 'r2' })], 1);
    send([rule({ prefixes: ['X'], handled: ['b'] })], 2);
    const [only, ...rest] = status().rules;
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ id: 'r1', prefixes: ['X'], handled: ['a', 'b'] });
    expect(store['rule:r2']).toBeUndefined();
  });

  it('only learns handled videos from an older copy, so it cannot undo edits made elsewhere', () => {
    send([rule({ prefixes: ['New'] })], 5);
    send([rule({ prefixes: ['Old'], handled: ['h'] }), rule({ id: 'gone' })], 3);
    expect(status().rules).toEqual([expect.objectContaining({ prefixes: ['New'], handled: ['h'] })]);
  });

  it('cleans up what it is sent', () => {
    send([{ ...rule(), extra: 'x' } as any, { id: 7 } as any]);
    expect(status().rules).toEqual([rule()]);
    expect(post({ secret: SECRET, rules: Array.from({ length: 51 }, (_, i) => rule({ id: `r${i}` })) })).toMatchObject({
      ok: false,
    });
  });

  it('keeps a rule with a long handled list within one property', () => {
    const handled = Array.from({ length: 500 }, (_, i) => `v${String(i).padStart(10, '0')}`);
    send([rule({ handled, prefixes: Array.from({ length: 80 }, (_, i) => `A long prefix number ${i}`) })]);
    const kept = status().rules[0].handled;
    expect(kept.length).toBeLessThan(500);
    expect(kept.at(-1)).toBe(handled.at(-1));
  });

  it('answers a browser visit with a pointer to YTailor', () => {
    expect(call<any>('doGet').text).toMatch(/YTailor/);
  });
});

describe('scheduled run', () => {
  it('adds new videos oldest first and reports them', async () => {
    send([rule()]);
    await run();
    expect(inserted.map((i) => i.resourceId.videoId)).toEqual(['v-old', 'v-new']); // no live stream
    expect(inserted[0]).toMatchObject({ part: 'snippet', playlistId: 'PL1', position: 0 });
    const { rules, state } = status();
    expect(rules[0].handled).toEqual(['v-old', 'v-new']);
    expect(rules[0].lastRun).toBeGreaterThan(0);
    expect(state.lastRun).toMatchObject({ added: 2, remaining: 0 });
    expect(state.recent.map((v) => [v.title, v.playlistTitle])).toEqual([
      ['Title v-new', 'Listen2'],
      ['Title v-old', 'Listen2'],
    ]);
    expect(store.running).toBeUndefined();
    expect(locks).toBe(0);

    await run();
    expect(inserted).toHaveLength(2);
    expect(status().state).toMatchObject({ lastRun: { added: 0 }, recent: { length: 2 } });
  });

  it('does not add a video the playlist already has', async () => {
    send([rule()]);
    inPlaylist = ['v-old'];
    await run();
    expect(inserted.map((i) => i.resourceId.videoId)).toEqual(['v-new']);
    expect(status().rules[0].handled).toEqual(['v-old', 'v-new']);
  });

  it('looks up each channel once, and only channels with an enabled rule', async () => {
    send([rule(), rule({ id: 'r2', playlistId: 'PL2' }), rule({ id: 'r3', channelId: 'UCbbb', enabled: false })]);
    await run();
    expect(listed.sort()).toEqual(['UULFaaa', 'UULVaaa']);
    expect(inserted).toHaveLength(4);
  });

  it('keeps rules YTailor sent during the run', async () => {
    send([rule(), rule({ id: 'r2', playlistId: 'PL2' })], 1);
    onInsert = () => {
      if (inserted.length === 0) send([rule({ prefixes: ['T'], handled: ['other'] })], 2);
    };
    await run();
    const rules = status().rules;
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ prefixes: ['T'], handled: ['other', 'v-old', 'v-new'] });
  });

  it('records what was done before a failure and the error, then fails', async () => {
    send([rule()]);
    onInsert = () => {
      if (inserted.length === 1) {
        throw Object.assign(new Error('x'), { details: { code: 403, message: 'Quota is used up', errors: [{ reason: 'quotaExceeded' }] } });
      }
    };
    await expect(run()).rejects.toThrow('Quota is used up');
    const { rules, state } = status();
    expect(rules[0].handled).toEqual(['v-old']);
    expect(state.lastRun).toMatchObject({ added: 1, error: 'Quota is used up' });
    expect(store.running).toBeUndefined();
  });

  it('runs without rules and says so', async () => {
    await run();
    expect(status().state.lastRun).toMatchObject({ added: 0 });
    expect(logs[0]).toMatch(/No enabled rules/);
  });

  it('skips a run while another one is going, but not after one died', async () => {
    send([rule()]);
    store.running = String(Date.now() - 60_000);
    await run();
    expect(inserted).toHaveLength(0);
    store.running = String(Date.now() - 60 * 60_000);
    await run();
    expect(inserted).toHaveLength(2);
  });
});

describe('setup', () => {
  it('makes a new secret, which replaces the old one, and prints what to paste', () => {
    call('setup');
    expect(store.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(logs[0]).toContain('Address: https://script.google.com/macros/s/AKfycbX/exec');
    expect(logs[0]).toContain(`Secret: ${store.secret}`);
    expect(send([])).toMatchObject({ ok: false });
  });

  it('asks only for YouTube access and opens the web app to YTailor', () => {
    expect(manifest.oauthScopes).toEqual(['https://www.googleapis.com/auth/youtube']);
    expect(manifest.webapp).toEqual({ executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' });
  });
});
