import { describe, expect, it } from 'vitest';
import { PerplexityAdapter } from '../../../src/adapters/perplexity/adapter';
import { cleanMarkdown, isoDate } from '../../../src/adapters/perplexity/normalize';
import {
  isPerplexityFileUrl,
  perplexityConversationId,
  perplexityFileKey,
  perplexityProjectId,
} from '../../../src/adapters/perplexity/urls';
import { ChatNotFoundError } from '../../../src/adapters/errors';
import type { Attachment, Message } from '../../../src/model/conversation';
import { HttpError } from '../../../src/util/http';
import {
  fixture,
  id,
  IMAGE,
  IN_PROJECT,
  ORIGIN,
  perplexityServer,
  PROJECT,
  SEARCH,
  UPLOAD,
  type ServerOptions,
  type Thread,
} from './server';

const adapter = (options: ServerOptions = {}, url = `${ORIGIN}/`) => {
  const server = perplexityServer(options);
  return { server, pp: new PerplexityAdapter(server.fetchFn, () => url, ORIGIN) };
};
const text = (m: Message | undefined) =>
  m?.blocks
    .filter((b) => b.type === 'text')
    .map((b) => b.markdown)
    .join('\n');
const UPLOAD_HOST = 'https://ppl-ai-file-upload.s3.amazonaws.com';
/** The signed link of a file, to compare the rest of it as it is. */
const signed = (a: Attachment | undefined) => (a?.source?.kind === 'url' ? a.source.url : '');
const MEDIA_HOST = 'https://user-gen-media-assets.s3.amazonaws.com';

describe('perplexity urls', () => {
  it.each([
    [`${ORIGIN}/session/${SEARCH}`, SEARCH],
    [`${ORIGIN}/search/what-is-python-AbC.d_9`, 'what-is-python-AbC.d_9'],
    [`https://perplexity.ai/session/${SEARCH}/`, SEARCH],
    [`${ORIGIN}/library`, null],
    [`http://www.perplexity.ai/session/${SEARCH}`, null],
    [`https://example.com/session/${SEARCH}`, null],
    [undefined, null],
  ])('chat %s', (url, expected) => {
    expect(perplexityConversationId(url)).toBe(expected);
  });

  it.each([
    [`${ORIGIN}/projects/${PROJECT}/sessions`, PROJECT],
    [`${ORIGIN}/projects/${PROJECT}`, PROJECT],
    [`${ORIGIN}/spaces/my-space-x1`, 'my-space-x1'],
    [`${ORIGIN}/session/${SEARCH}`, null],
  ])('project %s', (url, expected) => {
    expect(perplexityProjectId(url)).toBe(expected);
  });

  it('knows its file hosts and keeps a file id without the signature', () => {
    const link = `${UPLOAD_HOST}/web/a/b.jpg?X-Amz-Signature=1`;
    expect(isPerplexityFileUrl(link)).toBe(true);
    expect(isPerplexityFileUrl('https://example.s3.amazonaws.com/b.jpg')).toBe(false);
    expect(isPerplexityFileUrl(`http://user-gen-media-assets.s3.amazonaws.com/x`)).toBe(false);
    expect(perplexityFileKey(link)).toBe('ppl-ai-file-upload.s3.amazonaws.com/web/a/b.jpg');
    expect(perplexityFileKey('https://example.com/b.jpg')).toBeNull();
  });
});

describe('perplexity normalize', () => {
  it.each([
    ['2026-12-23T13:33:14.357134+00:00', '2026-12-23T13:33:14.357Z'],
    ['2026-12-23T13:33:14.314359', '2026-12-23T13:33:14.314Z'],
    ['2026-12-23T16:33:14+03:00', '2026-12-23T13:33:14.000Z'],
    ['', null],
    ['soon', null],
    [null, null],
  ])('date %s', (value, expected) => {
    expect(isoDate(value)).toBe(expected);
  });

  const sources = [
    { title: 'One [a]', url: 'https://one.example/' },
    { title: 'Two', url: 'https://two.example/' },
  ];

  it('turns a run of citations into links in one parenthesis', () => {
    expect(cleanMarkdown('Done.[1][2] And[2] again [1].', sources)).toBe(
      'Done. ([One \\[a\\]](https://one.example/); [Two](https://two.example/)) And ([Two](https://two.example/)) again ([One \\[a\\]](https://one.example/)).',
    );
  });

  it('leaves code, numbers with no page, and repeats one link', () => {
    expect(cleanMarkdown('Use `a[1]` here.[1][1] Note [7].\n```\nb = [2]\n```', sources)).toBe(
      'Use `a[1]` here. ([One \\[a\\]](https://one.example/)) Note [7].\n```\nb = [2]\n```',
    );
  });

  it('writes formulas with dollar signs', () => {
    expect(
      cleanMarkdown('\\[ A = \\pi r^2 \\] where \\( r \\) is it, but `\\(x\\)` is code.'),
    ).toBe('$$ A = \\pi r^2 $$ where $r$ is it, but `\\(x\\)` is code.');
  });
});

describe('PerplexityAdapter.listConversations', () => {
  it('reads every page, project chats with their project', async () => {
    const { pp } = adapter({ pageCap: 3 });
    const seen: number[] = [];
    const list = await pp.listConversations((n) => seen.push(n));
    expect(list.incomplete).toBeUndefined();
    expect(list.conversations.map((c) => c.id)).toEqual([UPLOAD, IN_PROJECT, IMAGE, SEARCH]);
    expect(seen).toEqual([3, 4]);
    expect(list.conversations[1]).toEqual({
      id: IN_PROJECT,
      platform: 'perplexity',
      title: 'Test. Which planet is the largest in the Solar System?',
      createdAt: null,
      updatedAt: '2026-12-23T13:38:20.000Z',
      url: `${ORIGIN}/session/${IN_PROJECT}`,
      project: 'Test project',
    });
  });

  it('stops after the current page when asked to', async () => {
    const { pp } = adapter({ pageCap: 2 });
    const list = await pp.listConversations(undefined, () => true);
    expect(list.conversations.length).toBe(2);
    expect(list.incomplete).toEqual({ loaded: 2, stopped: true });
  });

  it('tells a signed-out visitor from an empty history', async () => {
    const { pp } = adapter({ guest: true });
    const error: unknown = await pp.listConversations().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(401);
    const empty = adapter({ threads: [] });
    expect((await empty.pp.listConversations()).conversations).toEqual([]);
  });
});

describe('PerplexityAdapter.getConversation', () => {
  it('knows the open chat from the address', () => {
    const { pp } = adapter({}, `${ORIGIN}/session/${IMAGE}`);
    expect(pp.getCurrentConversationId()).toBe(IMAGE);
  });

  it('saves the questions, searches with their pages, citations and formulas', async () => {
    const { pp } = adapter();
    const chat = await pp.getConversation(SEARCH);
    expect(chat).toMatchObject({
      id: SEARCH,
      platform: 'perplexity',
      title: 'Test. What is the latest stable version of Python?',
      createdAt: '2026-12-23T13:33:14.314Z',
      updatedAt: '2026-12-23T13:34:41.684Z',
      model: 'turbo',
      url: `${ORIGIN}/session/${SEARCH}`,
      branches: [],
    });
    expect(chat.project).toBeUndefined();
    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(chat.messages[0]).toMatchObject({
      id: `${id('101')}-question`,
      createdAt: '2026-12-23T13:33:14.357Z',
      blocks: [{ type: 'text', markdown: 'Test. What is the latest stable version of Python?' }],
    });
    const first = chat.messages[1];
    expect(first?.blocks[0]).toEqual({
      type: 'web-search',
      query: 'latest Python version; Python release schedule',
      results: [
        { title: 'Download Python | Python.org', url: 'https://www.python.org/downloads/' },
        { title: 'Status of Python versions', url: 'https://devguide.python.org/versions/' },
        {
          title: 'History of Python - Wikipedia',
          url: 'https://en.wikipedia.org/wiki/History_of_Python',
        },
      ],
    });
    const body = text(first) ?? '';
    expect(body).toContain(
      'December 8, 2026. ([Download Python | Python.org](https://www.python.org/downloads/); [Status of Python versions](https://devguide.python.org/versions/))',
    );
    expect(body).toContain("`python3 -c 'print([1][0])'`");
    expect(body).toContain('```python\nitems = [1][0]\n```');
    const second = text(chat.messages[3]) ?? '';
    expect(second).toContain('$$ A = \\pi r^2 $$');
    expect(second).toContain('Here $r$ is the radius. A note [9] that cites nothing.');
    // The second search ran no queries of its own; its pages are still kept.
    expect(chat.messages[3]?.blocks[0]).toMatchObject({ type: 'web-search', query: '' });
  });

  it('puts a generated picture in the answer and leaves a found one out', async () => {
    const { pp } = adapter();
    const answer = (await pp.getConversation(IMAGE)).messages[1];
    const key = `user-gen-media-assets.s3.amazonaws.com/seedream_images/${id('d1')}.jpg`;
    expect(answer?.blocks).toEqual([
      { type: 'text', markdown: `![image-1.jpg](cc-attachment:${key})` },
    ]);
    expect(answer?.attachments).toEqual([
      {
        id: key,
        name: 'image-1.jpg',
        mime: 'image/jpeg',
        origin: 'model-generated',
        source: { kind: 'url', url: signed(answer?.attachments[0]) },
        inline: true,
      },
    ]);
    expect(signed(answer?.attachments[0])).toMatch(
      new RegExp(`^${MEDIA_HOST}/seedream_images/${id('d1')}\\.jpg\\?X-Amz-`),
    );
  });

  it('saves an upload as Perplexity keeps it, named as the answer read it', async () => {
    const { pp } = adapter();
    const [question, answer] = (await pp.getConversation(UPLOAD)).messages;
    expect(question?.attachments).toEqual([
      {
        id: `ppl-ai-file-upload.s3.amazonaws.com/web/direct-files/attachments/images/1000000000/${id('e1')}.jpg`,
        name: 'red-circle.jpg',
        mime: 'image/jpeg',
        origin: 'user-upload',
        source: { kind: 'url', url: signed(question?.attachments[0]) },
        note: 'recompressed',
      },
    ]);
    expect(signed(question?.attachments[0])).toMatch(new RegExp(`^${UPLOAD_HOST}/web/`));
    // The answer cites the upload, which has no page: the number stays, no search is listed.
    expect(answer?.blocks).toEqual([
      {
        type: 'text',
        markdown: 'The picture shows a solid red circle on a plain white background.[1]',
      },
    ]);
  });

  it('names the project of a project chat', async () => {
    const { pp } = adapter();
    expect((await pp.getConversation(IN_PROJECT)).project).toBe('Test project');
  });

  it('reads the entries page by page, oldest first', async () => {
    const { pp, server } = adapter({ pageCap: 1 });
    const chat = await pp.getConversation(SEARCH);
    expect(chat.incomplete).toBeUndefined();
    expect(chat.messages.map((m) => m.id)).toEqual([
      `${id('101')}-question`,
      id('101'),
      `${id('102')}-question`,
      id('102'),
    ]);
    expect(server.requests.filter((r) => r.startsWith(`/rest/thread/${SEARCH}`))).toHaveLength(2);
    expect(server.requests.at(-1)).toContain('cursor=1');
  });

  it('marks an answer that did not finish, and names a part it cannot read', async () => {
    const thread = fixture('thread-search');
    const entry = thread.thread.entries[0]!;
    entry['status'] = 'FAILED';
    (entry['blocks'] as unknown[]).push({ intended_usage: 'shopping_widget', x: 1 });
    const { pp } = adapter({ threads: [thread] });
    const answer = (await pp.getConversation(SEARCH)).messages[1];
    expect(answer?.incomplete).toBe(true);
    expect(answer?.blocks.at(-1)).toEqual({ type: 'unreadable', kind: 'shopping_widget' });
  });

  it('says a chat that is not there, and a sign-in that is lost', async () => {
    await expect(adapter().pp.getConversation(id('dead'))).rejects.toBeInstanceOf(
      ChatNotFoundError,
    );
    await expect(adapter({ guest: true }).pp.getConversation(SEARCH)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('signs a file link again', async () => {
    let n = 0;
    const { pp } = adapter({ signature: () => `fresh${++n}` });
    const chat = await pp.getConversation(UPLOAD);
    const file = chat.messages[0]!.attachments[0]!;
    const link = await pp.fileLink(UPLOAD, file.id);
    expect(link).toMatch(/X-Amz-Signature=fresh2/);
    expect(await pp.fileLink(UPLOAD, 'other')).toBeNull();
  });
});

describe('PerplexityAdapter projects', () => {
  it('lists projects', async () => {
    const { pp } = adapter();
    expect(await pp.listProjects()).toEqual([
      {
        id: PROJECT,
        platform: 'perplexity',
        name: 'Test project',
        description: 'A project for the tests.',
        createdAt: null,
        updatedAt: '2026-12-23T13:37:00.000Z',
        url: `${ORIGIN}/projects/${PROJECT}`,
      },
    ]);
  });

  it('reads a project with its instructions and chats', async () => {
    const { pp } = adapter();
    const project = await pp.getProject(PROJECT);
    expect(project).toMatchObject({
      id: PROJECT,
      name: 'Test project',
      instructions: 'Test. Always answer in one short paragraph.',
      knowledge: [],
    });
    expect(project.conversations.map((c) => [c.id, c.project])).toEqual([
      [IN_PROJECT, 'Test project'],
    ]);
    await expect(pp.getProject(id('dead'))).rejects.toBeInstanceOf(ChatNotFoundError);
  });

  it('knows the project of the open project page and of a project chat', async () => {
    const page = adapter({}, `${ORIGIN}/projects/${PROJECT}/sessions`);
    expect(await page.pp.getCurrentProject()).toEqual({ id: PROJECT, name: 'Test project' });
    const chat = adapter({}, `${ORIGIN}/session/${IN_PROJECT}`);
    expect(await chat.pp.getCurrentProject()).toEqual({ id: PROJECT, name: 'Test project' });
    const other = adapter({}, `${ORIGIN}/session/${SEARCH}`);
    expect(await other.pp.getCurrentProject()).toBeNull();
  });

  it('keeps fixtures in step with the server', () => {
    const t: Thread = fixture('thread-project');
    expect((t.thread.thread_metadata.collection_info as { uuid: string }).uuid).toBe(PROJECT);
  });
});

describe('PerplexityAdapter.getMemory', () => {
  it('reads the personalization as instructions, a changed style among them', async () => {
    const { pp } = adapter();
    expect(await pp.getMemory()).toEqual({
      platform: 'perplexity',
      memories: [],
      memoriesShown: false,
      instructions: [
        { field: 'occupation', text: 'Engineer' },
        { field: 'company', text: 'Example Inc.' },
        { field: 'about', text: 'Test bio: likes tables.' },
        { field: 'style', text: 'Response Length: Short' },
      ],
    });
  });

  it('leaves out birth date, gender and location', async () => {
    const { pp } = adapter();
    expect(JSON.stringify(await pp.getMemory())).not.toMatch(/2000-01-01|Test City|Testland|other/);
  });

  it('says when the personalization or the memory is off', async () => {
    const { pp } = adapter({ aiProfile: { disabled: true, use_memory: false, bio: 'Hi.' } });
    expect(await pp.getMemory()).toEqual({
      platform: 'perplexity',
      memories: [],
      memoriesShown: false,
      instructions: [{ field: 'about', text: 'Hi.' }],
      instructionsEnabled: false,
      memoryEnabled: false,
    });
  });
});
