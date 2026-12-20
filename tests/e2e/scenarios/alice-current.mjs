// Alice AI: its content script registered by the worker once access is given (the
// stand has it given, see buildExtension); chats read with cookies only, page by
// page; a generated picture shown in its place and an uploaded one, byte for byte
// from the same site; a document only named; citations as links, formulas in
// dollar signs, no advertising; then every chat from the export page in one job.
import assert from 'node:assert/strict';
import { runBulkJob, startStand, waitFor } from '../harness.mjs';
import { aliceChats, fakeAlice, uuid } from '../fakes.mjs';

const guid = (hex) => `00000000-00000000-00000000-${hex.padStart(8, '0')}`;

export default {
  name: 'alice-current',
  async run(extDir) {
    const files = {
      [guid('e1')]: Buffer.from('ffd8ffe000104a46494600' + '01'.repeat(60), 'hex'),
      [guid('e3')]: Buffer.from('89504e470d0a1a0a0000000d49484452' + '22'.repeat(40), 'hex'),
    };
    const fake = fakeAlice({ chats: aliceChats(['upload', 'image', 'search']), files });
    const stand = await startStand({ extDir, ...fake });
    try {
      await waitFor(
        () =>
          stand.inExtension(
            `chrome.scripting.getRegisteredContentScripts().then((s) => s.some((c) => c.id === 'alice'))`,
          ),
        10000,
        'the registered content script',
      );
      await stand.settings({ saveThinking: true });
      for (const n of [0xa1, 0xa2, 0xa3]) {
        const result = await stand.exportTab(`https://alice.yandex.ru/chat/${uuid(n)}/`);
        assert.equal(result.ok, true, `chat ${n.toString(16)}`);
        // Alice gives the uploaded document of the last chat to nobody.
        const missing = n === 0xa3 ? 1 : 0;
        assert.equal(result.failedAttachmentCount, missing, `chat ${n.toString(16)} failed files`);
      }
      const all = stand.files();
      const saved = all.filter((f) => f.includes('/files/'));
      for (const [id, bytes] of Object.entries(files)) {
        assert.ok(
          saved.some((f) => stand.read(f).equals(bytes)),
          `${id} saved byte for byte`,
        );
      }
      assert.equal(saved.length, 2, 'the pictures and nothing else');
      assert.deepEqual([...fake.state.fileRequests].sort(), Object.keys(files).sort());
      assert.equal(fake.state.badHeaders, 0, 'every request had its headers');
      assert.equal(fake.state.withoutBlocks, 0, 'every chat was asked for whole');
      assert.equal(fake.state.otherHosts, 0, 'no second host');

      const note = (part) => {
        const path = all.find((f) => f.endsWith('.md') && f.includes(part));
        assert.ok(path, `note for ${part}`);
        return stand.read(path).toString('utf8');
      };
      const search = note('Python');
      assert.match(search, /\(\[Download Python \| Python\.org\]\(https:\/\/www\.python\.org/);
      assert.match(search, /Нужна свежая информация/, 'the reasoning');
      assert.match(search, /\$\$\nS = \\pi r\^2\n\$\$/, 'the formula');
      assert.ok(
        search.indexOf('Какая сейчас') < search.indexOf('Дай формулу'),
        'both pages of messages, in order',
      );
      const cat = note('Рыжий кот');
      assert.match(cat, /рыжий кот:\s+!\[image-1\.jpeg\]\(files\/[^)]+\)\s+Нужен другой/);
      assert.doesNotMatch(cat, /РЕКЛАМА|futuris/);
      assert.match(note('Файл и картинка'), /test-note\.txt/, 'the document is named');

      await stand.settings({ delayBetweenChatsMs: 0 });
      const page = await stand.openTab(
        `chrome-extension://${stand.extensionId}/src/ui/export-page/index.html?platform=alice`,
      );
      await waitFor(
        () => stand.ev(page, `document.querySelectorAll('tbody tr').length === 3`),
        60000,
        'the list',
      );
      await stand.ev(page, `document.querySelector('thead input[type=checkbox]').click()`);
      const job = await runBulkJob(stand, page);
      assert.deepEqual(job.counts, { done: 2, warning: 1 }, 'a warning for the document');
    } finally {
      await stand.close();
    }
  },
};
