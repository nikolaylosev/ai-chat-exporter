import type { Platform } from '../shared/platform';

/**
 * What a platform keeps about the user beyond the chats: its memory and the
 * instructions the user wrote for every chat. Saved as one note per platform.
 */
export interface UserMemory {
  platform: Platform;
  /** What the platform remembers, in its order. */
  memories: MemoryEntry[];
  /**
   * What the platform remembers as one Markdown text it writes itself (Claude,
   * Grok), when it keeps its memory so rather than as separate entries.
   */
  summary?: string;
  /** The user's instructions, field by field; only the filled ones. */
  instructions: Instruction[];
  /** False when the user turned the instructions off; they are kept, unused. */
  instructionsEnabled?: boolean;
  /** False when the user turned the memory off. */
  memoryEnabled?: boolean;
  /** False when the platform keeps a memory but shows no list of it (Perplexity's free plan). */
  memoriesShown?: boolean;
}

export interface MemoryEntry {
  id: string;
  text: string;
  /** ISO 8601 or a date (`YYYY-MM-DD`); null when the platform does not say. */
  updatedAt: string | null;
  /** The chat the memory came from, when the platform says. */
  conversationUrl?: string;
}

/**
 * The fields platforms ask for, under names of the extension's own, so a note
 * reads the same whatever the platform calls them.
 */
export type InstructionField =
  /** What the platform should call the user. */
  | 'name'
  /** The user's work or role. */
  | 'occupation'
  /** Where the user works. */
  | 'company'
  /** Anything else about the user. */
  | 'about'
  /** How the model should answer. */
  | 'style'
  /** A ready-made personality the user chose. */
  | 'personality';

export interface Instruction {
  field: InstructionField;
  text: string;
}
