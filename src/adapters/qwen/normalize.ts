import type { Attachment, Block, Branch, Conversation, Message } from '../../model/conversation';
import type { RawChat, RawFile, RawMessage, RawPart } from './schema';

/** A run of citation marks in an answer: `[[3]]`, `[[1,2]]`, `[[1]][[4]]`. */
const CITATIONS = /(?:\[\[\d+(?:,\s*\d+)*\]\])+/g;
const CITATION_NUMBERS = /\d+/g;

interface Source {
  url: string;
  label: string;
}

/** Seconds since the epoch, as Qwen gives times, to ISO 8601. */
export function isoFromSeconds(value: number | null | undefined): string | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? new Date(value * 1000).toISOString()
    : null;
}

const asText = (value: unknown): string => (typeof value === 'string' ? value : '');

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function link(source: Source): string {
  return `[${source.label.replace(/([\\[\]])/g, '\\$1')}](${source.url})`;
}

/**
 * An answer's `[[N]]` marks as links to the message's search results, numbered
 * from 1 as the web app counts them; marks without a result are dropped.
 */
export function linkCitations(markdown: string, sources: readonly Source[]): string {
  return markdown.replace(CITATIONS, (run, offset: number) => {
    const seen = new Set<string>();
    const links: string[] = [];
    for (const [n] of run.matchAll(CITATION_NUMBERS)) {
      const source = sources[Number(n) - 1];
      if (!source || seen.has(source.url)) continue;
      seen.add(source.url);
      links.push(link(source));
    }
    if (!links.length) return '';
    const before = offset > 0 ? markdown[offset - 1] : '';
    return `${before && !/\s/.test(before) ? ' ' : ''}(${links.join(', ')})`;
  });
}

/** A tool's arguments, which Qwen keeps as a JSON string. */
function argumentsOf(part: RawPart): Record<string, unknown> | null {
  const raw = part.function_call?.arguments;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== 'string') return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** A part's search results: `web_search_info`, or the tool result's `docs`. */
function searchDocs(part: RawPart): Source[] {
  const fromInfo = part.extra?.web_search_info ?? [];
  const result = part.extra?.tool_result;
  const docs =
    fromInfo.length > 0
      ? fromInfo
      : result && typeof result === 'object' && Array.isArray((result as { docs?: unknown }).docs)
        ? ((result as { docs: unknown[] }).docs as { url?: unknown; title?: unknown }[])
        : [];
  return docs
    .map((d) => ({ url: asText(d.url), title: asText(d.title) }))
    .filter((d) => d.url)
    .map((d) => ({ url: d.url, label: d.title || hostOf(d.url) }));
}

/** The last segment of a link's path: a generated file's name. */
function nameFromUrl(url: string, fallback: string): string {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).at(-1);
    return last ? decodeURIComponent(last) : fallback;
  } catch {
    return fallback;
  }
}

const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
};

function mimeOf(name: string): string | undefined {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return ext ? MIME_BY_EXTENSION[ext] : undefined;
}

const isLink = (value: string) => /^https?:\/\//.test(value.trim());

function upload(file: RawFile, index: number, messageId: string): Attachment {
  const url = file.url ?? '';
  const name = file.name || (url ? nameFromUrl(url, `file-${index + 1}`) : `file-${index + 1}`);
  const mime = file.file_type?.includes('/') ? file.file_type : mimeOf(name);
  const size = file.size ?? undefined;
  return {
    id: file.id || `${messageId}-file-${index + 1}`,
    name,
    ...(mime ? { mime } : {}),
    ...(size ? { size } : {}),
    origin: 'user-upload',
    source: url ? { kind: 'url', url } : null,
    ...(url ? {} : { note: 'unavailable' as const }),
  };
}

function generated(url: string, id: string): Attachment {
  const name = nameFromUrl(url, id);
  const mime = mimeOf(name);
  return {
    id,
    name,
    ...(mime ? { mime } : {}),
    origin: 'model-generated',
    source: { kind: 'url', url: url.trim() },
  };
}

/** The links of a media part: its content, or its tool result's `resource_infos`. */
function mediaLinks(part: RawPart): string[] {
  const links = new Set<string>();
  const content = asText(part.content);
  if (isLink(content)) links.add(content.trim());
  const result = part.extra?.tool_result;
  const infos =
    result && typeof result === 'object'
      ? (result as { resource_infos?: unknown }).resource_infos
      : undefined;
  if (Array.isArray(infos)) {
    for (const info of infos as Record<string, unknown>[]) {
      for (const key of ['image', 'video', 'audio', 'url']) {
        const value = asText(info?.[key]);
        if (isLink(value)) links.add(value.trim());
      }
    }
  }
  return [...links];
}

function thinking(part: RawPart): Block | null {
  const title = (part.extra?.summary_title?.content ?? []).join('\n').trim();
  const thought = (part.extra?.summary_thought?.content ?? []).join('\n').trim();
  const markdown = [title ? `**${title}**` : '', thought].filter(Boolean).join('\n\n');
  return markdown ? { type: 'thinking', markdown } : null;
}

/** A fenced block around a tool's output (```\n391\n```) without its fence. */
function unfenced(output: string): string {
  const fenced = /^```[^\n]*\n([\s\S]*?)\n*```\s*$/.exec(output.trim());
  return (fenced?.[1] ?? output).trim();
}

function toolCall(part: RawPart): Block {
  const name = part.function_call?.name || part.name || part.phase;
  const args = argumentsOf(part);
  const result = part.extra?.tool_result;
  const output = typeof result === 'string' ? unfenced(result) : '';
  if (name === 'code_interpreter' && typeof args?.code === 'string') {
    return {
      type: 'tool-call',
      name,
      input: args.code,
      inputLanguage: 'python',
      ...(output ? { output } : {}),
    };
  }
  const raw = part.function_call?.arguments;
  const input = args ? JSON.stringify(args, null, 2) : typeof raw === 'string' ? raw.trim() : '';
  const urls = Array.isArray(args?.urls)
    ? (args.urls as unknown[]).map(asText).filter(Boolean)
    : [];
  return {
    type: 'tool-call',
    name,
    ...(urls.length ? { label: urls.join(', ') } : {}),
    ...(input ? { input } : {}),
    ...(output ? { output } : {}),
  };
}

function errorText(error: unknown): string {
  if (!error) return '';
  if (typeof error === 'string') return error;
  if (typeof error === 'object') {
    const e = error as Record<string, unknown>;
    return asText(e.content) || asText(e.message) || asText(e.code);
  }
  return '';
}

function toMessage(raw: RawMessage): Message {
  const assistant = raw.role === 'assistant';
  const blocks: Block[] = [];
  const attachments: Attachment[] = [];
  const parts = raw.content_list ?? [];
  const sources = parts.flatMap((p) => (p.phase === 'web_search' ? searchDocs(p) : []));

  if (!assistant) {
    const content = asText(raw.content);
    if (content.trim()) blocks.push({ type: 'text', markdown: content });
  } else if (parts.length === 0) {
    // Older answers, and media answers, may keep everything in `content`.
    const content = asText(raw.content).trim();
    if (isLink(content)) attachments.push(generated(content, `${raw.id}-1`));
    else if (content) blocks.push({ type: 'text', markdown: linkCitations(content, sources) });
  }

  for (const part of parts) {
    const content = asText(part.content);
    switch (part.phase) {
      case 'answer': {
        const markdown = linkCitations(content, sources).trim();
        if (markdown) blocks.push({ type: 'text', markdown });
        break;
      }
      case 'think':
      case 'thinking':
        if (content.trim()) blocks.push({ type: 'thinking', markdown: content.trim() });
        break;
      case 'thinking_summary': {
        const block = thinking(part);
        if (block) blocks.push(block);
        break;
      }
      case 'web_search': {
        const args = argumentsOf(part);
        const queries = Array.isArray(args?.queries)
          ? (args.queries as unknown[]).map(asText).filter(Boolean)
          : [asText(args?.query)].filter(Boolean);
        const seen = new Set<string>();
        const results = searchDocs(part)
          .filter((s) => !seen.has(s.url) && seen.add(s.url))
          .map((s) => ({ title: s.label, url: s.url }));
        blocks.push({ type: 'web-search', query: queries.join('; '), results });
        break;
      }
      default: {
        const links = mediaLinks(part);
        if (links.length && (part.phase.endsWith('_gen') || !part.function_call)) {
          links.forEach((url, i) =>
            attachments.push(generated(url, `${raw.id}-${attachments.length + i + 1}`)),
          );
        } else if (part.function_call || part.role === 'function') {
          blocks.push(toolCall(part));
        } else if (content.trim() && !part.phase) {
          blocks.push({ type: 'text', markdown: content.trim() });
        } else {
          blocks.push({ type: 'unreadable', kind: part.phase || 'unknown' });
        }
      }
    }
  }

  (raw.files ?? []).forEach((f, i) => attachments.push(upload(f, i, raw.id)));
  const failure = assistant ? errorText(raw.error).trim() : '';
  if (failure) blocks.push({ type: 'text', markdown: `*${failure}*` });

  return {
    id: raw.id,
    role: assistant ? 'assistant' : 'user',
    createdAt: isoFromSeconds(raw.timestamp),
    blocks,
    attachments,
    ...(assistant && (raw.is_stop === true || raw.done === false)
      ? { incomplete: true as const }
      : {}),
  };
}

export interface QwenContext {
  url: string;
  /** The project's name, when the chat is in one. */
  project?: string;
}

/**
 * The message tree into the shared model. The branch the user sees ends at the
 * chat's `currentId`; without it, at the newest message. A regenerated answer
 * and an edited prompt are siblings under the same parent; each other leaf
 * becomes a branch.
 */
export function toConversation(
  chat: RawChat,
  rawMessages: RawMessage[],
  ctx: QwenContext,
): Conversation {
  const byId = new Map(rawMessages.map((m) => [m.id, m]));
  const parentOf = (id: string): string | null => {
    const parent = byId.get(id)?.parentId;
    return parent && byId.has(parent) ? parent : null;
  };
  const hasChildren = new Set<string>();
  for (const m of rawMessages) {
    const parent = parentOf(m.id);
    if (parent !== null) hasChildren.add(parent);
  }
  const age = (id: string) => byId.get(id)?.timestamp ?? 0;
  const pathTo = (id: string): string[] => {
    const path: string[] = [];
    const seen = new Set<string>();
    for (let at: string | null = id; at !== null && !seen.has(at); at = parentOf(at)) {
      seen.add(at);
      path.push(at);
    }
    return path.reverse();
  };

  const leaves = rawMessages
    .map((m) => m.id)
    .filter((id) => !hasChildren.has(id))
    .sort((a, b) => age(a) - age(b));
  const pointed = chat.chat.history.currentId ?? chat.currentId;
  const current = pointed && byId.has(pointed) ? pointed : leaves.at(-1);
  const active = current === undefined ? [] : pathTo(current);
  const emitted = new Set(active);
  const convert = (id: string) => toMessage(byId.get(id) as RawMessage);

  const branches: Branch[] = [];
  for (const leaf of leaves) {
    if (emitted.has(leaf)) continue;
    const path = pathTo(leaf);
    let forkIndex = -1;
    path.forEach((id, i) => {
      if (emitted.has(id)) forkIndex = i;
    });
    const rest = path.slice(forkIndex + 1);
    rest.forEach((id) => emitted.add(id));
    if (rest.length) {
      const fork = path[forkIndex];
      branches.push({
        forkAfterMessageId: fork === undefined ? null : fork,
        messages: rest.map(convert),
      });
    }
  }

  const models = [
    ...new Set(
      active
        .map((id) => byId.get(id) as RawMessage)
        .filter((m) => m.role === 'assistant')
        .map((m) => m.modelName || m.model || '')
        .filter(Boolean),
    ),
  ];
  return {
    id: chat.id,
    platform: 'qwen',
    title: chat.title,
    createdAt: isoFromSeconds(chat.created_at),
    updatedAt: isoFromSeconds(chat.updated_at),
    url: ctx.url,
    ...(ctx.project ? { project: ctx.project } : {}),
    messages: active.map(convert),
    branches,
    ...(models.length ? { model: models.join(', ') } : {}),
  };
}
