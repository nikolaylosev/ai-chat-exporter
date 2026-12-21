import type { Conversation, ConversationList, ConversationSummary } from '../../model/conversation';
import { fetchJson, HttpError, type FetchLike } from '../../util/http';
import { ChatNotFoundError, parseOrThrowFor } from '../errors';
import type { PlatformAdapter } from '../types';
import { isoFromMillis, toConversation } from './normalize';
import {
  messagePageSchema,
  objectsSchema,
  stateSchema,
  type RawDialog,
  type RawMessage,
} from './schema';
import { ALICE_ORIGIN, aliceChatUrl, aliceConversationId } from './urls';

const PLATFORM = 'alice.yandex.ru';
/** What the web app asks for at a time. */
const LIST_PAGE = 50;
const MAX_LIST_PAGES = 500;
const MESSAGE_PAGE = 50;
const MAX_MESSAGE_PAGES = 1000;
/** The web app's name for itself; the API refuses a request without it. */
const APP_ID = 'ru.yandex.webstandalone.desktop';
/**
 * Asks for answers whole. Without it the API gives their text alone and says
 * nothing of the pictures, sources and reasoning it left out.
 */
const FEATURES = 'supports_bso_answer';
/** The class the API gives a visitor who is not signed in. */
const GUEST = 'UC_NO_LOGIN';

const parse = <T>(
  schema: Parameters<typeof parseOrThrowFor<T>>[1],
  value: unknown,
  where: string,
) => parseOrThrowFor(PLATFORM, schema, value, where);

/** 32 hex digits, as the web app makes for a tab; the API wants one but takes any. */
const newTabId = () => crypto.randomUUID().replace(/-/g, '');

/**
 * Reads Alice AI through the web app's JSON API (docs/platforms-alice.md). Runs
 * in the content script on alice.yandex.ru: requests are same-origin, with the
 * page's cookies and no token. Pictures come from the same site.
 */
export class AliceAdapter implements PlatformAdapter {
  readonly platform = 'alice' as const;

  constructor(
    private readonly fetchFn: FetchLike,
    private readonly currentUrl: () => string,
    private readonly origin = ALICE_ORIGIN,
    private readonly tabId = newTabId(),
  ) {}

  private post(path: string, body: unknown): Promise<unknown> {
    return fetchJson(this.fetchFn, `${this.origin}/rpc/${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-ya-app-id': APP_ID,
        'x-ya-uuid': this.tabId,
        'x-ya-supported-features': FEATURES,
      },
      body: JSON.stringify(body),
    });
  }

  /**
   * A guest gets the same empty answers as a user with no chats. Called when an
   * answer is empty, so that a lost sign-in is not taken for an empty history.
   */
  private async requireSignIn(): Promise<void> {
    const state = parse(stateSchema, await this.post('get_alice_state', {}), 'state');
    if (state.FeaturesLimiterCanPassResponses?.some((f) => f.user_class === GUEST)) {
      throw new HttpError(401, `${this.origin}/rpc/`);
    }
  }

  getCurrentConversationId(): string | null {
    return aliceConversationId(this.currentUrl());
  }

  async listConversations(
    onProgress?: (loaded: number) => void,
    shouldStop?: () => boolean,
  ): Promise<ConversationList> {
    const conversations: ConversationSummary[] = [];
    const seen = new Set<string>();
    let token: string | null | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      if (page > 0 && shouldStop?.()) {
        return { conversations, incomplete: { loaded: conversations.length, stopped: true } };
      }
      const raw = await this.post('dialog/list', {
        limit: LIST_PAGE,
        ...(token ? { continuation_token: token } : {}),
      });
      const { objects, continuation_token: next } = parse(objectsSchema, raw, 'list');
      if (!objects?.length) await this.requireSignIn();
      for (const { dialog } of objects ?? []) {
        // The main chat has an empty id and no address of its own.
        if (!dialog?.dialog_id || seen.has(dialog.dialog_id)) continue;
        seen.add(dialog.dialog_id);
        conversations.push(this.summary(dialog));
      }
      onProgress?.(conversations.length);
      if (!next || next === token) return { conversations };
      token = next;
    }
    return { conversations, incomplete: { loaded: conversations.length } };
  }

  async getConversation(id: string): Promise<Conversation> {
    const dialog = await this.dialog(id);
    const { messages, complete } = await this.messages(id);
    // The chat is there, so an answer with no messages may be a sign-in just lost.
    if (!messages.length) await this.requireSignIn();
    return {
      ...toConversation(dialog, messages, {
        url: aliceChatUrl(dialog.dialog_id, this.origin),
        origin: this.origin,
      }),
      ...(complete ? {} : { incomplete: true as const }),
    };
  }

  private async dialog(id: string): Promise<RawDialog> {
    let raw: unknown = {};
    try {
      raw = await this.post('dialog/get_objects', { object_ids: [{ dialog_id: id }] });
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 404) throw error;
    }
    const { objects } = parse(objectsSchema, raw, 'chat');
    const dialog = objects?.find((o) => o.dialog?.dialog_id === id)?.dialog;
    if (dialog) return dialog;
    await this.requireSignIn();
    throw new ChatNotFoundError(PLATFORM, id);
  }

  /**
   * The chat's messages, oldest first. A page holds the newest ones older than
   * the mark, so pages are read back until one brings nothing new: a page shorter
   * than asked for does not say that it is the last.
   */
  private async messages(id: string): Promise<{ messages: RawMessage[]; complete: boolean }> {
    let messages: RawMessage[] = [];
    const known = new Set<string>();
    for (let page = 0; page < MAX_MESSAGE_PAGES; page++) {
      const oldest = messages[0];
      const raw = await this.post('dialog/read_dialog', {
        dialog_id: id,
        limit: MESSAGE_PAGE,
        ts_max_ms: oldest ? Number(oldest.ts_ms) : Number.MAX_SAFE_INTEGER,
        ...(oldest ? { last_history_message_id: oldest.history_message_id } : {}),
      });
      const fresh = (parse(messagePageSchema, raw, 'messages').messages ?? []).filter(
        (m) => !known.has(m.history_message_id),
      );
      if (!fresh.length) return { messages, complete: true };
      fresh.forEach((m) => known.add(m.history_message_id));
      messages = [...fresh, ...messages];
      if (!Number(messages[0]?.ts_ms)) return { messages, complete: false };
    }
    return { messages, complete: false };
  }

  private summary(d: RawDialog): ConversationSummary {
    return {
      id: d.dialog_id,
      platform: 'alice',
      title: d.title || d.original_title || '',
      createdAt: isoFromMillis(d.creation_ts_ms),
      updatedAt: isoFromMillis(d.last_update_ts_ms),
      url: aliceChatUrl(d.dialog_id, this.origin),
    };
  }
}
