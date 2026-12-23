import type { Attachment, Block, Conversation, Message } from '../../model/conversation';
import type { RawBlock, RawEntry, RawThread, RawWebResult } from './schema';
import { isPerplexityFileUrl, perplexityFileKey } from './urls';

/**
 * Perplexity's times to ISO 8601 in UTC: `2026-12-23T13:33:14.357134+00:00`, or
 * without a zone (`2026-12-23T13:33:14.314359`), which is UTC as well.
 */
export function isoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  let normal = value.trim().replace(/(\.\d{3})\d+/, '$1');
  if (!/(?:Z|[+-]\d\d:?\d\d)$/i.test(normal)) normal += 'Z';
  const ms = Date.parse(normal);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

interface Source {
  title: string;
  url: string;
}

const escapeLinkText = (s: string) => s.replace(/([\\[\]])/g, '\\$1');
const link = (s: Source) => `[${escapeLinkText(s.title)}](${s.url})`;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const isWebLink = (url: string | null | undefined): url is string =>
  Boolean(url && /^https?:\/\//.test(url));

/**
 * What the cleaning looks for, in this order: fenced code, inline code, a run of
 * citations (`[1][2]`), and formulas in `\[…\]` and `\(…\)`.
 */
const MARKS =
  /^([ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\2[`~]*[ \t]*$|(?![\s\S])))|(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?[^`]\3(?!`)|((?:\[\d{1,3}\])+)|\\\[([\s\S]+?)\\\]|\\\(([^\n]+?)\\\)/gm;

/**
 * Perplexity's Markdown for a note: `[N]` citations as links named after the
 * N-th page found, and formulas in the dollar signs that Obsidian reads. Code is
 * left as it is, and a number with no page behind it stays as written.
 */
export function cleanMarkdown(
  markdown: string,
  sources: readonly (Source | undefined)[] = [],
): string {
  return markdown.replace(
    MARKS,
    (
      match: string,
      fenced: string | undefined,
      _fence: string | undefined,
      _ticks: string | undefined,
      citations: string | undefined,
      display: string | undefined,
      inline: string | undefined,
      offset: number,
      whole: string,
    ) => {
      if (fenced !== undefined || _ticks !== undefined) return match;
      if (citations !== undefined) {
        const numbers = [...citations.matchAll(/\d+/g)].map((m) => Number(m[0]));
        const cited = numbers.map((n) => sources[n - 1]);
        if (cited.some((s) => !s)) return match;
        const unique = [...new Map(cited.map((s) => [s!.url, s!])).values()];
        const before = offset > 0 && !/\s/.test(whole[offset - 1] ?? '') ? ' ' : '';
        return `${before}(${unique.map(link).join('; ')})`;
      }
      if (display !== undefined) return `$$${display}$$`;
      if (inline !== undefined) return `$${inline.trim()}$`;
      return match;
    },
  );
}

const EXTENSION_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

function fileName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '') || 'file';
  } catch {
    return 'file';
  }
}

const extensionOf = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toLowerCase() ?? '';

/** Context of one chat: generated pictures get short names in the order they come. */
interface PerplexityContext {
  pictures: number;
}

/** An upload; the web results name it when it was read for the answer. */
function upload(url: string, index: number, entry: RawEntry, results: RawWebResult[]): Attachment {
  const key = perplexityFileKey(url);
  const named = results.find((r) => r.is_attachment && r.url && perplexityFileKey(r.url) === key);
  const name = named?.name?.trim() || fileName(url);
  const mime = EXTENSION_MIME[extensionOf(name)];
  // Perplexity keeps an uploaded picture re-encoded as JPEG.
  const reencoded = Boolean(key && /\/attachments\/images\//.test(key));
  return {
    id: key ?? `${entry.uuid}-file-${index + 1}`,
    name,
    ...(mime ? { mime } : {}),
    origin: 'user-upload',
    source: key ? { kind: 'url', url } : null,
    ...(key
      ? reencoded
        ? { note: 'recompressed' as const }
        : {}
      : { note: 'unavailable' as const }),
  };
}

function webResults(entry: RawEntry): RawWebResult[] {
  return (entry.blocks ?? []).flatMap((b) => b.web_result_block?.web_results ?? []);
}

/** The searches the answer ran, as the steps of its plan name them. */
function queries(blocks: RawBlock[]): string[] {
  const out: string[] = [];
  for (const block of blocks) {
    for (const step of block.plan_block?.steps ?? []) {
      for (const q of step.search_web_content?.queries ?? []) {
        if (q.query?.trim() && !out.includes(q.query.trim())) out.push(q.query.trim());
      }
    }
  }
  return out;
}

/** Blocks that say how the answer was made, or what to ask next: nothing to save. */
const SKIPPED = new Set(['plan', 'pro_search_steps', 'related_queries', 'web_results', 'ask_text']);

function answer(entry: RawEntry, ctx: PerplexityContext): Message | null {
  const blocks: Block[] = [];
  const attachments: Attachment[] = [];
  const raw = entry.blocks ?? [];
  const results = webResults(entry);
  const pages = results.filter((r) => !r.is_attachment && isWebLink(r.url));
  // `[N]` counts every result; an upload among them has no page to link to.
  const sources: (Source | undefined)[] = results.map((r) =>
    !r.is_attachment && isWebLink(r.url)
      ? { title: r.name?.trim() || hostOf(r.url), url: r.url }
      : undefined,
  );
  const searched = queries(raw);
  if (pages.length || searched.length) {
    blocks.push({
      type: 'web-search',
      query: searched.join('; '),
      results: pages.map((r) => ({ title: r.name?.trim() || hostOf(r.url!), url: r.url! })),
    });
  }
  const text = raw.find((b) => b.intended_usage === 'ask_text')?.markdown_block;
  const markdown = text?.answer ?? (text?.chunks ?? []).join('');
  const cleaned = cleanMarkdown(markdown, sources).trim();
  if (cleaned) blocks.push({ type: 'text', markdown: cleaned });
  for (const item of entry.media_items ?? []) {
    const url = item.image || item.url;
    const key = url ? perplexityFileKey(url) : null;
    if (!item.generated_media_metadata || !url || !key) continue;
    const ext = extensionOf(fileName(url)) || 'jpg';
    const name = `image-${++ctx.pictures}.${ext}`;
    const mime = EXTENSION_MIME[ext];
    attachments.push({
      id: key,
      name,
      ...(mime ? { mime } : {}),
      origin: 'model-generated',
      source: { kind: 'url', url },
      inline: true,
    });
    blocks.push({ type: 'text', markdown: `![${name}](cc-attachment:${key})` });
  }
  for (const block of raw) {
    if (!SKIPPED.has(block.intended_usage) && !block.plan_block && !block.reasoning_plan_block) {
      blocks.push({ type: 'unreadable', kind: block.intended_usage || 'unknown' });
    }
  }
  if (!blocks.some((b) => b.type !== 'web-search') && !attachments.length) return null;
  const stopped = Boolean(entry.status && entry.status !== 'COMPLETED');
  return {
    id: entry.uuid,
    role: 'assistant',
    createdAt: isoDate(entry.updated_datetime) ?? isoDate(entry.entry_created_datetime),
    blocks,
    attachments,
    ...(stopped ? { incomplete: true as const } : {}),
  };
}

function question(entry: RawEntry): Message | null {
  const text = entry.query_str?.trim() ?? '';
  const results = webResults(entry);
  const attachments = (entry.attachments ?? [])
    .filter((url) => isPerplexityFileUrl(url) || /^https?:\/\//.test(url))
    .map((url, i) => upload(url, i, entry, results));
  if (!text && !attachments.length) return null;
  return {
    id: `${entry.uuid}-question`,
    role: 'user',
    createdAt: isoDate(entry.entry_created_datetime),
    blocks: text ? [{ type: 'text', markdown: text }] : [],
    attachments,
  };
}

/** A thread: one question and its answer for each entry, in order. */
export function toConversation(
  slug: string,
  thread: RawThread,
  entries: RawEntry[],
  options: { url: string },
): Conversation {
  const ctx: PerplexityContext = { pictures: 0 };
  const meta = thread.thread_metadata;
  const first = entries[0];
  const last = entries.at(-1);
  const project = meta?.collection_info?.title?.trim();
  return {
    id: slug,
    platform: 'perplexity',
    title: meta?.title || first?.thread_title || first?.query_str || '',
    createdAt: isoDate(meta?.created_at) ?? isoDate(first?.entry_created_datetime),
    updatedAt: isoDate(meta?.updated_at) ?? isoDate(last?.updated_datetime),
    url: options.url,
    ...(project ? { project } : {}),
    ...(last?.display_model ? { model: last.display_model } : {}),
    messages: entries.flatMap((e) => [question(e), answer(e, ctx)].filter((m) => m !== null)),
    branches: [],
  };
}
