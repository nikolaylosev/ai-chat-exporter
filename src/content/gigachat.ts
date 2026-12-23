import { GigachatAdapter } from '../adapters/gigachat/adapter';
import { CodedError } from '../shared/errors';
import { handle } from '../shared/messages';
import { coded, isAlive, listHandlers } from './common';
import { mountPageButton } from './page-button';
import { showPanel } from './panel';

/**
 * Content script for giga.chat. Runs the adapter in the page's origin: the API
 * needs the page's cookies and no token. The same guard as on claude.ai keeps a
 * stale copy from answering after the extension was reloaded.
 */
declare global {
  interface Window {
    __aiChatExporterGigachatAlive?: () => boolean;
  }
}

if (!window.__aiChatExporterGigachatAlive?.()) {
  window.__aiChatExporterGigachatAlive = isAlive;
  const adapter = new GigachatAdapter(
    (input, init) => fetch(input, init),
    () => location.href,
    location.origin,
  );

  handle('content', {
    ping: () => ({ platform: 'gigachat' as const }),
    'conversation:current-id': () => ({ id: adapter.getCurrentConversationId() }),
    'conversation:get': ({ id }) => coded(() => adapter.getConversation(id)),
    ...listHandlers('gigachat', adapter),
    // Only Gemini needs search to reach chats its list does not return.
    'conversations:search': () => {
      throw new CodedError('platform-not-ready', 'No chat search on this platform');
    },
    'conversations:search-stop': () => null,
    'conversations:lookup': () => {
      throw new CodedError('platform-not-ready', 'No chat lookup on this platform');
    },
    // GigaChat's "projects" are documents and presentations, not folders of chats.
    'projects:list': () => {
      throw new CodedError('platform-not-ready', 'No projects on this platform');
    },
    'project:get': () => {
      throw new CodedError('platform-not-ready', 'No projects on this platform');
    },
    'project:current': () => null,
    'panel:show': (view) => {
      showPanel(view);
      return null;
    },
  });
  mountPageButton(() => adapter.getCurrentConversationId() !== null);
}
