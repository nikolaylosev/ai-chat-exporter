export const QWEN_ORIGIN = 'https://chat.qwen.ai';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** `/c/<uuid>`: an open chat, in a project or not. */
const CHAT_PATH = new RegExp(`^/c/(${UUID})(?:/|$)`, 'i');
/** `/p/<uuid>`: a project's page. */
const PROJECT_PATH = new RegExp(`^/p/(${UUID})(?:/|$)`, 'i');

function idFrom(url: string | undefined, path: RegExp): string | null {
  if (!url) return null;
  try {
    const { origin, pathname } = new URL(url);
    if (origin !== QWEN_ORIGIN) return null;
    return path.exec(pathname)?.[1]?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

/** Conversation id from a Qwen chat URL, or null for any other page. */
export function qwenConversationId(url: string | undefined): string | null {
  return idFrom(url, CHAT_PATH);
}

/** Project id from a Qwen project page URL, or null for any other page. */
export function qwenProjectId(url: string | undefined): string | null {
  return idFrom(url, PROJECT_PATH);
}

export function qwenChatUrl(id: string, origin = QWEN_ORIGIN): string {
  return `${origin}/c/${id}`;
}

export function qwenProjectUrl(id: string, origin = QWEN_ORIGIN): string {
  return `${origin}/p/${id}`;
}
