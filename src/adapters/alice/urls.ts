export const ALICE_ORIGIN = 'https://alice.yandex.ru';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** `/chat/<uuid>/`: an open chat. The "main chat" is at `/` and has no id. */
const CHAT_PATH = new RegExp(`^/chat/(${UUID})(?:/|$)`, 'i');
/** Where Alice gives an uploaded or generated picture, by its `FileGuid`. */
const FILE_PATH = /^(?:\/rpc)?\/gproxy\/get_preview_url$/;
const FILE_HOSTS = new Set(['alice.yandex.ru', 'rpc.alice.yandex.ru']);

/** Conversation id from an Alice chat URL, or null for any other page. */
export function aliceConversationId(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const { origin, pathname } = new URL(url);
    if (origin !== ALICE_ORIGIN) return null;
    return CHAT_PATH.exec(pathname)?.[1]?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

export function aliceChatUrl(id: string, origin = ALICE_ORIGIN): string {
  return `${origin}/chat/${id}/`;
}

/** The id of a file kept by Alice, from a link to it; null for any other link. */
export function aliceFileGuid(link: string): string | null {
  try {
    const url = new URL(link);
    if (url.protocol !== 'https:' || !FILE_HOSTS.has(url.hostname)) return null;
    return FILE_PATH.test(url.pathname) ? url.searchParams.get('FileGuid') || null : null;
  } catch {
    return null;
  }
}

/** The file through the chat site itself, so that no second host is needed. */
export function aliceFileUrl(guid: string, origin = ALICE_ORIGIN): string {
  return `${origin}/rpc/gproxy/get_preview_url?FileGuid=${encodeURIComponent(guid)}`;
}
