import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FetchLike } from '../../../src/util/http';

export const ORIGIN = 'https://chat.qwen.ai';
export const TOKEN = 'test-token';
const DIR = join(import.meta.dirname, '../../fixtures/qwen');

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), 'utf8')) as unknown;
}

export const id = (hex: string) => `00000000-0000-4000-8000-${hex.padStart(12, '0')}`;
export const SEARCH = id('c1');
export const IMAGE = id('c2');
export const IN_PROJECT = id('c3');
export const UPLOAD = id('c4');
export const PROJECT = id('f1');

interface Item {
  id: string;
  title: string;
  project_id?: string | null;
  [key: string]: unknown;
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json({ success: true, request_id: 'r', data });
const refused = (code: string, message = '') =>
  json({ success: false, request_id: 'r', data: { code, message } });

export interface ServerOptions {
  /** Chats outside projects; the fixture's when not given. */
  chats?: Item[];
  /** Chats of the test project; the fixture's when not given. */
  projectChats?: Item[];
  /** Pinned chats, which the paged list may leave out. */
  pinned?: Item[];
  /** How many chats a page has. */
  pageSize?: number;
  /** Answers the first ask for this chat with only its newest message, then the rest. */
  pagedChat?: string;
}

/** A fake chat.qwen.ai: the paged list, projects, chats from fixtures. */
export function qwenServer(options: ServerOptions = {}) {
  const chats = new Map<string, { data: Record<string, unknown> }>();
  for (const name of ['search-think', 'image', 'project', 'upload']) {
    const c = fixture(`chat-${name}.json`) as { data: Record<string, unknown> & { id: string } };
    chats.set(c.data.id, c);
  }
  const listed = options.chats ?? (fixture('chats-page.json') as { data: Item[] }).data;
  const inProject =
    options.projectChats ?? (fixture('project-chats.json') as { data: Item[] }).data;
  const projects = (fixture('projects.json') as { data: unknown[] }).data;
  const pageSize = options.pageSize ?? 50;
  const requests: string[] = [];

  const page = (items: Item[], n: number) => items.slice((n - 1) * pageSize, n * pageSize);

  const fetchFn: FetchLike = (input, init) => {
    const url = new URL(input);
    const path = url.pathname.replace(/^\/api\/v2/, '');
    requests.push(`${path}${url.search}`);
    const auth = new Headers(init?.headers).get('authorization');
    if (auth !== `Bearer ${TOKEN}`) return Promise.resolve(refused('Unauthorized'));
    const n = Number(url.searchParams.get('page') ?? '1');
    if (path === '/chats/') {
      const project = url.searchParams.get('project_id');
      if (project === PROJECT) return Promise.resolve(ok(page(inProject, n)));
      if (project) return Promise.resolve(ok([]));
      return Promise.resolve(ok(page(listed, n)));
    }
    if (path === '/chats/pinned') return Promise.resolve(ok(options.pinned ?? []));
    if (path === '/projects/') return Promise.resolve(ok(projects));
    if (path === `/projects/${PROJECT}`) return Promise.resolve(ok(projects[0]));
    if (path === `/projects/${PROJECT}/files`) {
      return Promise.resolve(ok((fixture('project-files.json') as { data: unknown }).data));
    }
    if (path.startsWith('/projects/')) return Promise.resolve(refused('Not_Found', 'No project'));
    const chatId = /^\/chats\/([^/]+)$/.exec(path)?.[1];
    if (chatId) {
      const chat = chats.get(chatId);
      if (!chat) return Promise.resolve(refused('Not_Found', 'Chat not found'));
      if (options.pagedChat === chatId) return Promise.resolve(ok(pagedPart(chat.data, url)));
      return Promise.resolve(json(chat));
    }
    return Promise.resolve(new Response('not found', { status: 404 }));
  };
  return { fetchFn, requests };
}

/**
 * The chat as the server would give it in two parts: first only its newest
 * message with `has_more_older`, then, for `cursor`, the others.
 */
function pagedPart(data: Record<string, unknown>, url: URL): unknown {
  const chat = data.chat as { history: { messages: Record<string, { timestamp: number }> } };
  const all = Object.entries(chat.history.messages).sort(
    ([, a], [, b]) => b.timestamp - a.timestamp,
  );
  const [newest, ...older] = all;
  const first = url.searchParams.get('cursor') === null;
  const messages = Object.fromEntries(first ? [newest!] : older);
  return {
    ...data,
    chat: {
      ...chat,
      history: {
        ...chat.history,
        messages,
        pagination: first
          ? { enabled: true, oldest_id: newest![0], has_more_older: true, has_more_newer: false }
          : { enabled: true, oldest_id: older.at(-1)![0], has_more_older: false },
      },
    },
  };
}
