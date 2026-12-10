import { describe, expect, it } from 'vitest';
import { ChatNotFoundError } from '../../../src/adapters/errors';
import { QwenAdapter } from '../../../src/adapters/qwen/adapter';
import { linkCitations } from '../../../src/adapters/qwen/normalize';
import { qwenConversationId, qwenProjectId } from '../../../src/adapters/qwen/urls';
import type { Message } from '../../../src/model/conversation';
import { HttpError } from '../../../src/util/http';
import {
  id,
  IMAGE,
  IN_PROJECT,
  ORIGIN,
  PROJECT,
  qwenServer,
  SEARCH,
  TOKEN,
  UPLOAD,
  type ServerOptions,
} from './server';

const adapter = (options: ServerOptions = {}, token: string | null = TOKEN, url = `${ORIGIN}/`) => {
  const server = qwenServer(options);
  const qwen = new QwenAdapter(
    server.fetchFn,
    () => url,
    () => token,
    ORIGIN,
  );
  return { server, qwen };
};
const text = (m: Message | undefined) =>
  m?.blocks
    .filter((b) => b.type === 'text')
    .map((b) => b.markdown)
    .join('\n');
const types = (m: Message | undefined) => m?.blocks.map((b) => b.type);

describe('qwen urls', () => {
  it.each([
    [`https://chat.qwen.ai/c/${SEARCH}`, SEARCH],
    [`https://chat.qwen.ai/c/${SEARCH.toUpperCase()}?resId=x`, SEARCH],
    ['https://chat.qwen.ai/', null],
    [`https://chat.qwen.ai/p/${PROJECT}`, null],
    [`https://qwen.ai/c/${SEARCH}`, null],
  ])('chat %s', (url, expected) => {
    expect(qwenConversationId(url)).toBe(expected);
  });

  it('reads a project page', () => {
    expect(qwenProjectId(`https://chat.qwen.ai/p/${PROJECT}`)).toBe(PROJECT);
    expect(qwenProjectId(`https://chat.qwen.ai/c/${SEARCH}`)).toBeNull();
  });
});

describe('QwenAdapter.listConversations', () => {
  it('lists the chats outside projects, then each project chat with its project', async () => {
    const { qwen } = adapter();
    const { conversations } = await qwen.listConversations();
    expect(conversations.map((c) => c.id)).toEqual([IMAGE, SEARCH, UPLOAD, id('c5'), IN_PROJECT]);
    expect(conversations[1]).toEqual({
      id: SEARCH,
      platform: 'qwen',
      title: '17 Times 23 Calculation',
      createdAt: new Date(1796909479_000).toISOString(),
      updatedAt: new Date(1796909535_000).toISOString(),
      url: `${ORIGIN}/c/${SEARCH}`,
    });
    expect(conversations.at(-1)).toMatchObject({
      id: IN_PROJECT,
      title: 'Largest Planet Name',
      project: 'Export test project',
    });
  });

  it('pages until a page is empty, and adds pinned chats the pages left out', async () => {
    const chats = Array.from({ length: 7 }, (_, i) => ({ id: id(`a${i}`), title: `Chat ${i}` }));
    const pinned = [{ id: id('b1'), title: 'Pinned' }, chats[0]!];
    const { qwen, server } = adapter({ chats, pinned, pageSize: 3, projectChats: [] });
    const progress: number[] = [];
    const { conversations } = await qwen.listConversations((n) => progress.push(n));
    expect(conversations.map((c) => c.title)).toEqual([...chats.map((c) => c.title), 'Pinned']);
    expect(server.requests.filter((r) => r.startsWith('/chats/?page='))).toHaveLength(4);
    expect(progress.at(-1)).toBe(8);
  });

  it('stops after the current page when asked', async () => {
    const chats = Array.from({ length: 7 }, (_, i) => ({ id: id(`a${i}`), title: `Chat ${i}` }));
    const { qwen } = adapter({ chats, pageSize: 3 });
    const list = await qwen.listConversations(undefined, () => true);
    expect(list.conversations).toHaveLength(3);
    expect(list.incomplete).toEqual({ loaded: 3, stopped: true });
  });

  it('is not signed in without a token, or when Qwen says so', async () => {
    await expect(adapter({}, null).qwen.listConversations()).rejects.toMatchObject({
      status: 401,
    });
    const wrong = adapter({}, 'expired').qwen.listConversations();
    await expect(wrong).rejects.toBeInstanceOf(HttpError);
    await expect(wrong).rejects.toMatchObject({ isAuth: true });
  });
});

describe('QwenAdapter.getConversation', () => {
  it('reads the current branch with thinking, code, search and linked citations', async () => {
    const { qwen } = adapter();
    const c = await qwen.getConversation(SEARCH);
    expect(c).toMatchObject({
      id: SEARCH,
      platform: 'qwen',
      title: '17 Times 23 Calculation',
      url: `${ORIGIN}/c/${SEARCH}`,
      model: 'Qwen3.7-Plus',
    });
    expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    const [ask, regenerated, search, answer] = c.messages;
    expect(text(ask)).toBe(
      'Test for an export tool: what is 17 times 23? Answer in one short sentence.',
    );
    expect(ask?.createdAt).toBe(new Date(1796909478_000).toISOString());

    expect(types(regenerated)).toEqual(['thinking', 'tool-call', 'thinking', 'text']);
    expect(regenerated?.blocks[0]).toEqual({
      type: 'thinking',
      markdown:
        '**Calculating the product of two numbers**\n\nI decompose the multiplication into simpler components to compute the result. I then verify the calculation using a computational tool to ensure accuracy. Finally, I prepare to present the answer in a concise manner as requested.',
    });
    expect(regenerated?.blocks[1]).toEqual({
      type: 'tool-call',
      name: 'code_interpreter',
      input: 'print(17 * 23)',
      inputLanguage: 'python',
      output: '391',
    });
    expect(text(search)).toContain('latest stable version of Node.js');

    expect(types(answer)).toEqual([
      'thinking',
      'web-search',
      'thinking',
      'tool-call',
      'thinking',
      'tool-call',
      'thinking',
      'text',
    ]);
    expect(answer?.blocks[1]).toMatchObject({
      type: 'web-search',
      query:
        'latest stable version of Node.js; Node.js current stable release version official site',
    });
    expect(answer?.blocks[3]).toMatchObject({
      type: 'tool-call',
      name: 'web_extractor',
      label: 'https://nodejs.org/en',
    });
    expect(text(answer)).toBe(
      'The latest stable (LTS) version of Node.js is **v26.15.0**, according to the official Node.js website ([Download Node.js](https://nodejs.org/en/download)).',
    );
  });

  it('keeps the first answer, before it was regenerated, as a branch', async () => {
    const c = await adapter().qwen.getConversation(SEARCH);
    expect(c.branches).toHaveLength(1);
    const [branch] = c.branches;
    expect(branch?.forkAfterMessageId).toBe(c.messages[0]?.id);
    expect(branch?.messages.map((m) => m.role)).toEqual(['assistant']);
    expect(types(branch?.messages[0])).toEqual(['thinking', 'text']);
    expect(text(branch?.messages[0])).toBe('17 times 23 is 391.');
  });

  it('saves a generated image as a file of the answer', async () => {
    const c = await adapter().qwen.getConversation(IMAGE);
    const answer = c.messages[1];
    expect(answer?.blocks).toEqual([]);
    expect(answer?.attachments).toEqual([
      {
        id: `${answer?.id}-1`,
        name: 'tsk_550ad924c96658e40c9e9416bd56507e.png',
        mime: 'image/png',
        origin: 'model-generated',
        source: {
          kind: 'url',
          url: expect.stringMatching(
            /^https:\/\/cdn\.qwenlm\.ai\/output\/.+\/t2i\/.+\/tsk_550ad924c96658e40c9e9416bd56507e\.png\?key=TESTKEY$/,
          ) as unknown,
        },
      },
    ]);
  });

  it('saves the uploads of a prompt, an old one named after its link', async () => {
    const c = await adapter().qwen.getConversation(UPLOAD);
    const [ask, answer] = c.messages;
    expect(ask?.attachments).toEqual([
      {
        id: `${ask?.id}-file-1`,
        name: '00000000-0000-4000-8000-00000000f001.png',
        mime: 'image/png',
        origin: 'user-upload',
        source: { kind: 'url', url: expect.stringContaining('f001.png?key=TESTKEY') as unknown },
      },
      {
        id: '00000000-0000-4000-8000-00000000f002',
        name: 'notes.txt',
        mime: 'text/plain',
        size: 40,
        origin: 'user-upload',
        source: { kind: 'url', url: expect.stringContaining('f002.txt?key=TESTKEY') as unknown },
      },
    ]);
    // An answer the user stopped.
    expect(answer?.incomplete).toBe(true);
    expect(c.model).toBe('Qwen3-235B-A22B');
  });

  it('names the project of a chat in one', async () => {
    const c = await adapter().qwen.getConversation(IN_PROJECT);
    expect(c.project).toBe('Export test project');
    expect(text(c.messages[1])).toBe('The largest planet in our solar system is Jupiter.');
  });

  it('reads the older part of a chat the server gives in parts', async () => {
    const { qwen, server } = adapter({ pagedChat: SEARCH });
    const c = await qwen.getConversation(SEARCH);
    expect(c.messages).toHaveLength(4);
    expect(c.branches).toHaveLength(1);
    expect(server.requests.filter((r) => r.startsWith(`/chats/${SEARCH}`))).toEqual([
      `/chats/${SEARCH}`,
      expect.stringMatching(new RegExp(`^/chats/${SEARCH}\\?cursor=.+&direction=up$`)) as unknown,
    ]);
  });

  it('is not found when Qwen has no such chat', async () => {
    await expect(adapter().qwen.getConversation(id('dead'))).rejects.toBeInstanceOf(
      ChatNotFoundError,
    );
  });
});

describe('Qwen projects', () => {
  it('lists the projects', async () => {
    expect(await adapter().qwen.listProjects()).toEqual([
      {
        id: PROJECT,
        platform: 'qwen',
        name: 'Export test project',
        description: '',
        createdAt: new Date(1796909916_000).toISOString(),
        updatedAt: new Date(1796909916_000).toISOString(),
        url: `${ORIGIN}/p/${PROJECT}`,
      },
    ]);
  });

  it('reads a project with its instructions and chats', async () => {
    const p = await adapter().qwen.getProject(PROJECT);
    expect(p).toMatchObject({
      name: 'Export test project',
      instructions: 'Always answer in one short sentence.',
      knowledge: [],
      knowledgeCount: 0,
    });
    expect(p.conversations.map((c) => [c.id, c.project])).toEqual([
      [IN_PROJECT, 'Export test project'],
    ]);
  });

  it('knows the project of the open project page and of a chat in it', async () => {
    expect(await adapter({}, TOKEN, `${ORIGIN}/p/${PROJECT}`).qwen.getCurrentProject()).toEqual({
      id: PROJECT,
      name: 'Export test project',
    });
    expect(await adapter({}, TOKEN, `${ORIGIN}/c/${IN_PROJECT}`).qwen.getCurrentProject()).toEqual({
      id: PROJECT,
      name: 'Export test project',
    });
    expect(await adapter({}, TOKEN, `${ORIGIN}/c/${SEARCH}`).qwen.getCurrentProject()).toBeNull();
  });
});

describe('qwen citations', () => {
  const sources = [
    { url: 'https://a.example/', label: 'A' },
    { url: 'https://b.example/', label: 'B [beta]' },
  ];
  it('links marks numbered from 1, groups and runs, and drops unknown ones', () => {
    expect(linkCitations('One[[1]]. Two [[1,2]]. Three[[2]][[9]].', sources)).toBe(
      'One ([A](https://a.example/)). Two ([A](https://a.example/), [B \\[beta\\]](https://b.example/)). Three ([B \\[beta\\]](https://b.example/)).',
    );
    expect(linkCitations('Gone [[7]].', sources)).toBe('Gone .');
  });
});
