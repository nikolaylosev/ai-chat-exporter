import { z } from 'zod';

/**
 * Shapes of chat.qwen.ai API responses (docs/platforms-qwen.md). Every answer is
 * `{ success, request_id, data }`; a refused one is HTTP 200 with `success: false`
 * and `data.code`. Only ids are strict; any other field that is missing or of
 * another type falls back to an empty value, so one odd field does not stop the chat.
 */

const text = z.string().catch('');
const optionalText = z.string().nullish().catch(null);
const seconds = z.number().nullish().catch(null);
const list = <T extends z.ZodType>(item: T) => z.array(item).nullish().catch([]);

export const envelopeSchema = z.looseObject({
  success: z.boolean(),
  data: z.unknown(),
});

/** What a refused answer carries in `data`. */
export const refusalSchema = z.looseObject({
  code: optionalText,
  message: optionalText,
  details: optionalText,
});

export const chatItemSchema = z.looseObject({
  id: z.string(),
  title: text,
  created_at: seconds,
  updated_at: seconds,
  chat_type: optionalText,
  project_id: optionalText,
  pinned: z.boolean().catch(false),
});

export const chatPageSchema = z.array(chatItemSchema);

export const projectSchema = z.looseObject({
  id: z.string(),
  name: text,
  custom_instruction: optionalText,
  created_at: seconds,
  updated_at: seconds,
});

export const projectListSchema = z.array(projectSchema);

/** A project's files; none could be added on the test account, so the names are guesses. */
export const projectFileSchema = z.looseObject({
  id: optionalText,
  name: optionalText,
  file_name: optionalText,
  size: z.number().nullish().catch(null),
  url: optionalText,
  file_type: optionalText,
});

export const projectFilesSchema = z.looseObject({
  files: list(projectFileSchema),
});

/** An upload of a user message. Old ones have no id, name or size, only the link. */
export const fileSchema = z.looseObject({
  id: optionalText,
  name: optionalText,
  size: z.number().nullish().catch(null),
  type: optionalText,
  file_type: optionalText,
  file_class: optionalText,
  url: optionalText,
  status: optionalText,
});

const searchDocSchema = z.looseObject({
  url: text,
  title: text,
  hostname: optionalText,
});

const functionCallSchema = z.looseObject({
  name: text,
  arguments: z.unknown().optional(),
});

/**
 * One part of an assistant message, in order. Seen: `thinking_summary`, `answer`,
 * `code_interpreter`, `web_search`, `web_extractor`, `image_gen`; the web app also
 * knows `think` and more tools.
 */
export const partSchema = z.looseObject({
  phase: text,
  content: z.unknown().optional(),
  status: optionalText,
  role: optionalText,
  name: optionalText,
  function_call: functionCallSchema.nullish().catch(null),
  extra: z
    .looseObject({
      summary_title: z
        .looseObject({ content: list(z.string()) })
        .nullish()
        .catch(null),
      summary_thought: z
        .looseObject({ content: list(z.string()) })
        .nullish()
        .catch(null),
      tool_result: z.unknown().optional(),
      web_search_info: list(searchDocSchema),
    })
    .nullish()
    .catch(null),
});

export const messageSchema = z.looseObject({
  id: z.string(),
  role: text,
  parentId: z.string().nullish().catch(null),
  childrenIds: list(z.string()),
  content: z.unknown().optional(),
  content_list: list(partSchema),
  files: list(fileSchema),
  timestamp: seconds,
  model: optionalText,
  modelName: optionalText,
  chat_type: optionalText,
  done: z.boolean().nullish().catch(null),
  is_stop: z.boolean().nullish().catch(null),
  error: z.unknown().optional(),
});

export const paginationSchema = z.looseObject({
  enabled: z.boolean().catch(false),
  oldest_id: optionalText,
  has_more_older: z.boolean().catch(false),
});

export const chatSchema = z.looseObject({
  id: z.string(),
  title: text,
  created_at: seconds,
  updated_at: seconds,
  project_id: optionalText,
  chat_type: optionalText,
  currentId: optionalText,
  chat: z.looseObject({
    history: z.looseObject({
      messages: z.record(z.string(), z.unknown()),
      currentId: optionalText,
      pagination: paginationSchema.nullish().catch(null),
    }),
  }),
});

export type RawChatItem = z.infer<typeof chatItemSchema>;
export type RawProject = z.infer<typeof projectSchema>;
export type RawProjectFile = z.infer<typeof projectFileSchema>;
export type RawFile = z.infer<typeof fileSchema>;
export type RawPart = z.infer<typeof partSchema>;
export type RawMessage = z.infer<typeof messageSchema>;
export type RawChat = z.infer<typeof chatSchema>;
