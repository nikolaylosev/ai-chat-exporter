import { z } from 'zod';

/**
 * Shapes of www.perplexity.ai API responses (docs/platforms-perplexity.md). Only
 * ids are strict; any other field that is missing or of another type falls back
 * to an empty value, so one odd field does not stop the chat.
 */

const text = z.string().catch('');
const optionalText = z.string().nullish().catch(null);
const optionalNumber = z.number().nullish().catch(null);
const list = <T extends z.ZodType>(item: T) => z.array(item).nullish().catch([]);

/** `/api/auth/session`: `{}` for a visitor who is not signed in. */
export const authSchema = z.looseObject({
  user: z.looseObject({ id: optionalText }).nullish().catch(null),
});

const collectionRefSchema = z
  .looseObject({ uuid: optionalText, title: optionalText, slug: optionalText })
  .nullish()
  .catch(null);

/** One item of `list_ask_threads` and of `list_collection_threads`. */
export const threadItemSchema = z.looseObject({
  slug: z.string(),
  uuid: optionalText,
  title: text,
  query_str: optionalText,
  last_query_datetime: optionalText,
  has_next_page: z.boolean().nullish().catch(null),
  collection: collectionRefSchema,
});

export const threadListSchema = z.array(threadItemSchema);

export const webResultSchema = z.looseObject({
  name: optionalText,
  url: optionalText,
  is_attachment: z.boolean().nullish().catch(null),
});

const stepSchema = z.looseObject({
  step_type: optionalText,
  search_web_content: z
    .looseObject({ queries: list(z.looseObject({ query: optionalText })) })
    .nullish()
    .catch(null),
});

/** A block of an answer; its content is under a key named after its kind. */
export const blockSchema = z.looseObject({
  intended_usage: text,
  markdown_block: z
    .looseObject({ answer: optionalText, chunks: list(z.string()) })
    .nullish()
    .catch(null),
  web_result_block: z
    .looseObject({ web_results: list(webResultSchema) })
    .nullish()
    .catch(null),
  plan_block: z
    .looseObject({ steps: list(stepSchema) })
    .nullish()
    .catch(null),
  reasoning_plan_block: z
    .looseObject({ goals: list(z.looseObject({ description: optionalText })) })
    .nullish()
    .catch(null),
});

export const mediaItemSchema = z.looseObject({
  medium: optionalText,
  image: optionalText,
  url: optionalText,
  name: optionalText,
  generated_media_metadata: z
    .looseObject({ prompt: optionalText, model_str: optionalText })
    .nullish()
    .catch(null),
});

export const entrySchema = z.looseObject({
  uuid: z.string(),
  query_str: optionalText,
  status: optionalText,
  display_model: optionalText,
  thread_title: optionalText,
  entry_created_datetime: optionalText,
  updated_datetime: optionalText,
  attachments: list(z.string()),
  media_items: list(mediaItemSchema),
  blocks: list(blockSchema),
});

export const threadSchema = z.looseObject({
  entries: z.array(entrySchema),
  has_next_page: z.boolean().nullish().catch(null),
  next_cursor: optionalText,
  thread_metadata: z
    .looseObject({
      title: optionalText,
      created_at: optionalText,
      updated_at: optionalText,
      collection_info: collectionRefSchema,
    })
    .nullish()
    .catch(null),
});

/** A project (Space): `list_user_collections` items and `get_collection`. */
export const collectionSchema = z.looseObject({
  uuid: z.string(),
  slug: optionalText,
  title: text,
  description: optionalText,
  instructions: optionalText,
  updated_datetime: optionalText,
  thread_count: optionalNumber,
});

export const collectionListSchema = z.array(collectionSchema);

/** `get_collection` answers 200 with `status: "failed"` for a project it does not show. */
export const collectionAnswerSchema = z.looseObject({
  status: optionalText,
  error_code: optionalText,
});

const stylePreference = z
  .looseObject({
    selected_option: optionalText,
    default_option: optionalText,
    label: optionalText,
    options: list(z.looseObject({ id: optionalText, value: optionalText })),
  })
  .nullish()
  .catch(null);

/** `GET /rest/user/get_user_ai_profile`: the personalization settings. */
export const aiProfileSchema = z.looseObject({
  disabled: z.boolean().nullish().catch(null),
  bio: optionalText,
  occupation: optionalText,
  company_name: optionalText,
  use_memory: z.boolean().nullish().catch(null),
  answer_styling_preferences: z
    .looseObject({
      preference_metadata: z.record(z.string(), stylePreference).nullish().catch(null),
    })
    .nullish()
    .catch(null),
});

export type RawThreadItem = z.infer<typeof threadItemSchema>;
export type RawWebResult = z.infer<typeof webResultSchema>;
export type RawBlock = z.infer<typeof blockSchema>;
export type RawEntry = z.infer<typeof entrySchema>;
export type RawThread = z.infer<typeof threadSchema>;
export type RawCollection = z.infer<typeof collectionSchema>;
