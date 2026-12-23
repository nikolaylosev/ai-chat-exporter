import type { Attachment, Block, Conversation, Message } from '../../model/conversation';
import type { RawFile, RawFunction, RawMarkup, RawMessage, RawPart, RawSession } from './schema';
import { isGigachatFileUrl } from './urls';

/**
 * GigaChat's times, such as `2026-12-23T13:35:43.063166+0300`, to ISO 8601 in
 * UTC; null when there is none or it cannot be read.
 */
export function isoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const normal = value
    .trim()
    .replace(/(\.\d{3})\d+/, '$1')
    .replace(/([+-]\d\d)(\d\d)$/, '$1:$2');
  const ms = Date.parse(normal);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

const escapeLinkText = (s: string) => s.replace(/([\\[\]])/g, '\\$1');

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** Where fenced code starts and ends in the text, so that no citation goes inside. */
function codeRanges(markdown: string): [number, number][] {
  const ranges: [number, number][] = [];
  const fence = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))/gm;
  for (const m of markdown.matchAll(fence)) ranges.push([m.index, m.index + m[0].length]);
  return ranges;
}

/**
 * The answer's text with its citations as links named after their pages, put
 * where the web app shows its source chips: `indexes` count UTF-16 units, as
 * JavaScript strings do. Several sources at one place go in one parenthesis.
 */
export function withCitations(markdown: string, markup: readonly RawMarkup[] = []): string {
  const at = new Map<number, string[]>();
  const code = codeRanges(markdown);
  const keys = (m: RawMarkup) => Number(m.key) || 0;
  for (const m of [...markup].sort((a, b) => keys(a) - keys(b))) {
    if ((m.type && m.type !== 'FOOTNOTE') || !m.url || !/^https?:\/\//.test(m.url)) continue;
    const label = `[${escapeLinkText(m.title?.trim() || hostOf(m.url))}](${m.url})`;
    for (const index of m.indexes ?? []) {
      if (!Number.isInteger(index) || index < 0 || index > markdown.length) continue;
      if (code.some(([from, to]) => index > from && index < to)) continue;
      const links = at.get(index) ?? [];
      if (!links.includes(label)) links.push(label);
      at.set(index, links);
    }
  }
  let out = markdown;
  for (const index of [...at.keys()].sort((a, b) => b - a)) {
    out = `${out.slice(0, index)} (${(at.get(index) ?? []).join('; ')})${out.slice(index)}`;
  }
  return out;
}

const EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/** Context of one chat: generated pictures get short names in the order they come. */
export interface GigachatContext {
  url: string;
  pictures: number;
}

function attachment(file: RawFile, ctx: GigachatContext, inline: boolean): Attachment {
  const mime = file.mimeType ?? '';
  const generated = file.type === 'MODEL_GENERATED';
  let name = file.name?.trim() || `file-${file.id}`;
  if (generated && mime.startsWith('image/')) {
    // A generated picture is named by an id of its own, which says nothing.
    const ext = EXTENSION[mime] ?? /\.([a-z0-9]{2,5})$/i.exec(name)?.[1] ?? 'jpg';
    name = `image-${++ctx.pictures}.${ext}`;
  }
  const url = isGigachatFileUrl(file.url) ? file.url : null;
  return {
    id: file.id,
    name,
    ...(mime.includes('/') ? { mime } : {}),
    ...(file.size && file.size > 0 ? { size: file.size } : {}),
    origin: generated ? 'model-generated' : 'user-upload',
    source: url ? { kind: 'url', url } : null,
    ...(url ? {} : { note: 'unavailable' as const }),
    ...(inline && url ? { inline: true as const } : {}),
  };
}

/** What a tool printed or read, as text. */
function outputOf(fn: RawFunction): string {
  const result = fn.data?.result;
  return [result?.stdout, result?.stderr, result?.content]
    .map((s) => s?.trim() ?? '')
    .filter(Boolean)
    .join('\n');
}

const CODE_TOOLS = new Set(['code_sandbox', 'code_interpreter']);
const SEARCH_TOOLS = new Set(['websearch', 'web_search']);

function toolBlocks(fn: RawFunction): Block[] {
  const failed = Boolean(fn.result && fn.result !== 'success');
  if (SEARCH_TOOLS.has(fn.name)) {
    const searches = fn.data?.result?.search_results ?? [];
    if (!searches.length) return [{ type: 'web-search', query: fn.data?.query ?? '', results: [] }];
    return searches.map((s) => {
      const seen = new Set<string>();
      const results = (s.documents ?? []).flatMap((d) =>
        d.url && /^https?:\/\//.test(d.url) && !seen.has(d.url) && seen.add(d.url)
          ? [{ title: d.title?.trim() || hostOf(d.url), url: d.url }]
          : [],
      );
      return { type: 'web-search', query: s.query ?? '', results };
    });
  }
  const output = outputOf(fn);
  const common = { ...(output ? { output } : {}), ...(failed ? { isError: true } : {}) };
  const code = fn.code ?? fn.data?.code;
  if (CODE_TOOLS.has(fn.name) && code) {
    return [{ type: 'tool-call', name: fn.name, input: code, inputLanguage: 'python', ...common }];
  }
  const input = Object.fromEntries(
    Object.entries(fn.data ?? {}).filter(
      ([key, value]) => key !== 'result' && key !== 'text' && value != null && value !== '',
    ),
  );
  return [
    {
      type: 'tool-call',
      name: fn.name || 'tool',
      ...(Object.keys(input).length ? { input: JSON.stringify(input, null, 2) } : {}),
      ...common,
    },
  ];
}

function answer(raw: RawMessage, ctx: GigachatContext): Message | null {
  const files = new Map((raw.files ?? []).map((f) => [f.id, f]));
  const placed = new Set<string>();
  const blocks: Block[] = [];
  const attachments: Attachment[] = [];
  const text = (markdown: string) => {
    if (markdown.trim()) blocks.push({ type: 'text', markdown: markdown.trim() });
  };
  const parts: RawPart[] = raw.content ?? [];
  if (!parts.length) text(withCitations(raw.value ?? '', raw.additionalData?.markup ?? []));
  for (const part of parts) {
    switch (part.role) {
      case 'ASSISTANT': {
        text(withCitations(part.value ?? '', part.markup ?? raw.additionalData?.markup ?? []));
        for (const id of part.fileIds ?? []) {
          const file = files.get(id);
          if (!file || placed.has(id)) continue;
          placed.add(id);
          const a = attachment(file, ctx, true);
          attachments.push(a);
          if (a.inline) text(`![${a.name}](cc-attachment:${a.id})`);
        }
        break;
      }
      case 'REASONING':
        if (part.value?.trim()) blocks.push({ type: 'thinking', markdown: part.value.trim() });
        break;
      case 'FUNCTION_IN_PROGRESS':
        if (part.function) blocks.push(...toolBlocks(part.function));
        break;
      default:
        blocks.push({ type: 'unreadable', kind: part.role || 'unknown' });
    }
  }
  // The answer has text only in `value` when its parts hold none (a picture alone, say).
  if (parts.length && !blocks.some((b) => b.type === 'text') && raw.value?.trim()) {
    text(withCitations(raw.value, raw.additionalData?.markup ?? []));
  }
  for (const file of files.values()) {
    if (!placed.has(file.id)) attachments.push(attachment(file, ctx, false));
  }
  if (!blocks.length && !attachments.length) return null;
  return { id: raw.id, role: 'assistant', createdAt: isoDate(raw.createdAt), blocks, attachments };
}

function toMessage(raw: RawMessage, ctx: GigachatContext): Message | null {
  if (raw.role === 'MODEL') return answer(raw, ctx);
  if (raw.role !== 'USER') return null;
  const value = raw.value?.trim() ?? '';
  const attachments = (raw.files ?? []).map((f) => attachment(f, ctx, false));
  if (!value && !attachments.length) return null;
  return {
    id: raw.id,
    role: 'user',
    createdAt: isoDate(raw.createdAt),
    blocks: value ? [{ type: 'text', markdown: value }] : [],
    attachments,
  };
}

/** GigaChat keeps one line of messages: a new answer replaces the one it regenerates. */
export function toConversation(
  session: RawSession,
  rawMessages: RawMessage[],
  options: { url: string },
): Conversation {
  const ctx: GigachatContext = { url: options.url, pictures: 0 };
  return {
    id: session.id,
    platform: 'gigachat',
    title: session.name,
    createdAt: isoDate(session.createdAt),
    updatedAt: isoDate(session.lastMessageAt) ?? isoDate(session.createdAt),
    url: options.url,
    ...(session.model ? { model: session.model } : {}),
    messages: rawMessages.map((m) => toMessage(m, ctx)).filter((m) => m !== null),
    branches: [],
  };
}
