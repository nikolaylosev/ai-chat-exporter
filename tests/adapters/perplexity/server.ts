import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FetchLike } from '../../../src/util/http';

export const ORIGIN = 'https://www.perplexity.ai';
const DIR = join(import.meta.dirname, '../../fixtures/perplexity');

export const id = (hex: string) => `00000000-0000-4000-8000-${hex.padStart(12, '0')}`;
export const SEARCH = id('a1');
export const IMAGE = id('a2');
export const UPLOAD = id('a3');
export const IN_PROJECT = id('a4');
export const PROJECT = id('c1');

export interface Thread {
  slug: string;
  thread: {
    entries: { uuid: string; [key: string]: unknown }[];
    thread_metadata: { updated_at: string; collection_info: unknown; [key: string]: unknown };
    [key: string]: unknown;
  };
}

export function fixture(name: string): Thread {
  return JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')) as Thread;
}
export const collections = () =>
  JSON.parse(readFileSync(join(DIR, 'collections.json'), 'utf8')) as {
    uuid: string;
    [key: string]: unknown;
  }[];

export interface ServerOptions {
  threads?: Thread[];
  /** Answers as to a visitor who is not signed in. */
  guest?: boolean;
  /** The most items the server gives at a time, whatever was asked for. */
  pageCap?: number;
  /** The personalization answer; `ai-profile.json` by default. */
  aiProfile?: unknown;
  /** Signs file links with this word, as the real one signs them anew on each read. */
  signature?: () => string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake www.perplexity.ai: the session, the list, threads by cursor, projects. */
export function perplexityServer(options: ServerOptions = {}) {
  const threads =
    options.threads ??
    ['thread-upload', 'thread-project', 'thread-image', 'thread-search'].map(fixture);
  const requests: string[] = [];
  const cap = options.pageCap ?? Infinity;
  const item = (t: Thread, i: number, all: Thread[]) => ({
    slug: t.slug,
    uuid: t.thread.entries[0]?.uuid,
    title: t.thread.thread_metadata.title,
    query_str: t.thread.entries[0]?.['query_str'],
    last_query_datetime: t.thread.thread_metadata.updated_at,
    has_next_page: i < all.length - 1,
    total_threads: all.length,
    collection: t.thread.thread_metadata.collection_info,
  });
  const resign = (value: unknown): unknown => {
    if (!options.signature) return value;
    return JSON.parse(
      JSON.stringify(value).replace(
        /X-Amz-Signature=[^"&]*/g,
        `X-Amz-Signature=${options.signature()}`,
      ),
    );
  };

  const answer = (input: string, init?: RequestInit): Response => {
    const url = new URL(input);
    requests.push(url.pathname + url.search);
    if (url.pathname === '/api/auth/session') {
      return json(options.guest ? {} : { user: { id: id('e9'), username: 'tester' } });
    }
    if (url.searchParams.get('version') === null || url.searchParams.get('source') !== 'default') {
      return json({ detail: 'version and source expected' }, 400);
    }
    if (url.pathname === '/rest/thread/list_ask_threads') {
      if (init?.method !== 'POST') return json({ detail: 'Method Not Allowed' }, 405);
      if (options.guest) return json([]);
      const body = JSON.parse(init.body as string) as { limit: number; offset: number };
      const size = Math.min(body.limit, cap);
      return json(
        threads.slice(body.offset, body.offset + size).map((t, i, all) => item(t, i, all)),
      );
    }
    const thread = /^\/rest\/thread\/([^/]+)$/.exec(url.pathname);
    if (thread) {
      if (options.guest) return json({ detail: { error_code: 'VIEW_THREAD_NOT_ALLOWED' } }, 403);
      const found = threads.find((t) => t.slug === decodeURIComponent(thread[1]!));
      if (!found) return json({ detail: { error_code: 'THREAD_NOT_FOUND' } }, 404);
      const size = Math.min(Number(url.searchParams.get('limit') ?? 10), cap);
      const from = Number(url.searchParams.get('cursor') ?? 0);
      const entries = found.thread.entries.slice(from, from + size);
      const more = from + size < found.thread.entries.length;
      return json(
        resign({
          ...found.thread,
          entries,
          has_next_page: more,
          next_cursor: more ? String(from + size) : null,
        }),
      );
    }
    if (url.pathname === '/rest/user/get_user_ai_profile') {
      return json(
        options.aiProfile ?? JSON.parse(readFileSync(join(DIR, 'ai-profile.json'), 'utf8')),
      );
    }
    if (url.pathname === '/rest/collections/list_user_collections') {
      return json(options.guest ? [] : collections());
    }
    if (url.pathname === '/rest/collections/get_collection') {
      const found = collections().find((c) => c.uuid === url.searchParams.get('collection_slug'));
      return found
        ? json({ status: 'completed', ...found })
        : json({ status: 'failed', error_code: 'VIEW_COLLECTION_NOT_ALLOWED' });
    }
    if (url.pathname === '/rest/collections/list_collection_threads') {
      const slug = url.searchParams.get('collection_slug');
      const inside = threads.filter(
        (t) =>
          (t.thread.thread_metadata.collection_info as { uuid?: string } | null)?.uuid === slug,
      );
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const size = Math.min(Number(url.searchParams.get('limit') ?? 20), cap);
      return json(inside.slice(offset, offset + size).map((t, i, all) => item(t, i, all)));
    }
    return json({ detail: 'Not Found' }, 404);
  };
  const fetchFn: FetchLike = (input, init) => Promise.resolve(answer(input, init));
  return { fetchFn, requests };
}
