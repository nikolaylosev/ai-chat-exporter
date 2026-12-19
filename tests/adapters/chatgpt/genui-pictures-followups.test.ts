/**
 * Follow-ups to the image-search pictures (#88): what an image component
 * holds stays in the reply, a picture listed twice is one file, and the
 * reason a picture was not saved comes in the note's language.
 */
import { describe, expect, it } from 'vitest';
import { ChatgptAdapter } from '../../../src/adapters/chatgpt/adapter';
import { extractGenuiVisuals } from '../../../src/adapters/chatgpt/genui/visuals';
import { messageSchema } from '../../../src/adapters/chatgpt/schema';
import type { FetchLike } from '../../../src/util/http';
import { chatgptServer, loadConversations, ORIGIN } from './server';

const keyOf = (n: number) => `m:${n}`;

/** One entry of an image component's list: search result image `index` of turn 1. */
const image = (index: number, copy: string | null = `https://images.openai.com/p${index}`) => ({
  content_url: copy,
  original_content_url: `https://example.org/${index}.jpg`,
  title: `Pic ${index}`,
  refs: [{ turn_index: 1, ref_type: 'image', ref_index: index }],
});

/** The reply's metadata with one component result per list, as the schema reads it. */
const genui = (...lists: ReturnType<typeof image>[][]) =>
  messageSchema.parse({
    id: 'a',
    author: { role: 'assistant' },
    content: { content_type: 'text', parts: [''] },
    recipient: 'all',
    metadata: {
      model_dil_v2: {
        appData: {
          opGenui: {
            componentResults: Object.fromEntries(
              lists.map((images, i) => [`c${i}`, { state: { images } }]),
            ),
          },
        },
      },
    },
  }).metadata.model_dil_v2;

describe('what an image component holds', () => {
  // A paired tag used to go with everything in it: the captions were lost and
  // the pictures inside went to the end of the reply.
  it('keeps the captions and places the pictures of a gallery', () => {
    // Arrange: a gallery of two image tags, each with a caption, then prose.
    const markup = [
      'Dogs:',
      '<ImageGallery columns={2}>',
      '<AsyncImage ref="turn1image0"/>',
      'A collie',
      '<AsyncImage ref="turn1image1"></AsyncImage>',
      'A shiba',
      '</ImageGallery>',
      'The end.',
    ].join('\n');

    // Act: take the visuals out.
    const { text } = extractGenuiVisuals(markup, genui([image(0)], [image(1)]), keyOf);

    // Assert: each picture before its caption, nothing after the prose, no tags.
    expect(text).toMatch(
      /^Dogs:\s+!\[Pic 0\]\([^)]+\)\s+A collie\s+!\[Pic 1\]\([^)]+\)\s+A shiba\s+The end\.$/,
    );
  });

  it('leaves a gallery inside a code block as written', () => {
    // Arrange: an example of the component in a fence.
    const markup =
      '```jsx\n<ImageGallery>\n  <AsyncImage ref="turn1image0"/>\n</ImageGallery>\n```';

    // Act: take the visuals out.
    const { text } = extractGenuiVisuals(markup, genui([image(0)]), keyOf);

    // Assert: the code is unchanged.
    expect(text.startsWith(markup)).toBe(true);
  });
});

describe('a picture listed more than once', () => {
  // One component result per image tag: a picture shown twice was saved twice,
  // and its second copy went to the end of the reply.
  it('is one file, linked at both of its tags', () => {
    // Arrange: the same search result in two component results, shown twice.
    const markup = 'A\n<AsyncImage ref="turn1image0"/>\nB\n<AsyncImage ref="turn1image0"/>\nC';

    // Act: take the visuals out.
    const { text, visuals } = extractGenuiVisuals(markup, genui([image(0)], [image(0)]), keyOf);

    // Assert: one file, two links, nothing after the reply.
    expect(visuals).toHaveLength(1);
    expect(text.match(/!\[Pic 0\]\(cc-attachment:m:1\)/g)).toHaveLength(2);
    expect(text).toMatch(/C$/);
  });

  it('is told by its address too, and different pictures stay apart', () => {
    // Arrange: two search results with one address, and a third of its own.
    const same = 'https://images.openai.com/same';

    // Act: take the visuals out of a reply with no image tags.
    const { visuals } = extractGenuiVisuals(
      'Pictures:',
      genui([image(0, same), image(1, same), image(2)]),
      keyOf,
    );

    // Assert: two files.
    expect(visuals.map((v) => v.visual)).toMatchObject([
      { url: same },
      { url: 'https://images.openai.com/p2' },
    ]);
  });

  it('is saved rather than linked when only one of its entries has a copy', () => {
    // Arrange: the same search result without OpenAI's copy, then with it.
    const markup = 'A\n<AsyncImage ref="turn1image0"/>\nB';

    // Act: take the visuals out.
    const { text, visuals } = extractGenuiVisuals(
      markup,
      genui([image(0, null)], [image(0)]),
      keyOf,
    );

    // Assert: the picture at its tag, and no link to the original.
    expect(visuals).toHaveLength(1);
    expect(text).toMatch(/^A\s+!\[Pic 0\]\(cc-attachment:m:1\)\s+B$/);
  });
});

describe('why a picture was not saved', () => {
  it('is said in the words the adapter was given', async () => {
    // Arrange: images.openai.com answers with a page, and Russian words are given.
    const server = chatgptServer(loadConversations('conversation-genui'));
    const fetchFn: FetchLike = (url, init) =>
      url.startsWith('https://images.openai.com/')
        ? Promise.resolve(new Response('<html>no</html>'))
        : server.fetchFn(url, init);
    const gpt = new ChatgptAdapter(fetchFn, () => `${ORIGIN}/`, ORIGIN, {
      minGapMs: 0,
      visualReasons: {
        refused: (refusal) => (refusal === 'too-large' ? 'слишком большая' : 'это не картинка'),
        noRoom: 'нет места',
      },
    });

    // Act: read the conversation.
    const c = await gpt.getConversation('00000000-0000-4000-8000-000000000060');

    // Assert: the reason in Russian.
    const picture = c.messages.flatMap((m) => m.attachments).find((a) => a.note === 'unavailable');
    expect(picture?.unavailableReason).toBe('это не картинка');
  });
});
