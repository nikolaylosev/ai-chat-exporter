import { describe, expect, it } from 'vitest';
import { ChatgptAdapter } from '../../../src/adapters/chatgpt/adapter';
import { chatgptServer, ORIGIN, type ServerOptions } from './server';

const adapter = (opts: ServerOptions = {}) => {
  const server = chatgptServer({}, opts);
  return { server, gpt: new ChatgptAdapter(server.fetchFn, () => ORIGIN, ORIGIN, { minGapMs: 0 }) };
};
const id = (hex: string) => `00000000-0000-4000-8000-${hex.padStart(12, '0')}`;

describe('ChatgptAdapter.getMemory', () => {
  it('reads the memories and the custom instructions, field by field', async () => {
    const { gpt, server } = adapter();
    expect(await gpt.getMemory()).toEqual({
      platform: 'chatgpt',
      memories: [
        {
          id: id('f1'),
          text: 'Prefers answers in Russian.',
          updatedAt: '2025-05-04',
          conversationUrl: `${ORIGIN}/c/${id('f9')}`,
        },
        {
          id: id('f2'),
          text: 'Works on a Chrome extension\nthat exports chats.',
          updatedAt: '2024-11-18',
        },
      ],
      instructions: [
        { field: 'name', text: 'Tester' },
        { field: 'occupation', text: 'Engineer' },
        { field: 'about', text: 'Lives in a test city.' },
        { field: 'style', text: 'Be direct.' },
        { field: 'style', text: 'Answer briefly.' },
      ],
    });
    expect(server.calls.every((c) => c.path.startsWith('/api/') || c.auth)).toBe(true);
  });

  it('says when the instructions are off, and names a chosen personality', async () => {
    const { gpt } = adapter({
      memories: { memories: [] },
      customInstructions: {
        enabled: false,
        about_model_message: 'Short.',
        personality_type_selection: 'cynic',
      },
    });
    expect(await gpt.getMemory()).toEqual({
      platform: 'chatgpt',
      memories: [],
      instructions: [
        { field: 'style', text: 'Short.' },
        { field: 'personality', text: 'cynic' },
      ],
      instructionsEnabled: false,
    });
  });

  it('says the user is signed out', async () => {
    const { gpt } = adapter({ signedOut: true });
    await expect(gpt.getMemory()).rejects.toMatchObject({ status: 401 });
  });
});
