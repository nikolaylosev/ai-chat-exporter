// Qwen: its content script registered by the worker once access is given (the
// stand has it given, see buildExtension); chats read through its API with the
// page's token; a generated image and uploads byte for byte from cdn.qwenlm.ai
// by their keyed links, without the token; thinking, code and search with its
// citations as links; a regenerated answer as a branch; a project chat with its
// project; then every chat from the export page in one job.
import assert from 'node:assert/strict';
import { runBulkJob, startStand, waitFor } from '../harness.mjs';
import { fakeQwen, qwenChats, uuid } from '../fakes.mjs';

export default {
  name: 'qwen-current',
  async run(extDir) {
    const files = {
      'tsk_550ad924c96658e40c9e9416bd56507e.png': Buffer.from(
        '89504e470d0a1a0a0000000d49484452' + '00'.repeat(40),
        'hex',
      ),
      '00000000-0000-4000-8000-00000000f001.png': Buffer.from(
        '89504e470d0a1a0a0000000d49484452' + '11'.repeat(40),
        'hex',
      ),
      '00000000-0000-4000-8000-00000000f002.txt': Buffer.from('Test notes \u0000ÿ', 'latin1'),
    };
    const fake = fakeQwen({
      chats: qwenChats(['search-think', 'image', 'project', 'upload']),
      files,
    });
    const stand = await startStand({ extDir, ...fake });
    try {
      const scripts = await waitFor(
        () =>
          stand.inExtension(
            `chrome.scripting.getRegisteredContentScripts().then((s) => s.find((c) => c.id === 'qwen')?.matches)`,
          ),
        10000,
        'the registered content script',
      );
      assert.deepEqual(scripts, ['https://chat.qwen.ai/*']);
      // Thinking is left out by default; Qwen keeps only its summary.
      await stand.settings({ saveThinking: true });
      for (const n of [0xc1, 0xc2, 0xc3, 0xc4]) {
        const result = await stand.exportTab(`https://chat.qwen.ai/c/${uuid(n)}`);
        assert.equal(result.ok, true, `chat ${n.toString(16)}`);
        assert.equal(result.failedAttachmentCount, 0, `chat ${n.toString(16)} failed files`);
      }
      const all = stand.files();
      for (const [name, bytes] of Object.entries(files)) {
        const ext = name.split('.').pop();
        const saved = all.filter((f) => f.includes('/files/') && f.endsWith(`.${ext}`));
        assert.ok(
          saved.some((f) => stand.read(f).equals(bytes)),
          `${name} saved byte for byte`,
        );
      }
      assert.equal(fake.state.noAuth, 0, 'every API request had the token');
      assert.equal(fake.state.tokenOnFiles, 0, 'the token never went to the file host');

      const note = (part) => {
        const path = all.find((f) => f.endsWith('.md') && f.includes(part));
        assert.ok(path, `note for ${part}`);
        return stand.read(path).toString('utf8');
      };
      const search = note('17 Times 23');
      assert.match(search, /\(\[Download Node\.js\]\(https:\/\/nodejs\.org\/en\/download\)\)/);
      assert.doesNotMatch(search, /\[\[\d+\]\]/);
      assert.match(search, /\*\*code_interpreter\*\*/, 'the code it ran');
      assert.match(search, /Calculating the product of two numbers/, 'the thinking');
      const planet = note('Largest Planet');
      assert.match(planet, /project: .*Export test project/, 'the project');

      // The export page: the list and the project's chats, every chat in one job.
      await stand.settings({ delayBetweenChatsMs: 0 });
      const page = await stand.openTab(
        `chrome-extension://${stand.extensionId}/src/ui/export-page/index.html?platform=qwen`,
      );
      await waitFor(
        () => stand.ev(page, `document.querySelectorAll('tbody tr').length === 4`),
        60000,
        'the list',
      );
      await stand.ev(page, `document.querySelector('thead input[type=checkbox]').click()`);
      const job = await runBulkJob(stand, page);
      assert.deepEqual(job.counts, { done: 4 });
    } finally {
      await stand.close();
    }
  },
};
