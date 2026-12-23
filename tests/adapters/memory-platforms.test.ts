import { describe, expect, it } from 'vitest';
import { ClaudeAdapter } from '../../src/adapters/claude/adapter';
import { GeminiAdapter } from '../../src/adapters/gemini/adapter';
import { parseSavedInfoPage } from '../../src/adapters/gemini/saved-info';
import { GrokAdapter } from '../../src/adapters/grok/adapter';
import type { FetchLike } from '../../src/util/http';
import { batchBody } from './gemini/server';

const json = (value: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(value), { status }));
const ORG = '00000000-0000-4000-8000-0000000000c1';
const ORG2 = '00000000-0000-4000-8000-0000000000c2';

/** A fake claude.ai answering only what the memory needs. */
function claude(routes: Record<string, unknown>) {
  const asked: string[] = [];
  const fetchFn: FetchLike = (url) => {
    const path = new URL(url).pathname;
    asked.push(path);
    const answer = routes[path];
    if (answer === undefined) return json({ error: 'not found' }, 404);
    return typeof answer === 'number' ? json({ error: 'refused' }, answer) : json(answer);
  };
  return { asked, claude: new ClaudeAdapter(fetchFn, () => 'https://claude.ai/new') };
}

describe('ClaudeAdapter.getMemory', () => {
  it('keeps the memory text Claude writes, the preferences, and the memory switch', async () => {
    const { claude: c } = claude({
      '/api/organizations': [{ uuid: ORG }],
      '/api/account_profile': {
        work_function: 'Software engineering',
        conversation_preferences: 'Answer in Russian.',
        cowork_global_instructions: null,
      },
      [`/api/organizations/${ORG}/memory`]: {
        memory: '**Work context**\n\nBuilds a Chrome extension.\n',
        controls: ['Forget my old job.', { kind: 'unknown' }],
        updated_at: '2026-12-20T10:00:00Z',
      },
      [`/api/organizations/${ORG}/memory/settings`]: { enabled_saffron: false },
    });
    expect(await c.getMemory()).toEqual({
      platform: 'claude',
      summary: '**Work context**\n\nBuilds a Chrome extension.',
      memories: [{ id: 'control-1', text: 'Forget my old job.', updatedAt: null }],
      instructions: [
        { field: 'occupation', text: 'Software engineering' },
        { field: 'style', text: 'Answer in Russian.' },
      ],
      memoryEnabled: false,
    });
  });

  it('skips an organization without memory and reads the next', async () => {
    const { claude: c, asked } = claude({
      '/api/organizations': [{ uuid: ORG }, { uuid: ORG2 }],
      '/api/account_profile': { work_function: null, conversation_preferences: null },
      [`/api/organizations/${ORG}/memory`]: 403,
      [`/api/organizations/${ORG2}/memory`]: { memory: 'Likes tea.', controls: [] },
      [`/api/organizations/${ORG2}/memory/settings`]: { enabled_saffron: true },
    });
    expect(await c.getMemory()).toEqual({
      platform: 'claude',
      summary: 'Likes tea.',
      memories: [],
      instructions: [],
    });
    expect(asked).toContain(`/api/organizations/${ORG2}/memory`);
  });
});

describe('GeminiAdapter.getMemory', () => {
  const item = (n: number, text: string) => [
    `id-${n}`,
    text,
    [1776781714, 0],
    null,
    [1776783639 + n, 0],
    null,
    null,
    null,
    null,
    n,
    1,
  ];

  it('parses a page of saved info', () => {
    expect(parseSavedInfoPage([[item(1, ' Use tables. '), ['bad'], item(2, '')], 'TOKEN'])).toEqual(
      {
        items: [{ id: 'id-1', text: 'Use tables.', updatedAt: '2026-04-21T15:00:40.000Z' }],
        token: 'TOKEN',
      },
    );
    expect(parseSavedInfoPage([])).toEqual({ items: [], token: null });
    expect(parseSavedInfoPage(null)).toEqual({ items: [], token: null });
  });

  it('reads every page of saved info from /saved-info', async () => {
    const calls: { rpcId: string | null; args: unknown; path: string | null }[] = [];
    const fetchFn: FetchLike = (url, init) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/app')) {
        return Promise.resolve(
          new Response(
            '<script>WIZ_global_data = {"SNlM0e":"xsrf","cfb2h":"boq","FdrFJe":"-1"};</script>',
          ),
        );
      }
      const form = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
      const req = JSON.parse(form.get('f.req') ?? '[[[]]]') as [[[string, string]]];
      const args = JSON.parse(req[0][0][1]) as unknown[];
      const rpcId = u.searchParams.get('rpcids');
      calls.push({ rpcId, args, path: u.searchParams.get('source-path') });
      const payload =
        args[1] === undefined
          ? [[item(1, 'Use tables.')], 'NEXT']
          : args[1] === 'NEXT'
            ? [[item(2, 'Link the sources.')], 'END']
            : [];
      return Promise.resolve(new Response(batchBody(rpcId ?? '', payload)));
    };
    const gemini = new GeminiAdapter(
      fetchFn,
      () => 'https://gemini.google.com/app',
      undefined,
      () => Promise.resolve(),
    );
    const memory = await gemini.getMemory();
    expect(memory.memories.map((m) => m.text)).toEqual(['Use tables.', 'Link the sources.']);
    expect(memory).toMatchObject({ platform: 'gemini', instructions: [] });
    expect(calls.map((c) => [c.rpcId, c.args, c.path])).toEqual([
      ['ZKcapf', [100], '/saved-info'],
      ['ZKcapf', [100, 'NEXT'], '/saved-info'],
      ['ZKcapf', [100, 'END'], '/saved-info'],
    ]);
  });
});

describe('GrokAdapter.getMemory', () => {
  const grok = (blurb: unknown, settings: unknown) =>
    new GrokAdapter(
      (url) => {
        const path = new URL(url).pathname;
        if (path === '/rest/app-chat/user-memory-blurb') return json(blurb);
        if (path === '/rest/user-settings') return json(settings);
        return json({}, 404);
      },
      () => 'https://grok.com/',
    );

  it('keeps the memory text Grok writes and the memory switch', async () => {
    expect(
      await grok(
        { memoryContent: '# About\n\n## Work\n- Builds things\n' },
        { enableMemory: false },
      ).getMemory(),
    ).toEqual({
      platform: 'grok',
      memories: [],
      summary: '# About\n\n## Work\n- Builds things',
      instructions: [],
      memoryEnabled: false,
    });
  });

  it('says nothing is remembered when the text is empty', async () => {
    expect(await grok({ memoryContent: '' }, { enableMemory: true }).getMemory()).toEqual({
      platform: 'grok',
      memories: [],
      instructions: [],
    });
  });
});
