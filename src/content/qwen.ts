import { QwenAdapter } from '../adapters/qwen/adapter';
import { CodedError } from '../shared/errors';
import { handle } from '../shared/messages';
import { coded, isAlive, listHandlers } from './common';
import { mountPageButton } from './page-button';
import { showPanel } from './panel';

/**
 * Content script for chat.qwen.ai. Runs the adapter in the page's origin: the API
 * wants the token the web app keeps in localStorage, which a content script can
 * read. It is read for each request and never stored or sent anywhere else. The
 * same guard as on claude.ai keeps a stale copy from answering after the
 * extension was reloaded.
 */
declare global {
  interface Window {
    __aiChatExporterQwenAlive?: () => boolean;
  }
}

/**
 * The web app's token: `qwen_access_token_state` (`{"version":1,"token":"…",…}`),
 * or the older `token` key of the same storage.
 */
function pageToken(): string | null {
  try {
    const state = localStorage.getItem('qwen_access_token_state');
    if (state) {
      const value: unknown = (JSON.parse(state) as { token?: unknown }).token;
      if (typeof value === 'string' && value) return value;
    }
    const old = localStorage.getItem('token');
    if (!old) return null;
    // Kept as a plain string or as JSON text of one.
    const value: unknown = old.startsWith('"') ? JSON.parse(old) : old;
    return typeof value === 'string' && value ? value : null;
  } catch {
    return null;
  }
}

if (!window.__aiChatExporterQwenAlive?.()) {
  window.__aiChatExporterQwenAlive = isAlive;
  const adapter = new QwenAdapter(
    (input, init) => fetch(input, init),
    () => location.href,
    pageToken,
    location.origin,
  );

  handle('content', {
    ping: () => ({ platform: 'qwen' as const }),
    'conversation:current-id': () => ({ id: adapter.getCurrentConversationId() }),
    'conversation:get': ({ id }) => coded(() => adapter.getConversation(id)),
    ...listHandlers('qwen', adapter),
    // Only Gemini needs search to reach chats its list does not return.
    'conversations:search': () => {
      throw new CodedError('platform-not-ready', 'No chat search on this platform');
    },
    'conversations:search-stop': () => null,
    'conversations:lookup': () => {
      throw new CodedError('platform-not-ready', 'No chat lookup on this platform');
    },
    'projects:list': () => coded(() => adapter.listProjects()),
    'project:get': ({ id }) => coded(() => adapter.getProject(id)),
    'project:current': () => coded(() => adapter.getCurrentProject()),
    'panel:show': (view) => {
      showPanel(view);
      return null;
    },
  });
  mountPageButton(() => adapter.getCurrentConversationId() !== null);
}
