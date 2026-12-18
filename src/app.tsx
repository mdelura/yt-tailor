import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AuthError, describeError } from './api/client';
import { favouriteGroups, fetchChannelVideos, fetchSubscriptions, keepSubscribed, mergeVideos } from './api/feed';
import {
  addToPlaylist,
  fetchPlaylists,
  findInPlaylist,
  isInPlaylist,
  removeFromPlaylist,
  type Where,
} from './api/playlists';
import { mergeBookkeeping, runRules, summarise } from './rules';
import { callScript } from './api/script';
import type { ScriptState } from './schedule';
import { syncSettings } from './sync';
import { DAILY_QUOTA, getQuota } from './api/quota';
import { describeDriveError, readRemote, writeRemote } from './api/drive';
import { CLIENT_ID, getToken, hasDriveScope, sessionExpired, signIn, signOut, tokenExpiresAt } from './auth';
import { demoChannels, demoPlaylists, demoVideos, IS_DEMO } from './demo';
import { fmtAge } from './format';
import { cacheClear, cacheGet, cacheSet } from './store/cache';
import { loadSettings, saveSettings } from './store/settings';
import type { Channel, Playlist, ScriptLink, Settings as SettingsT, Video, WatchLater } from './types';

/** Settings sync state shown in the Settings panel. */
export type SyncStatus =
  | { state: 'off'; reason: string }
  | { state: 'syncing' }
  | { state: 'ok'; at: number }
  | { state: 'error'; message: string };

/** The scheduled Apps Script, as last heard from. Shown in Settings → Schedule. */
export interface ScheduleStatus {
  busy: boolean;
  checkedAt?: number;
  state?: ScriptState;
  error?: string;
}
import { Feed } from './ui/Feed';
import { PlaylistLinks } from './ui/PlaylistLinks';
import { PlaylistMenu } from './ui/PlaylistMenu';
import type { LaterState, Slot } from './ui/VideoCard';
import { Settings } from './ui/Settings';

const FEED_TTL = 30 * 60_000;
const SUBS_TTL = 24 * 60 * 60_000;
// Bumped when lists saved by older versions must not be reused: v2 drops the alphabetical
// download, which repeated some channels and left others out.
const SUBS_KEY = 'subs-v2';
const PLAYLISTS_TTL = 60 * 60_000;
const SYNC_DEBOUNCE = 2000;
const SYNC_ON_FOCUS_AFTER = 60_000;

/**
 * Changes the script needs to hear about: the link and the rules, minus their bookkeeping
 * (which comes back from the script and would otherwise start another round).
 */
const scriptKey = (s: SettingsT): string =>
  s.script && !IS_DEMO ? JSON.stringify([s.script, s.rules.map(({ handled: _h, lastRun: _l, ...r }) => r)]) : '';

export function App() {
  const [settings, setSettings] = useState<SettingsT>(loadSettings);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [videos, setVideos] = useState<Video[]>([]);
  const [feedAt, setFeedAt] = useState<number | null>(null);
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null);
  const [signedIn, setSignedIn] = useState(() => IS_DEMO || !!getToken());
  const [progress, setProgress] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [adding, setAdding] = useState<Video | null>(null);
  /** The playlist dialog is open to choose the Watch Later stand-in, not for a one-off add. */
  const [choosing, setChoosing] = useState(false);
  /** Per one-tap playlist (Watch Later, the second one): video id → where it was put. */
  const [quick, setQuick] = useState<Record<Slot, Record<string, LaterState>>>({ later: {}, secondary: {} });
  const [showSettings, setShowSettings] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [rulesBusy, setRulesBusy] = useState(false);
  const [sync, setSync] = useState<SyncStatus>({
    state: 'off',
    reason: IS_DEMO ? 'Sync is off in the demo.' : 'Sign in to sync settings between devices.',
  });
  const [quota, setQuota] = useState(getQuota);
  const [schedule, setSchedule] = useState<ScheduleStatus>({ busy: false });

  // Latest values for async code that outlives a render.
  const live = useRef({
    settings,
    channels,
    videos,
    busy: false,
    rulesBusy: false,
    syncBusy: false,
    syncAgain: false,
    syncTimer: 0,
    syncedAt: 0,
    scriptBusy: false,
    scriptAgain: false,
    /** scriptKey() of what the script last accepted. */
    scriptKey: '',
  });
  live.current.settings = settings;
  live.current.channels = channels;
  live.current.videos = videos;

  const slotTarget = (slot: Slot): WatchLater | undefined =>
    slot === 'later' ? live.current.settings.watchLater : live.current.settings.secondary;

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 5000);
  };

  /**
   * Called first thing from a click: if the sign-in ran out since last time, renews it right
   * away (still inside the click, so the popup is allowed) before the action goes on.
   */
  async function renewIfExpired(): Promise<boolean> {
    if (IS_DEMO || getToken() || !sessionExpired()) return true;
    try {
      await signIn();
      setSignedIn(true);
      syncNow();
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }

  const fail = (e: unknown) => {
    if (e instanceof AuthError) setSignedIn(false);
    notify(describeError(e));
  };

  /** Stores settings locally. `touch` marks them as edited now and schedules an upload. */
  const updateSettings = (next: SettingsT, touch = true) => {
    const s = touch ? { ...next, updatedAt: Date.now() } : next;
    live.current.settings = s;
    setSettings(s);
    saveSettings(s);
    if (touch) scheduleSync();
  };

  const scheduleSync = () => {
    clearTimeout(live.current.syncTimer);
    live.current.syncTimer = window.setTimeout(syncNow, SYNC_DEBOUNCE);
  };

  /**
   * Remembers that a playlist was just opened or added to. Use times merge per playlist when
   * syncing, so this does not mark the settings as edited: that would let a device with stale
   * favourites or rules overwrite newer ones just because a playlist was opened on it.
   */
  const markPlaylistUsed = (id: string) => {
    const current = live.current.settings;
    updateSettings({ ...current, playlistUsed: { ...current.playlistUsed, [id]: Date.now() } }, false);
    scheduleSync();
  };

  /** Two-way settings sync with the Drive app-data folder. Safe to call at any time. */
  async function syncNow() {
    if (IS_DEMO) return setSync({ state: 'off', reason: 'Sync is off in the demo.' });
    if (!getToken()) return setSync({ state: 'off', reason: 'Sign in to sync settings between devices.' });
    if (!hasDriveScope()) {
      return setSync({
        state: 'off',
        reason: 'Sync is off: sign out and sign in again, keeping the Google Drive box ticked.',
      });
    }
    if (live.current.syncBusy) {
      live.current.syncAgain = true;
      return;
    }
    live.current.syncBusy = true;
    setSync({ state: 'syncing' });
    try {
      const before = live.current.settings;
      const res = await syncSettings(before, { readRemote, writeRemote });
      if (res.pulled) {
        // Edited while we were talking to Drive: keep the edit and go round again.
        if (live.current.settings !== before) live.current.syncAgain = true;
        else updateSettings(res.settings, false);
      }
      live.current.syncedAt = Date.now();
      setSync({ state: 'ok', at: live.current.syncedAt });
    } catch (e) {
      if (e instanceof AuthError) {
        setSignedIn(false);
        setSync({ state: 'off', reason: 'Sign in to sync settings between devices.' });
      } else {
        setSync({ state: 'error', message: describeDriveError(e) });
      }
    } finally {
      live.current.syncBusy = false;
      if (live.current.syncAgain) {
        live.current.syncAgain = false;
        syncNow();
      }
    }
  }

  /** Applies playlist rules to the feed currently loaded. `manual` also reports "nothing to do". */
  async function runRulesNow(manual = false) {
    const rules = live.current.settings.rules;
    if (!rules.some((r) => r.enabled)) {
      if (manual) notify('No enabled rules to run.');
      return;
    }
    if (!IS_DEMO && !getToken()) {
      setSignedIn(false);
      if (manual) notify('Sign in to run rules.');
      return;
    }
    if (live.current.rulesBusy) return;
    live.current.rulesBusy = true;
    setRulesBusy(true);
    try {
      const deps = IS_DEMO
        ? { isInPlaylist: async () => false, add: async () => {} }
        : { isInPlaylist, add: addToPlaylist };
      const res = await runRules(rules, live.current.videos, deps);
      // Merge only the run's bookkeeping, so edits made while it ran are kept.
      const ran = new Map(res.rules.map((r) => [r.id, r]));
      const current = live.current.settings;
      updateSettings({
        ...current,
        rules: current.rules.map((r) => {
          const done = ran.get(r.id);
          return done ? { ...r, handled: done.handled, lastRun: done.lastRun } : r;
        }),
      });
      const summary = res.added.length ? `Rules added ${summarise(res.added)}` : '';
      if (res.error) {
        if (res.error instanceof AuthError) setSignedIn(false);
        notify(`${summary ? summary + ', then stopped: ' : 'Rules stopped: '}${describeError(res.error)}`);
      } else if (summary) {
        notify(
          summary +
            (res.remaining ? ` (${res.remaining} more next run)` : '') +
            (IS_DEMO ? ' (demo, nothing was changed)' : ''),
        );
      } else if (manual) {
        notify('Rules ran: nothing new to add.');
      }
    } finally {
      live.current.rulesBusy = false;
      setRulesBusy(false);
      setQuota(getQuota());
    }
  }

  /**
   * Sends the rules to the scheduled script and takes back what it handled. With `link`, tries
   * a new address and secret, which are kept only if the script accepts them.
   */
  async function talkToScript(link?: ScriptLink): Promise<void> {
    const target = link ?? live.current.settings.script;
    if (IS_DEMO || !target) return;
    if (live.current.scriptBusy) {
      if (!link) live.current.scriptAgain = true;
      return;
    }
    live.current.scriptBusy = true;
    setSchedule((s) => ({ ...s, busy: true }));
    try {
      const sent = { ...live.current.settings, script: target };
      const answer = await callScript(target, sent.rules, sent.updatedAt);
      const current = live.current.settings;
      if (link) updateSettings({ ...current, script: link });
      // Videos the script added count as handled here too, so a run in the browser skips them.
      const theirs = new Map(answer.rules.map((r) => [r.id, r]));
      let changed = false;
      const rules = live.current.settings.rules.map((r) => {
        const t = theirs.get(r.id);
        const merged = t ? mergeBookkeeping(r, t) : r;
        if (merged.handled.length !== r.handled.length || merged.lastRun !== r.lastRun) {
          changed = true;
          return merged;
        }
        return r;
      });
      if (changed) {
        // Bookkeeping merges per rule when syncing, so this is not an edit (see markPlaylistUsed).
        updateSettings({ ...live.current.settings, rules }, false);
        scheduleSync();
      }
      live.current.scriptKey = scriptKey(sent);
      setSchedule({ busy: false, checkedAt: Date.now(), state: answer.state });
    } catch (e) {
      setSchedule({ busy: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      live.current.scriptBusy = false;
      if (live.current.scriptAgain) {
        live.current.scriptAgain = false;
        talkToScript();
      }
    }
  }

  /** Tells the script to stop (no rules), then forgets it. The trigger in Apps Script stays. */
  async function disconnectScript() {
    const link = live.current.settings.script;
    if (!link) return;
    let stopped = true;
    try {
      await callScript(link, [], Date.now());
    } catch {
      stopped = false;
    }
    updateSettings({ ...live.current.settings, script: undefined });
    live.current.scriptKey = '';
    setSchedule({ busy: false });
    notify(
      stopped
        ? 'Disconnected. The script has no rules now; delete its trigger in Apps Script to stop it altogether.'
        : 'Disconnected, but the script could not be told to stop: delete its trigger in Apps Script.',
    );
  }

  // Keep the script's rules in step with these, including edits synced from another device.
  const pendingScriptKey = scriptKey(settings);
  useEffect(() => {
    if (!pendingScriptKey || pendingScriptKey === live.current.scriptKey) return;
    const timer = setTimeout(() => talkToScript(), SYNC_DEBOUNCE);
    return () => clearTimeout(timer);
  }, [pendingScriptKey]);

  async function refresh(force = false) {
    if (live.current.busy) return;
    if (IS_DEMO) {
      setChannels(demoChannels());
      setVideos(demoVideos());
      setFeedAt(Date.now());
      return;
    }
    live.current.busy = true;
    setProgress('Loading subscriptions…');
    try {
      let chans = live.current.channels;
      const subs = await cacheGet<Channel[]>(SUBS_KEY);
      if (force || !subs || Date.now() - subs.at > SUBS_TTL || chans.length === 0) {
        chans = await fetchSubscriptions();
        await cacheSet(SUBS_KEY, chans);
        setChannels(chans);
      }

      // Favourites first so the top section fills in quickly.
      const favs = new Set(live.current.settings.favourites);
      const first = chans.filter((c) => favs.has(c.id));
      const rest = chans.filter((c) => !favs.has(c.id));
      let done = 0;
      const onProgress = () => setProgress(`Loading channels ${++done} / ${chans.length}`);

      // Merging with nothing still drops videos past the 30-day window.
      let merged = mergeVideos(keepSubscribed(live.current.videos, chans), []);
      setVideos(merged);
      const known = new Map(merged.map((v) => [v.id, v]));
      // Each videos.list batch goes on screen as soon as it returns.
      const show = (batch: Video[]) => {
        merged = mergeVideos(merged, batch);
        setVideos(merged);
      };
      for (const part of [first, rest]) {
        if (part.length > 0) await fetchChannelVideos(part, known, show, onProgress);
      }
      live.current.videos = merged;
      await cacheSet('feed', merged);
      setFeedAt(Date.now());
      await runRulesNow();
    } catch (e) {
      fail(e);
    } finally {
      live.current.busy = false;
      setProgress(null);
      setQuota(getQuota());
    }
  }

  // Start-up: show the cached feed immediately, then refresh if it is stale.
  useEffect(() => {
    (async () => {
      if (IS_DEMO) return refresh();
      const [subs, feed] = await Promise.all([cacheGet<Channel[]>(SUBS_KEY), cacheGet<Video[]>('feed')]);
      if (subs) {
        setChannels(subs.value);
        live.current.channels = subs.value;
      }
      if (feed) {
        const fresh = mergeVideos(feed.value, []);
        setVideos(fresh);
        live.current.videos = fresh;
        setFeedAt(feed.at);
      }
      // Settings first, so a refresh on this device uses favourites and rules from the other one.
      await syncNow();
      if (getToken() && (!subs || !feed || Date.now() - feed.at > FEED_TTL)) refresh();
    })();

    // Coming back to a tab that sat open: pick up changes made elsewhere.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - live.current.syncedAt > SYNC_ON_FOCUS_AFTER) {
        syncNow();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // Show the "sign-in expired" prompt when the token runs out, not only at the next failed request.
  useEffect(() => {
    if (IS_DEMO || !signedIn) return;
    const at = tokenExpiresAt();
    if (at === null) return setSignedIn(false);
    const timer = setTimeout(() => setSignedIn(!!getToken()), Math.max(0, at - Date.now()) + 1000);
    // Timers are paused in sleeping tabs; check again when the tab comes back.
    const onVisible = () => document.visibilityState === 'visible' && !getToken() && setSignedIn(false);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [signedIn]);

  async function onSignIn() {
    try {
      await signIn();
      setSignedIn(true);
      await syncNow();
      // Renewing an expired sign-in should not cost a full reload of a feed that is still fresh.
      if (!feedAt || Date.now() - feedAt > FEED_TTL) refresh();
    } catch (e) {
      fail(e);
    }
  }

  /** Shows cached playlists at once, then refetches if the cache is over an hour old and we are signed in. */
  async function loadPlaylists() {
    if (IS_DEMO) return setPlaylists(demoPlaylists());
    try {
      const cached = await cacheGet<Playlist[]>('playlists');
      if (cached) setPlaylists(cached.value);
      if (cached && Date.now() - cached.at < PLAYLISTS_TTL) return;
      if (!getToken()) {
        setSignedIn(false);
        return;
      }
      const fresh = await fetchPlaylists();
      setPlaylists(fresh);
      await cacheSet('playlists', fresh);
    } finally {
      setQuota(getQuota());
    }
  }

  /**
   * One-tap add to the playlist standing in for Watch Later, or to the second one-tap playlist.
   * The first Watch Later tap asks which playlist that is; the second one only shows once chosen in Settings.
   */
  async function saveLater(v: Video, where: Where, slot: Slot = 'later', target = slotTarget(slot)) {
    if (!(await renewIfExpired())) return;
    if (!getToken() && !IS_DEMO) return notify('Sign in to add videos to playlists.');
    if (!target) return slot === 'later' ? openAdd(v, true) : undefined;
    const setLater = (f: (m: Record<string, LaterState>) => Record<string, LaterState>) =>
      setQuick((q) => ({ ...q, [slot]: f(q[slot]) }));
    const before = quick[slot][v.id]?.done;
    let removed = false;
    setLater((m) => ({ ...m, [v.id]: { done: m[v.id]?.done, busy: where } }));
    try {
      // Already there (from the other button, or added on YouTube): take the old entry out first,
      // so tapping the other button moves the video instead of listing it twice.
      const existing = IS_DEMO ? null : await findInPlaylist(target.id, v.id);
      if (existing) {
        await removeFromPlaylist(existing);
        removed = true;
      }
      if (!IS_DEMO) await addToPlaylist(target.id, v.id, where);
      setLater((m) => ({ ...m, [v.id]: { done: where } }));
      const moved = existing || (IS_DEMO && before);
      notify(
        `${moved ? 'Moved' : 'Added'} to the ${where} of “${target.title}”${IS_DEMO ? ' (demo, nothing was changed)' : ''}`,
      );
    } catch (e) {
      // If the old entry is already gone, the video is no longer in the playlist at all.
      setLater((m) => ({ ...m, [v.id]: { done: removed ? undefined : before } }));
      fail(e);
      if (removed) notify(`Removed from “${target.title}” but could not add it back: ${describeError(e)}`);
    } finally {
      setQuota(getQuota());
    }
  }

  async function openAdd(v: Video, forLater = false) {
    if (!(await renewIfExpired())) return;
    if (!getToken() && !IS_DEMO) return notify('Sign in to add videos to playlists.');
    setChoosing(forLater);
    setAdding(v);
    try {
      await loadPlaylists();
    } catch (e) {
      setAdding(null);
      fail(e);
    }
  }

  async function openMenu() {
    if (!(await renewIfExpired())) return;
    setShowMenu(true);
    try {
      await loadPlaylists();
    } catch (e) {
      setShowMenu(false);
      fail(e);
    }
  }

  async function pick(p: Playlist, where: Where) {
    if (!adding) return;
    if (choosing) {
      const target: WatchLater = { id: p.id, title: p.title };
      const s = live.current.settings;
      // The two one-tap playlists must differ, so picking the second one here turns that one off.
      updateSettings({ ...s, watchLater: target, secondary: s.secondary?.id === p.id ? undefined : s.secondary });
      setAdding(null);
      return saveLater(adding, where, 'later', target);
    }
    // Optimistic: close the sheet as soon as the request starts; a failure still shows up as a notice.
    const video = adding;
    setAdding(null);
    markPlaylistUsed(p.id);
    try {
      if (!IS_DEMO) await addToPlaylist(p.id, video.id, where);
      notify(`Added to the ${where} of “${p.title}”${IS_DEMO ? ' (demo, nothing was changed)' : ''}`);
    } catch (e) {
      fail(e);
    } finally {
      setQuota(getQuota());
    }
  }

  const groups = useMemo(
    () => favouriteGroups(videos, channels, settings.favourites, settings.perChannel),
    [videos, channels, settings.favourites, settings.perChannel],
  );

  /** Signed in earlier and the hour ran out (not signed out on purpose). */
  const renew = !IS_DEMO && !!CLIENT_ID && !signedIn && sessionExpired();

  return (
    <>
      <header class="top">
        <h1>
          <img class="mark" src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width="24" height="24" />
          YTailor
        </h1>
        <span class="status">
          {progress ?? (feedAt ? `Updated ${fmtAge(feedAt)}` : '')}
          {IS_DEMO && ' · demo data'}
        </span>
        <button aria-haspopup="dialog" aria-expanded={showMenu} title="Open a playlist on YouTube" onClick={openMenu}>
          <svg class="ico" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M3 6h14M3 12h9M3 18h9" />
            <path class="solid" d="M15.5 11.5v8l6.5-4z" />
          </svg>
          <span class="label">Playlists</span>
        </button>
        {signedIn ? (
          <button onClick={async () => (await renewIfExpired()) && refresh(true)} disabled={!!progress}>
            Refresh
          </button>
        ) : (
          <button class="primary" onClick={onSignIn} disabled={!CLIENT_ID}>
            {renew ? 'Sign in again' : 'Sign in with Google'}
          </button>
        )}
        <button class="icon" aria-label="Settings" title="Settings" onClick={() => setShowSettings(true)}>
          <svg class="ico" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
        {showMenu && (
          <PlaylistLinks
            playlists={playlists}
            signedIn={signedIn}
            playlistUsed={settings.playlistUsed}
            onOpen={markPlaylistUsed}
            onClose={() => setShowMenu(false)}
          />
        )}
      </header>

      {renew && (
        <p class="banner renew" role="status">
          <span>
            Google sign-ins last about an hour, so this one has run out.
            {videos.length > 0 && ' The feed below is from before.'}
          </span>
          <button class="primary" onClick={onSignIn}>
            Continue
          </button>
        </p>
      )}

      {!CLIENT_ID && !IS_DEMO && (
        <p class="banner">
          No Google client ID configured. Follow the README to create one and put it in <code>.env</code>, or open{' '}
          <a href="?demo">the demo</a> to try the layout with sample data.
        </p>
      )}

      <Feed
        groups={groups}
        layout={settings.favouritesLayout}
        videos={videos}
        onAdd={(v) => openAdd(v)}
        laterTitle={settings.watchLater?.title}
        secondaryTitle={settings.secondary?.title}
        quick={quick}
        onLater={(v, where, slot) => saveLater(v, where, slot)}
        onOpenSettings={() => setShowSettings(true)}
      />

      <footer>
        <span>
          ≈ {quota.toLocaleString()} / {DAILY_QUOTA.toLocaleString()} API units used today
        </span>
        <span>
          Videos and data from <a href="https://www.youtube.com" target="_blank" rel="noopener">YouTube</a>
        </span>
        <a href="privacy.html">Privacy</a>
      </footer>

      {adding && (
        <PlaylistMenu
          video={adding}
          playlists={playlists}
          playlistUsed={settings.playlistUsed}
          forLater={choosing}
          onPick={pick}
          onClose={() => setAdding(null)}
        />
      )}
      {showSettings && (
        <Settings
          settings={settings}
          channels={channels}
          signedIn={signedIn && !IS_DEMO}
          playlists={playlists}
          rulesBusy={rulesBusy}
          sync={sync}
          schedule={schedule}
          onConnectScript={talkToScript}
          onCheckScript={() => talkToScript()}
          onDisconnectScript={disconnectScript}
          onSync={syncNow}
          onNeedPlaylists={() => loadPlaylists().catch(fail)}
          onRunRules={() => runRulesNow(true)}
          onChange={updateSettings}
          onClearCache={async () => {
            await cacheClear();
            setVideos([]);
            setChannels([]);
            setPlaylists(null);
            setFeedAt(null);
            notify('Cached data cleared.');
          }}
          onSignOut={() => {
            signOut();
            setSignedIn(false);
            setSync({ state: 'off', reason: 'Sign in to sync settings between devices.' });
            setShowSettings(false);
          }}
          onClose={() => setShowSettings(false)}
        />
      )}
      {toast && (
        <div class="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
