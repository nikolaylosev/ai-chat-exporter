# Platform notes: www.perplexity.ai

What the extension needs from Perplexity, as observed on 2026-12-23 (free plan, the web app sends `version=2.18`). Items marked **unverified** were not available on this account or not tried.

Fixtures live in [`tests/fixtures/perplexity/`](../tests/fixtures/perplexity/). They keep the shape of real answers from test chats made for this, with every id, link and text replaced.

## 1. Key findings

- **The web app reads JSON** from `https://www.perplexity.ai/rest/...` with cookies. There is no token and no special header. Every request carries `?version=2.18&source=default`; a request without them was answered the same.
- **A guest gets `[]`** with HTTP 200 for the list, the same as a user with no chats. `GET /api/auth/session` tells them apart: `{}` for a guest, `{ user: { id, username, email }, expires }` when signed in. A guest asking for a thread gets HTTP 403 (`VIEW_THREAD_NOT_ALLOWED`).
- **Files are on Amazon S3** by links signed for about twenty minutes (`X-Amz-Expires`), signed anew on every read of the thread. Uploads are on `ppl-ai-file-upload.s3.amazonaws.com`, generated pictures on `user-gen-media-assets.s3.amazonaws.com`. Both allow any origin.
- **An uploaded picture is re-encoded.** A PNG came back as `red-circle.jpg`, `image/jpeg`. Whether another download gives the original is **unverified**.
- **The free plan allows few uploads**: the second file of the day was refused with "You've reached the file upload limit on the Free plan".

## 2. Endpoints

| Purpose       | Request                                                                                       | Notes                                                                             |
| ------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Sign-in state | `GET /api/auth/session`                                                                       | See above                                                                         |
| Chats         | `POST /rest/thread/list_ask_threads` `{ limit, offset, ascending: false, search_term: "" }`   | Newest first; project chats included, with their `collection`                     |
| One chat      | `GET /rest/thread/<slug>?with_schematized_response=true&limit=100&from_first=true[&cursor=…]` | Entries oldest first; `has_next_page`, `next_cursor`. HTTP 404 `THREAD_NOT_FOUND` |
| Projects      | `GET /rest/collections/list_user_collections?limit&offset`                                    | Spaces are called projects now                                                    |
| One project   | `GET /rest/collections/get_collection?collection_slug=<uuid>`                                 | HTTP 200 with `status: "failed"` for a project it does not show                   |
| Project chats | `GET /rest/collections/list_collection_threads?collection_slug=<uuid>&limit&offset`           | Items as in the list                                                              |

A list item: `slug` (a UUID now; older threads have a slug made of their title), `uuid`, `title`, `query_str`, `last_query_datetime`, `display_model`, `mode`, `query_count`, `collection` (`uuid`, `title`, `slug`, `emoji`) for a project chat. `has_next_page` and `total_threads` on the items did not say whether more pages follow, so the extension reads until a page brings nothing new. A chat's page is `/session/<slug>` (older: `/search/<slug>`); a project's `/projects/<uuid>/sessions` (older: `/spaces/<slug>`).

Times come as `2026-12-23T13:33:14.357134+00:00`, or without a zone (`2026-12-23T13:33:14.314359`), which is UTC as well.

## 3. A thread

`entries[]`, one for each question with its answer, and `thread_metadata` (`title`, `created_at`, `updated_at`, `collection_info`). An entry:

- `uuid`, `query_str` (the question), `status` (`COMPLETED`), `display_model`, `mode` (`COPILOT`), `entry_created_datetime`, `updated_datetime`, `thread_title`;
- `attachments[]`: the uploads, as signed links;
- `media_items[]`: pictures. A generated one has `generated_media_metadata` (`prompt`, `model_str`); others are pictures found on the web;
- `blocks[]`, each named by `intended_usage`:

| Block              | What it holds                                                               | Saved as                               |
| ------------------ | --------------------------------------------------------------------------- | -------------------------------------- |
| `ask_text`         | `markdown_block.answer`: the answer in Markdown                             | Text                                   |
| `web_results`      | `web_result_block.web_results[]`: `name`, `url`, `snippet`, `is_attachment` | A web search; the targets of citations |
| `pro_search_steps` | `plan_block.steps[]`: `INITIAL_QUERY`, and searches with their queries      | The queries of the web search          |
| `plan`             | The goals the answer worked through                                         | Left out                               |
| Anything else      |                                                                             | Named as unreadable                    |

**Citations** are `[N]` in the text: the N-th of `web_results`, uploads included. They become links named after the page, several in one parenthesis; one that points to an upload stays a number, since the upload's link expires. **Formulas** are in `\[…\]` and `\(…\)`; the extension writes them with dollar signs.

A search step with queries (`search_web_content.queries[]`) is **unverified**: the free account's answers had only the initial query.

## 4. Not saved yet

- A project's files ("Sources"): the account had none, because of the upload limit, and no request for them was found.
- Computer mode, Automations, Teammates and Artifacts.

## 5. Memory and personalization

Saved since 2026-12-23. `GET /rest/user/get_user_ai_profile` gives the personalization: `bio` (the custom instructions), `occupation`, `company_name`, `disabled`, `use_memory`, `use_search_history`, and `answer_styling_preferences.preference_metadata` (`RESPONSE_LENGTH`, `HEADERS_AND_LISTS`, each with `selected_option`, `default_option`, `label` and `options[]`). It also holds `date_of_birth`, `gender` and the location, which are not saved. The free plan's Memory settings show only the two switches; no list of what Perplexity remembers was found (`/rest/computer/memory/dream-settings` belongs to Computer mode).
