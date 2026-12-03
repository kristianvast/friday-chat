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

## Add-ons, tools and engine

| Method and path                | Request                                                                                | Response                                                                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /tools/overview`          | Optional query `projectCwd`                                                            | `{ mcpServers: McpEntry[], skills: Skill[], extensions: Extension[], addons: Addon[], piPackages: PiPackage[], configState: AddonConfigState }` |
| `PUT /tools/addons`            | `{ id, enabled: boolean }`                                                             | `Addon`                                                                                                                                         |
| `PUT /tools/skills`            | `{ name, source: "bundled" \| "omo" \| "user" \| "project", path?, enabled: boolean }` | `{ name, source, path?, enabled: boolean }`                                                                                                     |
| `GET /tools/packages/search`   | Optional query `query`                                                                 | `{ total: number, packages: PiPackageSearchItem[] }`                                                                                            |
| `POST /tools/packages/install` | `{ packageName, version? }`                                                            | `PiPackage`                                                                                                                                     |
| `DELETE /tools/packages`       | `{ source }`                                                                           | `{ ok: true }`                                                                                                                                  |
| `POST /tools/mcp`              | `McpTarget & { config: McpConfig }`                                                    | `{ scope, name, config }`                                                                                                                       |
| `PUT /tools/mcp/toggle`        | `McpTarget & { enabled: boolean }`                                                     | `{ scope, name, config }`                                                                                                                       |
| `DELETE /tools/mcp`            | `McpTarget`                                                                            | `{ ok: true }`                                                                                                                                  |
| `GET /engine/status`           | —                                                                                      | `EngineStatus`                                                                                                                                  |
| `POST /engine/sync`            | `{ updateUpstream: boolean }`                                                          | `EngineStatus`                                                                                                                                  |

- Every `/tools/...` route also exists under `/casual/tools/...`, where it reads and writes the
  Casual agent's folder (`~/.friday/agents/casual`) and lists no OmO add-ons or bundled skills.
- `PUT /tools/mcp/share` takes `{ name, shared: boolean }` and copies that global server, secrets
  included, into the other agent's `mcp.json` or removes it there. An entry from the agent's own
  `mcp.json` carries `shared`.
- `McpTarget`: `{ scope: "global" | "project", projectCwd?, name }`; `projectCwd`
  is an absolute existing directory and is required for project scope.
- `McpConfig`: `{ type?: "stdio", command, args?: string[], cwd?, env?: Record<string, string>, enabled?: boolean, disabled?: boolean }`
  or `{ type?: "http" | "sse" | "streamable-http", url, headers?: Record<string, string>, enabled?: boolean, disabled?: boolean }`.
  `PUT /tools/mcp/toggle` updates only `enabled` and `disabled` on the stored entry so redacted `args`, `env`, `headers`, and `url` fields are preserved.
- `McpEntry`: `{ name, scope, source: "omo" | "claude" | "project", config }`.
  Responses redact argument, environment and header values and show only a URL's origin.
- `Skill`: `{ name, path, source: "bundled" | "omo" | "user" | "project" | "plugin", enabled: boolean, toggleable: boolean }`.
  `bundled` skills (from the OmO plugin's `skills/` and `skills-conditional/`) are toggled through `~/.omo/omo.json` `disabled_skills`.
  `omo`, `user`, and `project` skills are toggled through `<agentDir>/settings.json` `skills` (`-<absolutePath>`).
  `plugin` skills (Claude Code plugin installs) are read-only (`toggleable: false`).
- `Extension`: `{ name, path }`.
- `Addon`: `{ id, name, description, group: "omo" | "engine", enabled: boolean, configKey, editable: boolean, restartRequired: true }`.
- `PiPackage`: `{ source, kind: "npm" | "git" | "local", name, version: string | null, description: string | null, installedOnDisk: boolean, resources: string[] }`.
  Installs run `npm install --prefix <agentDir>/npm --ignore-scripts --save` and record `"npm:<spec>"` in `<agentDir>/settings.json` `packages`.
- `PiPackageSearchItem`: `{ name, version, description, keywords: string[], publisher: string | null, date: string | null, npmUrl: string | null, repositoryUrl: string | null, installed: boolean }`.
  Searches the public npm registry for `keywords:pi-package`.
- `AddonConfigState`: `{ omoConfigPath, omoConfigReadOnly: boolean, agentSettingsPath, agentSettingsReadOnly: boolean }`.
  When `~/.omo/omo.jsonc` or `<agentDir>/settings.jsonc` exists, it takes precedence over `.json` in OmO/senpi, so writes to the affected `.json` file return HTTP 409 instead of silently writing an ignored file.
- `EngineStatus`: `{ binaryPath, version: string | null, available: boolean, syncing: boolean, manifest: object }`.

### Persisted add-on state and Casual/Complex coordination

Friday Add-ons writes only keys that the shipped OmO 5.1.92 + senpi runtime honours on session start (changes take effect on new sessions):

- `~/.omo/omo.json` (OmO add-ons and bundled skills):
  - `memory.enabled` (`boolean`, default `true`)
  - `computer.enabled` (`boolean`, default `true`)
  - `formatOnMutation.mode` (`"best-effort"` when enabled, `"off"` when disabled; default `"best-effort"`)
  - `telemetry.enabled` (`boolean`, default `true`)
  - `disabled_skills` (`string[]` of bundled/conditional OmO skill names)
- `<agentDir>/settings.json` (`OMO_CODING_AGENT_DIR`, default `~/.omo/agent`):
  - `disabledBuiltinExtensions` (`string[]` from proven senpi IDs: `mcp`, `codemode`, `websearch`, `look-at`, `ask-user`, `goal`, `rules`, `loop`, `hooks`, `btw`, `ttsr`)
  - `skills` (`string[]` containing `-<absolutePath>` exclusions for local `omo`/`user`/`project` skills)
  - `packages` (`string[]` of `"npm:<spec>"` entries installed under `<agentDir>/npm`)

The remaining ~30 fixed `omo-senpi` components in `oh-my-openagent/packages/omo-senpi/src/extension/component-list.ts` (`task`, `thread`, `lsp`, `ast-grep`, `ultrawork`, `ulw-loop`, `skill-pointers`, `comment-checker`, `builtin-mcps`, etc.) have no per-component key in `omo.json`, and `--omo-senpi-<name>-disabled` CLI flags are not applied by the `5.1.92` RPC binary. They are not exposed as fake toggles here. To toggle the entire OmO suite off for **Friday Casual** (vs **Friday Complex**), the engine mode switch can launch with `OMO_SENPI_DISABLED=1` without conflicting with any of the per-add-on keys above.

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
