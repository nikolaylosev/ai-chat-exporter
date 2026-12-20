import { z } from 'zod';

/**
 * Shapes of alice.yandex.ru API responses (docs/platforms-alice.md). An empty
 * answer is `{}`, for a guest as well as for a user with nothing there. Only ids
 * are strict; any other field that is missing or of another type falls back to an
 * empty value, so one odd field does not stop the chat.
 */

const text = z.string().catch('');
const optionalText = z.string().nullish().catch(null);
/** Milliseconds since the epoch, given as a string. */
const millis = z.union([z.string(), z.number()]).nullish().catch(null);
const list = <T extends z.ZodType>(item: T) => z.array(item).nullish().catch([]);

export const dialogSchema = z.looseObject({
  dialog_id: z.string(),
  title: text,
  original_title: optionalText,
  creation_ts_ms: millis,
  last_update_ts_ms: millis,
});

/** `dialog/list` and `dialog/get_objects`; an object may also be a folder. */
export const objectsSchema = z.looseObject({
  objects: z.array(z.looseObject({ dialog: dialogSchema.nullish() })).nullish(),
  continuation_token: optionalText,
});

/** Only what tells a guest from a signed-in user. */
export const stateSchema = z.looseObject({
  FeaturesLimiterCanPassResponses: list(z.looseObject({ user_class: optionalText })),
});

export const attachedFileSchema = z.looseObject({
  guid: optionalText,
  title: optionalText,
  preview_url: optionalText,
  size_bytes: millis,
  mime_type: optionalText,
});

const textHolder = z.looseObject({ text: optionalText }).nullish().catch(null);

export const cardSchema = z.looseObject({
  card_id: optionalText,
  dont_add_to_chat_history: z.boolean().nullish().catch(null),
  text_card: textHolder,
  text_with_buttons_card: textHolder,
  div_card: textHolder,
  neuro_structured_blocks_card: z
    .looseObject({
      plain_text: optionalText,
      json_structured_data: optionalText,
      json_source_data: optionalText,
    })
    .nullish()
    .catch(null),
  rich_uicard: z.looseObject({ uicomponent_name: optionalText }).nullish().catch(null),
});

export const messageSchema = z.looseObject({
  history_message_id: z.string(),
  request_id: optionalText,
  ts_ms: millis,
  content: z
    .looseObject({
      request: z
        .looseObject({ request_text: optionalText, attached_files: list(attachedFileSchema) })
        .nullish(),
      response: z
        .looseObject({ plain_response_text: optionalText, cards: list(cardSchema) })
        .nullish(),
    })
    .nullish(),
});

export const messagePageSchema = z.looseObject({
  messages: z.array(messageSchema).nullish(),
});

const imageSchema = z.looseObject({
  ContentUrl: optionalText,
  ImgHref: optionalText,
  HtmlHref: optionalText,
  HtmlHost: optionalText,
  RawTitle: optionalText,
});

/** One block of an answer. Its content is under a key named as `ContentType`. */
export const blockSchema = z.looseObject({
  Id: z.string(),
  ContentType: text,
  MetaType: optionalText,
  CompositionInfo: z
    .looseObject({ ChildIds: list(z.string()), CompositionTitle: optionalText })
    .nullish()
    .catch(null),
  CutCompositionInfo: z.looseObject({ Title: optionalText }).nullish().catch(null),
  Markdown: z.looseObject({ TargetMarkdownText: optionalText }).nullish().catch(null),
  ImageGallery: z
    .looseObject({ Images: list(imageSchema) })
    .nullish()
    .catch(null),
  ReasoningSummary: z
    .looseObject({
      Title: optionalText,
      Content: optionalText,
      ToolTitle: optionalText,
      ToolType: optionalText,
      ToolSources: list(z.string()),
    })
    .nullish()
    .catch(null),
});

export const structuredDataSchema = z.looseObject({ BlocksData: z.array(blockSchema) });

export const sourcesSchema = z.array(
  z.looseObject({
    Num: z.union([z.number(), z.string()]).nullish().catch(null),
    FullUrl: text,
    DocumentTitle: optionalText,
    ForcedShortUrl: optionalText,
  }),
);

export type RawDialog = z.infer<typeof dialogSchema>;
export type RawAttachedFile = z.infer<typeof attachedFileSchema>;
export type RawCard = z.infer<typeof cardSchema>;
export type RawMessage = z.infer<typeof messageSchema>;
export type RawBlock = z.infer<typeof blockSchema>;
