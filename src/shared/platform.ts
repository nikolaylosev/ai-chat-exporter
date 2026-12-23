export type Platform =
  | 'claude'
  | 'gemini'
  | 'grok'
  | 'chatgpt'
  | 'deepseek'
  | 'qwen'
  | 'alice'
  | 'gigachat'
  | 'perplexity';

export const PLATFORM_LABEL: Record<Platform, string> = {
  claude: 'Claude',
  gemini: 'Gemini',
  grok: 'Grok',
  chatgpt: 'ChatGPT',
  deepseek: 'DeepSeek',
  qwen: 'Qwen',
  alice: 'Alice AI',
  gigachat: 'GigaChat',
  perplexity: 'Perplexity',
};

/** Platforms whose memory and custom instructions the extension reads. */
export const MEMORY_PLATFORMS: readonly Platform[] = [
  'claude',
  'gemini',
  'grok',
  'chatgpt',
  'gigachat',
  'perplexity',
];

const PLATFORM_HOSTS: Record<string, Platform> = {
  'claude.ai': 'claude',
  'gemini.google.com': 'gemini',
  'grok.com': 'grok',
  'chatgpt.com': 'chatgpt',
  'chat.deepseek.com': 'deepseek',
  'chat.qwen.ai': 'qwen',
  'alice.yandex.ru': 'alice',
  'giga.chat': 'gigachat',
  'www.perplexity.ai': 'perplexity',
};

export function detectPlatform(url: string | undefined): Platform | null {
  if (!url) return null;
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:') return null;
    return PLATFORM_HOSTS[hostname] ?? null;
  } catch {
    return null;
  }
}
