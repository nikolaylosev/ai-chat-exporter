// GigaChat: its content script registered by the worker once access is given (the
// stand has it given, see buildExtension); chats read with cookies, a request id
// and the user's id, page by page; a generated picture shown in its place and the
// uploads, byte for byte from gc.cdn.giga.chat; search with citations as links,
// the code the sandbox ran; then every chat from the export page in one job, and the memory note.
import assert from 'node:assert/strict';
import { runBulkJob, startStand, waitFor } from '../harness.mjs';
import { fakeGigachat, gigachatChats, uuid } from '../fakes.mjs';

const USER = uuid(0x900);

export default {
  name: 'gigachat-current',
  async run(extDir) {
    const files = {
      [`/${USER}/${uuid(0xc07)}.jpg`]: Buffer.from(
        'ffd8ffe000104a46494600' + '01'.repeat(60),
        'hex',
      ),
      [`/${USER}/${uuid(0xd02)}.png`]: Buffer.from(
        '89504e470d0a1a0a0000000d49484452' + '22'.repeat(40),
        'hex',
      ),
      [`/${USER}/${uuid(0xd04)}.txt`]: Buffer.from(
        'Test note for the exporter: the answer is 42.\n',
      ),
    };
    const fake = fakeGigachat({
      chats: gigachatChats(['code', 'upload', 'image', 'search']),
      files,
    });
    const stand = await startStand({ extDir, ...fake });
    try {
      await waitFor(
        () =>
          stand.inExtension(
            `chrome.scripting.getRegisteredContentScripts().then((s) => s.some((c) => c.id === 'gigachat'))`,
          ),
        10000,
        'the registered content script',
      );
      for (const n of [0xb1, 0xb2, 0xb3, 0xb4]) {
        const result = await stand.exportTab(`https://giga.chat/sessions/${uuid(n)}`);
        assert.equal(result.ok, true, `chat ${n.toString(16)}`);
        assert.equal(result.failedAttachmentCount, 0, `chat ${n.toString(16)} failed files`);
      }
      const all = stand.files();
      const saved = all.filter((f) => f.includes('/files/'));
      for (const [path, bytes] of Object.entries(files)) {
        assert.ok(
          saved.some((f) => stand.read(f).equals(bytes)),
          `${path} saved byte for byte`,
        );
      }
      assert.equal(saved.length, 3, 'the picture, the uploads and nothing else');
      assert.deepEqual([...fake.state.fileRequests].sort(), Object.keys(files).sort());
      assert.equal(fake.state.badHeaders, 0, 'every request had its headers');

      const note = (part) => {
        const path = all.find((f) => f.endsWith('.md') && f.includes(part));
        assert.ok(path, `note for ${part}`);
        return stand.read(path).toString('utf8');
      };
      const search = note('Latest Python');
      assert.match(
        search,
        /2026\)\. \(\[Python Releases\]\(https:\/\/www\.python\.org\/downloads\/\); \[Status of Python versions\]/,
      );
      assert.match(search, /latest Python version/, 'the search query');
      assert.match(
        note('ginger cat'),
        /Done: a ginger cat at a laptop\.\s+!\[image-1\.jpg\]\(files\/[^)]+\)/,
      );
      assert.match(note('file and a picture'), /\$S = \\pi r\^2\$/, 'the formula');
      const code = note('Python code');
      assert.match(code, /result = 2 \*\* 100/);
      assert.match(code, /1267650600228229401496703205376/);
      assert.ok(
        code.indexOf('Run Python') < code.indexOf('two items in the boat'),
        'pages in order',
      );

      await stand.settings({ delayBetweenChatsMs: 0 });
      const page = await stand.openTab(
        `chrome-extension://${stand.extensionId}/src/ui/export-page/index.html?platform=gigachat`,
      );
      await waitFor(
        () => stand.ev(page, `document.querySelectorAll('tbody tr').length === 4`),
        60000,
        'the list',
      );
      await stand.ev(page, `document.querySelector('thead input[type=checkbox]').click()`);
      const job = await runBulkJob(stand, page);
      assert.deepEqual(job.counts, { done: 4 });

      // Memory: one note from the export page's button.
      await stand.ev(page, `document.querySelector('p.memory button').click()`);
      await waitFor(
        () =>
          stand.ev(
            page,
            `!document.querySelector('p.memory button').disabled && !!document.querySelector('p.memory span')`,
          ),
        30000,
        'the memory result',
      );
      const memoryPath = stand
        .downloaded()
        .find((f) => /Memory and instructions \(GigaChat\)\.md$/.test(f));
      const said = await stand.ev(page, `document.querySelector('p.memory span')?.textContent`);
      assert.ok(memoryPath, `the memory note (the page said: ${said})`);
      const memoryNote = stand.read(memoryPath).toString('utf8');
      assert.match(memoryNote, /- Likes short answers\. \(2026-12-08T09:00:00\.000Z\)/);
      assert.match(memoryNote, /memories: 3/);
      assert.match(memoryNote, /No instructions\./);
    } finally {
      await stand.close();
    }
  },
};
