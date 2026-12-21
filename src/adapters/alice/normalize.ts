import type { Attachment, Block, Conversation, Message } from '../../model/conversation';
import {
  sourcesSchema,
  structuredDataSchema,
  type RawAttachedFile,
  type RawBlock,
  type RawCard,
  type RawDialog,
  type RawMessage,
} from './schema';
import { aliceFileGuid, aliceFileUrl } from './urls';

interface Source {
  title: string;
  url: string;
}
/** An answer's search results by their address. */
type Sources = ReadonlyMap<string, Source>;

/** Milliseconds since the epoch, as Alice gives times, to ISO 8601. */
export function isoFromMillis(value: string | number | null | undefined): string | null {
  const ms = Number(value ?? 0);
  return Number.isFinite(ms) && ms > 0 && ms < 8.64e15 ? new Date(ms).toISOString() : null;
}

const escapeLinkText = (s: string) => s.replace(/([\\[\]])/g, '\\$1');
const link = (s: Source) => `[${escapeLinkText(s.title)}](${s.url})`;

/**
 * What the cleaning looks for, in this order: fenced code, a citation, inline
 * code, and formulas in `\[…\]` and `\(…\)`. A citation is a link whose label is
 * the source's number or site in three backticks.
 */
const MARKS =
  /^([ \t]*(`{3,}|~{3,})[^\n`]*\n[\s\S]*?(?:^[ \t]*\2[`~]*[ \t]*$|(?![\s\S])))|\[```([^`\n]*)```\]\(((?:[^()\s]|\([^()\s]*\))+)\)|(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?[^`]\5(?!`)|\\\[([\s\S]+?)\\\]|\\\(([^\n]+?)\\\)/gm;

/**
 * Alice's Markdown for a note: citations as links named after their pages, and
 * formulas in the dollar signs that Obsidian reads. Code is left as it is.
 */
export function cleanMarkdown(markdown: string, sources: Sources = new Map()): string {
  return markdown.replace(
    MARKS,
    (
      match: string,
      fenced: string | undefined,
      _fence: string | undefined,
      label: string | undefined,
      url: string | undefined,
      _ticks: string | undefined,
      display: string | undefined,
      inline: string | undefined,
    ) => {
      if (fenced !== undefined) return match;
      if (url !== undefined) {
        const named = /^\d*$/.test(label?.trim() ?? '') ? hostOf(url) : (label as string).trim();
        return `(${link(sources.get(url) ?? { title: named, url })})`;
      }
      if (display !== undefined) return `$$${display}$$`;
      if (inline !== undefined) return `$${inline.trim()}$`;
      return match;
    },
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** JSON kept as a string inside the answer; undefined when it cannot be read. */
function parseJson(value: string | null | undefined): unknown {
  if (!value) return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function sourcesOf(value: string | null | undefined): Sources {
  const parsed = sourcesSchema.safeParse(parseJson(value));
  const out = new Map<string, Source>();
  for (const s of parsed.success ? parsed.data : []) {
    if (!s.FullUrl || out.has(s.FullUrl)) continue;
    const title = s.DocumentTitle?.trim() || s.ForcedShortUrl || hostOf(s.FullUrl);
    out.set(s.FullUrl, { title, url: s.FullUrl });
  }
  return out;
}

const EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
/** Uploads whose preview link gives the picture itself; for a document it gives an icon. */
const isPicture = (mime: string) => /^image\/(?!svg)/.test(mime);

function upload(file: RawAttachedFile, index: number, ctx: AliceContext, id: string): Attachment {
  const mime = file.mime_type ?? '';
  const size = Number(file.size_bytes ?? 0);
  const guid = file.guid || (file.preview_url ? aliceFileGuid(file.preview_url) : null);
  const available = guid && isPicture(mime);
  return {
    id: guid || `${id}-file-${index + 1}`,
    name: file.title || `file-${index + 1}`,
    ...(mime.includes('/') ? { mime } : {}),
    ...(size > 0 ? { size } : {}),
    origin: 'user-upload',
    source: available ? { kind: 'url', url: aliceFileUrl(guid, ctx.origin) } : null,
    ...(available ? {} : { note: 'unavailable' as const }),
  };
}

/** What an answer's blocks give: the parts in order, and the pictures among them. */
interface Answer {
  blocks: Block[];
  attachments: Attachment[];
}

/** Adds a text, or a thought, joining it to the part before when it is of the same kind. */
function push(blocks: Block[], type: 'text' | 'thinking', markdown: string): void {
  const value = markdown.trim();
  if (!value) return;
  const last = blocks.at(-1);
  if (last?.type === type) last.markdown += `\n\n${value}`;
  else blocks.push({ type, markdown: value });
}

function reasoning(block: RawBlock, sources: Sources, blocks: Block[]): void {
  const step = block.ReasoningSummary;
  if (!step) return;
  if (step.Title?.trim()) push(blocks, 'thinking', `**${step.Title.trim()}**`);
  if (step.Content?.trim()) push(blocks, 'thinking', cleanMarkdown(step.Content, sources));
  const type = step.ToolType && step.ToolType !== 'Unknown' ? step.ToolType : '';
  const label = step.ToolTitle?.trim() ?? '';
  if (label || type) {
    if (type === 'Web') blocks.push({ type: 'web-search', query: label, results: [] });
    else blocks.push({ type: 'tool-call', name: type || 'tool', ...(label ? { label } : {}) });
  }
  const urls = step.ToolSources ?? [];
  if (urls.length) {
    // The pages found come as a step of their own, after the search they belong to.
    const results = urls.map((url) => sources.get(url) ?? { title: hostOf(url), url });
    const last = blocks.at(-1);
    if (last?.type === 'web-search' && !last.results.length) last.results = results;
    else blocks.push({ type: 'web-search', query: '', results });
  }
}

/**
 * The pictures of an answer: those Alice keeps are saved and shown where they
 * were; one found on the web stays a link to its page.
 */
function gallery(block: RawBlock, ctx: AliceContext, out: Answer): void {
  for (const image of block.ImageGallery?.Images ?? []) {
    const guid = [image.ContentUrl, image.ImgHref]
      .map((url) => (url ? aliceFileGuid(url) : null))
      .find(Boolean);
    if (!guid) {
      const url = image.HtmlHref || image.ImgHref || image.ContentUrl;
      if (!url || !/^https?:\/\//.test(url)) continue;
      const title = image.RawTitle?.trim() || image.HtmlHost || hostOf(url);
      push(out.blocks, 'text', link({ title, url }));
      continue;
    }
    if (!ctx.pictures.has(guid)) {
      const ext = /\.(png|jpe?g|webp|gif)$/i.exec(image.RawTitle ?? '')?.[1]?.toLowerCase();
      const name = `image-${ctx.pictures.size + 1}.${ext ?? 'jpg'}`;
      ctx.pictures.set(guid, name);
      const mime = Object.keys(EXTENSION).find((m) => EXTENSION[m] === ext?.replace('jpeg', 'jpg'));
      out.attachments.push({
        id: guid,
        name,
        ...(mime ? { mime } : {}),
        origin: 'model-generated',
        source: { kind: 'url', url: aliceFileUrl(guid, ctx.origin) },
        inline: true,
      });
      push(out.blocks, 'text', `![${name}](cc-attachment:${guid})`);
    }
  }
}

/** Blocks that carry nothing of the answer: advertising and placeholders. */
const SKIPPED_BLOCKS = new Set(['AdvTransaction', 'FakeBlock']);
const THINK = /^<think>([\s\S]*?)(?:<\/think>|$)/;

function walk(tree: RawBlock[], sources: Sources, ctx: AliceContext, out: Answer): void {
  const byId = new Map(tree.map((b) => [b.Id, b]));
  const seen = new Set<string>();
  const visit = (block: RawBlock | undefined) => {
    if (!block || seen.has(block.Id)) return;
    seen.add(block.Id);
    const title = block.CutCompositionInfo?.Title || block.CompositionInfo?.CompositionTitle;
    if (title?.trim()) push(out.blocks, 'text', `**${title.trim()}**`);
    if (block.CompositionInfo || block.CutCompositionInfo || /Composition$/.test(block.ContentType))
      block.CompositionInfo?.ChildIds?.forEach((id) => visit(byId.get(id)));
    else if (block.Markdown) {
      const raw = block.Markdown.TargetMarkdownText ?? '';
      const thought = THINK.exec(raw);
      if (thought) push(out.blocks, 'thinking', cleanMarkdown(thought[1] ?? '', sources));
      push(out.blocks, 'text', cleanMarkdown(raw.slice(thought?.[0].length ?? 0), sources));
    } else if (block.ReasoningSummary) reasoning(block, sources, out.blocks);
    else if (block.ImageGallery) gallery(block, ctx, out);
    else if (!SKIPPED_BLOCKS.has(block.ContentType))
      out.blocks.push({ type: 'unreadable', kind: block.ContentType || 'unknown' });
  };
  visit(byId.get('Root'));
  // A block the tree does not reach is still part of the answer.
  tree.forEach(visit);
}

/** Advertising and promotion that Alice keeps in the history beside the answer. */
const isAd = (card: RawCard) =>
  card.dont_add_to_chat_history === true ||
  /_(?:ad|promo)(?:_|$)/i.test(card.rich_uicard?.uicomponent_name ?? '');
/** Cards that say how the answer was made, not what it says. */
const SKIPPED_CARDS = new Set(['card_id', 'dont_add_to_chat_history', 'mode_card']);

function addCard(card: RawCard, ctx: AliceContext, out: Answer): void {
  if (isAd(card)) return;
  const structured = card.neuro_structured_blocks_card;
  if (structured) {
    const sources = sourcesOf(structured.json_source_data);
    const tree = structuredDataSchema.safeParse(parseJson(structured.json_structured_data));
    const before = out.blocks.length;
    if (tree.success) walk(tree.data.BlocksData, sources, ctx, out);
    if (out.blocks.length === before && !out.attachments.length)
      push(out.blocks, 'text', cleanMarkdown(structured.plain_text ?? '', sources));
    return;
  }
  const holder = card.text_card ?? card.text_with_buttons_card ?? card.div_card;
  if (holder) return push(out.blocks, 'text', cleanMarkdown(holder.text ?? ''));
  const kind =
    card.rich_uicard?.uicomponent_name ||
    Object.keys(card).find((key) => !SKIPPED_CARDS.has(key) && card[key] != null);
  if (kind) out.blocks.push({ type: 'unreadable', kind });
}

function toMessage(raw: RawMessage, ctx: AliceContext): Message | null {
  const id = raw.history_message_id;
  const createdAt = isoFromMillis(raw.ts_ms);
  const request = raw.content?.request;
  if (request) {
    const text = request.request_text?.trim();
    const attachments = (request.attached_files ?? []).map((f, i) => upload(f, i, ctx, id));
    if (!text && !attachments.length) return null;
    const blocks: Block[] = text ? [{ type: 'text', markdown: text }] : [];
    return { id, role: 'user', createdAt, blocks, attachments };
  }
  const response = raw.content?.response;
  if (!response) return null;
  const out: Answer = { blocks: [], attachments: [] };
  const cards = response.cards ?? [];
  cards.forEach((card) => addCard(card, ctx, out));
  if (!out.blocks.length) {
    push(out.blocks, 'text', cleanMarkdown(response.plain_response_text ?? ''));
  }
  return out.blocks.length || out.attachments.length
    ? { id, role: 'assistant', createdAt, ...out }
    : null;
}

export interface AliceContext {
  url: string;
  origin: string;
  /** Generated pictures of the chat met so far: file id to name. */
  pictures: Map<string, string>;
}

/** Alice keeps one line of messages: an edited question replaces the old one. */
export function toConversation(
  dialog: RawDialog,
  rawMessages: RawMessage[],
  options: { url: string; origin: string },
): Conversation {
  const ctx: AliceContext = { ...options, pictures: new Map() };
  return {
    id: dialog.dialog_id,
    platform: 'alice',
    title: dialog.title || dialog.original_title || '',
    createdAt: isoFromMillis(dialog.creation_ts_ms),
    updatedAt: isoFromMillis(dialog.last_update_ts_ms),
    url: ctx.url,
    messages: rawMessages.map((m) => toMessage(m, ctx)).filter((m) => m !== null),
    branches: [],
  };
}
