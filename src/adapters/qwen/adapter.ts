import type {
  Attachment,
  Conversation,
  ConversationList,
  ConversationSummary,
} from '../../model/conversation';
import type { Project, ProjectSummary } from '../../model/project';
import { log } from '../../shared/logger';
import { fetchJson, HttpError, type FetchLike } from '../../util/http';
import { ChatNotFoundError, parseOrThrowFor } from '../errors';
import type { PlatformAdapter } from '../types';
import { isoFromSeconds, toConversation } from './normalize';
import {
  chatPageSchema,
  chatSchema,
  envelopeSchema,
  messageSchema,
  projectFilesSchema,
  projectListSchema,
  projectSchema,
  refusalSchema,
  type RawChat,
  type RawChatItem,
  type RawMessage,
  type RawProject,
} from './schema';
import {
  QWEN_ORIGIN,
  qwenChatUrl,
  qwenConversationId,
  qwenProjectId,
  qwenProjectUrl,
} from './urls';

const MAX_LIST_PAGES = 500;
/** Older parts of a long chat, asked for one after another. */
const MAX_HISTORY_PAGES = 200;
/** The web app's version, sent as it sends it. */
const APP_VERSION = '0.3.61';

const PLATFORM = 'chat.qwen.ai';

const parse = <T>(
  schema: Parameters<typeof parseOrThrowFor<T>>[1],
  value: unknown,
  where: string,
) => parseOrThrowFor(PLATFORM, schema, value, where);

/** An answer the API refused in its own envelope (`success: false`). */
class RefusedError extends Error {
  constructor(
    readonly code: string,
    detail: string,
    where: string,
  ) {
    super(`${PLATFORM} refused ${where}: ${code} ${detail}`.trim());
    this.name = 'RefusedError';
  }
}

/** Codes of a refusal that means the user is not signed in (the web app's own list). */
const AUTH_CODES = new Set(['unauthorized', 'invalid token', 'forbidden']);

/**
 * Reads Qwen (Qwen Studio, formerly Qwen Chat) through the web app's JSON API
 * (docs/platforms-qwen.md). Runs in the content script on chat.qwen.ai: requests
 * are same-origin, with the cookies and the user's token from the page's storage,
 * read for each request and never kept or logged. Files come from cdn.qwenlm.ai
 * through links that carry their own key.
 */
export class QwenAdapter implements PlatformAdapter {
  readonly platform = 'qwen' as const;

  constructor(
    private readonly fetchFn: FetchLike,
    private readonly currentUrl: () => string,
    /** The page's sign-in token, or null when signed out. */
    private readonly token: () => string | null,
    private readonly origin = QWEN_ORIGIN,
  ) {}

  /** GET returning `data`; a refusal in the envelope becomes an error. */
  private async get(path: string, where: string): Promise<unknown> {
    const url = `${this.origin}/api/v2${path}`;
    const token = this.token();
    if (!token) throw new HttpError(401, url);
    const raw = await fetchJson(this.fetchFn, url, {
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
        source: 'web',
        version: APP_VERSION,
      },
    });
    const envelope = parse(envelopeSchema, raw, where);
    if (envelope.success) return envelope.data;
    const refusal = refusalSchema.safeParse(envelope.data);
    const code = (refusal.success && refusal.data.code) || '';
    if (AUTH_CODES.has(code.toLowerCase())) throw new HttpError(401, url);
    const detail = refusal.success ? refusal.data.message || refusal.data.details || '' : '';
    throw new RefusedError(code, detail, where);
  }

  getCurrentConversationId(): string | null {
    return qwenConversationId(this.currentUrl());
  }

  /**
   * Every chat: the ones outside projects page by page, pinned ones too, then each
   * project's chats with the project's name.
   */
  async listConversations(
    onProgress?: (loaded: number) => void,
    shouldStop?: () => boolean,
  ): Promise<ConversationList> {
    const result: ConversationSummary[] = [];
    const seen = new Set<string>();
    const add = (items: RawChatItem[], project?: string) => {
      let fresh = 0;
      for (const item of items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        fresh++;
        result.push(this.summary(item, project));
      }
      onProgress?.(result.length);
      return fresh;
    };
    const stopped = () => ({
      conversations: result,
      incomplete: { loaded: result.length, stopped: true },
    });

    for (let page = 1; page <= MAX_LIST_PAGES; page++) {
      if (page > 1 && shouldStop?.()) return stopped();
      const items = await this.chatPage(`/chats/?page=${page}&exclude_project=true`);
      if (items.length === 0 || add(items) === 0) break;
    }
    try {
      add(parse(chatPageSchema, await this.get('/chats/pinned', 'pinned'), 'pinned'));
    } catch (error) {
      if (error instanceof HttpError && error.isAuth) throw error;
      log.warn('Qwen pinned chats not read', error);
    }
    for (const project of await this.projects()) {
      if (shouldStop?.()) return stopped();
      for (const item of await this.projectChats(project.id)) {
        add([item], project.name || undefined);
      }
    }
    return { conversations: result };
  }

  private async chatPage(path: string): Promise<RawChatItem[]> {
    return parse(chatPageSchema, await this.get(path, 'chats'), 'chats');
  }

  private async projects(): Promise<RawProject[]> {
    return parse(projectListSchema, await this.get('/projects/', 'projects'), 'projects');
  }

  private async projectChats(id: string): Promise<RawChatItem[]> {
    const out: RawChatItem[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= MAX_LIST_PAGES; page++) {
      const query = new URLSearchParams({ project_id: id, page: String(page) });
      const items = await this.chatPage(`/chats/?${query.toString()}`);
      const fresh = items.filter((c) => !seen.has(c.id));
      fresh.forEach((c) => seen.add(c.id));
      out.push(...fresh);
      if (fresh.length === 0) break;
    }
    return out;
  }

  async getConversation(id: string): Promise<Conversation> {
    const chat = await this.chat(id);
    const messages = Object.entries(chat.chat.history.messages).map(([key, value]) =>
      parse(messageSchema, value, `messages.${key}`),
    );
    await this.olderMessages(id, chat, messages);
    const project = chat.project_id ? await this.projectName(chat.project_id) : undefined;
    return toConversation(chat, messages, {
      url: qwenChatUrl(chat.id, this.origin),
      ...(project ? { project } : {}),
    });
  }

  private async chat(id: string, query = ''): Promise<RawChat> {
    let raw: unknown;
    try {
      raw = await this.get(`/chats/${encodeURIComponent(id)}${query}`, 'chat');
    } catch (error) {
      if (error instanceof RefusedError && /not.?found|not.?exist/i.test(error.message)) {
        throw new ChatNotFoundError(PLATFORM, id);
      }
      throw error;
    }
    return parse(chatSchema, raw, 'chat');
  }

  /**
   * Asked for whole, a chat comes with all its messages; should the server give
   * it in parts (`pagination.has_more_older`), the older parts are read the way
   * the web app scrolls up.
   */
  private async olderMessages(id: string, chat: RawChat, messages: RawMessage[]): Promise<void> {
    let pagination = chat.chat.history.pagination;
    const known = new Set(messages.map((m) => m.id));
    for (let page = 0; page < MAX_HISTORY_PAGES; page++) {
      if (!pagination?.enabled || !pagination.has_more_older || !pagination.oldest_id) return;
      const query = new URLSearchParams({ cursor: pagination.oldest_id, direction: 'up' });
      const older = await this.chat(id, `?${query.toString()}`);
      let fresh = 0;
      for (const [key, value] of Object.entries(older.chat.history.messages)) {
        const message = parse(messageSchema, value, `messages.${key}`);
        if (known.has(message.id)) continue;
        known.add(message.id);
        messages.push(message);
        fresh++;
      }
      if (fresh === 0) return;
      pagination = older.chat.history.pagination;
    }
  }

  private async projectName(id: string): Promise<string | undefined> {
    try {
      const project = parse(projectSchema, await this.get(`/projects/${id}`, 'project'), 'project');
      return project.name || undefined;
    } catch (error) {
      if (error instanceof HttpError && error.isAuth) throw error;
      log.warn('Qwen project not read', error);
      return undefined;
    }
  }

  /** Projects for the export page's Projects tab. */
  async listProjects(): Promise<ProjectSummary[]> {
    return (await this.projects()).map((p) => this.projectSummary(p));
  }

  /** A project with its instructions, files and chats. */
  async getProject(id: string): Promise<Project> {
    let raw: unknown;
    try {
      raw = await this.get(`/projects/${encodeURIComponent(id)}`, 'project');
    } catch (error) {
      if (error instanceof RefusedError) throw new ChatNotFoundError(PLATFORM, id);
      throw error;
    }
    const project = parse(projectSchema, raw, 'project');
    const knowledge = await this.projectFiles(id);
    const conversations = (await this.projectChats(id)).map((c) =>
      this.summary(c, project.name || undefined),
    );
    return {
      ...this.projectSummary(project),
      knowledgeCount: knowledge.length,
      instructions: (project.custom_instruction ?? '').trim(),
      knowledge,
      conversations,
    };
  }

  private async projectFiles(id: string): Promise<Attachment[]> {
    const { files } = parse(
      projectFilesSchema,
      await this.get(`/projects/${encodeURIComponent(id)}/files`, 'project files'),
      'project files',
    );
    return (files ?? []).map((f, i): Attachment => {
      const name = f.name || f.file_name || f.id || `file-${i + 1}`;
      const mime = f.file_type?.includes('/') ? f.file_type : undefined;
      return {
        id: f.id || `${id}-file-${i + 1}`,
        name,
        ...(mime ? { mime } : {}),
        ...(f.size ? { size: f.size } : {}),
        origin: 'project-knowledge',
        source: f.url ? { kind: 'url', url: f.url } : null,
        ...(f.url ? {} : { note: 'unavailable' as const }),
      };
    });
  }

  /** The project of the open project page or of the open chat; null elsewhere. */
  async getCurrentProject(): Promise<{ id: string; name: string } | null> {
    const url = this.currentUrl();
    const id = qwenProjectId(url);
    if (id) {
      const project = parse(projectSchema, await this.get(`/projects/${id}`, 'project'), 'project');
      return { id: project.id, name: project.name };
    }
    const chatId = qwenConversationId(url);
    if (!chatId) return null;
    const chat = await this.chat(chatId);
    if (!chat.project_id) return null;
    const name = await this.projectName(chat.project_id);
    return { id: chat.project_id, name: name ?? '' };
  }

  private projectSummary(p: RawProject): ProjectSummary {
    return {
      id: p.id,
      platform: 'qwen',
      name: p.name,
      description: '',
      createdAt: isoFromSeconds(p.created_at),
      updatedAt: isoFromSeconds(p.updated_at),
      url: qwenProjectUrl(p.id, this.origin),
    };
  }

  private summary(c: RawChatItem, project?: string): ConversationSummary {
    return {
      id: c.id,
      platform: 'qwen',
      title: c.title,
      createdAt: isoFromSeconds(c.created_at),
      updatedAt: isoFromSeconds(c.updated_at),
      url: qwenChatUrl(c.id, this.origin),
      ...(project ? { project } : {}),
    };
  }
}
