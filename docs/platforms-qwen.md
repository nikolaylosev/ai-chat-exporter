# Platform notes: chat.qwen.ai

What the extension needs from Qwen, as observed on 2026-12-10 (free account, web app `qwen-chat-fe` 0.3.61). Qwen Studio is the name Qwen Chat has had since April 2026: the same web app at chat.qwen.ai. Model Studio on Alibaba Cloud is a developer console with no chat history and is not covered. Items marked **unverified** were not available on this account or not tried.

Fixtures live in [`tests/fixtures/qwen/`](../tests/fixtures/qwen/). They keep the shape of real answers from test chats made for this, with every id replaced and long texts cut (see [Fixtures](#8-fixtures)).

## Contents

1. [Key findings](#1-key-findings)
2. [Endpoints](#2-endpoints)
3. [Conversation format](#3-conversation-format)
4. [Branches](#4-branches)
5. [Files](#5-files)
6. [Projects](#6-projects)
7. [Open questions](#7-open-questions)
8. [Fixtures](#8-fixtures)

## 1. Key findings

- **The web app reads plain JSON** under `https://chat.qwen.ai/api/v2/`. A same-origin `fetch` works with cookies and `Authorization: Bearer <token>`. The web app also sends `source: web` and `Version: <app version>`; the extension sends both.
- **The token** is `token` in `localStorage.qwen_access_token_state` (`{ version: 1, stateId, token, expiresAt, updatedAt, sourceId }`); older builds kept it in `localStorage.token`. It lives about 15 minutes. The web app refreshes it through `https://auth.qwen.ai/api/v2/auths/refresh` with the session cookie; the extension does not, and reads the token from the page for each request.
- **The anti-bot script is not needed for reads.** Before a list or chat request the web app waits for Alibaba's "baxia" script, which hooks the page's `fetch` to add its own headers. A `fetch` outside that hook (a content script, or a fresh iframe's) reads the list and chats without them.
- **Every answer is** `{ success, request_id, data }`. A refusal is HTTP 200 with `success: false` and `data.code`: `Unauthorized` without the token. The web app treats `unauthorized`, `invalid token` and `forbidden` as signed out. Another refusal is `REGION_RESTRICTION` ("Qwen is not available in your region").
- **A chat comes whole** when asked for without `limit`: a tree of messages. An answer is a list of parts in order: thinking summaries, tool calls, web searches, the answer in Markdown, generated media.
- **Files download byte for byte** from `cdn.qwenlm.ai` by links that carry their own key; no token, no cookies.
- **Projects** have a name, instructions and files. Folders, pinned and archived chats exist too.

## 2. Endpoints

All under `https://chat.qwen.ai/api/v2`.

| Purpose           | Request                                      | Notes                                                                                                                       |
| ----------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Chat list         | `GET /chats/?page=N&exclude_project=true`    | Pages numbered from 1; an empty page ends the list. Chats in a project are never in it, with or without `exclude_project`.  |
| Pinned chats      | `GET /chats/pinned`                          | The web app asks for them beside the list.                                                                                  |
| A project's chats | `GET /chats/?project_id=<id>&page=N`         |                                                                                                                             |
| Every chat        | `GET /chats/all`                             | All chats with their whole history, in one answer. Not used: too large for a big account.                                   |
| Search            | `GET /chats/search?text=…&page=N`            | Not used.                                                                                                                   |
| One chat          | `GET /chats/<id>`                            | Optional `limit`, `cursor`, `direction` (`up` for older). Without `limit` the whole chat came at once (`pagination: null`). |
| Projects          | `GET /projects/`, `GET /projects/<id>`       |                                                                                                                             |
| A project's files | `GET /projects/<id>/files`                   | `{ project_id, files: [] }`; no file could be added on the test account, so the item shape is a guess.                      |
| Archived          | `GET /chats/archived`, `/chats/all/archived` | Not used.                                                                                                                   |
| Agent workspace   | `GET /api/v2/chat/<id>/workspace-archive`    | A `.tar.gz` of an agent-mode chat's files. Not used.                                                                        |

A list item: `id`, `title`, `created_at`, `updated_at` (seconds), `chat_type` (`t2t`, `t2i`, …), `project_id`, `pinned`, and `content`, `highlight_indexes`, `message_id` (null except for search hits).

## 3. Conversation format

`GET /chats/<id>` gives `data` with `id`, `title`, `created_at`, `updated_at`, `project_id`, `chat_type`, `currentId`, `currentResponseIds`, and `chat`:

- `chat.history.messages`: every message, keyed by id.
- `chat.history.currentId`: the last message of the branch the user sees.
- `chat.history.pagination`: null for a whole chat; with `limit` it is `{ enabled, oldest_id, newest_id, has_more_older, has_more_newer, path_count }`.
- `chat.messages`: the current branch as a list (not used; the tree has it all).

A **user message**: `id`, `role: "user"`, `content` (plain text), `parentId`, `childrenIds`, `files[]`, `timestamp` (seconds), `models`, `chat_type`, `feature_config` (`thinking_enabled`, `thinking_mode` `Thinking`/`Fast`/`Auto`, `auto_search`, `research_mode`).

An **assistant message**: `id`, `role: "assistant"`, `parentId`, `childrenIds`, `model` (`qwen3.7-plus`), `modelName` (`Qwen3.7-Plus`), `timestamp`, `done`, `is_stop` (stopped by the user), `error`, `reasoning_content` (null on every message seen), and `content`, which is empty for text answers and holds the link for a generated image. The answer itself is in `content_list[]`, parts in the order they happened, each with `phase`, `status`, `role`, `response_id`, `usage`:

| `phase`            | What it holds                                                                                                                                                     | Saved as                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `thinking_summary` | Empty `content`; `extra.summary_title.content[]` and `extra.summary_thought.content[]`. Qwen keeps only this summary of the thinking.                             | A thinking block: the title, then the text |
| `answer`           | The Markdown answer, with citations `[[N]]` or `[[1,2]]`                                                                                                          | Text, citations as links                   |
| `code_interpreter` | `role: "function"`, `function_call { name, arguments: '{"code": …}' }`, the output in `extra.tool_result` (fenced Markdown)                                       | A tool call with the code and its output   |
| `web_search`       | `function_call.arguments` `{"queries": […]}`; results in `extra.web_search_info[]` and `extra.tool_result.docs[]` (`url`, `title`, `snippet`, `hostname`, `date`) | A web search block                         |
| `web_extractor`    | `function_call.arguments` `{"goal", "urls": […]}`; `extra.web_extract_info[]` of `title`, `url`                                                                   | A tool call named by its links             |
| `image_gen`        | `content` is the image's link; `extra.tool_result.resource_infos[]` has `type: "generate_image"` and `image`                                                      | A file of the answer                       |
| other              | Other tools (`role: "function"`) and media                                                                                                                        | A tool call, a file, or an unreadable part |

**Citations.** The web app numbers `[[N]]` from 1 against the message's search results (`list[N - 1]`), and a mark may name several (`[[1,2]]`). The note turns a mark into links, as for DeepSeek; a number with no result is dropped.

The web app also knows these modes (`chat_type`), not seen on the test account: `deep_research`, `artifacts`, `web_dev`, `t2v` (video), `i2v`, `image_edit`, `aipodcast`, `slides`, `travel`, `learn`, `mcp`, `agent_mode`.

## 4. Branches

A regenerated answer is a second child of the same user message; an edited prompt is presumably a sibling user message (**unverified**). `currentId` ends the branch the user sees; each other leaf is saved as a branch. Several models can answer one prompt side by side (`currentResponseIds` with more than one id): they are sibling answers too, and only one is on the current branch (**unverified**).

## 5. Files

- **Uploads** are `files[]` of a user message: `{ id, name, size, type: "image", file_class: "vision", file_type, url, status, showType }`. On uploads from 2025, `id`, `name`, `size` and `file_type` were null. `url` is `https://cdn.qwenlm.ai/<user id>/<uuid>.<ext>?key=<JWT>`; the key names the user, the resource and the chat and has no expiry. Fetched without cookies: HTTP 200, `image/png`, 621,622 bytes, `Last-Modified` the upload day; most likely the original. Without `key` the CDN answers 404.
- **Generated images** are `https://cdn.qwenlm.ai/output/<user id>/t2i/<message id>/<task id>.png?key=<JWT>`: the full image, 2752×1536 PNG, 1,557,249 bytes for a 16:9 image.
- **A new upload** (its `id`, `name`, `size`) was not checked: the page ignored a file set on its hidden input (**unverified**).
- Uploads go to OSS (`qwen-chat.oss-ap-southeast-1.aliyuncs.com`) with an STS token; `/files/getfilelink` gives a link for a file id (not used).

## 6. Projects

`GET /projects/` gives `id`, `name`, `icon`, `memory_span`, `custom_instruction` (the project's instructions), `created_at`, `updated_at`. The project's page is `/p/<id>`; a chat in it is still `/c/<id>` and has `project_id`.

## 7. Open questions

- The token's 15 minutes in a long bulk export from a tab in the background: whether the web app refreshes it there on its own.
- The shape of a project file and of a new upload.
- Deep Research, artifacts, web_dev, video, slides and agent mode: their parts are saved as tool calls or unreadable parts until seen.
- Several models answering one prompt side by side.
- How many messages a chat may have before the server pages it without `limit` (the adapter follows `pagination.has_more_older` with `cursor` and `direction=up`, as the web app does).
- The built-in "Export chat (.json)" and "Export All Chats": both made in the browser from the same data, with `[[N]]` removed.

## 8. Fixtures

Made from test chats on 2026-12-10: "17 Times 23 Calculation" (Thinking, a regenerated answer with the code interpreter, then a web search), "Red Apple Flat Illustration" (Create Image) and "Largest Planet Name" in the project "Export test project". Every UUID is replaced with `00000000-0000-4000-8000-…`, the user id inside file links too; file keys are `TESTKEY`; long search snippets are cut, the results trimmed to four, `usage` and tool observations dropped. `chat-upload.json` is made by hand from the upload shape seen on an older chat, with a made-up text and a made-up document.
