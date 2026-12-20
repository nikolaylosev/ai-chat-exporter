import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FetchLike } from '../../../src/util/http';

export const ORIGIN = 'https://alice.yandex.ru';
const DIR = join(import.meta.dirname, '../../fixtures/alice');

export const id = (hex: string) => `00000000-0000-4000-8000-${hex.padStart(12, '0')}`;
export const guid = (hex: string) => `00000000-00000000-00000000-${hex.padStart(8, '0')}`;
export const SEARCH = id('a1');
export const IMAGE = id('a2');
export const UPLOAD = id('a3');

export interface RawMessage {
  history_message_id: string;
  ts_ms: string;
  content: Record<string, unknown>;
}
export interface Chat {
  dialog: { dialog_id: string; [key: string]: unknown };
  messages: RawMessage[];
}

export function fixture(name: string): Chat {
  return JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')) as Chat;
}

export interface ServerOptions {
  chats?: Chat[];
  /** Answers as to a visitor who is not signed in: everything empty. */
  guest?: boolean;
  /** Entries of the list that are not chats. */
  extraObjects?: unknown[];
  /** The most messages the server gives at a time, whatever was asked for. */
  messageCap?: number;
  /** How many chats a page of the list has. */
  listPage?: number;
}

interface Body {
  limit?: number;
  continuation_token?: string;
  dialog_id?: string;
  ts_max_ms?: number;
  last_history_message_id?: string;
  object_ids?: { dialog_id: string }[];
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake alice.yandex.ru: the list by tokens, a chat's details and its messages by pages. */
export function aliceServer(options: ServerOptions = {}) {
  const chats = options.chats ?? ['chat-upload', 'chat-image', 'chat-search'].map(fixture);
  const listed: unknown[] = [
    ...(options.extraObjects ?? []),
    ...chats.map(({ dialog }) => ({ dialog })),
  ];
  const requests: { path: string; body: Body }[] = [];

  const answer = (input: string, init?: RequestInit): Response => {
    const path = new URL(input).pathname.replace(/^\/rpc\//, '');
    const body = JSON.parse(init?.body as string) as Body;
    requests.push({ path, body });
    const headers = new Headers(init?.headers);
    if (
      init?.method !== 'POST' ||
      headers.get('x-ya-app-id') !== 'ru.yandex.webstandalone.desktop' ||
      !/^[0-9a-f]{32}$/.test(headers.get('x-ya-uuid') ?? '')
    ) {
      return json({ Message: 'Invalid headers', HttpCode: 400 }, 400);
    }
    if (path === 'get_alice_state') {
      const user_class = options.guest ? 'UC_NO_LOGIN' : 'UC_LOGIN';
      return json({ FeaturesLimiterCanPassResponses: [{ user_class }] });
    }
    if (path === 'dialog/get_objects') {
      const wanted = body.object_ids?.[0]?.dialog_id;
      const chat = options.guest ? undefined : chats.find((c) => c.dialog.dialog_id === wanted);
      return chat
        ? json({ objects: [{ dialog: chat.dialog }] })
        : json({ Message: 'Object not found', HttpCode: 404 }, 404);
    }
    if (options.guest) return json({});
    if (path === 'dialog/list') {
      const from = Number(body.continuation_token ?? '0');
      const to = from + (options.listPage ?? body.limit ?? 50);
      const objects = listed.slice(from, to);
      if (!objects.length) return json({});
      return json({
        objects,
        ...(to < listed.length ? { continuation_token: String(to) } : {}),
      });
    }
    if (path === 'dialog/read_dialog') {
      const all = chats.find((c) => c.dialog.dialog_id === body.dialog_id)?.messages ?? [];
      const last = all.findIndex((m) => m.history_message_id === body.last_history_message_id);
      const older = (last < 0 ? all : all.slice(0, last)).filter(
        (m) => Number(m.ts_ms) <= (body.ts_max_ms ?? Infinity),
      );
      const limit = Math.min(body.limit ?? 20, options.messageCap ?? Infinity);
      const full = headers.get('x-ya-supported-features')?.includes('supports_bso_answer');
      const messages = older.slice(-limit).map((m) => (full ? m : plain(m)));
      return json(messages.length ? { messages } : {});
    }
    return json({ HttpCode: 404 }, 404);
  };
  const fetchFn: FetchLike = (input, init) => Promise.resolve(answer(input, init));
  return { fetchFn, requests };
}

/** An answer as given to a client that does not say it can read blocks: its text alone. */
function plain(m: RawMessage): RawMessage {
  const response = m.content.response as { plain_response_text?: string } | undefined;
  if (!response) return m;
  const card = { card_id: 'x', text_card: { text: response.plain_response_text } };
  return { ...m, content: { response: { ...response, cards: [card] } } };
}
