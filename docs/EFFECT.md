# Effect v4 conventions

Loadpath runs on `effect@4.1.7`. In this version the core library holds Schema, Context and Layer, Stream, PubSub, Queue, `effect/process`, FileSystem and Path. Most code today uses Effect only for Schema plus `Effect.runPromise` at the edges, while 41 files still use throw/try and hand-rolled `T | {problem}` unions. Each quality wave moves its code onto the conventions below. Check API details against the v4 docs through Context7 (`/websites/effect_website_v4`), not from memory. The v3 names (`Context.Tag`, `Effect.Service`, `Either`, `catchAll`) are gone.

## Errors

- Domain errors are `Schema.TaggedError` classes, one per code in `LOADPATH_ERROR_CODES`, in contracts. Each carries `message` and `fix`. `ERROR_RETRY` is keyed by `_tag`. The wire form (`LoadpathErrorReply`) is that error's schema encoding, so there is no hand-built mapping layer.
- A fallible step returns `Effect<A, LoadpathError>`, or `Result<A, LoadpathError>` when it is pure and synchronous. Never `T | undefined`, `T | string`, `T | {problem}`, or a `"_tag" in x` probe.
- Recover with `Effect.catchTag`/`catchTags`. Throwing is only for bugs, which surface as defects.
- No try/catch inside Effect code. Wrap foreign promises once at the edge with `Effect.tryPromise({try, catch: (e) => new SomeError(...)})`.

## Services and layers

- An external capability is a `Context.Service` class with a `static layer`. The capabilities are: the tool resolver, process runner, mesher, solver, file system, clock, and blob store.
- The session core (`@loadpath/session-core`) depends on service interfaces only. The server provides Node layers (`apps/server/src/node-layers.ts`); the web demo provides in-memory layers (`apps/web/src/client/mock/demo-layers.ts`). Both run the same session code.
- Tool paths are a service value given to the layer (W2-tools-env), never `process.env` read deep inside.
- Tests swap layers (`Layer.succeed(Service, fake)`) instead of monkey-patching or using env vars. Use `@effect/vitest` (`it.effect`).

## Functions

- Write service methods and named operations with `Effect.fn("Module.name")(function* (...) { ... })` so they get spans and readable traces. Use `Effect.fnUntraced` only on measured hot paths.
- Pure domain code (study apply, verdict, formatting, plot and report models) stays plain functions returning values or `Result`, not Effects. Effect is for I/O, concurrency and dependencies.

## Processes (ccx, gmsh, Python helper)

- Run them through `effect/process` (`ChildProcess` plus `ChildProcessSpawner`), with `NodeChildProcessSpawner.layer` from `@effect/platform-node` pinned to 4.1.7. The process belongs to a `Scope`, so interruption kills it. This replaces both hand-written spawn/timeout/abort helpers, their `running` sets and their `process.on("exit")` handlers.
- Timeouts use `Effect.timeoutOption`/`timeout` and map to the specific tagged error: an import timeout is distinct from a solve timeout.
- Memory is capped the same way for every tool child: `runProcess` samples the footprint of its process group about once a second (the `Os` footprint probe: phys_footprint on macOS, which counts compressed and swapped memory) and kills it past its cap with `MemoryLimitExceeded`. The cap is the machine's (`ToolMemory`, three quarters of RAM, less on a busy machine); a caller may only lower it (`memoryLimitBytes`; the mesher uses three times its estimate). Product code may not import `node:child_process` (oxlint), so nothing spawns around it.
- Cancellation means fiber interruption. `study.cancel` interrupts the job fiber, and AbortSignal exists only at the outermost Promise boundary.
- Promise work that takes that signal runs through `untilSettled` (`@loadpath/tools`), which waits for the promise after aborting it. `Effect.promise` and `Effect.tryPromise` abort without waiting, so an interruption would finish while tool processes still run; a source test bans them with a signal.

## Concurrency and jobs

- A long job runs as a forked fiber held in one `JobState`. Callers that attach await it through a `Deferred`. Exclusive work goes through `Semaphore`; the per-workdir lock in the solver is already one.
- Progress is a `PubSub` of typed events. Session events, MCP progress notifications and the CLI spinner each subscribe; none of them keep their own copy of the state.
- Snapshot state that subscribers watch lives in a `SubscriptionRef`.

## Boundaries

- Decode at every edge with Schema: WebSocket and JSON-RPC, IPC, the CLI's argv and JSON input, files, Python helper output, and benchmark case files. Encode on the way out. Inside, values are already typed.
- Hosts that aren't Effect (React, Electron main, the CLI entry) run effects through a single `ManagedRuntime` built from the app's layers, not scattered `Effect.runPromise` calls.

## The language service checks these

The Effect language service (`@effect/tsgo`, the `@effect/language-service` plugin in `tsconfig.base.json`) runs inside every package's `typecheck`: the scripts call `effect-tsgo tsc`, the Effect-patched TypeScript 7, so an Effect nobody runs, a missing service or error, or a `catch` that leaves the error `unknown` fails `bun run check` like a type error. Suggestions print but don't fail. Two rules are off: `unstableApiUsage` (FileSystem, Path and `effect/process` are marked unstable in 4.1.7 and used on purpose, pinned) and `schemaClassMissingBrand` (106 Schema classes; branding them is its own change). Editors show the same diagnostics once they run `effect-tsgo tsc --lsp --stdio` as their TypeScript server, or after `effect-tsgo patch`.

## Not doing

- No Effect inside React components or Zustand reducers. The web client gets typed results from the `CommandClient` and stays plain React.
- No wrapper services around pure functions.
