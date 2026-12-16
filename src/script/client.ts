// Stands in for src/api/client.ts when the rule code is bundled for Google Apps Script
// (see vite.script.config.ts). There is no fetch or access token there: calls go through the
// "YouTube Data API v3" advanced service, which Google authorises as the script's owner.
import type { Page } from '../api/client';

export type { Page };

declare const YouTube: any;

export class ApiError extends Error {
  constructor(
    public status: number,
    public reason: string,
    message: string,
  ) {
    super(message);
  }
}

interface Options {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  cost?: number;
}

export async function yt<T>(
  path: string,
  { part, ...rest }: Record<string, string | number | undefined>,
  { method = 'GET', body }: Options = {},
): Promise<T> {
  const call = `${method} ${path}`;
  try {
    if (call === 'GET playlistItems') return YouTube.PlaylistItems.list(part, rest);
    if (call === 'GET videos') return YouTube.Videos.list(part, rest);
    if (call === 'POST playlistItems') return YouTube.PlaylistItems.insert(body, part);
  } catch (e: any) {
    const details = e?.details;
    throw new ApiError(
      Number(details?.code) || 0,
      details?.errors?.[0]?.reason ?? '',
      details?.message ?? e?.message ?? String(e),
    );
  }
  throw new Error(`Not supported in the script: ${call}`);
}

export async function ytAll<T>(): Promise<T[]> {
  throw new Error('Not supported in the script');
}
