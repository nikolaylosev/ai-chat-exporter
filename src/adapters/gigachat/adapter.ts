import type { Conversation, ConversationList, ConversationSummary } from '../../model/conversation';
import type { MemoryEntry, UserMemory } from '../../model/memory';
import { fetchJson, HttpError, type FetchLike } from '../../util/http';
import { ChatNotFoundError, parseOrThrowFor } from '../errors';
import type { PlatformAdapter } from '../types';
import { isoDate, toConversation } from './normalize';
import {
  factsSchema,
  messagePageSchema,
  profileSchema,
  sessionPageSchema,
  sessionSchema,
  type RawMessage,
  type RawSession,
} from './schema';
import { GIGACHAT_ORIGIN, gigachatChatUrl, gigachatConversationId } from './urls';

const PLATFORM = 'giga.chat';
const API = '/api/giga-back-web/api/v0';
const PAGE = 100;
const MAX_LIST_PAGES = 500;
const MAX_MESSAGE_PAGES = 1000;
/** What the web app asks for at a time. */
const FACTS_PAGE = 20;

const parse = <T>(
  schema: Parameters<typeof parseOrThrowFor<T>>[1],
  value: unknown,
  where: string,
) => parseOrThrowFor(PLATFORM, schema, value, where);

/**
 * Reads GigaChat through the web app's JSON API (docs/platforms-gigachat.md).
 * Runs in the content script on giga.chat: requests are same-origin, with the
 * page's cookies and no token. Every request names itself with a new
 * `X-Request-Id` and the user with `x-project-id`, which the API asks for.
 * Files come from gc.cdn.giga.chat through links that carry their own key.
 */
export class GigachatAdapter implements PlatformAdapter {
  readonly platform = 'gigachat' as const;
  private projectId: Promise<string> | null = null;

  constructor(
    private readonly fetchFn: FetchLike,
    private readonly currentUrl: () => string,
    private readonly origin = GIGACHAT_ORIGIN,
  ) {}

  private request(path: string, projectId?: string): Promise<unknown> {
    return fetchJson(this.fetchFn, `${this.origin}${path}`, {
      headers: {
        accept: 'application/json',
        'x-request-id': crypto.randomUUID(),
        ...(projectId ? { 'x-project-id': projectId } : {}),
      },
    });
  }

  /**
   * The user's `gigachatId`, which the API wants in `x-project-id`. Asked for once;
   * a failed answer is asked for again next time.
   */
  private user(): Promise<string> {
    this.projectId ??= (async () => {
      const path = '/api/profile/api/v0/users';
      const { gigachatId } = parse(profileSchema, await this.request(path), 'profile');
      // A visitor who is not signed in has no id: the API would refuse anyway.
      if (!gigachatId) throw new HttpError(401, `${this.origin}${path}`);
      return gigachatId;
    })();
    this.projectId.catch(() => (this.projectId = null));
    return this.projectId;
  }

  private async get(path: string): Promise<unknown> {
    return this.request(`${API}${path}`, await this.user());
  }

  getCurrentConversationId(): string | null {
    return gigachatConversationId(this.currentUrl());
  }

  async listConversations(
    onProgress?: (loaded: number) => void,
    shouldStop?: () => boolean,
  ): Promise<ConversationList> {
    const conversations: ConversationSummary[] = [];
    const seen = new Set<string>();
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      if (page > 0 && shouldStop?.()) {
        return { conversations, incomplete: { loaded: conversations.length, stopped: true } };
      }
      const raw = await this.get(`/sessions?page=${page}&size=${PAGE}&sort=lastMessageAt%2CDESC`);
      const { content, totalPages } = parse(sessionPageSchema, raw, 'list');
      for (const session of content ?? []) {
        if (seen.has(session.id)) continue;
        seen.add(session.id);
        conversations.push(this.summary(session));
      }
      onProgress?.(conversations.length);
      if (!content?.length || page + 1 >= (totalPages ?? 0)) return { conversations };
    }
    return { conversations, incomplete: { loaded: conversations.length } };
  }

  async getConversation(id: string): Promise<Conversation> {
    const session = await this.session(id);
    const { messages, complete } = await this.messages(id);
    const url = gigachatChatUrl(session.id, this.origin);
    return {
      ...toConversation(session, messages, { url }),
      ...(complete ? {} : { incomplete: true as const }),
    };
  }

  private async session(id: string): Promise<RawSession> {
    try {
      return parse(sessionSchema, await this.get(`/sessions/${encodeURIComponent(id)}`), 'chat');
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        throw new ChatNotFoundError(PLATFORM, id);
      }
      throw error;
    }
  }

  /**
   * The facts GigaChat remembers, page by page, and whether it uses them. GigaChat
   * has no custom instructions.
   */
  async getMemory(): Promise<UserMemory> {
    const projectId = await this.user();
    const profile = parse(
      profileSchema,
      await this.request('/api/profile/api/v0/users'),
      'profile',
    );
    const memories: MemoryEntry[] = [];
    const seen = new Set<string>();
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const raw = await this.request(
        `/api/giga-proxy/api/v0/memory/facts?offset=${seen.size}&limit=${FACTS_PAGE}`,
        projectId,
      );
      const { facts, total } = parse(factsSchema, raw, 'memory');
      const fresh = (facts ?? []).filter((f) => !seen.has(f.id) && seen.add(f.id));
      for (const f of fresh) {
        if (f.value.trim()) {
          memories.push({ id: f.id, text: f.value.trim(), updatedAt: isoDate(f.updatedAt) });
        }
      }
      if (!fresh.length || seen.size >= (total ?? 0)) break;
    }
    return {
      platform: 'gigachat',
      memories,
      instructions: [],
      ...(profile.settings?.memory === false ? { memoryEnabled: false } : {}),
    };
  }

  /** The chat's messages, oldest first, page by page. */
  private async messages(id: string): Promise<{ messages: RawMessage[]; complete: boolean }> {
    const messages: RawMessage[] = [];
    const seen = new Set<string>();
    for (let page = 0; page < MAX_MESSAGE_PAGES; page++) {
      const raw = await this.get(
        `/sessions/${encodeURIComponent(id)}/messages?page=${page}&size=${PAGE}&sort=createdAt%2CASC`,
      );
      const { content, totalPages } = parse(messagePageSchema, raw, 'messages');
      for (const m of content ?? []) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        messages.push(m);
      }
      if (!content?.length || page + 1 >= (totalPages ?? 0)) return { messages, complete: true };
    }
    return { messages, complete: false };
  }

  private summary(s: RawSession): ConversationSummary {
    return {
      id: s.id,
      platform: 'gigachat',
      title: s.name,
      createdAt: isoDate(s.createdAt),
      updatedAt: isoDate(s.lastMessageAt) ?? isoDate(s.createdAt),
      url: gigachatChatUrl(s.id, this.origin),
    };
  }
}
