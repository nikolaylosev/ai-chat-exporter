import { describe, expect, it } from 'vitest';
import { GrokAdapter } from '../../../src/adapters/grok/adapter';
import type { BotSocket, OpenBotSocket } from '../../../src/adapters/grok/bot-socket';
import { botMessages, transcriptSchema } from '../../../src/adapters/grok/bots';
import { grokBotAgentId, grokConversationId } from '../../../src/adapters/grok/urls';
import type { Block } from '../../../src/model/conversation';
import { fixture, grokServer, loadConversations, ORIGIN } from './server';

const SCOUT = '00000000-0000-4000-8000-0000000000B1';
const MIND = '00000000-0000-4000-8000-0000000000b2';

type Handler = (method: string, params: Record<string, unknown>) => unknown;

/** A gateway that answers as Grok's does: hello, then JSON-RPC by `handler`. */
function fakeGateway(handler: Handler, options: { hello?: boolean } = {}) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const urls: string[] = [];
  let closed = 0;
  const open: OpenBotSocket = (url) => {
    urls.push(url);
    const listeners: Record<string, ((event: { data: unknown }) => void)[]> = {};
    const emit = (type: string, data?: unknown) => {
      for (const l of listeners[type] ?? []) l({ data });
    };
    const socket: BotSocket = {
      addEventListener: (type: string, listener: (event: { data: unknown }) => void) => {
        (listeners[type] ??= []).push(listener);
      },
      send: (data) => {
        const frame = JSON.parse(data) as {
          id?: string;
          method?: string;
          params?: Record<string, unknown>;
          kind?: string;
        };
        queueMicrotask(() => {
          if (frame.kind === 'bot_client') {
            if (options.hello !== false) {
              emit('message', JSON.stringify({ connection_id: 'c1', user_id: 'u1' }));
            } else emit('close');
            return;
          }
          calls.push({ method: frame.method ?? '', params: frame.params ?? {} });
          try {
            const result = handler(frame.method ?? '', frame.params ?? {});
            emit('message', JSON.stringify({ jsonrpc: '2.0', id: frame.id, result }));
          } catch (error) {
            emit(
              'message',
              JSON.stringify({
                jsonrpc: '2.0',
                id: frame.id,
                error: { code: -32000, message: (error as Error).message },
              }),
            );
          }
        });
      },
      close: () => {
        closed++;
      },
    };
    queueMicrotask(() => emit('open'));
    return socket;
  };
  return { open, calls, urls, closed: () => closed };
}

const agents = fixture('bot-agents.json');
const transcript = fixture('bot-transcript.json') as { entries: unknown[] };

const botHandler: Handler = (method, params) => {
  if (method !== 'bot.command') throw new Error('method_not_found');
  const args = params.args as { id?: string };
  if (params.name === 'listAgents') return agents;
  // As Grok gives it: the whole transcript as an array, the tail as `{ entries }`.
  if (params.name === 'getAgentTranscript' && args.id === SCOUT) return transcript.entries;
  if (params.name === 'getAgentTranscript') return { entries: [] };
  throw new Error('command_rejected');
};

const adapter = (open: OpenBotSocket | null) => {
  const server = grokServer(loadConversations('conversation-basic'));
  return new GrokAdapter(server.fetchFn, () => `${ORIGIN}/`, ORIGIN, undefined, open);
};

const texts = (blocks: Block[]) =>
  blocks.filter((b) => b.type === 'text').map((b) => (b as { markdown: string }).markdown);

describe('grok bot urls', () => {
  it('reads a bot page as the bot chat, keeping the agent id as Grok has it', () => {
    expect(grokConversationId(`https://grok.com/bot/${SCOUT}`)).toBe(`bot-${SCOUT}`);
    expect(grokBotAgentId(`bot-${SCOUT}`)).toBe(SCOUT);
    expect(grokBotAgentId('00000000-0000-4000-8000-000000000001')).toBeNull();
    expect(grokConversationId('https://grok.com/bot')).toBeNull();
  });
});

describe('Grok Bot in the list', () => {
  it('adds each bot after the chats, with its dates and the Grok Bot project', async () => {
    const gateway = fakeGateway(botHandler);
    const list = await adapter(gateway.open).listConversations();
    const bots = list.conversations.filter((c) => c.id.startsWith('bot-'));
    expect(bots).toEqual([
      {
        id: `bot-${SCOUT}`,
        platform: 'grok',
        title: 'Scout',
        createdAt: new Date(1792843265156).toISOString(),
        updatedAt: new Date(1795080746333).toISOString(),
        url: `${ORIGIN}/bot/${SCOUT}`,
        project: 'Grok Bot',
      },
      expect.objectContaining({ id: `bot-${MIND}`, title: 'Mind' }),
    ]);
    expect(list.conversations.at(-1)?.id).toBe(`bot-${MIND}`);
    expect(gateway.urls).toEqual(['wss://grok.com/ws/bot/']);
    expect(gateway.closed()).toBe(1);
  });

  it('leaves the chats as they are when the gateway refuses', async () => {
    const gateway = fakeGateway(() => {
      throw new Error('not_enabled');
    });
    const list = await adapter(gateway.open).listConversations();
    expect(list.conversations.length).toBeGreaterThan(0);
    expect(list.conversations.some((c) => c.id.startsWith('bot-'))).toBe(false);
  });

  it('leaves them as they are when the gateway closes before its hello', async () => {
    const gateway = fakeGateway(botHandler, { hello: false });
    const list = await adapter(gateway.open).listConversations();
    expect(list.conversations.some((c) => c.id.startsWith('bot-'))).toBe(false);
  });

  it('reads no bots without a gateway', async () => {
    const list = await adapter(null).listConversations();
    expect(list.conversations.some((c) => c.id.startsWith('bot-'))).toBe(false);
  });
});

describe('a Grok Bot chat', () => {
  it('is the whole transcript: user, bot, questions, cards and changes', async () => {
    const gateway = fakeGateway(botHandler);
    const c = await adapter(gateway.open).getConversation(`bot-${SCOUT}`);
    expect(c).toMatchObject({ id: `bot-${SCOUT}`, title: 'Scout', project: 'Grok Bot' });
    expect(c.url).toBe(`${ORIGIN}/bot/${SCOUT}`);
    expect(c.branches).toEqual([]);
    expect(gateway.calls.at(-1)).toEqual({
      method: 'bot.command',
      params: { agentId: SCOUT, name: 'getAgentTranscript', args: { id: SCOUT } },
    });

    const [hello, answer, renamed, connector, ask, automation, offers] = c.messages;
    // The greeting and the question of one turn make one message.
    expect(hello).toMatchObject({ id: 'e1', role: 'assistant' });
    expect(texts(hello!.blocks)).toEqual([
      'Hi! I am your new bot. What should I look for?',
      'Pick what I should watch for you:\n\n- Cameras\n- Lenses\n- Film',
    ]);
    expect(answer).toMatchObject({ id: 'e2-answer', role: 'user', createdAt: null });
    expect(texts(answer!.blocks)).toEqual(['Cameras']);
    expect(renamed!.blocks).toEqual([
      { type: 'tool-call', name: 'name-changed', label: 'New bot → Scout' },
    ]);
    expect(connector!.blocks).toEqual([
      { type: 'tool-call', name: 'connector', label: 'Gmail: connect' },
    ]);
    expect(ask).toMatchObject({ id: 'u1', role: 'user' });
    expect(ask!.createdAt).toBe(new Date(1792843391693).toISOString());
    expect(automation!.blocks).toEqual([
      {
        type: 'tool-call',
        name: 'automation-changed',
        label: 'created: Morning camera price check',
      },
    ]);
    expect(texts(offers!.blocks)).toEqual([
      'Two offers with direct links. The cheapest is $69.99.',
      '- [Canon EOS 5 \\[body only\\]](<https://www.example.com/item/1>) · $69.99 · camera-shop\n' +
        '- [Canon EOS A2](<https://www.example.com/item/2>) · $110.00 · film-world',
    ]);
    // A request for a login is named by its kind only.
    expect(offers!.blocks.at(-1)).toEqual({
      type: 'unreadable',
      kind: 'send-message credential-request',
    });
    expect(c.messages).toHaveLength(7);
    expect(gateway.closed()).toBe(1);
  });

  it('finds the bot whatever the case of its id', async () => {
    const gateway = fakeGateway(botHandler);
    const c = await adapter(gateway.open).getConversation(`bot-${SCOUT.toLowerCase()}`);
    expect(c.id).toBe(`bot-${SCOUT}`);
    expect(c.messages.length).toBeGreaterThan(0);
  });

  it('asks for the tail when the whole transcript is refused', async () => {
    const gateway = fakeGateway((method, params) => {
      if (params.name === 'getAgentTranscript') throw new Error('command_rejected');
      if (params.name === 'getAgentTranscriptTail') return transcript;
      return botHandler(method, params);
    });
    const c = await adapter(gateway.open).getConversation(`bot-${SCOUT}`);
    expect(c.messages).toHaveLength(7);
    expect(gateway.calls.at(-1)?.params).toMatchObject({
      name: 'getAgentTranscriptTail',
      args: { id: SCOUT, limit: 200 },
    });
  });

  it('is not found when the user has no such bot', async () => {
    const gateway = fakeGateway(botHandler);
    await expect(
      adapter(gateway.open).getConversation('bot-00000000-0000-4000-8000-0000000000b9'),
    ).rejects.toThrow(/has no conversation/);
    expect(gateway.closed()).toBe(1);
  });

  it('takes the cards from the products when there is no plain copy', () => {
    const { entries } = transcriptSchema.parse(transcript);
    const offer = entries.find((e) => e.id === 'e4')!;
    delete (offer.message as Record<string, unknown>).cardCopy;
    const [message] = botMessages([offer]);
    expect(texts(message!.blocks)[1]).toBe(
      '- [Canon EOS 5 \\[body only\\]](<https://www.example.com/item/1>) · 69.99 USD · camera-shop',
    );
  });

  it('marks the bot message being written as stopped and puts entries in time order', () => {
    const { entries } = transcriptSchema.parse({
      entries: [
        {
          kind: 'message',
          id: 'b',
          role: 'assistant',
          content: 'Still writ',
          isStreaming: true,
          timestampMs: 2,
        },
        { kind: 'message', id: 'a', role: 'user', content: 'Go', timestampMs: 1 },
        { kind: 'mystery', id: 'c', timestampMs: 3 },
      ],
    });
    const messages = botMessages(entries);
    expect(messages.map((m) => [m.id, m.role, m.incomplete ?? false])).toEqual([
      ['a', 'user', false],
      ['b', 'assistant', true],
      ['c', 'assistant', false],
    ]);
    expect(messages[2]!.blocks).toEqual([{ type: 'unreadable', kind: 'mystery' }]);
  });
});
