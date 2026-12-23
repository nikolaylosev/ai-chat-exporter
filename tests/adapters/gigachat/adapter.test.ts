import { describe, expect, it } from 'vitest';
import { GigachatAdapter } from '../../../src/adapters/gigachat/adapter';
import { isoDate, withCitations } from '../../../src/adapters/gigachat/normalize';
import { gigachatConversationId, isGigachatFileUrl } from '../../../src/adapters/gigachat/urls';
import { ChatNotFoundError } from '../../../src/adapters/errors';
import type { Message } from '../../../src/model/conversation';
import { HttpError } from '../../../src/util/http';
import {
  CODE,
  fixture,
  gigachatServer,
  id,
  IMAGE,
  ORIGIN,
  PROJECT,
  SEARCH,
  UPLOAD,
  type Chat,
  type ServerOptions,
} from './server';

const adapter = (options: ServerOptions = {}, url = `${ORIGIN}/`) => {
  const server = gigachatServer(options);
  return { server, giga: new GigachatAdapter(server.fetchFn, () => url, ORIGIN) };
};
const text = (m: Message | undefined) =>
  m?.blocks
    .filter((b) => b.type === 'text')
    .map((b) => b.markdown)
    .join('\n');

/** The code chat with its first answer's parts replaced. */
const withParts = (parts: unknown[], extra: Record<string, unknown> = {}): Chat => {
  const chat = fixture('chat-code');
  chat.messages[1] = { ...chat.messages[1]!, ...extra, content: parts as never };
  return chat;
};
const answerOf = async (parts: unknown[], extra?: Record<string, unknown>) => {
  const { giga } = adapter({ chats: [withParts(parts, extra)] });
  return (await giga.getConversation(CODE)).messages[1];
};

describe('gigachat urls', () => {
  it.each([
    [`${ORIGIN}/sessions/${SEARCH}`, SEARCH],
    [`${ORIGIN}/sessions/${SEARCH.toUpperCase()}/?from=x`, SEARCH],
    [`${ORIGIN}/`, null],
    [`${ORIGIN}/projects`, null],
    [`https://example.com/sessions/${SEARCH}`, null],
    [undefined, null],
  ])('chat %s', (url, expected) => {
    expect(gigachatConversationId(url)).toBe(expected);
  });

  it.each([
    ['https://gc.cdn.giga.chat/a/b.png', true],
    ['http://gc.cdn.giga.chat/a/b.png', false],
    ['https://giga.chat/a/b.png', false],
    ['https://gc.cdn.giga.chat.example.com/b.png', false],
    ['not a link', false],
    [null, false],
  ])('file %s', (url, expected) => {
    expect(isGigachatFileUrl(url)).toBe(expected);
  });
});

describe('gigachat normalize', () => {
  it.each([
    ['2026-12-23T13:35:43.063166+0300', '2026-12-23T10:35:43.063Z'],
    ['2026-12-23T13:35:47.000000+0300', '2026-12-23T10:35:47.000Z'],
    ['2026-12-23T10:35:47Z', '2026-12-23T10:35:47.000Z'],
    ['', null],
    ['yesterday', null],
    [null, null],
  ])('date %s', (value, expected) => {
    expect(isoDate(value)).toBe(expected);
  });

  it('puts citations where the chips are, several in one parenthesis', () => {
    const markup = [
      { key: '2', indexes: [5], title: 'Two', type: 'FOOTNOTE', url: 'https://b.example.com/' },
      {
        key: '1',
        indexes: [5, 13],
        title: 'One [a]',
        type: 'FOOTNOTE',
        url: 'https://a.example.com/',
      },
      { key: '3', title: 'Not cited', type: 'FOOTNOTE', url: 'https://c.example.com/' },
      { key: '4', indexes: [0], title: 'Script', type: 'FOOTNOTE', url: 'javascript:alert(1)' },
    ];
    expect(withCitations('First. Second.', markup)).toBe(
      'First ([One \\[a\\]](https://a.example.com/); [Two](https://b.example.com/)). Second ([One \\[a\\]](https://a.example.com/)).',
    );
  });

  it('keeps citations out of code and away from places past the end', () => {
    const markdown = 'Text\n```\ncode\n```\nEnd';
    const markup = [
      { key: '1', indexes: [12, 4, 99], title: 'T', type: 'FOOTNOTE', url: 'https://t.example/' },
    ];
    expect(withCitations(markdown, markup)).toBe(
      'Text ([T](https://t.example/))\n```\ncode\n```\nEnd',
    );
  });
});

describe('GigachatAdapter.listConversations', () => {
  it('reads every page, newest first, with the headers the API wants', async () => {
    const { giga, server } = adapter({ pageCap: 3 });
    const seen: number[] = [];
    const list = await giga.listConversations((n) => seen.push(n));
    expect(list.incomplete).toBeUndefined();
    expect(list.conversations.map((c) => c.id)).toEqual([CODE, UPLOAD, IMAGE, SEARCH]);
    expect(seen).toEqual([3, 4]);
    expect(list.conversations[3]).toEqual({
      id: SEARCH,
      platform: 'gigachat',
      title: 'Latest Python versions',
      createdAt: '2026-12-23T10:35:43.000Z',
      updatedAt: '2026-12-23T10:35:58.000Z',
      url: `${ORIGIN}/sessions/${SEARCH}`,
    });
    // The profile is asked for once, for the id that goes into x-project-id.
    expect(server.requests.filter((r) => r.startsWith('/api/profile')).length).toBe(1);
  });

  it('stops after the current page when asked to', async () => {
    const { giga } = adapter({ pageCap: 2 });
    const list = await giga.listConversations(undefined, () => true);
    expect(list.conversations.length).toBe(2);
    expect(list.incomplete).toEqual({ loaded: 2, stopped: true });
  });

  it('says the user is signed out', async () => {
    const { giga } = adapter({ guest: true });
    await expect(giga.listConversations()).rejects.toMatchObject({ status: 401 });
  });

  it('takes a profile without an id for a signed-out user', async () => {
    const server = gigachatServer();
    const fetchFn = (input: string, init?: RequestInit) =>
      input.endsWith('/api/profile/api/v0/users')
        ? Promise.resolve(new Response('{}', { status: 200 }))
        : server.fetchFn(input, init);
    const giga = new GigachatAdapter(fetchFn, () => ORIGIN, ORIGIN);
    const error: unknown = await giga.listConversations().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).isAuth).toBe(true);
  });

  it('asks for the profile again after a failed answer', async () => {
    const server = gigachatServer();
    let fail = true;
    const fetchFn = (input: string, init?: RequestInit) => {
      if (fail && input.includes('/api/profile/')) {
        fail = false;
        return Promise.resolve(new Response('{}', { status: 401 }));
      }
      return server.fetchFn(input, init);
    };
    const giga = new GigachatAdapter(fetchFn, () => ORIGIN, ORIGIN);
    await expect(giga.listConversations()).rejects.toBeInstanceOf(HttpError);
    expect((await giga.listConversations()).conversations.length).toBe(4);
  });
});

describe('GigachatAdapter.getConversation', () => {
  it('knows the open chat from the address', () => {
    const { giga } = adapter({}, `${ORIGIN}/sessions/${IMAGE}`);
    expect(giga.getCurrentConversationId()).toBe(IMAGE);
  });

  it('saves a web search with its queries and citations as links', async () => {
    const { giga } = adapter();
    const chat = await giga.getConversation(SEARCH);
    expect(chat).toMatchObject({
      id: SEARCH,
      platform: 'gigachat',
      title: 'Latest Python versions',
      model: 'GigaChat-4-708B-A41B',
      url: `${ORIGIN}/sessions/${SEARCH}`,
      branches: [],
    });
    const [question, answer] = chat.messages;
    expect(question).toMatchObject({ role: 'user', createdAt: '2026-12-23T10:35:43.063Z' });
    expect(answer?.blocks.map((b) => b.type)).toEqual(['web-search', 'web-search', 'text']);
    expect(answer?.blocks[0]).toEqual({
      type: 'web-search',
      query: 'latest Python version',
      results: [
        { title: 'Python Releases', url: 'https://www.python.org/downloads/' },
        { title: 'Status of Python versions', url: 'https://devguide.python.org/versions/' },
      ],
    });
    expect(answer?.blocks[1]).toMatchObject({ query: 'Python release schedule' });
    const body = text(answer) ?? '';
    expect(body).toContain(
      '(8 December 2026). ([Python Releases](https://www.python.org/downloads/); [Status of Python versions](https://devguide.python.org/versions/))',
    );
    expect(body).toContain(
      '| 3.14 | bugfix | ([Python Releases](https://www.python.org/downloads/))',
    );
    expect(body).not.toContain('example.com/python');
    expect(body).toContain('```sh\npython3 --version\n```');
  });

  it('puts a generated picture where the answer shows it', async () => {
    const { giga } = adapter();
    const answer = (await giga.getConversation(IMAGE)).messages[1];
    expect(answer?.blocks).toEqual([
      {
        type: 'tool-call',
        name: 'generate_image',
        input: JSON.stringify({ query: 'draw a ginger cat at a laptop' }, null, 2),
      },
      { type: 'text', markdown: 'Done: a ginger cat at a laptop.' },
      { type: 'text', markdown: `![image-1.jpg](cc-attachment:${id('c05')})` },
    ]);
    expect(answer?.attachments).toEqual([
      {
        id: id('c05'),
        name: 'image-1.jpg',
        mime: 'image/jpeg',
        size: 1234,
        origin: 'model-generated',
        source: {
          kind: 'url',
          url: `https://gc.cdn.giga.chat/${id('900')}/${id('c07')}.jpg`,
        },
        inline: true,
      },
    ]);
  });

  it('saves uploads, the text the model read, formulas and code', async () => {
    const { giga } = adapter();
    const [question, answer] = (await giga.getConversation(UPLOAD)).messages;
    expect(question?.attachments.map((a) => [a.name, a.mime, a.origin, a.source])).toEqual([
      [
        'red-circle.png',
        'image/png',
        'user-upload',
        { kind: 'url', url: `https://gc.cdn.giga.chat/${id('900')}/${id('d02')}.png` },
      ],
      [
        'test-note.txt',
        'text/plain',
        'user-upload',
        { kind: 'url', url: `https://gc.cdn.giga.chat/${id('900')}/${id('d04')}.txt` },
      ],
    ]);
    expect(answer?.blocks[0]).toEqual({
      type: 'tool-call',
      name: 'get_file_content',
      input: JSON.stringify({ file_ref: '0000000000000000-test-note.txt' }, null, 2),
      output: 'Test note for the exporter: the answer is 42.',
    });
    expect(text(answer)).toContain('$S = \\pi r^2$');
    expect(text(answer)).toContain('```python\nimport math');
  });

  it('saves the code the sandbox ran and what it printed', async () => {
    const { giga } = adapter();
    const chat = await giga.getConversation(CODE);
    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(chat.messages[1]?.blocks[0]).toEqual({
      type: 'tool-call',
      name: 'code_sandbox',
      input: '# 2 to the power of 100\nresult = 2 ** 100\nprint(result)',
      inputLanguage: 'python',
      output: '1267650600228229401496703205376',
    });
    expect(text(chat.messages[3])).toBe('Three trips are the least.');
  });

  it('reads the messages page by page, oldest first', async () => {
    const { giga, server } = adapter({ pageCap: 1 });
    const chat = await giga.getConversation(CODE);
    expect(chat.incomplete).toBeUndefined();
    expect(chat.messages.map((m) => m.id)).toEqual(['401', '402', '405', '406'].map(id));
    expect(server.requests.filter((r) => r.includes('/messages')).length).toBe(4);
  });

  it('says a chat that is not there', async () => {
    const { giga } = adapter();
    await expect(giga.getConversation(id('dead'))).rejects.toBeInstanceOf(ChatNotFoundError);
  });

  it('reads an answer of 2025 that has only its text', async () => {
    const markup = [
      { key: '1', indexes: [6], title: 'Src', type: 'FOOTNOTE', url: 'https://s.example/' },
    ];
    const answer = await answerOf([], {
      value: 'Answer here.',
      additionalData: { markup },
    });
    expect(answer?.blocks).toEqual([
      { type: 'text', markdown: 'Answer ([Src](https://s.example/)) here.' },
    ]);
  });

  it('keeps reasoning, marks a failed tool and an unknown part', async () => {
    const answer = await answerOf([
      { id: id('501'), role: 'REASONING', value: 'Let me think.' },
      {
        id: id('502'),
        role: 'FUNCTION_IN_PROGRESS',
        function: {
          name: 'code_sandbox',
          result: 'error',
          code: '1/0',
          data: { result: { status: 'error', stderr: 'ZeroDivisionError' } },
        },
      },
      { id: id('503'), role: 'WIDGET', value: 'x' },
      { id: id('504'), role: 'ASSISTANT', value: 'It failed.' },
    ]);
    expect(answer?.blocks).toEqual([
      { type: 'thinking', markdown: 'Let me think.' },
      {
        type: 'tool-call',
        name: 'code_sandbox',
        input: '1/0',
        inputLanguage: 'python',
        output: 'ZeroDivisionError',
        isError: true,
      },
      { type: 'unreadable', kind: 'WIDGET' },
      { type: 'text', markdown: 'It failed.' },
    ]);
  });

  it('lists a file the answer does not place, and names one it cannot download', async () => {
    const files = [
      {
        id: id('601'),
        type: 'MODEL_GENERATED',
        mimeType: 'text/csv',
        name: 'table.csv',
        url: `https://gc.cdn.giga.chat/${id('900')}/${id('602')}.csv`,
      },
      {
        id: id('603'),
        type: 'MODEL_GENERATED',
        mimeType: 'image/png',
        url: 'https://example.com/x.png',
      },
    ];
    const answer = await answerOf(
      [{ id: id('604'), role: 'ASSISTANT', value: 'Here.', fileIds: [id('603')] }],
      { files },
    );
    expect(text(answer)).toBe('Here.');
    expect(answer?.attachments).toEqual([
      {
        id: id('603'),
        name: 'image-1.png',
        mime: 'image/png',
        origin: 'model-generated',
        source: null,
        note: 'unavailable',
      },
      {
        id: id('601'),
        name: 'table.csv',
        mime: 'text/csv',
        origin: 'model-generated',
        source: { kind: 'url', url: `https://gc.cdn.giga.chat/${id('900')}/${id('602')}.csv` },
      },
    ]);
  });

  it('sends its own request id and the user id with every call', async () => {
    const seen: Headers[] = [];
    const server = gigachatServer();
    const giga = new GigachatAdapter(
      (input, init) => {
        seen.push(new Headers(init?.headers));
        return server.fetchFn(input, init);
      },
      () => ORIGIN,
      ORIGIN,
    );
    await giga.getConversation(SEARCH);
    const ids = seen.map((h) => h.get('x-request-id'));
    expect(new Set(ids).size).toBe(ids.length);
    expect(seen.slice(1).every((h) => h.get('x-project-id') === PROJECT)).toBe(true);
  });
});

describe('GigachatAdapter.getMemory', () => {
  it('reads every fact page by page; GigaChat has no instructions', async () => {
    const { giga, server } = adapter({ pageCap: 2 });
    expect(await giga.getMemory()).toEqual({
      platform: 'gigachat',
      memories: [
        { id: id('f1'), text: "The user's name is Tester.", updatedAt: '2026-12-07T10:24:00.000Z' },
        {
          id: id('f2'),
          text: 'Greet the user by name in a new chat.',
          updatedAt: '2026-12-07T10:25:00.000Z',
        },
        { id: id('f3'), text: 'Likes short answers.', updatedAt: '2026-12-08T09:00:00.000Z' },
      ],
      instructions: [],
    });
    expect(server.requests.filter((r) => r.includes('/memory/facts'))).toEqual([
      '/api/giga-proxy/api/v0/memory/facts?offset=0&limit=20',
      '/api/giga-proxy/api/v0/memory/facts?offset=2&limit=20',
    ]);
  });

  it('says when the memory is off, and when there is none', async () => {
    const { giga } = adapter({ memoryOff: true, facts: [] });
    expect(await giga.getMemory()).toEqual({
      platform: 'gigachat',
      memories: [],
      instructions: [],
      memoryEnabled: false,
    });
  });

  it('says the user is signed out', async () => {
    const { giga } = adapter({ guest: true });
    await expect(giga.getMemory()).rejects.toMatchObject({ status: 401 });
  });
});
