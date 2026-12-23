export const PERPLEXITY_ORIGIN = 'https://www.perplexity.ai';

/** `/session/<slug>` now, `/search/<slug>` for older threads. */
const CHAT_PATH = /^\/(?:session|search)\/([A-Za-z0-9._-]+)\/?$/;
/** `/projects/<uuid>/…`; older projects were Spaces at `/spaces/<slug>`. */
const PROJECT_PATH = /^\/(?:projects|spaces)\/([A-Za-z0-9._-]+)(?:\/|$)/;
const HOSTS = new Set(['www.perplexity.ai', 'perplexity.ai']);

function path(url: string | undefined, pattern: RegExp): string | null {
  if (!url) return null;
  try {
    const { protocol, hostname, pathname } = new URL(url);
    if (protocol !== 'https:' || !HOSTS.has(hostname)) return null;
    return pattern.exec(pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** The thread's slug from a Perplexity chat URL, or null for any other page. */
export function perplexityConversationId(url: string | undefined): string | null {
  return path(url, CHAT_PATH);
}

/** The project's id from a project page, or null for any other page. */
export function perplexityProjectId(url: string | undefined): string | null {
  return path(url, PROJECT_PATH);
}

export function perplexityChatUrl(slug: string, origin = PERPLEXITY_ORIGIN): string {
  return `${origin}/session/${slug}`;
}

export function perplexityProjectUrl(id: string, origin = PERPLEXITY_ORIGIN): string {
  return `${origin}/projects/${id}`;
}

/** Where Perplexity keeps uploads and generated pictures, by links signed for a while. */
const FILE_HOSTS = new Set([
  'ppl-ai-file-upload.s3.amazonaws.com',
  'user-gen-media-assets.s3.amazonaws.com',
]);

/** A file link that the extension may download: https on one of Perplexity's file hosts. */
export function isPerplexityFileUrl(link: string | null | undefined): link is string {
  if (!link) return false;
  try {
    const url = new URL(link);
    return url.protocol === 'https:' && FILE_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

/**
 * A file's id that stays when its link is signed again: the link without its
 * signature. Null for a link that is not a file of Perplexity's.
 */
export function perplexityFileKey(link: string): string | null {
  if (!isPerplexityFileUrl(link)) return null;
  const url = new URL(link);
  return `${url.hostname}${url.pathname}`;
}
