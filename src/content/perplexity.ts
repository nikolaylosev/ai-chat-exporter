import { PerplexityAdapter } from '../adapters/perplexity/adapter';
import { CodedError } from '../shared/errors';
import { handle } from '../shared/messages';
import { coded, isAlive, listHandlers } from './common';
import { mountPageButton } from './page-button';
import { showPanel } from './panel';

/**
 * Content script for www.perplexity.ai. Runs the adapter in the page's origin: the API
 * needs the page's cookies and no token. The same guard as on claude.ai keeps a
 * stale copy from answering after the extension was reloaded.
 */
declare global {
  interface Window {
    __aiChatExporterPerplexityAlive?: () => boolean;
  }
}

if (!window.__aiChatExporterPerplexityAlive?.()) {
  window.__aiChatExporterPerplexityAlive = isAlive;
  const adapter = new PerplexityAdapter(
    (input, init) => fetch(input, init),
    () => location.href,
    location.origin,
  );

  handle('content', {
    ping: () => ({ platform: 'perplexity' as const }),
    'conversation:current-id': () => ({ id: adapter.getCurrentConversationId() }),
    'conversation:get': ({ id }) => coded(() => adapter.getConversation(id)),
    ...listHandlers('perplexity', adapter),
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
