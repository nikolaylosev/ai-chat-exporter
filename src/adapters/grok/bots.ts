import { z } from 'zod';
import type { Block, Conversation, ConversationSummary, Message } from '../../model/conversation';
import { grokBotChatId } from './urls';

/**
 * Grok Bot (docs/platforms-grok.md, section 9): a bot is one long transcript, so it
 * is exported as one chat. Its entries, as the gateway gives them, become the
 * user's messages and the bot's; only ids are strict.
 */

const text = z.string().catch('');
const optionalText = z.string().nullish().catch(null);
const time = z.number().nullish().catch(null);
const list = <T extends z.ZodType>(item: T) => z.array(item).catch([]);

/** `bot.command listAgents`: the user's bots. */
export const agentListSchema = z.array(
  z.looseObject({
    id: z.string(),
    name: text,
    description: optionalText,
    createdAt: time,
    /** Moves with each new entry of the transcript (seen 2026-11-19). */
    updatedAt: time,
  }),
);

export type RawAgent = z.infer<typeof agentListSchema>[number];

const entrySchema = z.looseObject({
  kind: text,
  id: z.union([z.string(), z.number()]).transform(String),
  timestampMs: time,
  /** The bot's turn the entry belongs to: its entries make one message. */
  requestId: optionalText,
  /** `message`: the user's (`role: "user"`) or, while it is written, the bot's. */
  role: optionalText,
  content: z.unknown().optional(),
  isStreaming: z.boolean().nullish().catch(null),
  /** `send-message`: what the bot sent; `type` says which kind. */
  message: z.looseObject({ type: text }).nullish().catch(null),
  /** A question with options: the user's answer, or that it was skipped. */
  respondedValue: z.unknown().optional(),
  widgetSkipped: z.unknown().optional(),
  /** `event`: a change to the bot, `type` says which. */
  event: z.looseObject({ type: text }).nullish().catch(null),
});

/**
 * A transcript: `getAgentTranscript` gives the entries as an array,
 * `getAgentTranscriptTail` as `{ entries }` (seen 2026-11-19); both become the latter.
 */
export const transcriptSchema = z.preprocess(
  (value) => (Array.isArray(value) ? { entries: value } : value),
  z.looseObject({ entries: z.array(entrySchema) }),
);

type Entry = z.infer<typeof entrySchema>;

const widgetSchema = z.looseObject({
  prompt: text,
  options: list(z.looseObject({ label: text })),
});

const lineSchema = z.looseObject({
  title: text,
  url: text,
  price: z.union([z.string(), z.number()]).nullish().catch(null),
  seller: optionalText,
});

const offerSchema = z.looseObject({
  seller: optionalText,
  url: text,
  price: z
    .looseObject({
      amount: z.union([z.string(), z.number()]).nullish().catch(null),
      currency: optionalText,
    })
    .nullish()
    .catch(null),
});

const productSchema = z.looseObject({
  title: text,
  variants: list(z.looseObject({ offers: list(offerSchema) })),
});

/** A message's cards: `cardCopy` is their plain copy, `cards` the cards themselves. */
const cardsSchema = z.looseObject({
  cardCopy: z
    .looseObject({ cards: list(z.looseObject({ kind: text, lines: list(lineSchema) })) })
    .nullish()
    .catch(null),
  cards: z
    .looseObject({
      items: list(
        z.looseObject({
          card: z.looseObject({ kind: text, products: list(productSchema) }).catch({
            kind: '',
            products: [],
          }),
        }),
      ),
    })
    .nullish()
    .catch(null),
});

const escapeLinkText = (s: string) => s.replace(/([\\[\]])/g, '\\$1');

function priceText(price: unknown): string {
  if (typeof price === 'string' || typeof price === 'number') return String(price);
  return '';
}

function linkLine(title: string, url: string, details: string[]): string {
  const name = escapeLinkText(title.trim() || url);
  const head = /^https?:\/\//.test(url) ? `[${name}](<${url}>)` : name;
  const rest = details.filter(Boolean);
  return `- ${head}${rest.length ? ` · ${rest.join(' · ')}` : ''}`;
}

/** Cards as a list of links: what they offer, the price and the seller. */
function cardBlocks(message: unknown): Block[] {
  const parsed = cardsSchema.safeParse(message);
  if (!parsed.success) return [];
  const { cardCopy, cards } = parsed.data;
  const copies = cardCopy?.cards.filter((c) => c.lines.length > 0) ?? [];
  if (copies.length) {
    return copies.map((c) => ({
      type: 'text',
      markdown: c.lines
        .map((l) => linkLine(l.title, l.url, [priceText(l.price), l.seller ?? '']))
        .join('\n'),
    }));
  }
  const blocks: Block[] = [];
  for (const { card } of cards?.items ?? []) {
    const lines = card.products.map((p) => {
      const offer = p.variants.flatMap((v) => v.offers)[0];
      const price = offer?.price
        ? [priceText(offer.price.amount), offer.price.currency ?? ''].filter(Boolean).join(' ')
        : '';
      return linkLine(p.title, offer?.url ?? '', [price, offer?.seller ?? '']);
    });
    if (lines.length) blocks.push({ type: 'text', markdown: lines.join('\n') });
    else if (card.kind) blocks.push({ type: 'unreadable', kind: `card ${card.kind}` });
  }
  return blocks;
}

function contentText(content: unknown): string {
  return typeof content === 'string' ? content.trim() : '';
}

/** What a bot's entry adds to its message, and the user's answer when it asked. */
function botBlocks(entry: Entry): { blocks: Block[]; answer?: string } {
  const message = entry.message;
  if (!message) return { blocks: [{ type: 'unreadable', kind: entry.kind }] };
  switch (message.type) {
    case 'text': {
      const markdown = contentText(message.content);
      return {
        blocks: [
          ...(markdown ? [{ type: 'text', markdown } as Block] : []),
          ...cardBlocks(message),
        ],
      };
    }
    case 'widget': {
      const widget = widgetSchema.safeParse(message.widget);
      if (!widget.success) return { blocks: [{ type: 'unreadable', kind: 'widget' }] };
      const options = widget.data.options.map((o) => `- ${o.label}`).filter((l) => l !== '- ');
      const markdown = [widget.data.prompt.trim(), options.join('\n')].filter(Boolean).join('\n\n');
      const answer = entry.respondedValue;
      return {
        blocks: markdown ? [{ type: 'text', markdown }] : [],
        ...(typeof answer === 'string' && answer.trim() ? { answer: answer.trim() } : {}),
      };
    }
    case 'connector': {
      const name = typeof message.connector === 'string' ? message.connector : '';
      const variant = typeof message.variant === 'string' ? message.variant : '';
      return {
        blocks: [
          {
            type: 'tool-call',
            name: 'connector',
            label: [name, variant].filter(Boolean).join(': '),
          },
        ],
      };
    }
    default:
      // Drafts, forms, approvals of logins and payments: named by their kind only.
      return { blocks: [{ type: 'unreadable', kind: `${entry.kind} ${message.type}` }] };
  }
}

/** A change to the bot (renamed, an automation added) as a line of its own. */
function eventBlock(entry: Entry): Block {
  const event = entry.event;
  if (!event) return { type: 'unreadable', kind: entry.kind };
  const field = (key: string) => {
    const value = event[key];
    return typeof value === 'string' ? value : '';
  };
  switch (event.type) {
    case 'name-changed':
      return { type: 'tool-call', name: event.type, label: `${field('from')} → ${field('to')}` };
    case 'automation-changed':
      return {
        type: 'tool-call',
        name: event.type,
        label: [field('action'), field('automationName')].filter(Boolean).join(': '),
      };
    default:
      return { type: 'tool-call', name: event.type || 'event' };
  }
}

const iso = (ms: number | null | undefined) =>
  typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : null;

/**
 * The bot's entries as messages. The entries of one turn of the bot (one
 * `requestId`) in a row make one message; a bot writes on its own too, so turns
 * are not merged otherwise.
 */
export function botMessages(entries: Entry[]): Message[] {
  const ordered = entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => (a.entry.timestampMs ?? 0) - (b.entry.timestampMs ?? 0) || a.index - b.index)
    .map((x) => x.entry);
  const messages: Message[] = [];
  let lastTurn: string | null = null;
  const botSays = (entry: Entry, blocks: Block[]) => {
    if (!blocks.length) return;
    const last = messages.at(-1);
    const turn = entry.requestId ?? null;
    if (last?.role === 'assistant' && turn && turn === lastTurn) last.blocks.push(...blocks);
    else {
      messages.push({
        id: entry.id,
        role: 'assistant',
        createdAt: iso(entry.timestampMs),
        blocks,
        attachments: [],
      });
    }
    lastTurn = turn;
  };
  for (const entry of ordered) {
    if (entry.kind === 'message') {
      const markdown = contentText(entry.content);
      if (entry.role === 'user') {
        lastTurn = null;
        if (markdown) {
          messages.push({
            id: entry.id,
            role: 'user',
            createdAt: iso(entry.timestampMs),
            blocks: [{ type: 'text', markdown }],
            attachments: [],
          });
        }
      } else {
        botSays(entry, markdown ? [{ type: 'text', markdown }] : []);
        const last = messages.at(-1);
        if (entry.isStreaming && last?.role === 'assistant') last.incomplete = true;
      }
    } else if (entry.kind === 'send-message') {
      const { blocks, answer } = botBlocks(entry);
      botSays(entry, blocks);
      if (answer) {
        lastTurn = null;
        messages.push({
          id: `${entry.id}-answer`,
          role: 'user',
          createdAt: null,
          blocks: [{ type: 'text', markdown: answer }],
          attachments: [],
        });
      }
    } else if (entry.kind === 'event') {
      botSays(entry, [eventBlock(entry)]);
    } else {
      botSays(entry, [{ type: 'unreadable', kind: entry.kind || 'entry' }]);
    }
  }
  return messages;
}

/** The project column's name for every bot: the bots are told apart by their names. */
export const GROK_BOT_PROJECT = 'Grok Bot';

export function botSummary(agent: RawAgent, origin: string): ConversationSummary {
  return {
    id: grokBotChatId(agent.id),
    platform: 'grok',
    title: agent.name || agent.id,
    createdAt: iso(agent.createdAt),
    updatedAt: iso(agent.updatedAt),
    url: `${origin}/bot/${agent.id}`,
    project: GROK_BOT_PROJECT,
  };
}

export function botConversation(agent: RawAgent, entries: Entry[], origin: string): Conversation {
  return { ...botSummary(agent, origin), messages: botMessages(entries), branches: [] };
}
