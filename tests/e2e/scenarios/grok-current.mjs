// Grok: chats saved through its REST API; uploads and a generated image from
// assets.grok.com byte for byte. Then the memory note from the export page.
import assert from 'node:assert/strict';
import { startStand, waitFor } from '../harness.mjs';
import { fakeGrok, grokChats, uuid } from '../fakes.mjs';

export default {
  name: 'grok-current',
  async run(extDir) {
    const assets = {
      [`${uuid(0x10)}/content`]: Buffer.from('%PDF-1.4 grok pdf \u0000ÿ', 'latin1'),
      [`${uuid(0x11)}/content`]: Buffer.from('PK grok docx \u0001\u0002', 'latin1'),
      [`${uuid(0x12)}/content`]: Buffer.from('89504e470d0a1a0a' + 'ab'.repeat(30), 'hex'),
      'image.jpg': Buffer.from('ffd8ffe000104a4649460001' + '11'.repeat(50) + 'ffd9', 'hex'),
    };
    const fake = fakeGrok({ chats: grokChats(['basic', 'uploads', 'image']), assets });
    const stand = await startStand({ extDir, ...fake });
    try {
      for (const path of [
        `/c/${uuid(1)}`,
        `/c/${uuid(1)}?rid=${uuid(4)}`,
        `/c/${uuid(6)}`,
        `/c/${uuid(0x14)}`,
      ]) {
        const result = await stand.exportTab(`https://grok.com${path}`);
        assert.equal(result.ok, true, path);
        assert.equal(result.failedAttachmentCount, 0, `${path} failed files`);
      }
      const all = stand.files();
      const expect = {
        'fruit-prices.pdf': assets[`${uuid(0x10)}/content`],
        'meeting-notes.docx': assets[`${uuid(0x11)}/content`],
        'stripes.png': assets[`${uuid(0x12)}/content`],
        'image.jpg': assets['image.jpg'],
      };
      for (const [name, bytes] of Object.entries(expect)) {
        const path = all.find((f) => f.endsWith(`/files/${name}`));
        assert.ok(path && stand.read(path).equals(bytes), `${name} byte-identical`);
      }
      const memoryPage = await stand.openTab(
        `chrome-extension://${stand.extensionId}/src/ui/export-page/index.html?platform=grok`,
      );
      await waitFor(
        () => stand.ev(memoryPage, `!!document.querySelector('p.memory button')`),
        60000,
        'the memory button',
      );

      // Memory: one note from the export page's button.
      await stand.ev(memoryPage, `document.querySelector('p.memory button').click()`);
      await waitFor(
        () =>
          stand.ev(
            memoryPage,
            `!document.querySelector('p.memory button').disabled && !!document.querySelector('p.memory span')`,
          ),
        30000,
        'the memory result',
      );
      const memoryPath = stand
        .downloaded()
        .find((f) => /Memory and instructions \(Grok\)\.md$/.test(f));
      const said = await stand.ev(
        memoryPage,
        `document.querySelector('p.memory span')?.textContent`,
      );
      assert.ok(memoryPath, `the memory note (the page said: ${said})`);
      const memoryNote = stand.read(memoryPath).toString('utf8');
      assert.match(memoryNote, /### About the user\n\n#### Work\n- Builds a test extension/);
    } finally {
      await stand.close();
    }
  },
};
