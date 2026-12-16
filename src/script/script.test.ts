// Runs the built Code.js, not the sources, against fake Google services: what is pasted into
// Apps Script is what gets tested.
import { build } from 'vite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Rule } from '../types';

let code = '';
beforeAll(async () => {
  const out: any = await build({ configFile: 'vite.script.config.ts', logLevel: 'silent', build: { write: false } });
  code = out[0].output[0].code;
}, 30_000);

const ME = 'me@example.com';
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

const file = (settings: unknown, { owner = ME, trashed = false, updated = 1 } = {}) => {
  const f = {
    json: JSON.stringify(settings),
    writes: 0,
    isTrashed: () => trashed,
    getOwner: () => ({ getEmail: () => owner }),
    getLastUpdated: () => new Date(updated),
    getBlob: () => ({ getDataAsString: () => f.json }),
    setContent: (s: string) => {
      f.json = s;
      f.writes++;
    },
  };
  return f;
};

let files: ReturnType<typeof file>[];
let inserted: any[];
let mails: string[][];
let listed: string[];
let inPlaylist: string[];
let onInsert: () => void;
let locked: boolean;
let released: number;

beforeEach(() => {
  [files, inserted, mails, listed, inPlaylist, onInsert, locked, released] = [[], [], [], [], [], () => {}, false, 0];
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
          title: id,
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

function run(): Promise<void> {
  const env = {
    YouTube,
    DriveApp: {
      getFilesByName: (name: string) => {
        expect(name).toBe('YTailor settings.json');
        const left = [...files];
        return { hasNext: () => left.length > 0, next: () => left.shift() };
      },
    },
    LockService: { getScriptLock: () => ({ tryLock: () => !locked, releaseLock: () => released++ }) },
    MailApp: { sendEmail: (...args: string[]) => mails.push(args) },
    Session: { getEffectiveUser: () => ({ getEmail: () => ME }) },
    console: { log: () => {}, error: () => {} },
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
  return new Function(...Object.keys(env), `${code}\nreturn runYTailorRules();`)(...Object.values(env));
}

const saved = (i = 0) => JSON.parse(files[i].json);

describe('Apps Script bundle', () => {
  it('adds new videos oldest first and records them, without touching other settings', async () => {
    files = [file({ favourites: ['UCz'], someNewerSetting: 7, updatedAt: 42, rules: [rule()] })];
    await run();
    expect(inserted.map((i) => i.resourceId.videoId)).toEqual(['v-old', 'v-new']); // no live stream
    expect(inserted[0]).toMatchObject({ part: 'snippet', playlistId: 'PL1', position: 0 });
    expect(saved()).toMatchObject({ favourites: ['UCz'], someNewerSetting: 7, updatedAt: 42 });
    expect(saved().rules[0].handled).toEqual(['v-old', 'v-new']);
    expect(saved().rules[0].lastRun).toBeGreaterThan(0);
    expect(released).toBe(1);

    await run();
    expect(inserted).toHaveLength(2);
  });

  it('does not add a video the playlist already has', async () => {
    files = [file({ rules: [rule()] })];
    inPlaylist = ['v-old'];
    await run();
    expect(inserted.map((i) => i.resourceId.videoId)).toEqual(['v-new']);
    expect(saved().rules[0].handled).toEqual(['v-old', 'v-new']);
  });

  it('looks up each channel once, and only channels with an enabled rule', async () => {
    files = [
      file({
        rules: [rule(), rule({ id: 'r2', playlistId: 'PL2' }), rule({ id: 'r3', channelId: 'UCbbb', enabled: false })],
      }),
    ];
    await run();
    expect(listed.sort()).toEqual(['UULFaaa', 'UULVaaa']);
    expect(inserted).toHaveLength(4);
  });

  it('keeps edits saved by YTailor during the run', async () => {
    files = [file({ favourites: [], rules: [rule()] })];
    onInsert = () => {
      files[0].json = JSON.stringify({ favourites: ['new'], rules: [rule({ prefixes: ['A'], handled: ['other'] })] });
    };
    await run();
    expect(saved().favourites).toEqual(['new']);
    expect(saved().rules[0]).toMatchObject({ prefixes: ['A'], handled: ['other', 'v-old', 'v-new'] });
  });

  it('uses the newest file of its own, skipping trashed and shared ones', async () => {
    files = [
      file({ rules: [rule()] }, { updated: 1 }),
      file({ rules: [rule()] }, { updated: 2 }),
      file({ rules: [rule()] }, { updated: 3, trashed: true }),
      file({ rules: [rule()] }, { updated: 4, owner: 'someone@example.com' }),
    ];
    await run();
    expect(files.map((f) => f.writes)).toEqual([0, 1, 0, 0]);
  });

  it('records what was done before a failure, emails the owner and fails', async () => {
    files = [file({ rules: [rule()] })];
    onInsert = () => {
      if (inserted.length === 1) {
        throw Object.assign(new Error('x'), { details: { code: 403, message: 'Quota is used up', errors: [{ reason: 'quotaExceeded' }] } });
      }
    };
    await expect(run()).rejects.toThrow('Quota is used up');
    expect(saved().rules[0].handled).toEqual(['v-old']);
    expect(mails).toEqual([[ME, 'YTailor rules stopped', 'Quota is used up']]);
    expect(released).toBe(1);
  });

  it('says what to do when YTailor has not synced yet', async () => {
    await expect(run()).rejects.toThrow(/let it sync first/);
    expect(mails).toHaveLength(1);
  });

  it('skips a run while another one is going', async () => {
    files = [file({ rules: [rule()] })];
    locked = true;
    await run();
    expect(inserted).toHaveLength(0);
    expect(released).toBe(0);
  });
});
