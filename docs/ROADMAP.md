# Roadmap

What the extension saves now, what comes next, and in what order. Written on 2026-12-10, at version 0.9.1. Audience figures carry their source and date, so it is clear how old they are.

## 1. What it does now

- **Platforms:** Claude, Gemini, Grok, ChatGPT, DeepSeek, Qwen, Alice AI and GigaChat (chats only), Perplexity.
- **Projects:** Claude, ChatGPT, Grok, Qwen, Perplexity (without its files). Gemini notebooks with their chats. Grok Bot conversations.
- **Note formats:** Markdown, HTML, JSON, Word (.docx).
- **Where it saves:** Downloads (as one .zip), a folder the user chose, an Obsidian vault (as a folder or through the Local REST API plugin).
- **Also:** archive search with word forms, completing Gemini chats from Google Takeout, choosing single messages, skipping unchanged chats.
- **Stores:** Chrome Web Store. The listings for Microsoft Edge Add-ons and Opera add-ons are ready.

## 2. New platforms

Each new platform is added as an optional host (`shared/optional-hosts.ts`), like DeepSeek, Qwen, Alice AI, GigaChat and Perplexity. A new required host would turn the extension off for every current user until they accept the new access.

### First

| #   | Platform          | Site                  | Why                                                                            | What to save                                                                |
| --- | ----------------- | --------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| 4   | Mistral Le Chat   | chat.mistral.ai       | A European service with projects, libraries and memory; built much like Claude | Chats, projects with files, libraries, deep research reports, images        |
| 5   | Microsoft Copilot | copilot.microsoft.com | Worldwide usually right after Perplexity (Statcounter, 2026)                   | Chats, uploads, generated images, pages                                     |
| 30  | Notion AI         | www.notion.so         | Its AI chats sit in the same workspace as the user's notes and pages           | Chats with Notion AI, the pages and files it read, what it wrote into pages |

### Second: China

| #   | Platform        | Site                | Notes                                                                                       |
| --- | --------------- | ------------------- | ------------------------------------------------------------------------------------------- |
| 6   | Kimi            | kimi.com            | The international version, strong at long documents and search. Start this group with it    |
| 7   | Z.ai (GLM)      | chat.z.ai           | The international version                                                                   |
| 8   | Doubao          | doubao.com          | The largest Chinese assistant (about 260 million monthly users, Q1 2026). Mostly in Chinese |
| 9   | Tencent Yuanbao | yuanbao.tencent.com | Tied to WeChat                                                                              |
| 10  | Baidu Ernie     | yiyan.baidu.com     | Mostly in Chinese                                                                           |

### Third: niche

| #   | Platform     | Site                | Notes                                                                  |
| --- | ------------ | ------------------- | ---------------------------------------------------------------------- |
| 11  | Meta AI      | meta.ai             | A huge audience, but mostly inside WhatsApp and Instagram              |
| 12  | Poe          | poe.com             | Many models in one place; one chat may hold answers from several bots  |
| 13  | HuggingChat  | huggingface.co/chat | Open models                                                            |
| 14  | Duck.ai      | duck.ai             | Chats are kept in the browser; check whether there is anything to read |
| 15  | Character.AI | character.ai        | Chats with characters                                                  |

The sites are the last known ones. The real hosts, file hosts included, are taken from recorded traffic when work on a platform starts.

## 3. More from the platforms already supported

| #   | What               | Platform   | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --- | ------------------ | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 16  | Dots               | ChatGPT    | A dot is one long conversation across ChatGPT, voice calls, Slack and Teams. Save it as one chat, like a Grok Bot: id `dot-<id>`, project "ChatGPT Dot". Messages say their channel; the Activity View as tool call lines; the results of its work in `files/`; Custom Rules and the dot's notes to itself in the note's header. Requests to approve a sign-in or a payment are named by their kind only. Files on the dot's cloud computer are most likely out of reach. Recording the traffic needs a Pro or Business Premium account |
| 17  | Custom GPTs        | ChatGPT    | Name a chat's GPT in the frontmatter. Save each GPT as a project: instructions, knowledge files, its chats                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 18  | Gems               | Gemini     | Save each Gem as a project: instructions, files, its chats                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 19  | Grok inside x.com  | Grok       | Its chats were not visible on grok.com during discovery                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 20  | Google AI Studio   | Google     | aistudio.google.com keeps a history of prompts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 21  | NotebookLM sources | Google     | The sources of Gemini notebooks live in NotebookLM, and Gemini gives no download for them                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 26  | Projects           | Alice AI   | In the web app's code (folders of type PROJECT, with files), but not offered to the account used for discovery. Also the main chat, which has no id                                                                                                                                                                                                                                                                                                                                                                                     |
| 27  | Projects           | GigaChat   | Its "projects" are documents and presentations (`giga-doc`), with folders. Also "Мой контент", videos, agents and the memory                                                                                                                                                                                                                                                                                                                                                                                                            |
| 28  | Project files      | Perplexity | A project's "Sources". The free account could not upload one, and no request for them was found. Also whether an upload's original can be downloaded                                                                                                                                                                                                                                                                                                                                                                                    |

## 4. Features

| #   | What                             | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 22  | Memory and custom instructions   | Saved since 2026-12-23 from a button on the export page (`MEMORY_PLATFORMS`): Claude's memory and profile, Gemini's saved info, Grok's memory, ChatGPT's memories and custom instructions, GigaChat's facts, Perplexity's personalization. Next: Le Chat's memories with its adapter, Perplexity's memory list and Gemini's on/off switch where they can be read                                                                                                                                                                                                                                |
| 23  | PDF text in the archive search   | The search reads text, code, Word, Excel and PowerPoint now                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 24  | Firefox                          | Saving through the Local REST API already works without the File System Access API. The larger work: Firefox has no offscreen document and runs a background page instead of a service worker, a content script's `fetch` runs as the extension rather than the page (Gemini's and ChatGPT's requests need checking), and there is no `downloads.onDeterminingFilename`                                                                                                                                                                                                                         |
| 25  | Scheduled background sync        | Save new and changed chats on a schedule, with "skip unchanged"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 29  | Interface in all eight languages | The interface is in English and Russian; the store listing is in eight languages (also German, Spanish, French, Portuguese (Brazil), Japanese, Chinese (Simplified)), where Chrome now shows the interface in English. About 450 strings in `scripts/locales.py` and the notes' words (headings, callouts, the memory note); the store's note that the interface is in English and Russian changes with it                                                                                                                                                                                      |
| 31  | Save into Notion                 | Notion as a destination beside Downloads, a folder and Obsidian: each chat a page, its files attached, a project or a platform a parent page. Through Notion's public API with a token the user makes for an integration and the pages they share with it (an optional host, `api.notion.com`; the token kept in Chrome and sent only there, as the Obsidian key). Notion's own Markdown import is a simpler first step to check. To find out: how Markdown, callouts, tables and math map to Notion's blocks, the size limits of its file uploads, and how a chat saved again updates its page |

## 5. Store listing

The Chrome Web Store refused three listings as keyword spam because of the list of services: in the summary and description, as a bare list, and as one line per service. It later accepted the text with one line per service. Each new platform adds a line and makes a refusal more likely. Follow the rules in `store/README.md`: no service in the summary, and one line per service in the description that says what is saved from it.

## 6. How to add a platform

The order DeepSeek and Qwen were added in (see the Qwen pull request, #73):

1. Record real traffic from a signed-in account (HAR): the chat list, a chat with an upload, a generated image, reasoning, web search, a project, where they exist.
2. Write `docs/platforms-<name>.md`: endpoints, fields, file hosts, limits.
3. Put anonymized answers into `tests/fixtures/<name>/`. Every UUID must be a fake one (`00000000-0000-4000-8000-…`), message ids included: `tests/fixtures.test.ts` checks it.
4. Write the adapter in `src/adapters/<name>/`: `urls.ts`, `schema.ts` (zod), `normalize.ts`, `adapter.ts`.
5. The content script `src/content/<name>.ts`; the platform in `shared/platform.ts`, its hosts in `shared/optional-hosts.ts`, its registration in `background/optional-scripts.ts` and `background/tabs.ts`, and its site in `web_accessible_resources` in `src/manifest.ts` (without it the registered script cannot load its parts).
6. The popup (recognizing the platform's chat and project pages in `src/ui/popup/popup.tsx`) and the export page: the platform's tab and its "Allow access" button.
7. Tests: the adapter against a fake server, the popup, the export page, an e2e stand in `tests/e2e/`. `tests/background/optional-scripts.test.ts` and the `deepseek-current` stand check the list of optional platforms and need the new one.
8. Texts: `README.md`, `PRIVACY.md`, `SECURITY.md`, `docs/ARCHITECTURE.md`, the locales (`scripts/locales.py`, `public/_locales/`), `store/README.md` and every `store/description.*.txt`.
9. A check on a real account with a rebuilt `dist/`, then delete the test chats made for it.
