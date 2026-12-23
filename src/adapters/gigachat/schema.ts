import { z } from 'zod';

/**
 * Shapes of giga.chat API responses (docs/platforms-gigachat.md). Only ids are
 * strict; any other field that is missing or of another type falls back to an
 * empty value, so one odd field does not stop the chat.
 */

const text = z.string().catch('');
const optionalText = z.string().nullish().catch(null);
const optionalNumber = z.number().nullish().catch(null);
const list = <T extends z.ZodType>(item: T) => z.array(item).nullish().catch([]);

/** A Spring page: `content`, and where it is among the pages. */
const page = <T extends z.ZodType>(item: T) =>
  z.looseObject({
    content: z.array(item).nullish(),
    number: optionalNumber,
    totalPages: optionalNumber,
  });

/** `GET /api/profile/api/v0/users`: the id the API wants in `x-project-id`. */
export const profileSchema = z.looseObject({
  gigachatId: optionalText,
  /** `memory`: whether GigaChat uses its memory in chats. */
  settings: z
    .looseObject({ memory: z.boolean().nullish().catch(null) })
    .nullish()
    .catch(null),
});

/** `GET /api/giga-proxy/api/v0/memory/facts?offset&limit`: what GigaChat remembers. */
export const factsSchema = z.looseObject({
  facts: z.array(z.looseObject({ id: z.string(), value: text, updatedAt: optionalText })).nullish(),
  total: optionalNumber,
});

export const sessionSchema = z.looseObject({
  id: z.string(),
  name: text,
  createdAt: optionalText,
  lastMessageAt: optionalText,
  model: optionalText,
});

export const sessionPageSchema = page(sessionSchema);

export const fileSchema = z.looseObject({
  id: z.string(),
  /** USER_UPLOADED or MODEL_GENERATED. */
  type: optionalText,
  mimeType: optionalText,
  name: optionalText,
  url: optionalText,
  size: optionalNumber,
});

/** A source the answer cites, at `indexes`: places in the text, counted in UTF-16 units. */
export const markupSchema = z.looseObject({
  key: text,
  type: optionalText,
  title: optionalText,
  url: optionalText,
  indexes: list(z.number()),
});

const documentSchema = z.looseObject({ url: optionalText, title: optionalText });

export const functionSchema = z.looseObject({
  name: text,
  result: optionalText,
  /** code_sandbox: the code it ran. */
  code: optionalText,
  data: z
    .looseObject({
      query: optionalText,
      code: optionalText,
      file_ref: optionalText,
      result: z
        .looseObject({
          status: optionalText,
          stdout: optionalText,
          stderr: optionalText,
          content: optionalText,
          search_results: list(
            z.looseObject({ query: optionalText, documents: list(documentSchema) }),
          ),
        })
        .nullish()
        .catch(null),
    })
    .nullish()
    .catch(null),
});

/** One part of an answer, in the order the web app shows them. */
export const partSchema = z.looseObject({
  /** ASSISTANT (text), FUNCTION_IN_PROGRESS (a tool), REASONING. */
  role: text,
  value: optionalText,
  markup: list(markupSchema),
  fileIds: list(z.string()),
  function: functionSchema.nullish().catch(null),
});

export const messageSchema = z.looseObject({
  id: z.string(),
  /** USER or MODEL. */
  role: text,
  status: optionalText,
  /** The whole message as Markdown. */
  value: optionalText,
  createdAt: optionalText,
  files: list(fileSchema),
  additionalData: z
    .looseObject({ markup: list(markupSchema) })
    .nullish()
    .catch(null),
  /** Missing in answers of 2025 and earlier, which have only `value`. */
  content: list(partSchema),
});

export const messagePageSchema = page(messageSchema);

export type RawSession = z.infer<typeof sessionSchema>;
export type RawFile = z.infer<typeof fileSchema>;
export type RawMarkup = z.infer<typeof markupSchema>;
export type RawFunction = z.infer<typeof functionSchema>;
export type RawPart = z.infer<typeof partSchema>;
export type RawMessage = z.infer<typeof messageSchema>;
