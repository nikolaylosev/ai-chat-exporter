import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FetchLike } from '../../../src/util/http';

export const ORIGIN = 'https://giga.chat';
const DIR = join(import.meta.dirname, '../../fixtures/gigachat');

export const id = (hex: string) => `00000000-0000-4000-8000-${hex.padStart(12, '0')}`;
export const PROJECT = id('900');
export const SEARCH = id('b1');
export const IMAGE = id('b2');
export const UPLOAD = id('b3');
export const CODE = id('b4');

export interface RawMessage {
  id: string;
  role: string;
  value?: string;
  content?: Record<string, unknown>[];
  [key: string]: unknown;
}
export interface Chat {
  session: { id: string; [key: string]: unknown };
  messages: RawMessage[];
}

export function fixture(name: string): Chat {
  return JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')) as Chat;
}

export interface ServerOptions {
  chats?: Chat[];
  /** Answers as to a visitor who is not signed in. */
  guest?: boolean;
  /** The most items the server gives on a page, whatever was asked for. */
  pageCap?: number;
  /** The memory facts; `memory-facts.json` by default. Off: the profile says memory is off. */
  facts?: { id: string; value: string; updatedAt?: string }[];
  memoryOff?: boolean;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const error = (status: number, message: string) =>
  json({ code: 'GC-GB-E0002', message, timestamp: '2026-12-23T13:53:21.998319+0300' }, status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A Spring page of `items`. */
function page<T>(items: T[], url: URL, cap: number) {
  const size = Math.min(Number(url.searchParams.get('size') ?? 20), cap);
  const number = Number(url.searchParams.get('page') ?? 0);
  const content = items.slice(number * size, (number + 1) * size);
  return {
    content,
    number,
    numberOfElements: content.length,
    totalElements: items.length,
    totalPages: Math.ceil(items.length / size),
  };
}

/** A fake giga.chat: the profile, the list and a chat's messages by pages. */
export function gigachatServer(options: ServerOptions = {}) {
  const chats =
    options.chats ?? ['chat-code', 'chat-upload', 'chat-image', 'chat-search'].map(fixture);
  const requests: string[] = [];
  const cap = options.pageCap ?? Infinity;

  const answer = (input: string, init?: RequestInit): Response => {
    const url = new URL(input);
    requests.push(url.pathname + url.search);
    const headers = new Headers(init?.headers);
    if (!UUID.test(headers.get('x-request-id') ?? '')) {
      return error(400, 'can not find X-Request-Id header in request');
    }
    if (options.guest) return error(401, 'Unauthorized');
    if (url.pathname === '/api/profile/api/v0/users') {
      return json({
        gigachatId: PROJECT,
        createdAt: '2025-11-07T12:22:48.789039+0300',
        settings: { memory: !options.memoryOff },
      });
    }
    if (headers.get('x-project-id') !== PROJECT) {
      return error(403, 'can not find X-Project-Id header in request');
    }
    if (url.pathname === '/api/giga-proxy/api/v0/memory/facts') {
      const all =
        options.facts ??
        (
          JSON.parse(readFileSync(join(DIR, 'memory-facts.json'), 'utf8')) as {
            facts: { id: string; value: string }[];
          }
        ).facts;
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Math.min(Number(url.searchParams.get('limit') ?? 20), cap);
      return json({ facts: all.slice(offset, offset + limit), factsLimit: 100, total: all.length });
    }
    const path = url.pathname.replace('/api/giga-back-web/api/v0', '');
    if (path === '/sessions') {
      return json(
        page(
          chats.map((c) => c.session),
          url,
          cap,
        ),
      );
    }
    const match = /^\/sessions\/([^/]+)(\/messages)?$/.exec(path);
    const chat = chats.find((c) => c.session.id === match?.[1]);
    if (!match || !chat) return error(404, 'Session not found');
    if (!match[2]) return json(chat.session);
    const order = url.searchParams.get('sort')?.endsWith('DESC') ? -1 : 1;
    const messages = order > 0 ? chat.messages : [...chat.messages].reverse();
    return json(page(messages, url, cap));
  };
  const fetchFn: FetchLike = (input, init) => Promise.resolve(answer(input, init));
  return { fetchFn, requests };
}
