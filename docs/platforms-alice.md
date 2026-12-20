# Platform notes: alice.yandex.ru

What the extension needs from Alice AI, as observed on 2026-12-20 (free plan, web app `main-chunk.fcb00df36ed4c8b0.js`). Items marked **unverified** were not available on this account or not tried.

Fixtures live in [`tests/fixtures/alice/`](../tests/fixtures/alice/). They keep the shape of real answers from test chats made for this, with every id and text replaced.

## 1. Key findings

- **The web app reads JSON** by `POST https://alice.yandex.ru/rpc/<method>` with cookies. There is no token. `https://rpc.alice.yandex.ru` serves files as well and is not needed.
- **Three headers matter.** `x-ya-app-id: ru.yandex.webstandalone.desktop` and `x-ya-uuid` (32 hex digits) are required: without them the answer is HTTP 400. The web app keeps its uuid in `sessionStorage['alice_butterfly.uuid']`; a random one works. `x-ya-supported-features: supports_bso_answer` asks for whole answers. Without it an answer is a plain `text_card`, and its pictures, sources and reasoning are missing without any notice. The web app sends about 25 more features; in the one chat compared they changed nothing.
- **A guest gets `{}`** with HTTP 200 for the list and for a chat, the same as a user with nothing there. `get_alice_state` tells them apart: `FeaturesLimiterCanPassResponses[].user_class` is `UC_NO_LOGIN` for a guest.
- **Chats have an end date.** In every chat seen `hide_ts_ms` is 90 days and `expire_ts_ms` 91 days after it was made, and a later message did not move them. The web app hides a chat by that date. Whether a subscription changes it is **unverified**.
- **Advertising is kept in the history**, as a card beside the answer.

## 2. Endpoints

| Purpose       | Method                                       | Body                                                       | Notes                                                                                                   |
| ------------- | -------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Chat list     | `dialog/list`                                | `{ limit, continuation_token }`                            | `objects[].dialog`, newest first; `continuation_token` while there is more. An object may be a `folder` |
| Chat details  | `dialog/get_objects`                         | `{ object_ids: [{ dialog_id }] }`                          | HTTP 404 for a chat that is not there                                                                   |
| Messages      | `dialog/read_dialog`                         | `{ dialog_id, limit, ts_max_ms, last_history_message_id }` | The newest page first, each page oldest first. `{}` for a chat that is not there                        |
| Sign-in state | `get_alice_state`                            | `{}`                                                       | See above                                                                                               |
| A file        | `GET gproxy/get_preview_url?FileGuid=<guid>` |                                                            | See section 4                                                                                           |

For the next page of messages, `ts_max_ms` and `last_history_message_id` are those of the oldest message read. Pages of 2 were read this way with nothing lost or repeated.

A chat: `dialog_id`, `title` (made by Alice), `original_title` (the first question), `creation_ts_ms`, `last_update_ts_ms`, `last_read_ts_ms`, `hide_ts_ms`, `expire_ts_ms` (milliseconds, as strings), `dialog_type`, `dialog_state`. Its page is `/chat/<dialog_id>/`. The "main chat" is at `/`, has an empty id and is not in the list.

## 3. Messages

`messages[]`: `history_message_id`, `request_id` (the same for a question and its answer), `ts_ms`, `content`. Both have the time of the question. An edited question replaces the old one with its answer; no earlier version is kept.

- **A question:** `content.request` with `request_text` and `attached_files[]` (`guid`, `title`, `mime_type`, `size_bytes`, `file_extension`, `preview_url`).
- **An answer:** `content.response` with `plain_response_text` and `cards[]`.

| Card                                                               | What it holds                                                                                              | Saved as            |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------- |
| `neuro_structured_blocks_card`                                     | `plain_text`, and as JSON strings `json_structured_data` (the blocks) and `json_source_data` (the sources) | See below           |
| `text_card`, `text_with_buttons_card`, `div_card`                  | `text`                                                                                                     | Text                |
| `rich_uicard` with `futuris_ad_only` or `dont_add_to_chat_history` | Advertising                                                                                                | Left out            |
| `rich_uicard` with another `uicomponent_name`                      | A widget                                                                                                   | Noted as unreadable |
| `mode_card`                                                        | How the question was asked                                                                                 | Left out            |

**Blocks** are in `BlocksData[]`, each with `Id`, `ContentType` and its content under a key of that name. `CompositionInfo.ChildIds` makes them a tree from `Root`.

| Block                                                                                | Content                                                                                                                 | Saved as                            |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `VerticalComposition`, `CutComposition`                                              | The blocks inside, maybe a title                                                                                        | Its blocks                          |
| `Markdown`                                                                           | `TargetMarkdownText`                                                                                                    | Text                                |
| `ImageGallery`                                                                       | `Images[]`: `ContentUrl`, `ImgHref`, `RawTitle`, `IsGenerated`                                                          | A picture in place, or a link       |
| `ReasoningSummary`                                                                   | `Title`, `Content`; or `ToolTitle` and `ToolType` (`Web`, `Image`, `Python`, …); or `ToolSources` (the addresses found) | Thinking, a web search, a tool call |
| `AdvTransaction`, `FakeBlock`                                                        | Advertising, a placeholder                                                                                              | Left out                            |
| `VideoSnippet`, `ProductGallery`, `OrganizationMap` and others in the web app's code | **unverified**                                                                                                          | Noted as unreadable                 |

**Markdown.** A citation is a link whose label is the source's `Num` in three backticks. Formulas are in `\[…\]` and `\(…\)`, code is fenced. A source has `Num`, `FullUrl`, `DocumentTitle`, `ForcedShortUrl`, `Description`.

## 4. Files

`gproxy/get_preview_url?FileGuid=<guid>` gives a generated picture (a 1024×1024 JPEG) and an uploaded PNG at its own size in bytes. For an uploaded `.txt` it gives an SVG icon, and the web app has no download for it. Whether a large photo comes back as it was uploaded, and what comes for a PDF, is **unverified**; the extension asks only for pictures.

## 5. Open questions

- Projects: the web app's code has folders of type `PROJECT`, `dialog/list` with `folders_filter` or `folder_id`, and `gproxy/dialog/list_folder_attachments`. This account is not offered them, so whether the plain list leaves out chats inside a project is not known either.
- The main chat: it was empty here.
- Deep research, video, voice, the Studio's pictures and "Do It!" tasks.
