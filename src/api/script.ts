// Talks to your own Apps Script web app (src/script), which runs the rules on a schedule.
// No Google sign-in is involved: the secret in the request is what the script checks.
import type { ScriptReply, ScriptRequest, ScriptState } from '../schedule';
import { parseSettings } from '../store/settings';
import type { Rule, ScriptLink } from '../types';

export class ScriptError extends Error {}

export interface ScriptAnswer {
  /** The script's copy of the rules; only their bookkeeping is of use here. */
  rules: Rule[];
  state: ScriptState;
}

/** Sends the rules (or, without them, only asks how runs went). */
export async function callScript(link: ScriptLink, rules?: Rule[], updatedAt?: number): Promise<ScriptAnswer> {
  const request: ScriptRequest = { secret: link.secret, rules, updatedAt };
  let res: Response;
  try {
    // text/plain keeps this a "simple" request: Apps Script cannot answer a CORS preflight.
    res = await fetch(link.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(request),
    });
  } catch {
    throw new ScriptError(
      'Could not reach the script. Check the address, and that it is deployed as a web app that anyone can access.',
    );
  }
  let reply: ScriptReply;
  try {
    reply = await res.json();
  } catch {
    throw new ScriptError(`The script did not answer with data (HTTP ${res.status}). Is the address right?`);
  }
  if (!reply || reply.ok !== true) throw new ScriptError(reply?.ok === false ? reply.error : 'Unexpected answer from the script.');
  return {
    rules: parseSettings(JSON.stringify({ rules: reply.rules })).rules,
    state: { lastRun: reply.state?.lastRun, recent: Array.isArray(reply.state?.recent) ? reply.state.recent : [] },
  };
}
