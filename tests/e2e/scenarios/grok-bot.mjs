// Grok Bot: a bot's whole transcript read through its gateway (a WebSocket on
// grok.com, opened by the content script with the page's origin and cookies) and
// saved as one note; the bots listed with the chats on the export page.
import assert from 'node:assert/strict';
import { startStand, waitFor } from '../harness.mjs';
import { fakeGrok, fixture } from '../fakes.mjs';

const SCOUT = '00000000-0000-4000-8000-0000000000B1';

export default {
  name: 'grok-bot',
  async run(extDir) {
    const fake = fakeGrok({
      bots: {
        agents: fixture('grok', 'bot-agents.json'),
        transcripts: { [SCOUT]: fixture('grok', 'bot-transcript.json') },
      },
    });
    const stand = await startStand({ extDir, ...fake });
    try {
      await stand.settings({ format: 'markdown' });
      const result = await stand.exportTab(`https://grok.com/bot/${SCOUT}`);
      assert.equal(result.ok, true, JSON.stringify(result));
      const [gateway] = fake.state.gateway;
      assert.equal(gateway?.origin, 'https://grok.com', 'the page origin goes with the socket');
      assert.match(gateway.cookie, /stand=1/, 'and its cookie');
      const note = stand.files().find((f) => f.endsWith('.md'));
      assert.ok(note, `a note: ${stand.files()}`);
      const text = stand.read(note).toString('utf8');
      assert.match(text, /^title: "Scout"$/m);
      assert.match(text, /^project: "Grok Bot"$/m);
      assert.ok(text.includes('Find a Canon EOS 5 body in mint condition, please.'));
      assert.ok(text.includes('- Cameras\n- Lenses\n- Film'), 'the question with its options');
      assert.ok(
        text.includes('[Canon EOS A2](<https://www.example.com/item/2>) · $110.00 · film-world'),
        'the offers as links',
      );
      assert.ok(!text.includes('example.com"'), 'nothing of the login request');

      await stand.openTab('https://grok.com/');
      const page = await stand.openTab(
        `chrome-extension://${stand.extensionId}/src/ui/export-page/index.html?platform=grok`,
      );
      await waitFor(
        () =>
          stand.ev(
            page,
            `[...document.querySelectorAll('tbody tr')].filter((r) => r.textContent.includes('Grok Bot')).length === 2`,
          ),
        60000,
        'both bots in the list',
      );
    } finally {
      await stand.close();
    }
  },
};
