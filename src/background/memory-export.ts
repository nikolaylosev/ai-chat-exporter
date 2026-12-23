import type { InstructionField, UserMemory } from '../model/memory';
import { keepLine, mergeNote, type VaultRules } from '../obsidian/vault';
import { escapeLinkText, yaml } from '../render/markdown';
import { errorText } from '../shared/error-text';
import { errorCode } from '../shared/errors';
import { t } from '../shared/i18n';
import { log } from '../shared/logger';
import { sendToTab, type MemoryExportResult } from '../shared/messages';
import { PLATFORM_LABEL, type Platform } from '../shared/platform';
import {
  exportRootFolder,
  loadSettings,
  obsidianMode,
  effectiveSettings,
  type Settings,
} from '../shared/settings';
import { isoWithOffset } from '../util/dates';
import { sanitizeRelativeDir, sanitizeSegment } from '../util/filename';
import { vaultBase } from './conversation-export';
import { sinkFactory } from './export-conversation';
import { registry } from './registry';
import { WorkerTab } from './tabs';
import { vaultRules } from './vault';

export interface MemoryLabels {
  title: string;
  memory: string;
  instructions: string;
  noMemory: string;
  noInstructions: string;
  instructionsOff: string;
  memoryOff: string;
  memoryNotShown: string;
  fromChat: string;
  fields: Record<InstructionField, string>;
}

export function memoryLabels(platform: Platform): MemoryLabels {
  return {
    title: t('mdMemoryTitle', PLATFORM_LABEL[platform]),
    memory: t('mdMemory'),
    instructions: t('mdInstructions'),
    noMemory: t('mdNoMemory'),
    noInstructions: t('mdNoInstructions'),
    instructionsOff: t('mdInstructionsOff'),
    memoryOff: t('mdMemoryOff'),
    memoryNotShown: t('mdMemoryNotShown'),
    fromChat: t('mdMemoryFromChat'),
    fields: {
      name: t('mdFieldName'),
      occupation: t('mdFieldOccupation'),
      company: t('mdFieldCompany'),
      about: t('mdFieldAbout'),
      style: t('mdFieldStyle'),
      personality: t('mdFieldPersonality'),
    },
  };
}

/**
 * A platform's own Markdown under the note's `## Memory`: its headings two
 * levels down, so its `#` becomes `###`. Code is left as it is.
 */
export function demote(markdown: string): string {
  let fence: string | null = null;
  return markdown
    .split('\n')
    .map((line) => {
      const open = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (open && (!fence || open.startsWith(fence))) {
        fence = fence ? null : open;
        return line;
      }
      if (fence) return line;
      const heading = /^(#{1,4})(\s)/.exec(line);
      return heading ? `##${line}` : line;
    })
    .join('\n');
}

/** A memory as one list item; its later lines are indented under it. */
function item(text: string, suffix: string): string {
  const [first, ...rest] = text.split('\n');
  return [`- ${first}${suffix}`, ...rest.map((line) => (line.trim() ? `  ${line}` : ''))].join(
    '\n',
  );
}

/**
 * The memory note: the user's instructions field by field, then what the
 * platform remembers, each with its date and the chat it came from.
 */
export function renderMemoryMarkdown(
  memory: UserMemory,
  labels: MemoryLabels,
  exportedAt: Date,
  timeZone?: string,
  vault?: { keepLine: string; myNotes: string },
): string {
  const fields: [string, string][] = [
    ['title', yaml(labels.title)],
    ['platform', memory.platform],
    ['type', 'memory'],
    ['exported', isoWithOffset(exportedAt, timeZone)],
    ['memories', String(memory.memories.length)],
    ['instructions', String(memory.instructions.length)],
    ['tags', `[ai-memory, ${memory.platform}]`],
  ];
  const instructions = memory.instructions.length
    ? memory.instructions.map((i) => `### ${labels.fields[i.field]}\n\n${i.text}`)
    : [labels.noInstructions];
  if (memory.instructionsEnabled === false && memory.instructions.length) {
    instructions.unshift(`> ${labels.instructionsOff}`);
  }
  const summary = memory.summary?.trim() ? demote(memory.summary.trim()) : '';
  const list = memory.memories.map((m) => {
    const notes = [
      m.updatedAt ?? '',
      m.conversationUrl ? `[${escapeLinkText(labels.fromChat)}](${m.conversationUrl})` : '',
    ].filter(Boolean);
    return item(m.text, notes.length ? ` (${notes.join(', ')})` : '');
  });
  const lead = [
    ...(memory.memoryEnabled === false ? [`> ${labels.memoryOff}`] : []),
    ...(!list.length && !summary
      ? [memory.memoriesShown === false ? labels.memoryNotShown : labels.noMemory]
      : []),
  ];
  const memories = [lead.join('\n'), summary, list.join('\n')].filter(Boolean).join('\n\n');
  const sections = [
    ['---', ...fields.map(([k, v]) => `${k}: ${v}`), '---'].join('\n'),
    `# ${labels.title}`,
    `## ${labels.instructions}\n\n${instructions.join('\n\n')}`,
    `## ${labels.memory}\n\n${memories}`,
    ...(vault ? [`## ${vault.myNotes}`, vault.keepLine] : []),
  ];
  return `${sections.join('\n\n')}\n`;
}

/**
 * Where the note goes, from the export root: beside the platform's chats in a
 * vault (`AI Chats/ChatGPT/`), at the root elsewhere.
 */
export function memoryNotePath(
  settings: Settings,
  platform: Platform,
  title: string,
  vault?: VaultRules,
): string {
  return [
    ...vaultBase(settings, platform, vault),
    `${sanitizeSegment(title, PLATFORM_LABEL[platform])}.md`,
  ].join('/');
}

/**
 * Reads the platform's memory in one of its tabs and writes the note where the
 * chats go. The note is a snapshot: a later one replaces it; in a vault the
 * user's own properties and notes in it are kept.
 */
export async function exportMemory(platform: Platform): Promise<MemoryExportResult> {
  try {
    const memory = await readMemory(platform);
    const settings: Settings = {
      ...effectiveSettings(await loadSettings()),
      onFolderExists: 'overwrite',
    };
    const vault = obsidianMode(settings) ? await vaultRules(settings) : undefined;
    const labels = memoryLabels(platform);
    const fresh = renderMemoryMarkdown(
      memory,
      labels,
      new Date(),
      undefined,
      vault ? { keepLine: keepLine(t('mdKeepNotes')), myNotes: t('mdMyNotes') } : undefined,
    );
    const root = sanitizeRelativeDir(exportRootFolder(settings));
    const path = memoryNotePath(settings, platform, labels.title, vault);
    const sink = sinkFactory(settings, registry)(root);
    const text =
      vault && sink.readText
        ? mergeNote(fresh, await sink.readText(path).catch(() => null))
        : fresh;
    await sink.writeText(path, text);
    const result: MemoryExportResult = {
      ok: true,
      memoryCount: memory.memories.length,
      instructionCount: memory.instructions.length,
      location: await sink.finish(path),
    };
    log.info('Memory exported', platform, result);
    return result;
  } catch (error) {
    log.warn('Memory not exported', platform, error);
    return { ok: false, code: errorCode(error), message: errorText(error) };
  }
}

/** Chrome's words for a tab that closed or reloaded while it was asked. */
const TAB_GONE = /message channel closed|Receiving end does not exist|No tab with id/i;

/**
 * The memory, read in a platform tab. The export page may close the tab it
 * opened for its list while the memory is read there; then another is used.
 */
async function readMemory(platform: Platform): Promise<UserMemory> {
  for (let attempt = 0; ; attempt++) {
    const tab = new WorkerTab(platform);
    try {
      return await sendToTab(await tab.get(), 'memory:get', {});
    } catch (error) {
      if (attempt > 0 || !TAB_GONE.test(error instanceof Error ? error.message : String(error))) {
        throw error;
      }
      log.info('Memory tab went away, trying another', error);
    } finally {
      await tab.release();
    }
  }
}
