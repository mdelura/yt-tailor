import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportable, parseScriptLink, parseSettings } from '../store/settings';
import { callScript } from './script';

const URL_OK = 'https://script.google.com/macros/s/AKfycbX-y_1/exec';
const link = { url: URL_OK, secret: 's'.repeat(64) };

afterEach(() => vi.unstubAllGlobals());

describe('script link', () => {
  it('accepts only an Apps Script web app address and a long secret', () => {
    expect(parseScriptLink({ url: ` ${URL_OK} `, secret: link.secret })).toEqual(link);
    for (const url of ['https://evil.example/macros/s/x/exec', `${URL_OK}?x`, URL_OK.replace('/exec', '/dev'), 'http' + URL_OK.slice(5)]) {
      expect(parseScriptLink({ url, secret: link.secret })).toBeUndefined();
    }
    expect(parseScriptLink({ url: URL_OK, secret: 'short' })).toBeUndefined();
  });

  it('syncs with the settings but is left out of exports', () => {
    const s = parseSettings(JSON.stringify({ rules: [], script: link }));
    expect(s.script).toEqual(link);
    expect(JSON.stringify(exportable(s))).not.toContain(link.secret);
  });
});

describe('callScript', () => {
  const reply = (body: unknown, ok = true) =>
    vi.fn(async (..._args: unknown[]) => ({ status: ok ? 200 : 500, json: async () => body }) as Response);

  it('sends the secret and rules as plain text and returns the answer', async () => {
    const fetch = reply({ ok: true, rules: [{ id: 'r', channelId: 'c', playlistId: 'p', handled: ['v'] }], state: { recent: [] } });
    vi.stubGlobal('fetch', fetch);
    const answer = await callScript(link, [], 5);
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(URL_OK);
    expect(init.headers).toEqual({ 'Content-Type': 'text/plain;charset=utf-8' });
    expect(JSON.parse(init.body as string)).toEqual({ secret: link.secret, rules: [], updatedAt: 5 });
    expect(answer.rules[0]).toMatchObject({ id: 'r', handled: ['v'] });
    expect(answer.state).toEqual({ lastRun: undefined, recent: [] });
  });

  it('passes on what the script refused', async () => {
    vi.stubGlobal('fetch', reply({ ok: false, error: 'Wrong secret.' }));
    await expect(callScript(link)).rejects.toThrow('Wrong secret.');
  });

  it('explains an address that cannot be reached or does not answer with data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(callScript(link)).rejects.toThrow(/anyone can access/);
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 404, json: async () => JSON.parse('<html>') })));
    await expect(callScript(link)).rejects.toThrow(/HTTP 404/);
  });
});
