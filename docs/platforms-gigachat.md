# Platform notes: giga.chat

What the extension needs from GigaChat, as observed on 2026-12-23 (free plan, web app `gigachat-neo` 0.18.2, model `GigaChat-4-708B-A41B`). Items marked **unverified** were not available on this account or not tried.

Fixtures live in [`tests/fixtures/gigachat/`](../tests/fixtures/gigachat/). They keep the shape of real answers from test chats made for this, with every id and text replaced.

## 1. Key findings

- **The web app reads JSON** by `GET https://giga.chat/api/...` with cookies. There is no token.
- **Two headers are required.** `X-Request-Id` is any new UUID; without it the answer is HTTP 400 (`SM-CGW-E100`). `x-project-id` is the user's `gigachatId` from the profile; without it the answer is HTTP 403. The web app also sends `X-Application-Name` and `X-Application-Version`; they are not needed.
- **Signed out**, every request is refused with HTTP 401.
- **One line of messages.** A regenerated answer replaces the old one, which is not kept.
- **Files are on `gc.cdn.giga.chat`**, uploaded and generated alike, by links that carry their own key. They load without cookies, private uploads too. The chat page itself cannot read them with cookies, because the host allows any origin (`*`); the extension reads them from its worker with the host's permission, where that rule does not apply.

## 2. Endpoints

| Purpose  | Request                                                                                   | Notes                                                               |
| -------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Profile  | `GET /api/profile/api/v0/users`                                                           | `gigachatId`, the value of `x-project-id`                           |
| Chats    | `GET /api/giga-back-web/api/v0/sessions?page=0&size=100&sort=lastMessageAt,DESC`          | A Spring page: `content[]`, `number`, `totalPages`, `totalElements` |
| One chat | `GET /api/giga-back-web/api/v0/sessions/<id>`                                             | HTTP 404 (`GC-GB-E0002`) for a chat that is not there               |
| Messages | `GET /api/giga-back-web/api/v0/sessions/<id>/messages?page=0&size=100&sort=createdAt,ASC` | Oldest first, by pages; 404 for a chat that is not there            |

A chat: `id`, `name` (made by GigaChat), `createdAt`, `lastMessageAt`, `model`, `agent` (the assistant it talks to), `favorite`, `usedTools[]`, `surface`, `type`, `status`, `suggestions[]`. Its page is `/sessions/<id>`. Times look like `2026-12-23T13:35:43.063166+0300`.

## 3. Messages

`content[]` of a page: `id`, `role` (`USER` or `MODEL`), `status` (`ACTIVE`), `value`, `createdAt`, `files[]`, `additionalData`.

- **A question:** `value`, `files[]`, and `featureFlags: ["REASONING"]` when asked in the "Продуманный ответ" mode.
- **An answer:** `value` is the whole answer in Markdown, formulas in `$…$`. `contentTypes` says what is in it (`TEXT`, `FOOTNOTE`, `IMAGE`, `CODE`, `LATEX`). `additionalData.markup[]` holds the sources and `additionalData.functions[]` the tools used. `content[]` holds the parts in the order the web app shows them:

| Part                   | What it holds                                                     | Saved as                  |
| ---------------------- | ----------------------------------------------------------------- | ------------------------- |
| `ASSISTANT`            | `value` (Markdown), `markup[]`, `fileIds[]` of the pictures shown | Text, citations, pictures |
| `FUNCTION_IN_PROGRESS` | `function`: `name`, `result`, `data`, `entries[]` (its steps)     | See below                 |
| `REASONING`            | Known from the web app's code; none seen in the data              | Thinking (**unverified**) |
| Anything else          |                                                                   | Named as unreadable       |

Answers of 2025 and earlier have no `content`, only `value`.

**Tools** by `function.name`:

- `websearch`: `data.result.search_results[]`, each with its `query` and `documents[]` (`url`, `title`, `cite_index`). Saved as one web search per query.
- `code_sandbox`: `code`, and `data.result.stdout`. Saved as a tool call with the code and its output.
- `generate_image`: `data.query` (the prompt) and `data.result.file_id`; the picture is in the message's `files[]`.
- `get_file_content`: `data.file_ref` and `data.result.content`, the text GigaChat read from an upload.
- Others named in the web app's code: `web_fetch`, `self_knowledge_brain` (GigaChat about itself). Saved as tool calls with their input.

**Citations.** A source in `markup[]` (`type: "FOOTNOTE"`) has `key`, `title`, `url`, and `indexes`: the places in the text where the web app shows its chip, counted in UTF-16 units. A source without `indexes` was found but not cited. The extension puts the cited sources as links in parentheses at those places, never inside fenced code.

The thoughtful mode kept no reasoning text in the chat seen.

## 4. Files

`files[]` on a message: `id`, `type` (`USER_UPLOADED` or `MODEL_GENERATED`), `mimeType`, `name` (a generated picture is named by an id), `size`, `url`, `image` (`width`, `height`), `access` (`PUBLIC` or `PRIVATE`). Uploaded documents come back as they were, so a note keeps them, unlike Alice AI. Files that code makes in the sandbox (`hide_generated_files`) are **unverified**.

## 5. Not saved yet

- "Проекты" are documents and presentations (`/api/giga-doc/api/v0/giga-docs`, `folders`), not folders of chats.
- "Мой контент", "Видео", and agents on the "Ассистент" tab (`/api/giga-back-web/api/v0/agents`).
- Memory is saved (2026-12-23): `GET /api/giga-proxy/api/v0/memory/facts?offset&limit=20` with the usual two headers gives `facts[]` (`id`, `value`, `updatedAt` in UTC), `factsLimit` and `total`. Whether it is on is `settings.memory` in `/api/profile/api/v0/users`. GigaChat has no custom instructions. A message also says whether memory was on for it (`additionalData.memory.active`).
