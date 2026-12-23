// Perplexity: its content script registered by the worker once access is given (the
// stand has it given, see buildExtension); threads read with cookies, an entry a
// page; a generated picture in its place and an upload byte for byte from Amazon
// S3, the upload's link refused once as expired and signed again; citations as
// links and formulas with dollar signs; then every chat from the export page, the memory note, and
// the project with its instructions and chat from the Projects tab.
import assert from 'node:assert/strict';
import { runBulkJob, startStand, waitFor } from '../harness.mjs';
import { fakePerplexity, perplexityCollections, perplexityThreads, uuid } from '../fakes.mjs';

const UPLOAD = `ppl-ai-file-upload.s3.amazonaws.com/web/direct-files/attachments/images/1000000000/${uuid(0xe1)}.jpg`;
const PICTURE = `user-gen-media-assets.s3.amazonaws.com/seedream_images/${uuid(0xd1)}.jpg`;

export default {
  name: 'perplexity-current',
  async run(extDir) {
    const files = {
      [UPLOAD]: Buffer.from('ffd8ffe000104a46494600' + '02'.repeat(60), 'hex'),
      [PICTURE]: Buffer.from('ffd8ffe000104a46494600' + '03'.repeat(60), 'hex'),
    };
    const fake = fakePerplexity({
      threads: perplexityThreads(['upload', 'project', 'image', 'search']),
      collections: perplexityCollections(),
      files,
      stale: [UPLOAD],
    });
    const stand = await startStand({ extDir, ...fake });
    try {
      await waitFor(
        () =>
          stand.inExtension(
            `chrome.scripting.getRegisteredContentScripts().then((s) => s.some((c) => c.id === 'perplexity'))`,
          ),
        10000,
        'the registered content script',
      );
      for (const n of [0xa1, 0xa2, 0xa3, 0xa4]) {
        const result = await stand.exportTab(`https://www.perplexity.ai/session/${uuid(n)}`);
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
      assert.equal(saved.length, 2, 'the picture, the upload and nothing else');
      assert.ok(fake.state.refused > 0, 'the expired link was refused');
      assert.deepEqual(
        fake.state.fileRequests.filter((r) => r.startsWith(UPLOAD)).at(-1),
        `${UPLOAD} s2`,
        'then signed again and read',
      );
      assert.equal(fake.state.noVersion, 0, 'every request said its version');

      const note = (part) => {
        const path = all.find((f) => f.endsWith('.md') && f.includes(part));
        assert.ok(path, `note for ${part}`);
        return stand.read(path).toString('utf8');
      };
      const search = note('latest stable version');
      assert.match(
        search,
        /2026\. \(\[Download Python \| Python\.org\]\(https:\/\/www\.python\.org\/downloads\/\); \[Status of Python versions\]/,
      );
      assert.match(search, /\$\$ A = \\pi r\^2 \$\$/, 'the formula');
      assert.match(search, /latest Python version; Python release schedule/, 'the queries');
      assert.ok(
        search.indexOf('latest stable version of Python?') < search.indexOf('no longer supported'),
        'pages in order',
      );
      assert.match(note('ginger cat'), /!\[image-1\.jpg\]\(files\/[^)]+\)/);
      assert.doesNotMatch(note('ginger cat'), /example\.com\/found/, 'no picture found on the web');
      assert.match(note('largest in the Solar'), /project: "?Test project/);
      assert.doesNotMatch(note('in this picture'), /X-Amz-Signature/, 'no signed link in the note');

      await stand.settings({ delayBetweenChatsMs: 0 });
      const page = await stand.openTab(
        `chrome-extension://${stand.extensionId}/src/ui/export-page/index.html?platform=perplexity`,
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
        .find((f) => /Memory and instructions \(Perplexity\)\.md$/.test(f));
      const said = await stand.ev(page, `document.querySelector('p.memory span')?.textContent`);
      assert.ok(memoryPath, `the memory note (the page said: ${said})`);
      const memoryNote = stand.read(memoryPath).toString('utf8');
      assert.match(memoryNote, /### Company\n\nExample Inc\./);
      assert.match(memoryNote, /Response Length: Short/);
      assert.match(memoryNote, /does not show what it remembers/);
      assert.doesNotMatch(memoryNote, /Test City|2000-01-01/, 'no location or birth date');

      const projects = await stand.openTab(
        `chrome-extension://${stand.extensionId}/src/ui/export-page/index.html?platform=perplexity&tab=projects`,
      );
      await waitFor(
        () => stand.ev(projects, `document.querySelectorAll('tbody tr').length === 1`),
        60000,
        'the project list',
      );
      await stand.ev(projects, `document.querySelector('tbody input[type=checkbox]').click()`);
      const second = await runBulkJob(stand, projects);
      assert.deepEqual(second.counts, { done: 2 }, 'the project and its chat');
      const folder = 'AI Chats/Projects/Test project (Perplexity)';
      const project = stand.read(`${folder}/Test project (Perplexity).md`).toString();
      assert.match(project, /Always answer in one short paragraph/);
      assert.match(project, /\]\(chats\//);
      assert.equal(
        stand.files().filter((f) => f.startsWith(`${folder}/chats/`) && f.endsWith('.md')).length,
        1,
        'the project chat in chats/',
      );
    } finally {
      await stand.close();
    }
  },
};
