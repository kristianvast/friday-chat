import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  CommandId,
  DEFAULT_MODEL_BY_PROVIDER,
  NonNegativeInt,
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
  OrchestratorMcpFailure,
  OrchestratorMcpThreadListResult,
  OrchestratorMcpThreadReadResult,
  OrchestratorMcpThreadInterruptResult,
  OrchestratorMcpThreadSendResult,
  OrchestratorMcpThreadWaitResult,
  ProjectId,
  PROVIDER_DISPLAY_NAMES,
  ProviderApprovalDecision,
  ProviderUserInputAnswers,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
  WS_METHODS,
  WsRpcGroup,
  type OrchestratorMcpThreadDetail,
  type OrchestratorMcpThreadListItem,
  type OrchestratorMcpThreadRun,
  type OrchestratorMcpThreadStatus,
  type OrchestratorMcpThreadTimelineItem,
  type ServerProvider,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { Argument, Command, Flag, GlobalFlag } from "effect/cli";
import { FetchHttpClient, HttpBody, HttpClient, HttpClientRequest } from "effect/http";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { RpcClient, RpcClientError, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { mcpToolSession, type McpToolSession } from "../mcp/AcpMcpStdioBridge.ts";
import { expandHomePath } from "../os-jank.ts";
import * as ProcessRunner from "../processRunner.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { unsetInheritedRepositoryEnv } from "../vcs/VcsProcess.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { serverClient, type ServerClient } from "./runningServer.ts";

/**
 * Short enough that a run which stops to ask the user something is noticed
 * soon, since `t3_thread_wait` only returns on a terminal run.
 */
const WAIT_SLICE_MS = 15_000;
const WAKE_GRACE_MS = 10_000;
const WAKE_POLL_MS = 500;
const TERMINAL_RUN_STATUSES = new Set<OrchestratorMcpThreadRun["status"]>([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
  "rolled_back",
]);
const READ_PAGE_LIMIT = 100;
const READ_ITEM_MAX_CHARS = 20_000;
const TITLE_MAX_CHARS = 80;

export class ThreadServerNotRunningError extends Schema.TaggedError<ThreadServerNotRunningError>()(
  "ThreadServerNotRunningError",
  { baseDir: Schema.String },
) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    return `No running T3 Code server uses ${this.baseDir}. Start T3 Code, then retry.`;
  }
}

export class ThreadServerUnreachableError extends Schema.TaggedError<ThreadServerUnreachableError>()(
  "ThreadServerUnreachableError",
  { origin: Schema.String, cause: Schema.Defect() },
) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    const reason = this.cause instanceof Error ? ` ${this.cause.message}` : "";
    return `Could not reach the T3 Code server at ${this.origin}.${reason}`;
  }
}

export class ThreadToolFailedError extends Schema.TaggedError<ThreadToolFailedError>()(
  "ThreadToolFailedError",
  { tool: Schema.String, detail: Schema.String },
) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    return this.detail;
  }
}

/** The server answered that it has no such tool: it predates the tool, or hides it from this session. */
class ThreadToolMissingError extends Schema.TaggedError<ThreadToolMissingError>()(
  "ThreadToolMissingError",
  { tool: Schema.String },
) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    return `This T3 Code server has no ${this.tool} tool. Update T3 Code, then retry.`;
  }
}

export class ThreadUsageError extends Schema.TaggedError<ThreadUsageError>()("ThreadUsageError", {
  detail: Schema.String,
}) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    return this.detail;
  }
}

export class ThreadProjectNotFoundError extends Schema.TaggedError<ThreadProjectNotFoundError>()(
  "ThreadProjectNotFoundError",
  { identifier: Schema.String },
) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    return `No T3 Code project matches '${this.identifier}'. Pass a project id or a path inside a project.`;
  }
}

/** Exit code 2 lets a script tell "needs a human" apart from a failed run. */
export class ThreadNeedsInputError extends Schema.TaggedError<ThreadNeedsInputError>()(
  "ThreadNeedsInputError",
  { threadId: ThreadId },
) {
  override readonly [Runtime.errorReported] = false;
  override readonly [Runtime.errorExitCode] = 2;

  override get message(): string {
    return `Thread ${this.threadId} is waiting for an answer. Use thread answer or open it in T3 Code.`;
  }
}

export class ThreadRunEndedError extends Schema.TaggedError<ThreadRunEndedError>()(
  "ThreadRunEndedError",
  { threadId: ThreadId, status: Schema.String, error: Schema.optional(Schema.String) },
) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    const reason = this.error === undefined ? "." : `: ${this.error}`;
    return `Thread ${this.threadId} stopped with status ${this.status}${reason}`;
  }
}

const ThreadCliError = Schema.Union([
  ThreadServerNotRunningError,
  ThreadServerUnreachableError,
  ThreadToolFailedError,
  ThreadToolMissingError,
  ThreadUsageError,
  ThreadProjectNotFoundError,
  ThreadNeedsInputError,
  ThreadRunEndedError,
]);
const isThreadCliError = Schema.is(ThreadCliError);

/**
 * These errors are expected outcomes for a script, so they print as one line
 * on stderr instead of the runtime's logged stack trace.
 */
export const reportThreadErrors = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isThreadCliError(error) ? Console.error(error.message) : Effect.void,
    ),
  );

const decodeFailureText = Schema.decodeUnknownOption(Schema.fromJsonString(OrchestratorMcpFailure));
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
export const printJson = (value: unknown) => Console.log(encodeJson(value));

const ToolResult = Schema.Struct({
  isError: Schema.optional(Schema.Boolean),
  structuredContent: Schema.optional(Schema.Unknown),
  content: Schema.optional(
    Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String) })),
  ),
});

const decodeToolResult = Schema.decodeUnknownEffect(ToolResult);

const ProjectListResult = Schema.Struct({
  projects: Schema.Array(
    Schema.Struct({ id: ProjectId, title: Schema.String, workspaceRoot: Schema.String }),
  ),
  nextCursor: Schema.NullOr(Schema.Int),
});

const ThreadLaunchResult = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  runId: Schema.NullOr(RunId),
});

const toolFailureDetail = (result: typeof ToolResult.Type) => {
  const text = result.content?.find((part) => part.text !== undefined)?.text ?? "";
  return Option.match(decodeFailureText(text), {
    onNone: () => text || "The tool call failed.",
    onSome: (failure) => failure.message,
  });
};

/** JSON-RPC's invalid params: the arguments failed the tool's schema. */
const INVALID_PARAMS = -32602;
const rpcErrorDetail = (error: { readonly code: number; readonly message: string }) => {
  const message = error.message.replaceAll(/\s*\n\s*/g, " ");
  return error.code === INVALID_PARAMS
    ? `The server refused the arguments: ${message}`
    : `The server refused the request: ${message}`;
};

const makeThreadTools = (session: McpToolSession, origin: string) => {
  const unexpected = (tool: string) =>
    new ThreadToolFailedError({
      tool,
      detail: `The server sent an unexpected ${tool} result. Update the t3 CLI to match the server.`,
    });
  return {
    call: Effect.fn("cli.thread.callTool")(function* <S extends Schema.Decoder<unknown>>(
      tool: string,
      args: Readonly<Record<string, unknown>>,
      schema: S,
    ): Effect.fn.Return<
      S["Type"],
      ThreadServerUnreachableError | ThreadToolFailedError | ThreadToolMissingError
    > {
      const raw = yield* session.call(tool, args).pipe(
        Effect.mapError((cause) =>
          cause.rpcError === undefined
            ? new ThreadServerUnreachableError({ origin, cause })
            : // Effect's MCP server words an unknown or hidden tool exactly this way.
              cause.rpcError.code === -32602 &&
                cause.rpcError.message === `Tool '${tool}' not found`
              ? new ThreadToolMissingError({ tool })
              : new ThreadToolFailedError({ tool, detail: rpcErrorDetail(cause.rpcError) }),
        ),
      );
      const result = yield* decodeToolResult(raw).pipe(Effect.mapError(() => unexpected(tool)));
      if (result.isError === true) {
        return yield* new ThreadToolFailedError({ tool, detail: toolFailureDetail(result) });
      }
      return yield* Schema.decodeUnknownEffect(schema)(result.structuredContent).pipe(
        Effect.mapError(() => unexpected(tool)),
      );
    }),
  };
};
export type ThreadTools = ReturnType<typeof makeThreadTools>;

/**
 * Signs in as a short-lived MCP client of the running server, the same way an
 * outside agent does, and revokes that session when the command ends.
 */
const withThreadServer = Effect.fn("cli.thread.withThreadServer")(function* <A, E, R>(
  flags: {
    readonly baseDir: Option.Option<string>;
    readonly json: boolean;
  },
  run: (origin: string) => Effect.Effect<A, E, R>,
) {
  const logLevel = yield* GlobalFlag.LogLevel;
  const config = yield* resolveCliAuthConfig(flags, logLevel, { quietLogs: flags.json });
  const minimumLogLevel = flags.json ? "Error" : config.logLevel;
  return yield* Effect.gen(function* () {
    const runtimeState = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
    if (Option.isNone(runtimeState)) {
      return yield* new ThreadServerNotRunningError({ baseDir: config.baseDir });
    }
    return yield* run(runtimeState.value.origin);
  }).pipe(
    Effect.scoped,
    Effect.provideService(References.MinimumLogLevel, minimumLogLevel),
    Effect.provide(
      EnvironmentAuth.layerRuntime.pipe(
        Layer.provide(ServerConfig.layer(config)),
        Layer.provide(Layer.succeed(References.MinimumLogLevel, minimumLogLevel)),
      ),
    ),
  );
});

const threadHostFailure = (tool: string) => (cause: unknown) =>
  new ThreadToolFailedError({
    tool,
    detail: `${tool}: ${cause instanceof Error ? cause.message : String(cause)}`,
  });

const threadHostClient = (origin: string, operate = false) =>
  serverClient(origin, [
    AuthOrchestrationReadScope,
    ...(operate ? [AuthOrchestrationOperateScope] : []),
  ]).pipe(Effect.mapError(threadHostFailure("Sign in to the server")));

const withThreadRpc = Effect.fn("cli.thread.withThreadRpc")(
  function* <A, E, R>(
    origin: string,
    http: ServerClient,
    run: (
      rpc: RpcClient.FromGroup<typeof WsRpcGroup, RpcClientError.RpcClientError>,
    ) => Effect.Effect<A, E, R>,
  ) {
    const { ticket } = yield* http.auth.webSocketTicketFor({ params: { use: "rpc" }, headers: {} });
    const socketUrl = new URL("/ws", origin);
    socketUrl.protocol = socketUrl.protocol === "https:" ? "wss:" : "ws:";
    socketUrl.searchParams.set("wsTicket", Redacted.value(ticket));
    socketUrl.searchParams.set(
      ORCHESTRATION_PROTOCOL_QUERY_PARAM,
      ORCHESTRATION_PROTOCOL_VERSION_TEXT,
    );
    return yield* RpcClient.make(WsRpcGroup).pipe(
      Effect.flatMap(run),
      Effect.provide(
        RpcClient.layerProtocolSocket({ retryTransientErrors: false }).pipe(
          Layer.provide(
            Layer.mergeAll(
              Socket.layerWebSocket(socketUrl.href, { openTimeout: "5 seconds" }).pipe(
                Layer.provide(Socket.layerWebSocketConstructorGlobal),
              ),
              RpcSerialization.layerJson,
            ),
          ),
        ),
      ),
    );
  },
  (effect) => effect.pipe(Effect.scoped, Effect.timeout("30 seconds")),
);

const readThreadSnapshot = (http: ServerClient, threadId: ThreadId) =>
  http.orchestration
    .threadBoundedSnapshot({
      params: { threadId },
      headers: { [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT },
      query: {},
    })
    .pipe(Effect.timeout("30 seconds"), Effect.mapError(threadHostFailure("Read thread snapshot")));

const readPendingRequests = Effect.fn("cli.thread.readPendingRequests")(function* (
  http: ServerClient,
  threadId: ThreadId,
) {
  const { projection } = yield* readThreadSnapshot(http, threadId);
  const items = new Map(
    projection.turnItems.flatMap((item) =>
      item.type === "user_input_request" || item.type === "approval_request"
        ? [[item.requestId, item] as const]
        : [],
    ),
  );
  const runs = new Map(projection.nodes.map((node) => [node.id, node.runId] as const));
  return projection.runtimeRequests
    .filter((request) => request.status === "pending")
    .map((request) => {
      const item = items.get(request.id);
      const runId = item?.runId ?? runs.get(request.nodeId) ?? null;
      const body =
        request.kind === "user_input"
          ? {
              kind: request.kind,
              questions:
                item?.type === "user_input_request"
                  ? item.questions.map((question) => ({
                      ...question,
                      multiSelect: question.multiSelect ?? false,
                    }))
                  : [],
            }
          : {
              kind: request.kind,
              summary:
                item?.type === "approval_request"
                  ? item.prompt?.trim() || item.reason?.trim() || `Approve ${request.kind}`
                  : `Pending ${request.kind.replaceAll("_", " ")}`,
            };
      return {
        runId,
        responseCapability: request.responseCapability,
        detail: { requestId: request.id, ...body },
      };
    });
});

type PendingRequest = Effect.Success<ReturnType<typeof readPendingRequests>>[number]["detail"];

const printPendingRequests = (requests: ReadonlyArray<PendingRequest>) =>
  Effect.forEach(
    requests,
    (request) =>
      Effect.gen(function* () {
        yield* Console.log(`\n${request.requestId} (${request.kind})`);
        if ("summary" in request) {
          yield* Console.log(`  ${request.summary}`);
          return;
        }
        for (const question of request.questions) {
          yield* Console.log(`  ${question.header} [${question.id}]: ${question.question}`);
          for (const option of question.options) {
            yield* Console.log(`    ${option.label}: ${option.description}`);
          }
        }
      }),
    { discard: true },
  );

export const withThreadTools = Effect.fn("cli.thread.withThreadTools")(function* <A, E, R>(
  flags: {
    readonly baseDir: Option.Option<string>;
    readonly json: boolean;
    readonly clientLabel?: string;
  },
  run: (tools: ThreadTools, origin: string) => Effect.Effect<A, E, R>,
) {
  return yield* withThreadServer(
    flags,
    Effect.fnUntraced(function* (origin) {
      const environmentAuth = yield* EnvironmentAuth.EnvironmentAuth;
      const issued = yield* Effect.acquireRelease(
        environmentAuth.issueMcpClientSession({
          label: flags.clientLabel ?? "t3 thread cli",
          // The CLI runs as the machine's owner. New threads still start at
          // the project's default mode, never at this ceiling by default.
          access: "full-access",
          peerLink: false,
          client: { deviceType: "bot" },
        }),
        (session) =>
          environmentAuth.revokeSession(session.sessionId).pipe(Effect.ignore({ log: true })),
      );
      const session = yield* mcpToolSession({
        endpoint: new URL("/mcp", origin).href,
        authorization: `Bearer ${issued.token}`,
        clientName: "t3-thread-cli",
      }).pipe(Effect.mapError((cause) => new ThreadServerUnreachableError({ origin, cause })));
      return yield* run(makeThreadTools(session, origin), origin);
    }),
  );
});

const readMessageArgument = Effect.fn("cli.thread.readMessage")(function* (argument: string) {
  const text =
    argument === "-"
      ? yield* Stdio.Stdio.pipe(
          Effect.flatMap((stdio) => stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)),
        )
      : argument;
  if (text.trim().length === 0) {
    return yield* new ThreadUsageError({ detail: "The message is empty." });
  }
  return text;
});

const listAllProjects = Effect.fn("cli.thread.listAllProjects")(function* (tools: ThreadTools) {
  const projects: Array<(typeof ProjectListResult.Type)["projects"][number]> = [];
  let cursor: number | null = 0;
  while (cursor !== null) {
    const page: typeof ProjectListResult.Type = yield* tools.call(
      "t3_project_list",
      { cursor, limit: 100 },
      ProjectListResult,
    );
    projects.push(...page.projects);
    cursor = page.nextCursor;
  }
  return projects;
});

/** The checkouts of the git repository at `directory`, or none outside a repository. */
const listGitCheckouts = Effect.fn("cli.thread.listGitCheckouts")(function* (directory: string) {
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const env = unsetInheritedRepositoryEnv(process.env, yield* HostProcess.Platform);
  const list = (args: ReadonlyArray<string>) =>
    processRunner
      .run({
        command: "git",
        args: ["worktree", "list", "--porcelain", ...args],
        cwd: directory,
        env,
      })
      .pipe(
        Effect.option,
        Effect.map((result) =>
          Option.isSome(result) && result.value.code === 0 ? result.value.stdout : undefined,
        ),
      );
  // Pre-2.36 Git rejects worktree list -z; normalize its line output to NUL records.
  const stdout = (yield* list(["-z"])) ?? (yield* list([]))?.replaceAll("\n", "\0") ?? "";
  return stdout.split("\0\0").flatMap((record) => {
    const [first = "", ...attributes] = record.split("\0");
    const prunable = attributes.some((attribute) => attribute.startsWith("prunable"));
    return first.startsWith("worktree ") && !attributes.includes("bare") && !prunable
      ? [first.slice("worktree ".length)]
      : [];
  });
});

/**
 * A project id, or a path inside a project's folder (deepest project wins).
 * A path inside a git worktree resolves as the same path in the repository's
 * other checkouts.
 */
export const resolveProject = Effect.fn("cli.thread.resolveProject")(function* (
  tools: ThreadTools,
  identifier: string,
) {
  const projects = yield* listAllProjects(tools);
  const byId = projects.find((project) => project.id === identifier);
  if (byId !== undefined) return byId;

  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  // Stored roots keep the path the project was added with, which may pass
  // through a symlink (macOS /tmp), so both sides compare as real paths.
  const realPath = (value: string) =>
    fileSystem.realPath(value).pipe(Effect.orElseSucceed(() => value));
  const requestedPath = path.resolve(
    yield* HostProcess.WorkingDirectory,
    yield* expandHomePath(identifier),
  );
  const resolveExisting = (value: string) =>
    fileSystem.realPath(value).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined),
      Effect.orElseSucceed(() => value),
    );
  const resolvedTarget = yield* resolveExisting(requestedPath);
  const target = resolvedTarget ?? requestedPath;
  const roots = yield* Effect.forEach(projects, (project) =>
    Effect.map(resolveExisting(project.workspaceRoot), (resolved) => ({
      project,
      root: resolved ?? project.workspaceRoot,
      absent: resolved === undefined,
    })),
  );
  const contains = (root: string, candidate: string) => {
    const relative = path.relative(root, candidate);
    return (
      relative === "" ||
      (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    );
  };
  const containingRoots = (candidate: string, originalPath?: string) => {
    // Projects can register the same directory through separate symlinks.
    const matchingPathLength = (root: string) =>
      originalPath !== undefined && contains(root, originalPath) ? root.length : 0;
    return roots
      .filter(({ root }) => contains(root, candidate))
      .toSorted(
        (left, right) =>
          right.root.length - left.root.length ||
          matchingPathLength(right.project.workspaceRoot) -
            matchingPathLength(left.project.workspaceRoot),
      );
  };

  const containingMatch = containingRoots(target, requestedPath)[0];
  if (resolvedTarget !== undefined && containingMatch !== undefined) return containingMatch.project;
  const projectNotFound = () => new ThreadProjectNotFoundError({ identifier });
  const statIfExists = (value: string) =>
    fileSystem.stat(value).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined),
      Effect.mapError(projectNotFound),
    );
  // Git needs an existing cwd, so a path that doesn't exist yet resolves
  // through its nearest existing ancestor.
  let existing = target;
  let info = yield* statIfExists(existing);
  while (info === undefined) {
    const parent = path.dirname(existing);
    if (parent === existing) return yield* projectNotFound();
    existing = parent;
    info = yield* statIfExists(existing);
  }
  let gitDirectory = info.type === "File" ? path.dirname(target) : target;
  let checkoutTarget = target;
  if (resolvedTarget === undefined || existing !== target) {
    if (existing !== target && info.type !== "Directory") return yield* projectNotFound();
    gitDirectory = yield* realPath(existing);
    checkoutTarget = path.join(gitDirectory, path.relative(existing, target));
    if (info.type === "File") gitDirectory = path.dirname(gitDirectory);
    const canonical = containingRoots(checkoutTarget, requestedPath)[0];
    if (canonical !== undefined) {
      // A registration whose own root is absent only matches by spelling; keep it unless the
      // canonical match is closer.
      const depth = (root: string, candidate: string) => {
        const relative = path.relative(root, candidate);
        return relative === "" ? 0 : relative.split(path.sep).length;
      };
      return containingMatch?.absent &&
        depth(containingMatch.root, target) <= depth(canonical.root, checkoutTarget)
        ? containingMatch.project
        : canonical.project;
    }
  }
  if (containingMatch?.absent) return containingMatch.project;
  const listed = yield* listGitCheckouts(gitDirectory).pipe(
    Effect.flatMap((paths) => Effect.forEach(paths, realPath)),
    Effect.provide(ProcessRunner.layer),
  );
  const ownCheckout = listed
    .filter((checkout) => contains(checkout, checkoutTarget))
    .toSorted((left, right) => right.length - left.length)[0];
  if (ownCheckout === undefined) {
    return yield* projectNotFound();
  }
  const relative = path.relative(ownCheckout, checkoutTarget);
  const matches = new Map<ProjectId, (typeof projects)[number]>();
  for (const checkout of listed) {
    if (checkout === ownCheckout) continue;
    const checkoutMatches = containingRoots(path.join(checkout, relative));
    const deepestLength = checkoutMatches[0]?.root.length;
    for (const { project, root } of checkoutMatches) {
      if (root.length !== deepestLength) break;
      matches.set(project.id, project);
    }
  }
  const [match, ...others] = matches.values();
  if (match === undefined) {
    return yield* projectNotFound();
  }
  if (others.length > 0) {
    const names = [match, ...others].map((project) => `${project.title} (${project.id})`);
    return yield* new ThreadUsageError({
      detail: `'${identifier}' is in a git worktree shared by several projects: ${names.join(", ")}. Pass a project id instead.`,
    });
  }
  return match;
});

/** Every item on a timeline view, oldest first. */
const readTimeline = Effect.fn("cli.thread.readTimeline")(function* (
  tools: ThreadTools,
  threadId: ThreadId,
  view: "messages" | "activity",
) {
  const items: Array<OrchestratorMcpThreadTimelineItem> = [];
  let afterPosition: number | null = -1;
  let page: OrchestratorMcpThreadReadResult;
  do {
    page = yield* tools.call(
      "t3_thread_read",
      {
        threadId,
        view,
        limit: READ_PAGE_LIMIT,
        maxCharsPerItem: READ_ITEM_MAX_CHARS,
        runLimit: 1,
        afterPosition,
      },
      OrchestratorMcpThreadReadResult,
    );
    items.push(...page.items);
    afterPosition = page.nextPosition;
  } while (page.hasMore && afterPosition !== null);
  return { thread: page.thread, items };
});

/**
 * The latest `count` user and assistant messages, oldest first. Positions
 * count every timeline item, so the read starts near the end and widens
 * backward only while tool and plan items leave too few messages.
 */
export const readLatestMessages = Effect.fn("cli.thread.readLatestMessages")(function* (
  tools: ThreadTools,
  threadId: ThreadId,
  count: number,
) {
  let { thread } = yield* tools.call(
    "t3_thread_read",
    { threadId, limit: 1, runLimit: 1 },
    OrchestratorMcpThreadReadResult,
  );
  let messages: Array<OrchestratorMcpThreadTimelineItem> = [];
  // The newest window has no upper bound, so items added since the first
  // read are still shown.
  let before: number | undefined;
  let start = thread.itemCount;
  let span = Math.max(count, READ_PAGE_LIMIT);
  do {
    const end = before;
    start = Math.max(0, start - span);
    const window: Array<OrchestratorMcpThreadTimelineItem> = [];
    let afterPosition = start - 1;
    let page: OrchestratorMcpThreadReadResult;
    do {
      page = yield* tools.call(
        "t3_thread_read",
        {
          threadId,
          view: "messages",
          limit: READ_PAGE_LIMIT,
          maxCharsPerItem: READ_ITEM_MAX_CHARS,
          runLimit: 1,
          afterPosition,
        },
        OrchestratorMcpThreadReadResult,
      );
      window.push(
        ...page.items.filter(
          (item) =>
            (item.type === "user_message" || item.type === "assistant_message") &&
            (end === undefined || item.position < end),
        ),
      );
      afterPosition = page.nextPosition ?? Number.POSITIVE_INFINITY;
    } while (page.hasMore && afterPosition < (end ?? Number.POSITIVE_INFINITY) - 1);
    // Only the first read carries pull request previews; later pages omit them.
    thread = Object.assign({}, thread, page.thread);
    // A window can hold the whole --messages count, too many to spread as arguments.
    messages = window.concat(messages);
    before = start;
    span *= 2;
  } while (messages.length < count && start > 0);
  return { thread, messages: messages.slice(Math.max(0, messages.length - count)) };
});

/** Item text past the read's per-item cap. */
const readFullText = Effect.fn("cli.thread.readFullText")(function* (
  tools: ThreadTools,
  threadId: ThreadId,
  item: OrchestratorMcpThreadTimelineItem,
) {
  let text = item.text ?? "";
  let nextTextOffset = item.textTruncated ? (item.nextTextOffset ?? null) : null;
  while (nextTextOffset !== null) {
    const page = yield* tools.call(
      "t3_thread_read",
      {
        threadId,
        itemId: item.itemId,
        textOffset: nextTextOffset,
        runLimit: 1,
        maxCharsPerItem: READ_ITEM_MAX_CHARS,
      },
      OrchestratorMcpThreadReadResult,
    );
    const chunk = page.items.find((candidate) => candidate.itemId === item.itemId);
    if (chunk === undefined) break;
    text += chunk.text ?? "";
    nextTextOffset = chunk.textTruncated ? (chunk.nextTextOffset ?? null) : null;
  }
  return text;
});

const runResultText = Effect.fn("cli.thread.runResultText")(function* (
  tools: ThreadTools,
  threadId: ThreadId,
  runId: RunId,
  type: "assistant_message" | "error",
) {
  const { items } = yield* readTimeline(
    tools,
    threadId,
    type === "assistant_message" ? "messages" : "activity",
  );
  const own = items.filter((candidate) => candidate.runId === runId && candidate.type === type);
  const final = own.filter((candidate) => candidate.phase === "final_answer");
  const answer = final.length > 0 ? final : own.slice(-1);
  if (answer.length === 0) return null;
  const texts = yield* Effect.forEach(answer, (item) => readFullText(tools, threadId, item));
  return texts.join("\n\n");
});

/** The latest run's last error once it ended without completing, else null. */
export const latestRunError = Effect.fn("cli.thread.latestRunError")(function* (
  tools: ThreadTools,
  thread: Pick<OrchestratorMcpThreadDetail, "threadId" | "status" | "latestRunId">,
) {
  const { status, latestRunId } = thread;
  if (latestRunId === null || status === "idle" || status === "completed") return null;
  if (!TERMINAL_RUN_STATUSES.has(status)) return null;
  return yield* runResultText(tools, thread.threadId, latestRunId, "error");
});

type WaitOutcome =
  | {
      readonly type: "ended";
      readonly runId: RunId | null;
      readonly status: OrchestratorMcpThreadStatus;
      readonly output?: Schema.Json;
    }
  | { readonly type: "needs_input" };

/**
 * Whether the thread has nothing left to do: no active run and no delegated
 * or background work. Only then is the work a later wait settles on this
 * send's own.
 */
const threadIsIdle = Effect.fn("cli.thread.threadIsIdle")(function* (
  tools: ThreadTools,
  threadId: ThreadId,
) {
  const waited = yield* tools.call(
    "t3_thread_wait",
    { threadId, timeoutMs: 1, untilDelegatedWorkSettled: true },
    OrchestratorMcpThreadWaitResult,
  );
  return !waited.timedOut;
});

/**
 * The runs after `runId`, and whether one holds a message someone sent.
 * Background work wakes a run with a notification, never a user message, so
 * such a run is another request and its reply is not this one's.
 */
const runsAfter = Effect.fn("cli.thread.runsAfter")(function* (
  tools: ThreadTools,
  threadId: ThreadId,
  runId: RunId,
) {
  const { recentRuns } = yield* tools.call(
    "t3_thread_read",
    { threadId, limit: 1, runLimit: 50 },
    OrchestratorMcpThreadReadResult,
  );
  const own = recentRuns.find((run) => run.runId === runId);
  if (own === undefined) return { later: [], sent: true };
  const later = recentRuns.filter((run) => run.ordinal > own.ordinal);
  if (later.length === 0) return { later, sent: false };
  const { items } = yield* readTimeline(tools, threadId, "messages");
  const sent = items.some(
    (item) => item.type === "user_message" && later.some((run) => run.runId === item.runId),
  );
  return { later, sent };
});

/**
 * Waits for this exact run, following a restart to its continuation, so a
 * message another client sends meanwhile cannot stand in for its result.
 * With `followWakes`, a completed run is followed further to the runs its
 * background work wakes, as long as no one else sends to the thread.
 */
export const waitForRun = Effect.fn("cli.thread.waitForRun")(function* (
  tools: ThreadTools,
  threadId: ThreadId,
  runId: RunId,
  followWakes = false,
) {
  const waitSlice = (timeoutMs: number, untilDelegatedWorkSettled?: true) =>
    tools.call(
      "t3_thread_wait",
      {
        threadId,
        runId,
        timeoutMs,
        ...(untilDelegatedWorkSettled ? { untilDelegatedWorkSettled } : {}),
      },
      OrchestratorMcpThreadWaitResult,
    );
  const ended = (waited: OrchestratorMcpThreadWaitResult) =>
    ({
      type: "ended",
      runId: waited.runId,
      status: waited.status,
      ...(waited.output === undefined ? {} : { output: waited.output }),
    }) satisfies WaitOutcome;
  const ownRun = Effect.gen(function* () {
    while (true) {
      const waited = yield* waitSlice(WAIT_SLICE_MS);
      if (!waited.timedOut) return ended(waited);
      // A pending request on this run, or on an earlier run this one is queued
      // behind, blocks it until someone answers.
      const { thread } = yield* tools.call(
        "t3_thread_read",
        { threadId, limit: 1, runLimit: 1 },
        OrchestratorMcpThreadReadResult,
      );
      if (thread.pendingRequestCount > 0) {
        // The count is thread-wide: if this run ended since the slice, the
        // request belongs to a later run.
        const recheck = yield* waitSlice(1);
        return recheck.timedOut ? ({ type: "needs_input" } satisfies WaitOutcome) : ended(recheck);
      }
    }
  });
  const outcome = yield* ownRun;
  if (!followWakes || outcome.type !== "ended" || outcome.status !== "completed") return outcome;
  const finalRunId = outcome.runId ?? runId;
  // A provider records the run that background work wakes only after that
  // work has ended, so the thread briefly looks settled in between.
  const wakeRunRecorded = Effect.gen(function* () {
    for (let waited = 0; waited < WAKE_GRACE_MS; waited += WAKE_POLL_MS) {
      yield* Effect.sleep(WAKE_POLL_MS);
      const after = yield* runsAfter(tools, threadId, finalRunId);
      if (after.sent) return false;
      if (after.later.length > 0) return true;
    }
    return false;
  });
  let workOutlivedRun = false;
  while (true) {
    const waited = yield* waitSlice(WAIT_SLICE_MS, true);
    // `resultRun` is the thread's latest finished run, whoever sent it.
    const result = waited.timedOut ? undefined : waited.resultRun;
    // A later run can submit the result the asked run owes, so read it again.
    const settled = waited.output === undefined ? outcome : { ...outcome, output: waited.output };
    const after = yield* runsAfter(tools, threadId, finalRunId);
    if (after.sent) return settled;
    if (!waited.timedOut) {
      if (result !== undefined && after.later.some((run) => run.runId === result.runId)) {
        // A run that work woke was not asked for the result; the run before it holds it.
        return {
          type: "ended",
          runId: result.runId,
          status: result.status,
          ...(settled.output === undefined ? {} : { output: settled.output }),
        } satisfies WaitOutcome;
      }
      if (!workOutlivedRun) return settled;
      if (after.later.some((run) => !TERMINAL_RUN_STATUSES.has(run.status))) continue;
      if (after.later.length === 0 && (yield* wakeRunRecorded)) continue;
      return settled;
    }
    workOutlivedRun = true;
    const { thread } = yield* tools.call(
      "t3_thread_read",
      { threadId, limit: 1, runLimit: 1 },
      OrchestratorMcpThreadReadResult,
    );
    // Earlier runs have ended, so the request is on a run this one's work woke.
    if (thread.pendingRequestCount > 0) return { type: "needs_input" } satisfies WaitOutcome;
  }
});

/**
 * With --json the result always reaches stdout, so a script keeps the thread
 * id even when the run fails.
 */
const finishRun = Effect.fn("cli.thread.finishRun")(function* (
  tools: ThreadTools,
  input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly json: boolean;
    readonly followWakes: boolean;
    readonly origin: string;
  },
) {
  const outcome = yield* waitForRun(tools, input.threadId, input.runId, input.followWakes);
  const runId = outcome.type === "ended" ? (outcome.runId ?? input.runId) : input.runId;
  const status = outcome.type === "ended" ? outcome.status : "waiting";
  const pendingRequests =
    outcome.type === "needs_input"
      ? (yield* readPendingRequests(yield* threadHostClient(input.origin), input.threadId)).map(
          ({ detail }) => detail,
        )
      : undefined;
  const reply =
    status === "completed"
      ? yield* runResultText(tools, input.threadId, runId, "assistant_message")
      : null;
  const error =
    status === "completed" || status === "waiting"
      ? null
      : yield* runResultText(tools, input.threadId, runId, "error");
  if (input.json) {
    const output = outcome.type === "ended" ? outcome.output : undefined;
    yield* printJson({
      threadId: input.threadId,
      runId,
      status,
      reply,
      error,
      ...(pendingRequests === undefined ? {} : { pendingRequests }),
      ...(output === undefined ? {} : { output }),
    });
  } else if (reply !== null) {
    yield* Console.log(reply);
  } else if (pendingRequests !== undefined) {
    yield* printPendingRequests(pendingRequests);
  }
  if (outcome.type === "needs_input") {
    return yield* new ThreadNeedsInputError({ threadId: input.threadId });
  }
  if (status !== "completed") {
    return yield* new ThreadRunEndedError({
      threadId: input.threadId,
      status,
      ...(error === null ? {} : { error }),
    });
  }
});

const titleGraphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export const titleFromMessage = (message: string) => {
  const firstLine =
    message
      .trim()
      .split(/[\r\n\u2028\u2029]/, 1)[0]
      ?.trim() ?? "";
  if (firstLine.length <= TITLE_MAX_CHARS) return firstLine;
  const kept: string[] = [];
  let length = 0;
  let next = "";
  for (const { segment } of titleGraphemes.segment(firstLine)) {
    if (length + segment.length > TITLE_MAX_CHARS - 1) {
      next = segment;
      break;
    }
    kept.push(segment);
    length += segment.length;
  }
  // Some marks, such as Myanmar vowel signs, start their own grapheme; never cut one off its letter.
  while (kept.length > 0 && /^\p{M}/u.test(next)) next = kept.pop() ?? "";
  return `${kept.join("").trimEnd()}…`;
};

const launchWorkspaceStrategy = (input: {
  readonly worktree: Option.Option<string>;
  readonly branch: Option.Option<string>;
}) =>
  Option.match(input.worktree, {
    onNone: () =>
      Option.isSome(input.branch)
        ? Effect.fail(new ThreadUsageError({ detail: "--branch needs --worktree <base-ref>." }))
        : Effect.void,
    onSome: (baseRef) =>
      Effect.succeed({
        type: "worktree" as const,
        baseRef,
        ...Option.match(input.branch, { onNone: () => ({}), onSome: (branch) => ({ branch }) }),
      }),
  });

/**
 * Options are model specific, so they need an explicit model. `true` and
 * `false` become booleans because boolean options such as fastMode only match
 * a boolean.
 */
export const launchModelSelection = Effect.fn("cli.thread.launchModelSelection")(function* (input: {
  readonly provider: Option.Option<string>;
  readonly model: Option.Option<string>;
  readonly option: ReadonlyArray<string>;
}) {
  if (Option.isSome(input.provider) !== Option.isSome(input.model)) {
    return yield* new ThreadUsageError({ detail: "--provider and --model go together." });
  }
  if (Option.isNone(input.provider) || Option.isNone(input.model)) {
    if (input.option.length > 0) {
      return yield* new ThreadUsageError({ detail: "--option needs --provider and --model." });
    }
    return undefined;
  }
  const options: Array<{ readonly id: string; readonly value: string | boolean }> = [];
  for (const entry of input.option) {
    const separator = entry.indexOf("=");
    const id = separator < 0 ? "" : entry.slice(0, separator).trim();
    const value = separator < 0 ? "" : entry.slice(separator + 1).trim();
    if (id.length === 0 || value.length === 0) {
      return yield* new ThreadUsageError({ detail: `--option '${entry}' is not id=value.` });
    }
    if (options.some((option) => option.id === id)) {
      return yield* new ThreadUsageError({ detail: `--option ${id} is given more than once.` });
    }
    options.push({ id, value: value === "true" ? true : value === "false" ? false : value });
  }
  return {
    instanceId: input.provider.value,
    model: input.model.value,
    ...(options.length === 0 ? {} : { options }),
  };
});

export const providerEntries = (
  providers: ReadonlyArray<
    Pick<
      ServerProvider,
      | "instanceId"
      | "driver"
      | "displayName"
      | "enabled"
      | "status"
      | "availability"
      | "auth"
      | "models"
    >
  >,
) =>
  providers
    .filter((provider) => provider.enabled)
    .map((provider) => ({
      providerInstanceId: provider.instanceId,
      driver: provider.driver,
      displayName:
        provider.displayName ?? PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver,
      defaultModel:
        provider.models.find((model) => model.isDefault === true)?.slug ??
        (provider.models.length === 0
          ? (DEFAULT_MODEL_BY_PROVIDER[provider.driver] ?? null)
          : (provider.models.find(
              (model) => model.slug === DEFAULT_MODEL_BY_PROVIDER[provider.driver],
            )?.slug ?? null)),
      ready:
        provider.status === "ready" &&
        provider.availability !== "unavailable" &&
        provider.auth.status !== "unauthenticated",
      authStatus: provider.auth.status,
    }));

export const appDefaultModelSelection = (entries: ReturnType<typeof providerEntries>) => {
  for (const entry of entries) {
    if (entry.ready && entry.defaultModel !== null) {
      return { instanceId: entry.providerInstanceId, model: entry.defaultModel };
    }
  }
  return undefined;
};

const readProviderEntries = Effect.fn("cli.thread.readProviderEntries")(function* (
  origin: string,
  action: string,
) {
  const http = yield* threadHostClient(origin);
  const { providers } = yield* withThreadRpc(origin, http, (rpc) =>
    rpc[WS_METHODS.serverGetConfig]({}),
  ).pipe(Effect.mapError(threadHostFailure(action)));
  return providerEntries(providers);
});

export const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Print JSON instead of text."),
  Flag.withDefault(false),
);
const waitFlag = Flag.Boolean("wait").pipe(
  Flag.withDescription(
    "Wait for the agent to finish and print its reply. Exits 1 if the run fails and 2 if it waits for an answer.",
  ),
  Flag.withDefault(false),
);
const outputSchemaFlag = Flag.String("output-schema").pipe(
  Flag.withDescription(
    "File holding a JSON Schema. The agent must return data matching it; --wait --json prints it as `output`.",
  ),
  Flag.optional,
);
const decodeOutputSchema = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);
export const readOutputSchema = Effect.fn("cli.thread.readOutputSchema")(function* (
  path: Option.Option<string>,
) {
  if (Option.isNone(path)) return {};
  const fileSystem = yield* FileSystem.FileSystem;
  const usage = () =>
    new ThreadUsageError({ detail: `${path.value} does not hold a JSON Schema object.` });
  const text = yield* fileSystem
    .readFileString(yield* expandHomePath(path.value))
    .pipe(Effect.mapError(usage));
  return { outputSchema: yield* decodeOutputSchema(text).pipe(Effect.mapError(usage)) };
});
const messageArgument = Argument.String("message").pipe(
  Argument.withDescription("Message for the agent, or - to read it from stdin."),
);
const threadArgument = Argument.String("thread").pipe(Argument.withDescription("Thread id."));

const decodeThreadIdValue = Schema.decodeUnknownEffect(ThreadId);
const decodeTitle = Schema.decodeUnknownEffect(TrimmedNonEmptyString);
const decodeThreadId = (value: string) =>
  decodeThreadIdValue(value.trim()).pipe(
    Effect.mapError(() => new ThreadUsageError({ detail: `'${value}' is not a thread id.` })),
  );

const threadListCommand = Command.make("list", {
  ...projectLocationFlags,
  project: Flag.String("project").pipe(
    Flag.withDescription("Project id or a path inside the project. Defaults to this directory."),
    Flag.withDefault("."),
  ),
  json: jsonFlag,
}).pipe(
  Command.withDescription("List a project's threads, newest first."),
  Command.withHandler((flags) =>
    withThreadTools(
      flags,
      Effect.fn("cli.thread.list")(function* (tools) {
        const project = yield* resolveProject(tools, flags.project);
        const threads: Array<OrchestratorMcpThreadListItem> = [];
        let cursor: number | null = 0;
        while (cursor !== null) {
          const page: OrchestratorMcpThreadListResult = yield* tools.call(
            "t3_thread_list",
            { projectId: project.id, includeSubagents: true, limit: 100, cursor },
            OrchestratorMcpThreadListResult,
          );
          threads.push(
            ...page.threads.filter((thread) => thread.relationshipToParent !== "subagent"),
          );
          cursor = page.nextCursor;
        }
        if (flags.json) {
          return yield* printJson(threads);
        }
        for (const thread of threads) {
          yield* Console.log(`${thread.threadId}  ${thread.status.padEnd(11)}  ${thread.title}`);
        }
      }),
    ).pipe(reportThreadErrors),
  ),
);

const AttachmentUploadGrant = Schema.Struct({
  attachmentId: Schema.String,
  relativeUrl: Schema.String,
});

const uploadImages = Effect.fn("cli.thread.uploadImages")(function* (
  tools: ThreadTools,
  origin: string,
  files: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* Effect.forEach(files, (file) =>
    Effect.gen(function* () {
      const bytes = yield* fs
        .readFile(yield* expandHomePath(file))
        .pipe(Effect.mapError(() => new ThreadUsageError({ detail: `Cannot read ${file}.` })));
      const mimeType = imageMimeTypeFromBytes(bytes);
      if (!mimeType)
        return yield* new ThreadUsageError({
          detail: `${file} is not a PNG, JPEG, GIF or WebP image.`,
        });
      const name = path.basename(file);
      const grant = yield* tools.call(
        "t3_attachment_prepare_upload",
        { upload: { type: "image", name, mimeType, sizeBytes: bytes.length } },
        AttachmentUploadGrant,
      );
      const http = yield* HttpClient.HttpClient;
      yield* HttpClientRequest.post(new URL(grant.relativeUrl, origin)).pipe(
        HttpClientRequest.setBody(HttpBody.uint8Array(bytes, mimeType)),
        http.execute,
        Effect.flatMap((response) =>
          response.status < 300 ? Effect.void : Effect.fail(`HTTP ${response.status}`),
        ),
        Effect.mapError(threadHostFailure(`Upload ${name}`)),
      );
      return {
        type: "image" as const,
        id: grant.attachmentId,
        name,
        mimeType,
        sizeBytes: bytes.length,
      };
    }),
  ).pipe(Effect.provide(FetchHttpClient.layer));
});

const threadStartCommand = Command.make("start", {
  ...projectLocationFlags,
  project: Argument.String("project").pipe(
    Argument.withDescription("Project id or a path inside the project, such as ."),
  ),
  message: messageArgument,
  title: Flag.String("title").pipe(
    Flag.withDescription("Thread title. Defaults to the message's first line."),
    Flag.optional,
  ),
  generateTitle: Flag.Boolean("generate-title").pipe(
    Flag.withDescription(
      "Generate the thread's title from the message. Until it's ready, the thread shows --title or the first line.",
    ),
    Flag.withDefault(false),
  ),
  provider: Flag.String("provider").pipe(
    Flag.withDescription("Provider instance id. Pass with --model."),
    Flag.optional,
  ),
  model: Flag.String("model").pipe(
    Flag.withDescription("Model slug. Defaults to the project's default model."),
    Flag.optional,
  ),
  option: Flag.String("option").pipe(
    Flag.withDescription(
      "Model option as id=value (Codex: reasoningEffort=high; Claude: effort=high). Ids depend on the model. Repeat for more. Needs --provider and --model.",
    ),
    Flag.atLeast(0),
  ),
  worktree: Flag.String("worktree").pipe(
    Flag.withDescription(
      "Run in a new git worktree based on this branch, tag, or commit, instead of the project folder.",
    ),
    Flag.optional,
  ),
  branch: Flag.String("branch").pipe(
    Flag.withDescription("Branch name for the new worktree."),
    Flag.optional,
  ),
  image: Flag.String("image").pipe(
    Flag.withDescription("Attach an image file (PNG, JPEG, GIF or WebP). Repeat for more."),
    Flag.atLeast(0),
  ),
  outputSchema: outputSchemaFlag,
  wait: waitFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Start a thread in a project and print its id."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const message = yield* readMessageArgument(flags.message);
      const output = yield* readOutputSchema(flags.outputSchema);
      const workspaceStrategy = yield* launchWorkspaceStrategy(flags);
      const modelSelection = yield* launchModelSelection(flags);
      const title = yield* decodeTitle(
        Option.getOrElse(flags.title, () => titleFromMessage(message)),
      ).pipe(Effect.mapError(() => new ThreadUsageError({ detail: "The title is empty." })));
      yield* withThreadTools(
        flags,
        Effect.fn("cli.thread.start")(function* (tools, origin) {
          const project = yield* resolveProject(tools, flags.project);
          const attachments = yield* uploadImages(tools, origin, flags.image);
          const launch = (selection: typeof modelSelection) =>
            tools.call(
              "t3_thread_launch",
              {
                projectId: project.id,
                title,
                ...(flags.generateTitle ? { generateTitle: true } : {}),
                message,
                ...(attachments.length === 0 ? {} : { attachments }),
                ...output,
                ...(workspaceStrategy === undefined ? {} : { workspaceStrategy }),
                ...(selection === undefined ? {} : { modelSelection: selection }),
              },
              ThreadLaunchResult,
            );
          // The server picks no model for a project without a default; the app's window would.
          const launched = yield* launch(modelSelection).pipe(
            Effect.catchIf(
              (error) =>
                modelSelection === undefined &&
                error._tag === "ThreadToolFailedError" &&
                error.detail.includes("no default model"),
              (error) =>
                readProviderEntries(origin, "Read the default model").pipe(
                  Effect.map(appDefaultModelSelection),
                  Effect.flatMap((selection) =>
                    selection === undefined ? Effect.fail(error) : launch(selection),
                  ),
                ),
            ),
          );
          if (flags.wait && launched.runId !== null) {
            if (!flags.json) yield* Console.error(`Thread ${launched.threadId}`);
            return yield* finishRun(tools, {
              threadId: launched.threadId,
              runId: launched.runId,
              json: flags.json,
              followWakes: true,
              origin,
            });
          }
          yield* flags.json ? printJson(launched) : Console.log(launched.threadId);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const threadSendCommand = Command.make("send", {
  ...projectLocationFlags,
  thread: threadArgument,
  message: messageArgument,
  outputSchema: outputSchemaFlag,
  wait: waitFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "Send a message to a thread. A busy thread gets it as its next turn; nothing is interrupted.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const threadId = yield* decodeThreadId(flags.thread);
      const message = yield* readMessageArgument(flags.message);
      const output = yield* readOutputSchema(flags.outputSchema);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.thread.send")(function* (tools, origin) {
          // Work already running when this is sent is not this message's to wait for.
          const followWakes = flags.wait ? yield* threadIsIdle(tools, threadId) : false;
          const sent = yield* tools.call(
            "t3_thread_send",
            { threadId, message, mode: "queue", ...output },
            OrchestratorMcpThreadSendResult,
          );
          if (flags.wait) {
            return yield* finishRun(tools, {
              threadId,
              runId: sent.runId,
              json: flags.json,
              followWakes,
              origin,
            });
          }
          yield* flags.json
            ? printJson(sent)
            : Console.log(sent.delivery === "queued" ? "Queued." : "Sent.");
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const threadStopCommand = Command.make("stop", {
  ...projectLocationFlags,
  thread: threadArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "Stop a thread as its Stop button does: interrupt its turn, hold queued messages and stop its delegated tasks.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const threadId = yield* decodeThreadId(flags.thread);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.thread.stop")(function* (tools) {
          const stopped = yield* tools.call(
            "t3_thread_interrupt",
            { threadId, stop: true },
            OrchestratorMcpThreadInterruptResult,
          );
          yield* flags.json
            ? printJson(stopped)
            : Console.log(stopped.status === "no_active_run" ? "Nothing was running." : "Stopped.");
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const threadShowCommand = Command.make("show", {
  ...projectLocationFlags,
  thread: threadArgument,
  messages: Flag.Int("messages").pipe(
    Flag.withSchema(NonNegativeInt),
    Flag.withDescription("How many of the latest messages to print."),
    Flag.withDefault(10),
  ),
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show a thread's state and its latest messages."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const threadId = yield* decodeThreadId(flags.thread);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.thread.show")(function* (tools, origin) {
          const { thread, messages: latest } = yield* readLatestMessages(
            tools,
            threadId,
            flags.messages,
          );
          const messages = yield* Effect.forEach(latest, (item) =>
            readFullText(tools, threadId, item).pipe(
              Effect.map((text) => ({
                role:
                  item.type === "assistant_message"
                    ? "assistant"
                    : item.createdBy === "system"
                      ? "system"
                      : "user",
                runId: item.runId,
                text,
              })),
            ),
          );
          const error = yield* latestRunError(tools, thread);
          const pendingRequests =
            thread.pendingRequestCount > 0
              ? (yield* readPendingRequests(yield* threadHostClient(origin), threadId)).map(
                  ({ detail }) => detail,
                )
              : [];
          if (flags.json) {
            return yield* printJson({ thread, messages, error, pendingRequests });
          }
          yield* Console.log(thread.title);
          yield* Console.log(
            [thread.threadId, thread.status, `${thread.providerInstanceId}/${thread.model}`].join(
              "  ",
            ),
          );
          if (thread.worktreePath !== null) {
            yield* Console.log(`${thread.branch ?? "(no branch)"}  ${thread.worktreePath}`);
          }
          yield* printPendingRequests(pendingRequests);
          if (error !== null) {
            yield* Console.log(`Error: ${error}`);
          }
          for (const entry of messages) {
            yield* Console.log(`\n[${entry.role}]\n${entry.text}`);
          }
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const answerJson = Schema.decodeUnknownEffect(Schema.fromJsonString(ProviderUserInputAnswers));

const threadAnswerCommand = Command.make("answer", {
  ...projectLocationFlags,
  thread: threadArgument,
  request: Flag.String("request").pipe(
    Flag.withSchema(RuntimeRequestId),
    Flag.withDescription("Pending request id. May be omitted if exactly one request is open."),
    Flag.optional,
  ),
  answers: Flag.String("answers").pipe(
    Flag.withDescription(
      "JSON object keyed by question id. Use a string or a string array for selections.",
    ),
    Flag.optional,
  ),
  decision: Flag.Literals("decision", ProviderApprovalDecision.literals).pipe(Flag.optional),
  feedback: Flag.String("feedback").pipe(Flag.optional),
  wait: waitFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Answer a pending question or approval in a thread."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const threadId = yield* decodeThreadId(flags.thread);
      const answers = Option.isNone(flags.answers)
        ? undefined
        : yield* answerJson(flags.answers.value).pipe(
            Effect.mapError(
              () =>
                new ThreadUsageError({
                  detail: "--answers must be a JSON object keyed by question id.",
                }),
            ),
          );
      const decision = Option.getOrUndefined(flags.decision);
      const feedback = Option.getOrUndefined(flags.feedback);
      const respond = Effect.fn("cli.thread.answer")(function* (origin: string) {
        const http = yield* threadHostClient(origin, true);
        const pending = yield* readPendingRequests(http, threadId);
        const explicitRequest = Option.getOrUndefined(flags.request);
        const request =
          explicitRequest !== undefined
            ? pending.find(({ detail }) => detail.requestId === explicitRequest)
            : pending.length === 1
              ? pending[0]
              : undefined;
        if (request === undefined) {
          return yield* new ThreadUsageError({
            detail: Option.isSome(flags.request)
              ? `Request ${flags.request.value} is not pending on thread ${threadId}.`
              : pending.length === 0
                ? `Thread ${threadId} has no pending requests.`
                : "More than one request is pending. Use thread show and pass --request.",
          });
        }
        const {
          detail: { requestId, kind },
          runId,
          responseCapability,
        } = request;
        const response = kind === "user_input" ? { answers } : { decision, feedback };
        if (
          kind === "user_input"
            ? answers === undefined || decision !== undefined || feedback !== undefined
            : answers !== undefined || decision === undefined
        ) {
          return yield* new ThreadUsageError({
            detail:
              kind === "user_input"
                ? "User input needs --answers only."
                : "Approval needs --decision, with optional --feedback.",
          });
        }
        if (kind === "dynamic_tool_call" || kind === "auth_refresh") {
          return yield* new ThreadUsageError({
            detail: `Request kind ${kind} cannot be answered by this command.`,
          });
        }
        if (flags.wait && runId === null && responseCapability.type !== "message") {
          return yield* new ThreadUsageError({
            detail: "This request has no associated run. Omit --wait to answer it.",
          });
        }
        const commandId = CommandId.make(yield* (yield* SecureRandom.SecureRandom).uuidV4());
        const { sequence } = yield* withThreadRpc(origin, http, (rpc) =>
          rpc["orchestration.dispatchCommand"]({
            type: "runtime-request.respond",
            threadId,
            commandId,
            requestId,
            ...response,
          }),
        ).pipe(Effect.mapError(threadHostFailure("Answer pending request")));
        if (flags.wait && responseCapability.type === "message") {
          const { projection } = yield* readThreadSnapshot(http, threadId);
          const answerRun = projection.runs.find(
            (run) => run.userMessageId === `async-answer:${requestId}`,
          );
          const steered = projection.turnItems.find(
            (item) =>
              item.type === "user_message" && item.messageId === `async-answer:${requestId}`,
          );
          return { threadId, requestId, runId: answerRun?.id ?? steered?.runId ?? runId, sequence };
        }
        return { threadId, requestId, runId, sequence };
      });
      if (flags.wait) {
        return yield* withThreadTools(
          flags,
          Effect.fnUntraced(function* (tools, origin) {
            const { runId } = yield* respond(origin);
            if (runId === null)
              return yield* new ThreadUsageError({
                detail: "The answer was recorded, but there is no run to wait for.",
              });
            yield* finishRun(tools, {
              threadId,
              runId,
              origin,
              json: flags.json,
              followWakes: true,
            });
          }),
        );
      }
      const result = yield* withThreadServer(flags, respond);
      yield* flags.json ? printJson(result) : Console.log(`Answered ${result.requestId}.`);
    }).pipe(reportThreadErrors),
  ),
);

const threadMarkCommand = (name: "read" | "unread") =>
  Command.make(name, { ...projectLocationFlags, thread: threadArgument }).pipe(
    Command.withDescription(`Mark a thread ${name}.`),
    Command.withHandler((flags) =>
      Effect.gen(function* () {
        const threadId = yield* decodeThreadId(flags.thread);
        yield* withThreadTools(
          flags,
          Effect.fn("cli.thread.mark")(function* (tools) {
            yield* tools.call(
              "t3_thread_organize",
              { threadId, action: name === "read" ? "mark_read" : "mark_unread" },
              Schema.Unknown,
            );
          }),
        );
      }).pipe(reportThreadErrors),
    ),
  );

const threadProvidersCommand = Command.make("providers", {
  ...projectLocationFlags,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List enabled provider instances, their default model, and readiness."),
  Command.withHandler((flags) =>
    withThreadServer(
      flags,
      Effect.fnUntraced(function* (origin) {
        const entries = yield* readProviderEntries(origin, "List providers");
        if (flags.json) return yield* printJson(entries);
        for (const entry of entries) {
          yield* Console.log(
            `${entry.providerInstanceId}  ${entry.displayName}  ${entry.defaultModel ?? "-"}  ${entry.ready ? "ready" : "not ready"}`,
          );
        }
      }),
    ).pipe(reportThreadErrors),
  ),
);

export const threadCommand = Command.make("thread").pipe(
  Command.withDescription("Start, message, read, and answer threads on the running server."),
  Command.withSubcommands([
    threadListCommand,
    threadStartCommand,
    threadSendCommand,
    threadStopCommand,
    threadShowCommand,
    threadAnswerCommand,
    threadMarkCommand("read"),
    threadMarkCommand("unread"),
    threadProvidersCommand,
  ]),
);
