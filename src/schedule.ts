// What YTailor and the scheduled Apps Script (src/script) say to each other. YTailor sends its
// rules with the secret; the script keeps its own copy, runs it on a timer, and answers with
// the rules' bookkeeping and how its last run went.
import type { Rule } from './types';

/** One video a scheduled run added. */
export interface AddedVideo {
  at: number;
  videoId: string;
  title: string;
  playlistTitle: string;
}

export interface RunReport {
  at: number;
  added: number;
  /** Matches left for the next run because the per-run cap was reached. */
  remaining: number;
  error?: string;
}

export interface ScriptState {
  lastRun?: RunReport;
  /** Latest additions across runs, newest first. */
  recent: AddedVideo[];
}

export interface ScriptRequest {
  secret: string;
  /** The rules to run from now on. Left out to only ask how things are going. */
  rules?: Rule[];
  /** When YTailor's settings were last edited. An older copy cannot replace newer rules. */
  updatedAt?: number;
}

export type ScriptReply = { ok: true; rules: Rule[]; state: ScriptState } | { ok: false; error: string };

/** How many of the latest additions the script remembers. */
export const RECENT_CAP = 30;
/** More rules than this in one request is refused. */
export const MAX_RULES = 50;
