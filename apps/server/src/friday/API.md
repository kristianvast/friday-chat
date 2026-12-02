# Friday Work HTTP contract

All paths below are relative to `/api/friday`. JSON writes use
`Content-Type: application/json`. Success returns HTTP 200 with the value
shown. Errors return `{ error: string }` (400 invalid input, 401 missing or
invalid authentication, 403 insufficient access, 404 unknown resource, 409
invalid state or concurrent operation, 500 internal failure). Responses are
not cacheable.

The route factory is `makeFridayRoutes(paths?, options?)`; mount
`layerFridayRoutes` in the server. Authentication uses `EnvironmentAuth`.
The required scopes are `providers:manage` for auth, `settings:write` for
routing, and `environment:maintain` for tools, engine, memory and computer use.

The provider package exposes `omoClient` from `./client`, `OmoSettings` from
`./settings`, `OmoDriver`, `OmoAdapterV2Driver`, `OMO_PROVIDER`, and type
`OmoDriverEnv` from `./server`, and `omoUsageReader` from `./server/usage`.
The shared usage registry must admit the `omo` kind before that reader can be
registered. Do not register it as `pi`; the two engines have separate histories.

## Credentials and servers

| Method and path                      | Request                                         | Response                              |
| ------------------------------------ | ----------------------------------------------- | ------------------------------------- |
| `GET /auth/providers`                | —                                               | `Provider[]`                          |
| `POST /auth/api-key`                 | `{ providerId, apiKey, baseUrl? }`              | `{ ok: true, providerId, maskedKey }` |
| `POST /auth/verify`                  | `{ providerId, apiKey?, baseUrl? }`             | `ProbeResult`                         |
| `DELETE /auth/provider/:id`          | —                                               | `{ ok: true }`                        |
| `POST /auth/oauth/start`             | `{ providerId }`                                | `OAuthSession`                        |
| `GET /auth/oauth/:id`                | —                                               | `OAuthSession`                        |
| `DELETE /auth/oauth/:id`             | —                                               | `OAuthSession`                        |
| `GET /auth/custom-servers`           | —                                               | `CustomServer[]`                      |
| `POST /auth/custom-servers`          | `{ id, name?, baseUrl, api, apiKey?, models? }` | `CustomServer`                        |
| `DELETE /auth/custom-servers/:id`    | —                                               | `{ ok: true }`                        |
| `POST /auth/custom-servers/:id/test` | —                                               | `ProbeResult`                         |

- `Provider`: `{ id, label, connected: boolean, authType: "oauth" | "api_key" | "custom" | "none", accountLabel: string | null, maskedKey: string | null }`.
- `ProbeResult`: `{ ok: boolean, status: number | null, detail: string, modelsCount?: number }`. A failed upstream probe is a result, not an HTTP error.
- `OAuthSession`: `{ sessionId, providerId, status: "running" | "completed" | "failed" | "cancelled" | "expired", url?, userCode?, outputTail }`. Use `sessionId` for lookup and cancellation.
- The bundled engine supports Gemini API keys, but currently does not offer a Gemini OAuth login.
- `CustomServer`: `{ id, name, baseUrl: string | null, api: "openai-compatible" | "anthropic-compatible" | "ollama", models: CustomModel[] }`.
- `CustomModel`: `{ id, name?, reasoning?: boolean, contextWindow?: number, maxTokens?: number }`.

Fields without a specified scalar type are strings. Neither raw API keys nor
OAuth tokens are returned.

## Model routing

| Method and path       | Request                            | Response                                              |
| --------------------- | ---------------------------------- | ----------------------------------------------------- |
| `GET /models/routing` | Optional query `forceRefresh=true` | `Routing & { models: Model[], modelsError?: string }` |
| `PUT /models/routing` | `Routing`                          | `Routing`                                             |

- `Routing`: optional `profiles` (object of objects), `categories` and `agents`
  (object maps whose values are strings, objects, or null), `activeProfile` and
  `defaultModel` (string or null), `favorites` (string array), and `thinkingLevel`
  (`"off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | null`).
- `Model`: `{ id, provider, name, reasoning: boolean, contextWindow?: number }`.
  The provider model slug is `${provider}/${id}`.

## Tools and engine

| Method and path       | Request                             | Response                                                               |
| --------------------- | ----------------------------------- | ---------------------------------------------------------------------- |
| `GET /tools/overview` | Optional query `projectCwd`         | `{ mcpServers: McpEntry[], skills: Skill[], extensions: Extension[] }` |
| `POST /tools/mcp`     | `McpTarget & { config: McpConfig }` | `{ scope, name, config }`                                              |
| `DELETE /tools/mcp`   | `McpTarget`                         | `{ ok: true }`                                                         |
| `GET /engine/status`  | —                                   | `EngineStatus`                                                         |
| `POST /engine/sync`   | `{ updateUpstream: boolean }`       | `EngineStatus`                                                         |

- `McpTarget`: `{ scope: "global" | "project", projectCwd?, name }`; `projectCwd`
  is an absolute existing directory and is required for project scope.
- `McpConfig`: `{ type?: "stdio", command, args?: string[], cwd?, env?: Record<string, string>, disabled?: boolean }`
  or `{ type?: "http" | "sse" | "streamable-http", url, headers?: Record<string, string>, disabled?: boolean }`.
- `McpEntry`: `{ name, scope, source: "omo" | "claude" | "project", config }`.
  Responses redact argument, environment and header values and show only a URL's origin.
- `Skill`: `{ name, path, source: "omo" | "user" | "project" | "plugin" }`.
  `Extension`: `{ name, path }`.
- `EngineStatus`: `{ binaryPath, version: string | null, available: boolean, syncing: boolean, manifest: object }`.

## Memory

| Method and path       | Request                      | Response                                 |
| --------------------- | ---------------------------- | ---------------------------------------- |
| `GET /memory/stores`  | —                            | `Array<{ id, name, kind: "omo"           | "friday", root }>` |
| `GET /memory/tree`    | Query `storeId`              | `Array<{ path, type: "directory"         | "file" }>`         |
| `GET /memory/file`    | Query `storeId`, `path`      | `{ path, content }`                      |
| `PUT /memory/file`    | `{ storeId, path, content }` | `{ path }`                               |
| `GET /memory/search`  | Query `storeId`, `query`     | `Array<{ path, line: number, snippet }>` |
| `GET /memory/history` | Query `storeId`              | `Array<{ hash, date, author, subject }>` |

File paths are relative to the store and must name a Markdown file. Search
line numbers are one-based; history returns up to 20 commits.

## Computer use

| Method and path              | Request            | Response            |
| ---------------------------- | ------------------ | ------------------- |
| `GET /computer-use/status`   | —                  | `ComputerUseStatus` |
| `PUT /computer-use/gates`    | Partial `Gates`    | `ComputerUseStatus` |
| `POST /computer-use/session` | `{ action: "start" | "pause"             | "resume" | "stop" | "capture" | "approve" | "deny", goal?, note? }` | `ComputerUseStatus` |

- `Gates`: `{ confirm2FA: boolean, confirmPayment: boolean, confirmDestructive: boolean, pauseOnSecureInput: boolean }`.
- `ComputerUseStatus`: `{ permissions, safetyGates: Gates, session, actionLog, screenshotDataUrl: string | null }`.
- `permissions`: `screenRecording`, `accessibility` and `microphone`; each is
  `"granted" | "not_granted" | "not_determined" | "restricted" | "unsupported" | "unknown"`.
- `session`: `{ state: "idle" | "running" | "paused" | "waiting_approval", goal: string | null, pendingApproval: string | null }`.
- `actionLog`: `Array<{ action, at, note? }>`; action is a session action or
  `"approval_requested"`. Only `capture` generates a new preview; `stop` clears it.
  With `pauseOnSecureInput` enabled, an active secure-input session blocks capture
  and clears the previous preview.
