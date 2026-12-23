import type { Conversation, ConversationList, ConversationSummary } from '../../model/conversation';
import type { Instruction, UserMemory } from '../../model/memory';
import type { Project, ProjectSummary } from '../../model/project';
import { fetchJson, HttpError, type FetchLike } from '../../util/http';
import { ChatNotFoundError, parseOrThrowFor } from '../errors';
import type { PlatformAdapter } from '../types';
import { isoDate, toConversation } from './normalize';
import {
  aiProfileSchema,
  authSchema,
  collectionAnswerSchema,
  collectionListSchema,
  collectionSchema,
  threadListSchema,
  threadSchema,
  type RawCollection,
  type RawEntry,
  type RawThread,
  type RawThreadItem,
} from './schema';
import {
  PERPLEXITY_ORIGIN,
  perplexityChatUrl,
  perplexityConversationId,
  perplexityFileKey,
  perplexityProjectId,
  perplexityProjectUrl,
} from './urls';

const PLATFORM = 'perplexity.ai';
/** What the web app sends with every request. */
const CLIENT = 'version=2.18&source=default';
const LIST_PAGE = 50;
const MAX_LIST_PAGES = 400;
const ENTRY_PAGE = 100;
const MAX_ENTRY_PAGES = 100;

const parse = <T>(
  schema: Parameters<typeof parseOrThrowFor<T>>[1],
  value: unknown,
  where: string,
) => parseOrThrowFor(PLATFORM, schema, value, where);

/**
 * Reads Perplexity through the web app's JSON API (docs/platforms-perplexity.md).
 * Runs in the content script on www.perplexity.ai: requests are same-origin, with
 * the page's cookies and no token. Files come from two Amazon S3 hosts through
 * links signed for about twenty minutes, signed again on each read of the thread.
 */
export class PerplexityAdapter implements PlatformAdapter {
  readonly platform = 'perplexity' as const;

  constructor(
    private readonly fetchFn: FetchLike,
    private readonly currentUrl: () => string,
    private readonly origin = PERPLEXITY_ORIGIN,
  ) {}

  private request(path: string, body?: unknown): Promise<unknown> {
    const url = `${this.origin}${path}${path.includes('?') ? '&' : '?'}${CLIENT}`;
    return fetchJson(this.fetchFn, url, {
      headers: {
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    });
  }

  /**
   * A visitor who is not signed in gets empty lists, the same as a user with
   * nothing there. Called when a list is empty, so that a lost sign-in is not
   * taken for an empty history.
   */
  private async requireSignIn(): Promise<void> {
    const url = `${this.origin}/api/auth/session`;
    const auth = parse(authSchema, await fetchJson(this.fetchFn, url), 'session');
    if (!auth.user?.id) throw new HttpError(401, url);
  }

  getCurrentConversationId(): string | null {
    return perplexityConversationId(this.currentUrl());
  }

  async listConversations(
    onProgress?: (loaded: number) => void,
    shouldStop?: () => boolean,
  ): Promise<ConversationList> {
    const conversations: ConversationSummary[] = [];
    const { complete, stopped } = await this.pages(
      async (offset) => {
        const raw = await this.request('/rest/thread/list_ask_threads', {
          limit: LIST_PAGE,
          offset,
          ascending: false,
          search_term: '',
        });
        const items = parse(threadListSchema, raw, 'list');
        if (offset === 0 && !items.length) await this.requireSignIn();
        return items;
      },
      (item) => item.slug,
      (fresh) => {
        conversations.push(...fresh.map((item) => this.summary(item)));
        onProgress?.(conversations.length);
      },
      shouldStop,
    );
    if (complete) return { conversations };
    return {
      conversations,
      incomplete: { loaded: conversations.length, ...(stopped ? { stopped } : {}) },
    };
  }

  /**
   * Reads a list by offsets until a page brings nothing new. The offset moves by
   * what a page gave, so a server that gives less than asked for loses nothing.
   */
  private async pages<T>(
    page: (offset: number) => Promise<T[]>,
    key: (item: T) => string,
    add: (fresh: T[]) => void,
    shouldStop?: () => boolean,
  ): Promise<{ complete: boolean; stopped?: true }> {
    const seen = new Set<string>();
    let offset = 0;
    for (let n = 0; n < MAX_LIST_PAGES; n++) {
      if (n > 0 && shouldStop?.()) return { complete: false, stopped: true };
      const items = await page(offset);
      const fresh = items.filter((item) => !seen.has(key(item)) && seen.add(key(item)));
      if (!fresh.length) return { complete: true };
      add(fresh);
      offset += items.length;
    }
    return { complete: false };
  }

  async getConversation(id: string): Promise<Conversation> {
    const { thread, entries, complete } = await this.thread(id);
    return {
      ...toConversation(id, thread, entries, { url: perplexityChatUrl(id, this.origin) }),
      ...(complete ? {} : { incomplete: true as const }),
    };
  }

  /** The thread's entries, oldest first, page by page. */
  private async thread(
    id: string,
  ): Promise<{ thread: RawThread; entries: RawEntry[]; complete: boolean }> {
    const entries: RawEntry[] = [];
    const seen = new Set<string>();
    let first: RawThread | null = null;
    let cursor: string | null | undefined;
    for (let page = 0; page < MAX_ENTRY_PAGES; page++) {
      const query = new URLSearchParams({
        with_schematized_response: 'true',
        limit: String(ENTRY_PAGE),
        from_first: 'true',
        ...(cursor ? { cursor } : {}),
      });
      let raw: unknown;
      try {
        raw = await this.request(`/rest/thread/${encodeURIComponent(id)}?${query.toString()}`);
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) {
          throw new ChatNotFoundError(PLATFORM, id);
        }
        throw error;
      }
      const thread = parse(threadSchema, raw, 'chat');
      first ??= thread;
      let fresh = 0;
      for (const entry of thread.entries) {
        if (seen.has(entry.uuid)) continue;
        seen.add(entry.uuid);
        entries.push(entry);
        fresh++;
      }
      if (!thread.has_next_page || !thread.next_cursor || !fresh) {
        return { thread: first, entries, complete: true };
      }
      cursor = thread.next_cursor;
    }
    return { thread: first ?? { entries: [] }, entries, complete: false };
  }

  /**
   * The personalization settings as instructions. Perplexity shows no list of
   * what it remembers on the plan seen, so the note says so. Birth date, gender
   * and location are left out: they are not instructions.
   */
  async getMemory(): Promise<UserMemory> {
    const profile = parse(
      aiProfileSchema,
      await this.request('/rest/user/get_user_ai_profile'),
      'profile',
    );
    const instructions: Instruction[] = [];
    const add = (field: Instruction['field'], value: string | null | undefined) => {
      if (value?.trim()) instructions.push({ field, text: value.trim() });
    };
    add('occupation', profile.occupation);
    add('company', profile.company_name);
    add('about', profile.bio);
    // A style the user changed from Perplexity's default, as "Response length: Short".
    for (const pref of Object.values(
      profile.answer_styling_preferences?.preference_metadata ?? {},
    )) {
      if (!pref?.selected_option || pref.selected_option === pref.default_option) continue;
      const option = pref.options?.find((o) => o.id === pref.selected_option);
      const value = option?.value || pref.selected_option;
      add('style', pref.label ? `${pref.label}: ${value}` : value);
    }
    return {
      platform: 'perplexity',
      memories: [],
      memoriesShown: false,
      instructions,
      ...(profile.disabled === true ? { instructionsEnabled: false } : {}),
      ...(profile.use_memory === false ? { memoryEnabled: false } : {}),
    };
  }

  /** A link signed again for a file of a chat read before. */
  async fileLink(conversationId: string, attachmentId: string): Promise<string | null> {
    const { entries } = await this.thread(conversationId);
    for (const entry of entries) {
      const links = [
        ...(entry.attachments ?? []),
        ...(entry.media_items ?? []).flatMap((m) => [m.image, m.url]),
      ];
      const found = links.find((url) => url && perplexityFileKey(url) === attachmentId);
      if (found) return found;
    }
    return null;
  }

  /** Projects for the export page's Projects tab. */
  async listProjects(): Promise<ProjectSummary[]> {
    const projects: ProjectSummary[] = [];
    await this.pages(
      async (offset) =>
        parse(
          collectionListSchema,
          await this.request(
            `/rest/collections/list_user_collections?limit=${LIST_PAGE}&offset=${offset}`,
          ),
          'projects',
        ),
      (c) => c.uuid,
      (fresh) => projects.push(...fresh.map((c) => this.projectSummary(c))),
    );
    return projects;
  }

  /** A project with its instructions and chats; its files are not read yet. */
  async getProject(id: string): Promise<Project> {
    const raw = await this.request(
      `/rest/collections/get_collection?collection_slug=${encodeURIComponent(id)}`,
    );
    const answer = parse(collectionAnswerSchema, raw, 'project');
    if (answer.status === 'failed') throw new ChatNotFoundError(PLATFORM, id);
    const project = parse(collectionSchema, raw, 'project');
    const conversations = await this.projectChats(project);
    return {
      ...this.projectSummary(project),
      instructions: (project.instructions ?? '').trim(),
      knowledge: [],
      conversations,
    };
  }

  private async projectChats(project: RawCollection): Promise<ConversationSummary[]> {
    const out: ConversationSummary[] = [];
    const slug = project.slug || project.uuid;
    await this.pages(
      async (offset) => {
        const query = new URLSearchParams({
          collection_slug: slug,
          limit: String(LIST_PAGE),
          offset: String(offset),
        });
        const raw = await this.request(`/rest/collections/list_collection_threads?${query}`);
        return parse(threadListSchema, raw, 'project chats');
      },
      (item) => item.slug,
      (fresh) => out.push(...fresh.map((item) => this.summary(item, project.title || undefined))),
    );
    return out;
  }

  /** The project of the open project page or of the open chat; null elsewhere. */
  async getCurrentProject(): Promise<{ id: string; name: string } | null> {
    const url = this.currentUrl();
    const id = perplexityProjectId(url);
    if (id) {
      const raw = await this.request(
        `/rest/collections/get_collection?collection_slug=${encodeURIComponent(id)}`,
      );
      if (parse(collectionAnswerSchema, raw, 'project').status === 'failed') return null;
      const project = parse(collectionSchema, raw, 'project');
      return { id: project.uuid, name: project.title };
    }
    const chat = perplexityConversationId(url);
    if (!chat) return null;
    const query = new URLSearchParams({ with_schematized_response: 'true', limit: '1' });
    const raw = await this.request(`/rest/thread/${encodeURIComponent(chat)}?${query}`);
    const info = parse(threadSchema, raw, 'chat').thread_metadata?.collection_info;
    return info?.uuid ? { id: info.uuid, name: info.title ?? '' } : null;
  }

  private projectSummary(c: RawCollection): ProjectSummary {
    return {
      id: c.uuid,
      platform: 'perplexity',
      name: c.title,
      description: (c.description ?? '').trim(),
      createdAt: null,
      updatedAt: isoDate(c.updated_datetime),
      url: perplexityProjectUrl(c.uuid, this.origin),
    };
  }

  private summary(item: RawThreadItem, project?: string): ConversationSummary {
    const name = project ?? (item.collection?.title?.trim() || undefined);
    return {
      id: item.slug,
      platform: 'perplexity',
      title: item.title || item.query_str || '',
      createdAt: null,
      updatedAt: isoDate(item.last_query_datetime),
      url: perplexityChatUrl(item.slug, this.origin),
      ...(name ? { project: name } : {}),
    };
  }
}
