import { describe, expect, it } from 'vitest';
import {
  demote,
  memoryNotePath,
  renderMemoryMarkdown,
  type MemoryLabels,
} from '../../src/background/memory-export';
import type { UserMemory } from '../../src/model/memory';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

const labels: MemoryLabels = {
  title: 'Memory and instructions (ChatGPT)',
  memory: 'Memory',
  instructions: 'Custom instructions',
  noMemory: 'Nothing is remembered.',
  noInstructions: 'No instructions.',
  instructionsOff: 'Turned off.',
  memoryOff: 'Memory is off.',
  memoryNotShown: 'Not shown.',
  fromChat: 'from a chat',
  fields: {
    name: 'What to call you',
    occupation: 'Your work',
    company: 'Company',
    about: 'About you',
    style: 'How to answer',
    personality: 'Personality',
  },
};
const memory: UserMemory = {
  platform: 'chatgpt',
  memories: [
    {
      id: 'm1',
      text: 'Prefers Russian.',
      updatedAt: '2025-05-04',
      conversationUrl: 'https://chatgpt.com/c/x',
    },
    { id: 'm2', text: 'Two lines\nof memory.', updatedAt: null },
  ],
  instructions: [
    { field: 'name', text: 'Tester' },
    { field: 'style', text: 'Be direct.' },
  ],
};
const at = new Date('2026-12-23T10:00:00Z');

describe('memory note', () => {
  it('lists the instructions by field, then the memories with their date and chat', () => {
    expect(renderMemoryMarkdown(memory, labels, at, 'UTC')).toBe(
      [
        '---',
        'title: "Memory and instructions (ChatGPT)"',
        'platform: chatgpt',
        'type: memory',
        'exported: 2026-12-23T10:00:00+00:00',
        'memories: 2',
        'instructions: 2',
        'tags: [ai-memory, chatgpt]',
        '---',
        '',
        '# Memory and instructions (ChatGPT)',
        '',
        '## Custom instructions',
        '',
        '### What to call you',
        '',
        'Tester',
        '',
        '### How to answer',
        '',
        'Be direct.',
        '',
        '## Memory',
        '',
        '- Prefers Russian. (2025-05-04, [from a chat](https://chatgpt.com/c/x))',
        '- Two lines',
        '  of memory.',
        '',
      ].join('\n'),
    );
  });

  it('says when there is nothing, and when the instructions are off', () => {
    const empty = renderMemoryMarkdown(
      { platform: 'chatgpt', memories: [], instructions: [] },
      labels,
      at,
      'UTC',
    );
    expect(empty).toContain('## Custom instructions\n\nNo instructions.');
    expect(empty).toContain('## Memory\n\nNothing is remembered.');
    const off = renderMemoryMarkdown({ ...memory, instructionsEnabled: false }, labels, at, 'UTC');
    expect(off).toContain('## Custom instructions\n\n> Turned off.\n\n### What to call you');
  });

  it('says when the memory is off, and when the service shows no list', () => {
    const note = renderMemoryMarkdown(
      {
        platform: 'perplexity',
        memories: [],
        memoriesShown: false,
        memoryEnabled: false,
        instructions: [],
      },
      labels,
      at,
      'UTC',
    );
    expect(note).toContain('## Memory\n\n> Memory is off.\nNot shown.');
  });

  it('puts a summary under Memory with its headings two levels down, code untouched', () => {
    expect(demote('# About\n\n## Work\n- x\n```\n# not a heading\n```\n#tag')).toBe(
      '### About\n\n#### Work\n- x\n```\n# not a heading\n```\n#tag',
    );
    const note = renderMemoryMarkdown(
      {
        platform: 'grok',
        memories: [],
        summary: '# About\n- x',
        memoryEnabled: false,
        instructions: [],
      },
      labels,
      at,
      'UTC',
    );
    expect(note).toContain('## Memory\n\n> Memory is off.\n\n### About\n- x\n');
    expect(note).not.toContain('Nothing is remembered.');
  });

  it("keeps a place for the user's notes in a vault", () => {
    const note = renderMemoryMarkdown(memory, labels, at, 'UTC', {
      keepLine: '%% keep %%',
      myNotes: 'My notes',
    });
    expect(note.endsWith('## My notes\n\n%% keep %%\n')).toBe(true);
  });

  it("goes to the root, or beside the platform's chats in a vault", () => {
    const settings = { ...DEFAULT_SETTINGS, obsidianFolder: 'AI Chats' };
    expect(memoryNotePath(settings, 'chatgpt', labels.title)).toBe(
      'Memory and instructions (ChatGPT).md',
    );
    expect(
      memoryNotePath(settings, 'chatgpt', labels.title, {
        name: 'Vault',
        attachments: { kind: 'chat' },
        links: 'markdown',
      } as never),
    ).toBe('AI Chats/ChatGPT/Memory and instructions (ChatGPT).md');
  });
});
