// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Popup } from '../../src/ui/popup/popup';
import { stubChrome } from './fake-chrome';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('popup', () => {
  it.each([
    ['https://chatgpt.com/c/00000000-0000-4000-8000-000000000001', 'popupDetected(ChatGPT)', true],
    ['https://gemini.google.com/app/0123456789abcdef', 'popupDetected(Gemini)', true],
    ['https://chatgpt.com/', 'popupNotAChat', false],
    ['https://example.com/', 'popupUnsupported', false],
  ])('on %s says %s', async (url, text, canSave) => {
    stubChrome({ activeTab: { id: 3, url } });
    render(<Popup />);
    await screen.findByText(text);
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'popupSaveChat' });
    // Enabled once the settings are read, for a chat page only.
    await vi.waitFor(() => expect(save.disabled).toBe(!canSave));
  });
});

describe('popup on DeepSeek before access is given', () => {
  const url = 'https://chat.deepseek.com/a/chat/s/00000000-0000-4000-8000-000000000001';

  it('asks for access and keeps Save and Copy off until then', async () => {
    const { requested } = stubChrome({ activeTab: { id: 3, url }, granted: false });
    render(<Popup />);
    await screen.findByText('accessNeeded(DeepSeek)');
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'popupSaveChat' });
    const copy = screen.getByRole<HTMLButtonElement>('button', { name: /popupCopyChat/ });
    expect(save.disabled).toBe(true);
    expect(copy.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'accessAllow' }));
    await vi.waitFor(() => expect(save.disabled).toBe(false));
    expect(copy.disabled).toBe(false);
    expect(requested).toHaveLength(1);
    expect(screen.queryByText('accessNeeded(DeepSeek)')).toBeNull();
  });

  it('says nothing about access once it is given', async () => {
    stubChrome({ activeTab: { id: 3, url } });
    render(<Popup />);
    await screen.findByText('popupDetected(DeepSeek)');
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'popupSaveChat' });
    await vi.waitFor(() => expect(save.disabled).toBe(false));
    expect(screen.queryByText(/accessNeeded/)).toBeNull();
  });
});

describe('popup on Qwen', () => {
  it('asks for access to Qwen on a chat page', async () => {
    const url = 'https://chat.qwen.ai/c/00000000-0000-4000-8000-000000000001';
    const { requested } = stubChrome({ activeTab: { id: 3, url }, granted: false });
    render(<Popup />);
    await screen.findByText('accessNeeded(Qwen)');
    fireEvent.click(screen.getByRole('button', { name: 'accessAllow' }));
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'popupSaveChat' });
    await vi.waitFor(() => expect(save.disabled).toBe(false));
    expect(requested).toEqual([['https://chat.qwen.ai/*', 'https://cdn.qwenlm.ai/*']]);
  });

  it('offers to save a project from its page', async () => {
    stubChrome({
      activeTab: { id: 4, url: 'https://chat.qwen.ai/p/00000000-0000-4000-8000-0000000000f1' },
      background: (type) =>
        type === 'project:of-tab'
          ? { id: '00000000-0000-4000-8000-0000000000f1', name: 'Trips' }
          : null,
    });
    render(<Popup />);
    await screen.findByText('popupProjectPage');
    await screen.findByText('popupProject(Trips)');
    expect(screen.getByRole('button', { name: 'popupSaveProject' })).toBeTruthy();
  });
});

describe('popup on Alice AI', () => {
  it('asks for access to one site, then saves the chat', async () => {
    const url = 'https://alice.yandex.ru/chat/00000000-0000-4000-8000-0000000000a1/';
    const { requested } = stubChrome({ activeTab: { id: 3, url }, granted: false });
    render(<Popup />);
    await screen.findByText('accessNeeded(Alice AI)');
    fireEvent.click(screen.getByRole('button', { name: 'accessAllow' }));
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'popupSaveChat' });
    await vi.waitFor(() => expect(save.disabled).toBe(false));
    expect(requested).toEqual([['https://alice.yandex.ru/*']]);
  });
});

describe('popup on GigaChat', () => {
  it('asks for access to the site and its files, then saves the chat', async () => {
    const url = 'https://giga.chat/sessions/00000000-0000-4000-8000-0000000000b1';
    const { requested } = stubChrome({ activeTab: { id: 3, url }, granted: false });
    render(<Popup />);
    await screen.findByText('accessNeeded(GigaChat)');
    fireEvent.click(screen.getByRole('button', { name: 'accessAllow' }));
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'popupSaveChat' });
    await vi.waitFor(() => expect(save.disabled).toBe(false));
    expect(requested).toEqual([['https://giga.chat/*', 'https://gc.cdn.giga.chat/*']]);
  });
});

describe('popup on Perplexity', () => {
  it('asks for access to the site and its file hosts, then saves the chat', async () => {
    const url = 'https://www.perplexity.ai/session/00000000-0000-4000-8000-0000000000a1';
    const { requested } = stubChrome({ activeTab: { id: 3, url }, granted: false });
    render(<Popup />);
    await screen.findByText('accessNeeded(Perplexity)');
    fireEvent.click(screen.getByRole('button', { name: 'accessAllow' }));
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'popupSaveChat' });
    await vi.waitFor(() => expect(save.disabled).toBe(false));
    expect(requested).toEqual([
      [
        'https://www.perplexity.ai/*',
        'https://ppl-ai-file-upload.s3.amazonaws.com/*',
        'https://user-gen-media-assets.s3.amazonaws.com/*',
      ],
    ]);
  });
});

describe('popup on a Gemini notebook', () => {
  it('offers to save the notebook with its chats', async () => {
    stubChrome({
      activeTab: {
        id: 4,
        url: 'https://gemini.google.com/notebook/00000000-0000-4000-8000-0000000000b0',
      },
      background: (type) =>
        type === 'project:of-tab'
          ? { id: '00000000-0000-4000-8000-0000000000b0', name: 'Fruit' }
          : null,
    });
    render(<Popup />);
    await screen.findByText('popupNotebookPage');
    await screen.findByText('popupNotebook(Fruit)');
    expect(screen.getByRole('button', { name: 'popupSaveNotebook' })).toBeTruthy();
    expect(screen.queryByText('withChats')).toBeNull();
    expect(screen.getByRole('button', { name: 'popupChooseNotebooks' })).toBeTruthy();
  });
});

describe('popup on a Grok project', () => {
  it('offers to save the project with its chats', async () => {
    const project = '00000000-0000-4000-8000-0000000000c0';
    stubChrome({
      activeTab: { id: 5, url: `https://grok.com/project/${project}` },
      background: (type) =>
        type === 'project:of-tab' ? { id: project, name: 'Photo book' } : null,
    });
    render(<Popup />);
    await screen.findByText('popupProjectPage');
    await screen.findByText('popupProject(Photo book)');
    expect(screen.getByRole('button', { name: 'popupSaveProject' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'popupChooseProjects' })).toBeTruthy();
  });

  it('treats a chat open in the project as a chat', async () => {
    const project = '00000000-0000-4000-8000-0000000000c0';
    const chat = '00000000-0000-4000-8000-000000000006';
    stubChrome({
      activeTab: { id: 5, url: `https://grok.com/project/${project}?chat=${chat}` },
      background: (type) =>
        type === 'project:of-tab' ? { id: project, name: 'Photo book' } : null,
    });
    render(<Popup />);
    await screen.findByText('popupDetected(Grok)');
    await screen.findByText('popupProject(Photo book)');
  });
});

describe('popup: files and the clipboard', () => {
  const chat = 'https://claude.ai/chat/00000000-0000-4000-8000-000000000001';

  it('has "Save with files", no .zip choice, and a Copy button next to Save', async () => {
    stubChrome({ activeTab: { id: 3, url: chat } });
    render(<Popup />);
    const files = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'saveWithFiles' });
    expect(files.checked).toBe(true);
    fireEvent.click(files);
    // With files into Downloads a chat is always one .zip: nothing to choose.
    expect(screen.queryByText('saveAsZip')).toBeNull();
    const copy = screen.getByRole<HTMLButtonElement>('button', { name: 'popupCopyChat' });
    expect(copy.title).toBe('popupCopyHint');
    expect(screen.getByRole('button', { name: 'popupSaveChat' })).toBeTruthy();
  });

  it('copies the chat as Markdown, saving nothing', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const asked: string[] = [];
    stubChrome({
      activeTab: { id: 3, url: chat },
      background: (type) => {
        asked.push(type);
        return type === 'export:copy'
          ? { ok: true, title: 'Chat', messageCount: 4, markdown: '# Chat\n' }
          : null;
      },
    });
    render(<Popup />);
    const copy = await screen.findByRole<HTMLButtonElement>('button', { name: 'popupCopyChat' });
    await vi.waitFor(() => expect(copy.disabled).toBe(false));
    fireEvent.click(copy);
    await screen.findByText('popupCopied(4)');
    expect(writeText).toHaveBeenCalledWith('# Chat\n');
    expect(asked).not.toContain('export:current');
  });
});

describe('popup: a cancelled save', () => {
  it('says so quietly, not as an error', async () => {
    stubChrome({
      activeTab: { id: 3, url: 'https://claude.ai/chat/00000000-0000-4000-8000-000000000001' },
      background: (type) =>
        type === 'export:current'
          ? { ok: false, code: 'save-cancelled', message: 'error_save_cancelled' }
          : null,
    });
    render(<Popup />);
    const save = await screen.findByRole<HTMLButtonElement>('button', { name: 'popupSaveChat' });
    await vi.waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    const message = await screen.findByText('error_save_cancelled');
    expect(message.className).toContain('muted');
    expect(message.className).not.toContain('error');
  });
});

describe('popup: note format', () => {
  it('chooses the note format above the settings link', async () => {
    const { local } = stubChrome({
      activeTab: { id: 3, url: 'https://claude.ai/chat/00000000-0000-4000-8000-000000000001' },
    });
    render(<Popup />);
    const select = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'noteFormat' });
    expect(select.value).toBe('markdown');
    fireEvent.change(select, { target: { value: 'html' } });
    await vi.waitFor(() =>
      expect((local.settings as { noteFormat?: string } | undefined)?.noteFormat).toBe('html'),
    );
  });
});

describe('popup: a browser that cannot write into a folder', () => {
  it('says why instead of asking for access (Brave without its flag)', async () => {
    const asked: string[] = [];
    const { local } = stubChrome({
      activeTab: { id: 3, url: 'https://claude.ai/chat/00000000-0000-4000-8000-000000000001' },
      background: (type) => {
        asked.push(type);
        return null;
      },
    });
    local.settings = { destination: 'folder' };
    expect('showDirectoryPicker' in globalThis).toBe(false);
    render(<Popup />);
    const save = await screen.findByRole<HTMLButtonElement>('button', { name: 'popupSaveChat' });
    await vi.waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await screen.findByText('error_folder_unsupported');
    expect(asked).not.toContain('export:current');
  });
});

describe('popup shortcut line', () => {
  it('names the shortcut when one is set, and says nothing when none is', async () => {
    stubChrome({ activeTab: { id: 3, url: 'https://gemini.google.com/app/0123456789abcdef' } });
    render(<Popup />);
    await screen.findByText('popupDetected(Gemini)');
    await vi.waitFor(() => expect(screen.queryByText(/popupShortcut/)).toBeNull());
    cleanup();

    stubChrome({ activeTab: { id: 3, url: 'https://gemini.google.com/app/0123456789abcdef' } });
    vi.stubGlobal('chrome', {
      ...chrome,
      commands: {
        getAll: () => Promise.resolve([{ name: 'export-current-chat', shortcut: '⌥⇧S' }]),
      },
    });
    render(<Popup />);
    await screen.findByText('popupShortcut(⌥⇧S)');
  });
});
