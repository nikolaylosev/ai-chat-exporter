export const GIGACHAT_ORIGIN = 'https://giga.chat';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** `/sessions/<uuid>`: an open chat. */
const CHAT_PATH = new RegExp(`^/sessions/(${UUID})(?:/|$)`, 'i');

/** Conversation id from a GigaChat chat URL, or null for any other page. */
export function gigachatConversationId(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const { origin, pathname } = new URL(url);
    if (origin !== GIGACHAT_ORIGIN) return null;
    return CHAT_PATH.exec(pathname)?.[1]?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

export function gigachatChatUrl(id: string, origin = GIGACHAT_ORIGIN): string {
  return `${origin}/sessions/${id}`;
}

/** Where GigaChat keeps uploaded and generated files; each link carries its own key. */
const FILE_HOST = 'gc.cdn.giga.chat';

/** A file link that the extension may download: https on GigaChat's file host. */
export function isGigachatFileUrl(link: string | null | undefined): link is string {
  if (!link) return false;
  try {
    const url = new URL(link);
    return url.protocol === 'https:' && url.hostname === FILE_HOST;
  } catch {
    return false;
  }
}
