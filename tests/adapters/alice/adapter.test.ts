import { describe, expect, it } from 'vitest';
import { AliceAdapter } from '../../../src/adapters/alice/adapter';
import { cleanMarkdown } from '../../../src/adapters/alice/normalize';
import { aliceConversationId, aliceFileGuid, aliceFileUrl } from '../../../src/adapters/alice/urls';
import { ChatNotFoundError, PlatformFormatError } from '../../../src/adapters/errors';
import type { Message } from '../../../src/model/conversation';
import { HttpError } from '../../../src/util/http';
import {
  aliceServer,
  fixture,
  guid,
  id,
  IMAGE,
  ORIGIN,
  SEARCH,
  UPLOAD,
  type Chat,
  type RawMessage,
  type ServerOptions,
} from './server';

const adapter = (options: ServerOptions = {}, url = `${ORIGIN}/`) => {
  const server = aliceServer(options);
  return { server, alice: new AliceAdapter(server.fetchFn, () => url, ORIGIN) };
};
const text = (m: Message | undefined) =>
  m?.blocks
    .filter((b) => b.type === 'text')
    .map((b) => b.markdown)
    .join('\n');

/** A chat whose one answer has the given cards. */
const withCards = (cards: unknown[], response: Record<string, unknown> = {}): Chat => {
  const chat = fixture('chat-image');
  chat.messages[1]!.content = { response: { ...response, cards } };
  return chat;
};
const answerOf = async (cards: unknown[], response?: Record<string, unknown>) => {
  const { alice } = adapter({ chats: [withCards(cards, response)] });
  return (await alice.getConversation(IMAGE)).messages[1];
};
const structured = (blocks: unknown[], sources: unknown = []) => ({
  card_id: 'futuris_status_artifact',
  neuro_structured_blocks_card: {
    plain_text: 'Plain text',
    json_structured_data: JSON.stringify({ BlocksData: blocks }),
    json_source_data: JSON.stringify(sources),
  },
});

describe('alice urls', () => {
  it.each([
    [`${ORIGIN}/chat/${SEARCH}/`, SEARCH],
    [`${ORIGIN}/chat/${SEARCH.toUpperCase()}?from=x`, SEARCH],
    [`${ORIGIN}/`, null],
    [`${ORIGIN}/studio`, null],
    [`https://yandex.ru/chat/${SEARCH}/`, null],
    [undefined, null],
  ])('chat %s', (url, expected) => {
    expect(aliceConversationId(url)).toBe(expected);
  });

  it.each([
    ['https://rpc.alice.yandex.ru/gproxy/get_preview_url?FileGuid=abc', 'abc'],
    ['https://alice.yandex.ru/rpc/gproxy/get_preview_url?FileGuid=abc&n=13', 'abc'],
    ['https://example.com/gproxy/get_preview_url?FileGuid=abc', null],
    ['http://rpc.alice.yandex.ru/gproxy/get_preview_url?FileGuid=abc', null],
    ['https://alice.yandex.ru/rpc/dialog/remove_dialog?FileGuid=abc', null],
    ['not a link', null],
  ])('file %s', (url, expected) => {
    expect(aliceFileGuid(url)).toBe(expected);
  });
});

describe('AliceAdapter.listConversations', () => {
  it('reads every page, without folders and the main chat', async () => {
    const { alice, server } = adapter({
      listPage: 2,
      extraObjects: [{ folder: { folder_id: 'f' } }, { dialog: { dialog_id: '', title: 'Main' } }],
    });
    const progress: number[] = [];
    const list = await alice.listConversations((n) => progress.push(n));
    expect(list.incomplete).toBeUndefined();
    expect(list.conversations.map((c) => c.id)).toEqual([UPLOAD, IMAGE, SEARCH]);
    expect(list.conversations[2]).toEqual({
      id: SEARCH,
      platform: 'alice',
      title: 'Последняя версия Python',
      createdAt: new Date(1797775000000).toISOString(),
      updatedAt: new Date(1797775060001).toISOString(),
      url: `${ORIGIN}/chat/${SEARCH}/`,
    });
    expect(progress).toEqual([0, 2, 3]);
    expect(server.requests).toHaveLength(3);
  });

  it('stops after the page it is on', async () => {
    const { alice } = adapter({ listPage: 1 });
    const list = await alice.listConversations(undefined, () => true);
    expect(list.conversations).toHaveLength(1);
    expect(list.incomplete).toEqual({ loaded: 1, stopped: true });
  });

  it('gives an empty list to a user with no chats', async () => {
    const { alice } = adapter({ chats: [] });
    await expect(alice.listConversations()).resolves.toEqual({ conversations: [] });
  });

  it('does not take the empty answer to a guest for an empty history', async () => {
    const { alice } = adapter({ guest: true });
    const error = await alice.listConversations().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).isAuth).toBe(true);
  });
});

describe('AliceAdapter.getConversation', () => {
  it('reads search, reasoning and tools in their order', async () => {
    const { alice } = adapter();
    const c = await alice.getConversation(SEARCH);
    expect(c.title).toBe('Последняя версия Python');
    expect(c.incomplete).toBeUndefined();
    expect(c.branches).toEqual([]);
    expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    const [question, answer] = c.messages;
    expect(question?.blocks).toEqual([
      { type: 'text', markdown: 'Какая сейчас последняя версия Python?' },
    ]);
    expect(answer?.createdAt).toBe(new Date(1797775000001).toISOString());
    expect(answer?.blocks.slice(0, 3)).toEqual([
      { type: 'thinking', markdown: '**Ищу версию**\n\nНужна свежая информация с сайта.' },
      {
        type: 'web-search',
        query: 'Ищу релиз Python',
        results: [
          { title: 'Python [language]', url: 'https://example.com/wiki/Python_(language)' },
          { title: 'Download Python | Python.org', url: 'https://www.python.org/downloads/' },
          { title: 'example.org', url: 'https://example.org/no-title' },
        ],
      },
      { type: 'tool-call', name: 'Python', label: 'Считаю дни' },
    ]);
  });

  it('turns citations into links named after their pages', async () => {
    const { alice } = adapter();
    const { messages } = await alice.getConversation(SEARCH);
    const answer = text(messages[1]);
    expect(answer).toContain(
      '**3.15.3** ([Download Python | Python.org](https://www.python.org/downloads/)).',
    );
    expect(answer).toContain(
      '([Python \\[language\\]](https://example.com/wiki/Python_(language)))',
    );
    expect(answer).toContain('| Версия | 3.15.3 |');
    expect(answer).not.toContain('```');
  });

  it('writes formulas in dollar signs and leaves code alone', async () => {
    const { alice } = adapter();
    const { messages } = await alice.getConversation(SEARCH);
    const answer = text(messages[3]);
    expect(answer).toContain('$$\nS = \\pi r^2\n$$');
    expect(answer).toContain('где $r$ — радиус, а `\\(x\\)` — код');
    expect(answer).toContain('print("\\(r\\)")  # [```7```](https://example.com/)');
  });

  it('shows a generated picture where it was and drops the advertising', async () => {
    const { alice } = adapter();
    const { messages } = await alice.getConversation(IMAGE);
    const answer = messages[1];
    expect(answer?.attachments).toEqual([
      {
        id: guid('e1'),
        name: 'image-1.jpeg',
        mime: 'image/jpeg',
        origin: 'model-generated',
        source: { kind: 'url', url: aliceFileUrl(guid('e1')) },
        inline: true,
      },
    ]);
    expect(text(answer)).toBe(
      `Готово, рыжий кот:\n\n![image-1.jpeg](cc-attachment:${guid('e1')})\n\nНужен другой цвет?`,
    );
    expect(JSON.stringify(messages)).not.toMatch(/РЕКЛАМА|futuris_ad|ads\.example/);
  });

  it('saves an uploaded picture and only names an uploaded document', async () => {
    const { alice } = adapter();
    const { messages } = await alice.getConversation(UPLOAD);
    expect(messages[0]?.attachments).toEqual([
      {
        id: guid('e2'),
        name: 'test-note.txt',
        mime: 'text/plain',
        size: 134,
        origin: 'user-upload',
        source: null,
        note: 'unavailable',
      },
      {
        id: guid('e3'),
        name: 'red-circle.png',
        mime: 'image/png',
        size: 934,
        origin: 'user-upload',
        source: { kind: 'url', url: aliceFileUrl(guid('e3')) },
      },
    ]);
  });

  it('reads a long chat back to its start, though pages come shorter than asked for', async () => {
    const chat = fixture('chat-search');
    chat.messages = Array.from({ length: 130 }, (_, i): RawMessage => ({
      history_message_id: id((0x1000 + i).toString(16)),
      // Pairs share a time, so the page's edge falls between equal times too.
      ts_ms: String(1797775000000 + Math.floor(i / 2)),
      content: { request: { request_text: `Message ${i}` } },
    }));
    const { alice } = adapter({ chats: [chat], messageCap: 7 });
    const c = await alice.getConversation(SEARCH);
    expect(c.messages.map(text)).toEqual(chat.messages.map((_, i) => `Message ${i}`));
    expect(c.incomplete).toBeUndefined();
  });

  it('tells a missing chat from a lost sign-in', async () => {
    await expect(adapter().alice.getConversation(id('ff'))).rejects.toBeInstanceOf(
      ChatNotFoundError,
    );
    const error = await adapter({ guest: true })
      .alice.getConversation(SEARCH)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(401);
  });

  it('names the field when the format changes', async () => {
    const chat = fixture('chat-image');
    (chat.messages[0] as unknown as Record<string, unknown>).history_message_id = 5;
    const { alice } = adapter({ chats: [chat] });
    await expect(alice.getConversation(IMAGE)).rejects.toBeInstanceOf(PlatformFormatError);
  });

  it('reads the open chat from the address', () => {
    expect(adapter({}, `${ORIGIN}/chat/${IMAGE}/`).alice.getCurrentConversationId()).toBe(IMAGE);
    expect(adapter().alice.getCurrentConversationId()).toBeNull();
  });
});

describe('cards and blocks', () => {
  it('reads the older text cards and says which card it could not read', async () => {
    const m = await answerOf([
      { card_id: '1', text_card: { text: 'One' } },
      { card_id: '2', rich_uicard: { uicomponent_name: 'EAliceOffer_promo' } },
      { card_id: '3', text_with_buttons_card: { text: 'Two' } },
      { card_id: '4', mode_card: { request_mode: {} } },
      { card_id: '5', rich_uicard: { uicomponent_name: 'weather_now' } },
      { card_id: '6', sources_card: { sources: [] } },
    ]);
    expect(m?.blocks).toEqual([
      { type: 'text', markdown: 'One\n\nTwo' },
      { type: 'unreadable', kind: 'weather_now' },
      { type: 'unreadable', kind: 'sources_card' },
    ]);
  });

  it('falls back to the plain text when the blocks cannot be read', async () => {
    const broken = structured([]);
    broken.neuro_structured_blocks_card.json_structured_data = '{"BlocksData":[';
    expect(text(await answerOf([broken]))).toBe('Plain text');
    expect(text(await answerOf([structured([])]))).toBe('Plain text');
    expect(text(await answerOf([], { plain_response_text: 'Only this' }))).toBe('Only this');
  });

  it('follows the tree, keeps a block outside it and survives a loop', async () => {
    const block = (Id: string, t: string) => ({
      Id,
      ContentType: 'Markdown',
      Markdown: { TargetMarkdownText: t },
    });
    const m = await answerOf([
      structured([
        block('lost', 'Third'),
        block('b', 'Second'),
        block('a', '<think>Hm</think>First'),
        {
          Id: 'Root',
          ContentType: 'VerticalComposition',
          CompositionInfo: { ChildIds: ['a', 'b', 'Root', 'gone'] },
        },
        { Id: 'ad', ContentType: 'AdvTransaction', AdvTransaction: {} },
        { Id: 'map', ContentType: 'OrganizationMap', OrganizationMap: {} },
      ]),
    ]);
    expect(m?.blocks).toEqual([
      { type: 'thinking', markdown: 'Hm' },
      { type: 'text', markdown: 'First\n\nSecond\n\nThird' },
      { type: 'unreadable', kind: 'OrganizationMap' },
    ]);
  });

  it('links a picture found on the web instead of downloading it', async () => {
    const m = await answerOf([
      structured([
        {
          Id: 'g',
          ContentType: 'ImageGallery',
          ImageGallery: {
            Images: [
              {
                ContentUrl: 'https://cdn.example.com/a.jpg',
                HtmlHref: 'https://example.com/a',
                RawTitle: 'A cat',
              },
              { ContentUrl: 'javascript:alert(1)' },
            ],
          },
        },
      ]),
    ]);
    expect(m?.attachments).toEqual([]);
    expect(text(m)).toBe('[A cat](https://example.com/a)');
  });

  it('drops an answer with nothing in it', async () => {
    expect(await answerOf([])).toBeUndefined();
  });
});

describe('cleanMarkdown', () => {
  it.each([
    ['a [```site.ru```](https://site.ru/x) b', 'a ([site.ru](https://site.ru/x)) b'],
    ['[```3```](https://www.site.ru/x)', '([site.ru](https://www.site.ru/x))'],
    ['~~~\n\\(a\\)\n~~~\n\\(b\\)', '~~~\n\\(a\\)\n~~~\n$b$'],
    ['```js\n\\(a\\) never closed', '```js\n\\(a\\) never closed'],
    ['costs `1` or \\(x\\)', 'costs `1` or $x$'],
    ['stray ` tick\n\n\\(x\\) and `', 'stray ` tick\n\n$x$ and `'],
    ['plain [link](https://a.ru)', 'plain [link](https://a.ru)'],
  ])('%j', (source, expected) => {
    expect(cleanMarkdown(source)).toBe(expected);
  });
});
