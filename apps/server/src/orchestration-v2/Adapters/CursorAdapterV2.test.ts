import * as NodeServices from "@effect/platform-node/NodeServices";
import type { LocalAgentOptions, SDKJsonValue } from "@cursor/sdk";
import { assert, describe, it } from "@effect/vitest";
import {
  CursorSettings,
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { ServerConfig, layerTest as serverConfigLayerTest } from "../../config.ts";
import * as McpProviderSession from "../../mcp/McpProviderSession.ts";
import { IdAllocatorV2, layer as idAllocatorLayer } from "../IdAllocator.ts";
import { ProviderAdapterV2RuntimePolicy } from "../ProviderAdapter.ts";
import {
  CURSOR_ASK_USER_QUESTION_INPUT_SCHEMA,
  CURSOR_ASK_USER_QUESTION_TOOL_NAME,
  CURSOR_SETTING_SOURCES,
  CursorProviderCapabilitiesV2,
  cursorMcpServers,
  cursorRuntimeAgentPolicy,
  cursorSdkModelSelection,
  cursorUserInputQuestions,
  makeCursorAgentOptions,
  makeCursorAdapterV2,
  nestedToolCallFromEnvelope,
} from "./CursorAdapterV2.ts";
import { isCursorCancellationError, loggedCursorAgentOptions } from "./CursorAgentSdk.ts";

const decodeCursorSettings = Schema.decodeEffect(CursorSettings);

describe("CursorAdapterV2", () => {
  it.effect("sends discovered skills as native slash invocations with runtime instructions", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspace = yield* fileSystem.makeTempDirectoryScoped({ prefix: "cursor-v2-skills-" });
      const skillDirectory = path.join(workspace, ".cursor", "skills", "review");
      yield* fileSystem.makeDirectory(skillDirectory, { recursive: true });
      yield* fileSystem.writeFileString(
        path.join(skillDirectory, "SKILL.md"),
        "---\nname: review\n---\nReview the changes.",
      );
      const sentMessages: Array<string> = [];
      const instanceId = ProviderInstanceId.make("cursor");
      const threadId = ThreadId.make("cursor-skills-thread");
      const modelSelection = { instanceId, model: "composer-2.5" };
      const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd: workspace,
      });
      const adapter = makeCursorAdapterV2({
        instanceId,
        settings: yield* decodeCursorSettings({}),
        environment: { HOME: workspace },
        fileSystem,
        path,
        idAllocator: yield* IdAllocatorV2,
        serverConfig: yield* ServerConfig.pipe(
          Effect.provide(serverConfigLayerTest(workspace, { prefix: "cursor-v2-skills-config-" })),
        ),
        runner: {
          assertComplete: Effect.void,
          open: () =>
            Effect.succeed({
              agentId: "native-cursor-skills",
              listMessages: Effect.succeed([]),
              close: Effect.void,
              send: (input) =>
                Effect.sync(() => {
                  sentMessages.push(
                    typeof input.message === "string" ? input.message : input.message.text,
                  );
                  return {
                    agentId: "native-cursor-skills",
                    runId: "native-cursor-run",
                    wait: Effect.succeed({
                      id: "native-cursor-run",
                      requestId: "native-request",
                      status: "finished" as const,
                      model: { id: "composer-2.5" },
                      durationMs: 1,
                    }),
                    cancel: Effect.void,
                  };
                }),
            }),
        },
      });
      const runtime = yield* adapter.openSession({
        threadId,
        providerSessionId: ProviderSessionId.make("cursor-skills-session"),
        modelSelection,
        runtimePolicy,
      });
      const providerThread = yield* runtime.ensureThread({
        threadId,
        modelSelection,
        runtimePolicy,
      });
      const now = yield* DateTime.now;
      yield* runtime.startTurn({
        threadId,
        providerThread,
        modelSelection,
        runtimePolicy,
        runId: RunId.make("cursor-skills-run"),
        runOrdinal: 1,
        providerTurnOrdinal: 1,
        attemptId: RunAttemptId.make("cursor-skills-attempt"),
        rootNodeId: NodeId.make("cursor-skills-root"),
        appThread: {
          id: threadId,
          projectId: ProjectId.make("cursor-skills-project"),
          createdBy: "user",
          creationSource: "web",
          title: "Cursor skills",
          providerInstanceId: instanceId,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: providerThread.id,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
        message: {
          messageId: MessageId.make("cursor-skills-message"),
          createdBy: "user",
          creationSource: "web",
          text: "$review this with $HOME and $missing",
          attachments: [],
        },
      });
      yield* runtime.events.pipe(
        Stream.filter((event) => event.type === "turn.terminal"),
        Stream.runHead,
      );
      assert.lengthOf(sentMessages, 1);
      assert.isTrue(sentMessages[0]!.startsWith("/review this with $HOME and $missing\n\n"));
      assert.include(sentMessages[0]!, "Cursor");
      assert.include(sentMessages[0]!, "T3 Code");
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, idAllocatorLayer))),
  );

  it.effect("fails standalone SDK transport diagnostics and sends compaction as /compress", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspace = yield* fileSystem.makeTempDirectoryScoped({ prefix: "cursor-v2-errors-" });
      const sentMessages: Array<string> = [];
      let sendCalls = 0;
      const instanceId = ProviderInstanceId.make("cursor");
      const threadId = ThreadId.make("cursor-transport-error-thread");
      const modelSelection = { instanceId, model: "composer-2.5" };
      const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd: workspace,
      });
      const adapter = makeCursorAdapterV2({
        instanceId,
        settings: yield* decodeCursorSettings({}),
        environment: { HOME: workspace },
        fileSystem,
        path,
        idAllocator: yield* IdAllocatorV2,
        serverConfig: yield* ServerConfig.pipe(
          Effect.provide(serverConfigLayerTest(workspace, { prefix: "cursor-v2-error-config-" })),
        ),
        runner: {
          assertComplete: Effect.void,
          open: () =>
            Effect.succeed({
              agentId: "native-cursor-error",
              listMessages: Effect.succeed([]),
              close: Effect.void,
              send: (input) =>
                Effect.sync(() => {
                  sendCalls += 1;
                  sentMessages.push(
                    typeof input.message === "string" ? input.message : input.message.text,
                  );
                  const runId = `native-cursor-run-${sendCalls}`;
                  return {
                    agentId: "native-cursor-error",
                    runId,
                    wait: Effect.succeed({
                      id: runId,
                      requestId: `native-request-${sendCalls}`,
                      status: "finished" as const,
                      model: { id: "composer-2.5" },
                      durationMs: 1,
                      ...(sendCalls === 1
                        ? { result: "Error: RetriableError: WritableIterable is closed" }
                        : {}),
                    }),
                    cancel: Effect.void,
                  };
                }),
            }),
        },
      });
      const runtime = yield* adapter.openSession({
        threadId,
        providerSessionId: ProviderSessionId.make("cursor-error-session"),
        modelSelection,
        runtimePolicy,
      });
      const providerThread = yield* runtime.ensureThread({
        threadId,
        modelSelection,
        runtimePolicy,
      });
      const now = yield* DateTime.now;
      const appThread = {
        id: threadId,
        projectId: ProjectId.make("cursor-error-project"),
        createdBy: "user" as const,
        creationSource: "web" as const,
        title: "Cursor transport failure",
        providerInstanceId: instanceId,
        modelSelection,
        runtimeMode: "full-access" as const,
        interactionMode: "default" as const,
        branch: null,
        worktreePath: null,
        activeProviderThreadId: providerThread.id,
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
        forkedFrom: null,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
        deletedAt: null,
      };
      yield* runtime.startTurn({
        threadId,
        providerThread,
        modelSelection,
        runtimePolicy,
        runId: RunId.make("cursor-error-run"),
        runOrdinal: 1,
        providerTurnOrdinal: 1,
        attemptId: RunAttemptId.make("cursor-error-attempt"),
        rootNodeId: NodeId.make("cursor-error-root"),
        appThread,
        message: {
          messageId: MessageId.make("cursor-error-message"),
          createdBy: "user",
          creationSource: "web",
          text: "continue",
          attachments: [],
        },
      });
      const first = yield* runtime.events.pipe(
        Stream.filter((event) => event.type === "turn.terminal"),
        Stream.runHead,
      );
      assert.isTrue(Option.isSome(first));
      if (Option.isSome(first)) {
        assert.equal(first.value.status, "failed");
        assert.equal(first.value.failure?.class, "transport_error");
      }

      assert.isDefined(runtime.compactThread);
      yield* runtime.compactThread!({
        threadId,
        providerThread,
        modelSelection,
        runtimePolicy,
        runId: RunId.make("cursor-compact-run"),
        runOrdinal: 2,
        providerTurnOrdinal: 2,
        attemptId: RunAttemptId.make("cursor-compact-attempt"),
        rootNodeId: NodeId.make("cursor-compact-root"),
        appThread,
        message: {
          messageId: MessageId.make("cursor-compact-message"),
          createdBy: "user",
          creationSource: "web",
          text: "ignored by compactThread",
          attachments: [],
        },
      });
      yield* runtime.events.pipe(
        Stream.filter((event) => event.type === "turn.terminal"),
        Stream.runHead,
      );
      assert.equal(sentMessages[1], "/compress");
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, idAllocatorLayer))),
  );

  it("maps Cursor auto and model parameters to SDK selections", () => {
    assert.deepEqual(
      cursorSdkModelSelection({
        instanceId: ProviderInstanceId.make("cursor"),
        model: "auto",
        options: [
          { id: "thinking", value: "high" },
          { id: "contextWindow", value: "1m" },
          { id: "fastMode", value: true },
        ],
      }),
      {
        id: "default",
        params: [
          { id: "thinking", value: "high" },
          { id: "context", value: "1m" },
          { id: "fast", value: "true" },
        ],
      },
    );
  });

  it("maps runtime modes to the SDK sandbox and auto-review controls", () => {
    const base = {
      interactionMode: "default" as const,
      cwd: "/tmp/cursor-adapter",
    };
    assert.deepEqual(
      cursorRuntimeAgentPolicy({
        ...base,
        runtimeMode: "full-access",
      }),
      {
        autoReview: false,
        sandboxEnabled: false,
      },
    );
    assert.deepEqual(
      cursorRuntimeAgentPolicy({
        ...base,
        runtimeMode: "auto-accept-edits",
      }),
      {
        autoReview: false,
        sandboxEnabled: true,
      },
    );
    assert.deepEqual(
      cursorRuntimeAgentPolicy({
        ...base,
        runtimeMode: "approval-required",
      }),
      {
        autoReview: true,
        sandboxEnabled: true,
      },
    );
    assert.deepEqual(
      cursorRuntimeAgentPolicy({
        ...base,
        runtimeMode: "full-access",
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly" },
      }),
      {
        autoReview: false,
        sandboxEnabled: true,
      },
    );
    assert.deepEqual(
      cursorRuntimeAgentPolicy({
        ...base,
        runtimeMode: "approval-required",
        approvalPolicy: "never",
        sandboxPolicy: { type: "dangerFullAccess" },
      }),
      {
        autoReview: false,
        sandboxEnabled: false,
      },
    );
  });

  it("advertises only capabilities exposed by the official SDK adapter", () => {
    assert.isTrue(CursorProviderCapabilitiesV2.threads.canReadThreadSnapshot);
    assert.isFalse(CursorProviderCapabilitiesV2.threads.canForkThread);
    assert.isFalse(CursorProviderCapabilitiesV2.threads.canRollbackThread);
    assert.isTrue(CursorProviderCapabilitiesV2.turns.supportsInterrupt);
    assert.isFalse(CursorProviderCapabilitiesV2.turns.supportsActiveSteering);
    assert.isTrue(CursorProviderCapabilitiesV2.turns.supportsSteeringByInterruptRestart);
    assert.isTrue(CursorProviderCapabilitiesV2.tools.supportsMcpTools);
    assert.isTrue(CursorProviderCapabilitiesV2.planning.supportsStructuredQuestions);
    assert.isTrue(CursorProviderCapabilitiesV2.subagents.supportsSubagents);
    assert.isFalse(CursorProviderCapabilitiesV2.subagents.exposesSubagentThreadIds);
    assert.equal(CursorProviderCapabilitiesV2.identity.nativeItemIds, "weak");
    assert.isFalse(CursorProviderCapabilitiesV2.approvals.supportsCommandApproval);
  });

  it("injects thread-scoped MCP credentials without logging them", () => {
    const threadId = ThreadId.make("thread-cursor-mcp");
    McpProviderSession.setMcpProviderSession({
      environmentId: EnvironmentId.make("environment-cursor-mcp"),
      threadId,
      providerSessionId: "mcp-session-cursor",
      providerInstanceId: ProviderInstanceId.make("cursor"),
      endpoint: "http://127.0.0.1:43123/mcp",
      authorizationHeader: "Bearer secret-cursor-mcp-token",
      browserToolsAvailable: true,
    });

    try {
      assert.deepEqual(cursorMcpServers(threadId), {
        "t3-code": {
          type: "http",
          url: "http://127.0.0.1:43123/mcp",
          headers: {
            Authorization: "Bearer secret-cursor-mcp-token",
          },
        },
      });

      const options = makeCursorAgentOptions({
        apiKey: "secret-cursor-api-key",
        modelSelection: {
          instanceId: ProviderInstanceId.make("cursor"),
          model: "composer-2.5",
        },
        runtimePolicy: {
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd: "/workspace",
        },
        threadId,
        customTools: {
          [CURSOR_ASK_USER_QUESTION_TOOL_NAME]: {
            description: "Ask the user a question.",
            inputSchema: CURSOR_ASK_USER_QUESTION_INPUT_SCHEMA as unknown as Record<
              string,
              SDKJsonValue
            >,
            execute: () => "",
          },
        },
      });
      assert.deepEqual(options.mcpServers, cursorMcpServers(threadId));
      assert.deepEqual(options.local?.settingSources, [...CURSOR_SETTING_SOURCES]);
      assert.deepEqual(loggedCursorAgentOptions(options).local, {
        hasCwd: true,
        autoReview: false,
        settingSources: [...CURSOR_SETTING_SOURCES],
        sandboxEnabled: false,
        enableAgentRetries: true,
        hasCustomTools: true,
      });

      const logged = JSON.stringify(loggedCursorAgentOptions(options));
      assert.notInclude(logged, "secret-cursor-api-key");
      assert.notInclude(logged, "secret-cursor-mcp-token");
    } finally {
      McpProviderSession.clearMcpProviderSession(threadId);
    }
  });

  it("recognizes direct and SDK-wrapped abort failures as cancellation", () => {
    assert.isTrue(isCursorCancellationError({ name: "AbortError" }));
    assert.isTrue(
      isCursorCancellationError({
        name: "ConnectError",
        cause: {
          name: "ConnectError",
          cause: { name: "AbortError" },
        },
      }),
    );
    assert.isFalse(isCursorCancellationError(new Error("request failed")));
    assert.isFalse(isCursorCancellationError(null));
  });

  it("projects AskUserQuestion input with explicit ids and option values", () => {
    assert.deepEqual(
      cursorUserInputQuestions({
        questions: [
          {
            id: "fork-update:orchestration-v2-engine",
            header: "Orchestration v2 engine",
            question: "Replay, drop, or assist?",
            options: [
              { label: "Replay", description: "Keep the fork version.", value: "replay" },
              { label: "Drop", description: "Take upstream.", value: "drop" },
            ],
          },
          {
            header: "Approach",
            question: "Which approach?",
            options: [{ label: "Simple" }],
            multiSelect: true,
          },
        ],
      }),
      [
        {
          id: "fork-update:orchestration-v2-engine",
          header: "Orchestration v2 engine",
          question: "Replay, drop, or assist?",
          options: [
            { label: "Replay", description: "Keep the fork version.", value: "replay" },
            { label: "Drop", description: "Take upstream.", value: "drop" },
          ],
        },
        {
          id: "Which approach?",
          header: "Approach",
          question: "Which approach?",
          options: [{ label: "Simple", description: "Simple" }],
          multiSelect: true,
        },
      ],
    );
  });

  it.effect("opens the composer question UI from the injected AskUserQuestion tool", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspace = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "cursor-v2-ask-user-",
      });
      const capturedOptions: LocalAgentOptions[] = [];
      const turnCompleted = yield* Deferred.make<void>();
      const instanceId = ProviderInstanceId.make("cursor");
      const threadId = ThreadId.make("cursor-ask-user-thread");
      const modelSelection = { instanceId, model: "composer-2.5" };
      const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd: workspace,
      });
      const adapter = makeCursorAdapterV2({
        instanceId,
        settings: yield* decodeCursorSettings({}),
        environment: { HOME: workspace },
        fileSystem,
        path,
        idAllocator: yield* IdAllocatorV2,
        serverConfig: yield* ServerConfig.pipe(
          Effect.provide(
            serverConfigLayerTest(workspace, { prefix: "cursor-v2-ask-user-config-" }),
          ),
        ),
        runner: {
          assertComplete: Effect.void,
          open: (input) =>
            Effect.sync(() => {
              if (input.options.local !== undefined) {
                capturedOptions.push(input.options.local);
              }
              return {
                agentId: "native-cursor-ask-user",
                listMessages: Effect.succeed([]),
                close: Effect.void,
                send: () =>
                  Effect.succeed({
                    agentId: "native-cursor-ask-user",
                    runId: "native-cursor-ask-user-run",
                    wait: Deferred.await(turnCompleted).pipe(
                      Effect.as({
                        id: "native-cursor-ask-user-run",
                        requestId: "native-request",
                        status: "finished" as const,
                        model: { id: "composer-2.5" },
                        durationMs: 1,
                      }),
                    ),
                    cancel: Deferred.succeed(turnCompleted, undefined).pipe(Effect.asVoid),
                  }),
              };
            }),
        },
      });
      const runtime = yield* adapter.openSession({
        threadId,
        providerSessionId: ProviderSessionId.make("cursor-ask-user-session"),
        modelSelection,
        runtimePolicy,
      });
      const providerThread = yield* runtime.ensureThread({
        threadId,
        modelSelection,
        runtimePolicy,
      });
      const now = yield* DateTime.now;
      yield* runtime.startTurn({
        threadId,
        providerThread,
        modelSelection,
        runtimePolicy,
        runId: RunId.make("cursor-ask-user-run"),
        runOrdinal: 1,
        providerTurnOrdinal: 1,
        attemptId: RunAttemptId.make("cursor-ask-user-attempt"),
        rootNodeId: NodeId.make("cursor-ask-user-root"),
        appThread: {
          id: threadId,
          projectId: ProjectId.make("cursor-ask-user-project"),
          createdBy: "user",
          creationSource: "web",
          title: "Cursor questions",
          providerInstanceId: instanceId,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: providerThread.id,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
        message: {
          messageId: MessageId.make("cursor-ask-user-message"),
          createdBy: "user",
          creationSource: "web",
          text: "Ask before choosing a collision resolution.",
          attachments: [],
        },
      });
      const askUser = capturedOptions
        .map((options) => options.customTools?.[CURSOR_ASK_USER_QUESTION_TOOL_NAME])
        .find((tool) => tool !== undefined);
      assert.isDefined(askUser);
      const questionResult = Promise.resolve(
        askUser!.execute(
          {
            questions: [
              {
                id: "fork-update:orchestration-v2-engine",
                header: "Orchestration v2 engine",
                question: "Replay, drop, or assist?",
                options: [
                  { label: "Replay", description: "Keep the fork version.", value: "replay" },
                ],
              },
            ],
          },
          { toolCallId: "tool:ask-user-1" },
        ),
      );
      const requestEvent = yield* runtime.events.pipe(
        Stream.filter(
          (event) =>
            event.type === "runtime_request.updated" && event.runtimeRequest.kind === "user_input",
        ),
        Stream.runHead,
      );
      assert.isTrue(Option.isSome(requestEvent));
      if (Option.isNone(requestEvent) || requestEvent.value.type !== "runtime_request.updated") {
        return;
      }
      const request = requestEvent.value.runtimeRequest;
      yield* runtime.respondToRuntimeRequest({
        requestId: request.id,
        answers: { "fork-update:orchestration-v2-engine": "replay" },
      });
      assert.deepEqual(yield* Effect.promise(() => questionResult), {
        cancelled: false,
        answers: { "fork-update:orchestration-v2-engine": "replay" },
      });
      yield* Deferred.succeed(turnCompleted, undefined);
      yield* runtime.events.pipe(
        Stream.filter((event) => event.type === "turn.terminal"),
        Stream.runHead,
      );
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, idAllocatorLayer))),
  );

  it("preserves failed nested read calls when Cursor omits their path", () => {
    assert.deepEqual(
      nestedToolCallFromEnvelope({
        toolCallId: "tool:failed-read",
        readToolCall: {
          args: {},
          result: { error: "File path was not provided." },
        },
      }),
      {
        callId: "tool:failed-read",
        toolCall: {
          type: "read",
          args: { path: "<unknown path>" },
          result: {
            status: "error",
            error: "File path was not provided.",
          },
        },
      },
    );
  });
});
