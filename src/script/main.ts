// Runs the playlist rules on Google's servers, on an Apps Script time trigger, so they work
// while YTailor is closed. Reads the settings file YTailor keeps in Drive and writes back only
// which videos each rule handled and when it ran. `npm run build:script` bundles this.
import { fetchChannelVideos, mergeVideos } from '../api/feed';
import { addToPlaylist, isInPlaylist } from '../api/playlists';
import { HANDLED_CAP, runRules, summarise } from '../rules';
import { SETTINGS_FILE, parseSettings } from '../store/settings';
import type { Rule, Video } from '../types';

declare const DriveApp: any;
declare const LockService: any;
declare const MailApp: any;
declare const Session: any;

/** The same file YTailor picks: the newest one with its name. Files shared by others are ignored. */
function settingsFile(): any {
  const me = Session.getEffectiveUser().getEmail();
  const files = DriveApp.getFilesByName(SETTINGS_FILE);
  let newest: any = null;
  while (files.hasNext()) {
    const f = files.next();
    if (f.isTrashed() || f.getOwner()?.getEmail() !== me) continue;
    if (!newest || f.getLastUpdated().getTime() > newest.getLastUpdated().getTime()) newest = f;
  }
  if (!newest) throw new Error(`"${SETTINGS_FILE}" is not in your Drive. Open YTailor and let it sync first.`);
  return newest;
}

const read = (file: any): string => file.getBlob().getDataAsString('UTF-8');

/**
 * Adds a run's bookkeeping to the settings as they are now. Everything else is left untouched,
 * including fields this copy of the script does not know, so edits made during the run and
 * settings added by a newer YTailor survive.
 */
export function withBookkeeping(json: string, ran: Rule[]): string {
  const settings = JSON.parse(json);
  const byId = new Map(ran.map((r) => [r.id, r]));
  for (const rule of settings.rules ?? []) {
    const done = byId.get(rule?.id);
    if (!done) continue;
    rule.handled = [...new Set([...(rule.handled ?? []), ...done.handled])].slice(-HANDLED_CAP);
    rule.lastRun = Math.max(rule.lastRun ?? 0, done.lastRun ?? 0) || undefined;
  }
  return JSON.stringify(settings);
}

async function runOnce(): Promise<void> {
  const rules = parseSettings(read(settingsFile())).rules.filter((r) => r.enabled);
  if (rules.length === 0) return console.log('No enabled rules.');

  const channels = [...new Map(rules.map((r) => [r.channelId, r.channelTitle]))];
  const found: Video[] = [];
  await fetchChannelVideos(
    channels.map(([id, title]) => ({ id, title, thumb: '' })),
    new Map(),
    (batch) => found.push(...batch),
  );
  const result = await runRules(rules, mergeVideos([], found), { isInPlaylist, add: addToPlaylist });

  // Read again right before writing: the run takes a while and YTailor may have saved meanwhile.
  const file = settingsFile();
  file.setContent(withBookkeeping(read(file), result.rules));

  console.log(result.added.length ? `Added ${summarise(result.added)}.` : 'Nothing new to add.');
  if (result.remaining) console.log(`${result.remaining} more next run.`);
  if (result.error) throw result.error;
}

/** Entry point for the trigger. Emails the owner when a run fails, since nobody is watching it. */
export async function run(): Promise<void> {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) return console.log('Another run is still going.');
  try {
    await runOnce();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(message);
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'YTailor rules stopped', message);
    throw e;
  } finally {
    lock.releaseLock();
  }
}
