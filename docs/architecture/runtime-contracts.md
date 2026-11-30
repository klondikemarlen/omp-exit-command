# Architecture and runtime contracts

## Scope and language decision

The plugin recognizes OMP exit intent; OMP owns persistence, terminal cleanup, process termination, and session output. It must not infer instructions about exiting other programs as standalone exit commands.

Keep JavaScript ESM. The package has two small runtime entry points, no runtime dependencies, no build step, and native `node:test` coverage. TypeScript would add checking/toolchain maintenance without removing the observed regex or lifecycle risks. A compiled-language implementation would still need a JavaScript adapter to receive OMP extension callbacks. Revisit the choice only when a concrete integration or correctness requirement changes those tradeoffs.

## Runtime boundary

Use OMP's public extension API rather than guessing older callback shapes:

- Input arrives as an `InputEvent`; read and trim `event.text`.
- The active session ID is `ctx.sessionManager.getSessionId()`. Read it at each event: OMP can reuse a session-manager object while changing its active session.
- Tool execution receives `(toolCallId, params, signal, onUpdate, ctx)`. The fifth argument is the context; do not search arbitrary arguments for one.
- Deferred exits require the `session_stop` event and `ctx.shutdown()`.

The manifest always loads `./index.js`, which only re-exports `exitCommandExtension` as its default. `./exit-command-extension.js` owns deterministic classification, pending session IDs, and the wrapped resume-hint adapter. The manifest loads `./ai-exit-extension.js` only through the default-enabled `ai-exit-detection` feature; that module owns the AI tools and their session-scoped decisions. Both implementation modules export their named extension function as the default loader.

## Shutdown ownership

```mermaid
flowchart TD
    Input[InputEvent.text] --> Detector[Deterministic detection]
    Detector -->|Standalone exit| Native[Native /exit]
    Detector -->|Prompt plus exit| Prompt[Forward prompt and arm session ID]
    Detector -->|No exit| Normal[Normal conversation]
    Tool[exit_after_response] --> Pending[Arm context session ID]
    Prompt --> Stop[session_stop]
    Pending --> Stop
    Stop --> Match{Pending ID matches?}
    Match -->|No| Ignore[No shutdown]
    Match -->|Yes| Request[Consume request and call ctx.shutdown]
    Native --> Teardown[OMP teardown and session output]
    Request --> Teardown
```

Immediate exits abort the active turn before returning `{ text: "/exit" }`. Returning `{ handled: true }` after calling `ctx.shutdown()` is not equivalent: the input controller can return before the REPL reaches the idle boundary that drains the shutdown flag.

A pending exit is scoped to a session ID and consumed once. There is no context-free "next session stop" fallback: an unrelated session must not inherit an exit request. Native shutdown is responsible for asynchronous `session_shutdown` hooks and for deciding whether a persisted session has a resume hint. Do not print a duplicate hint, manufacture an ID, or add a timer calling `process.exit()`.

When the AI handles a follow-up request, its decision must replace any deterministic deferred exit for the same session. Otherwise a blocked wrap-up or an unsupported checkout launch could leave one handler refusing to exit while the other still shuts down. A suggestion is output text only; it does not become a launcher request or terminal input.

Before handing an immediate exit to native `/exit`, or calling `ctx.shutdown()` for a deferred or AI-assisted exit, the plugin synchronously emits `omp-exit-command:exit-requested` on `pi.events` with `{ sessionId }` from the active context. A cooperating supervisor matches that ID to its main session and suppresses relaunch, even if a restart was already queued. The event announces explicit exit intent, not completed teardown; OMP still owns settlement and termination. Ordinary prompts and stop events without a matching pending exit do not emit it.

`ompi` must implement this event contract to give explicit exit precedence. The [0.9.2 consumer](https://github.com/klondikemarlen/omp-instance-control/blob/475e70b4d62f79e5af997687536a00129d9b78cf/omp/index.js#L55-L82) records matching exit intent and [suppresses the restart handoff](https://github.com/klondikemarlen/omp-instance-control/blob/475e70b4d62f79e5af997687536a00129d9b78cf/omp/index.js#L299-L307). Without that consumer, the plugin still performs native shutdown, but an older wrapper may satisfy an accepted restart by reopening the session.

### Approved checkout switch

The exit plugin owns destination resolution and explicit human approval. The managed launcher owns validation, shutdown, and replacement of the process in its terminal. After approval, the plugin emits `omp-instance-control:fresh-launch:prepare` with the active session ID and resolved directory. The [managed adapter](https://github.com/klondikemarlen/omp-instance-control/blob/b08cb2e68a4269d80021659e170fb26a63582a67/omp/fresh-launch.js) responds synchronously on the same object. A missing or refused result is not an exit request.

Keep the accepted ticket for that session only. Abandonment cancels the reservation; a matching `session_stop` commits it after the final reply. On this path do **not** send the plain exit event or call `ctx.shutdown()` separately: the launcher revalidates the directory, requests shutdown itself, and can replace a queued restart with exactly one fresh launch. The plugin does not infer process termination from tool completion.

### Wrapped resume hints

OMP's native resume hint names `omp` and has no public launcher override. At main-TUI `session_shutdown`, the base extension verifies `OMP_INSTANCE_CONTROL_LAUNCH_DIR` and `OMP_INSTANCE_CONTROL_LAUNCH_TOKEN` against the wrapper's version-1 `launch.json`, including its direct-parent PID. Inherited variables in nested OMP processes, peer-control-only installations, missing records, and mismatched tokens do not qualify.

For a verified launch, a temporary `process.stderr.write` adapter recognizes only the complete final native hint for the active session ID and substitutes `ompi` for `omp`. It retains native profile arguments, resume flags, colors, and stream behavior, then restores the previous writer before forwarding that hint. All other output passes through unchanged. OMP still decides whether a persisted session has a hint and still owns teardown and termination; no second hint is printed.

An unrecognized native hint remains unchanged. Remove the adapter when OMP exposes a supported launcher/resume-command override; do not expand it into general output interception. Record the versions exercised during [installed-artifact verification](/docs/workflows/verification-and-release.md#release-and-installed-artifact-verification) in the PR.

## Parsing invariants

The deterministic vocabulary and public examples belong in the [README](/README.md#behavior). Classification checks standalone commands first. Prompt-and-exit classification only arms the active session ID; the input hook returns no replacement, so OMP forwards the original input with its exit directive and all whitespace intact.

Prompt patterns span line breaks, including paragraph breaks and indented text. Use dot-all matching, not multiline anchors: the exit directive must still end the entire input, not an arbitrary line within it.

Prompt matches before variable separator whitespace must end at a non-whitespace character. Otherwise lazy matches and overlapping whitespace repetitions can repeatedly repartition large pasted text. Keep positive and negative grammar coverage and the bounded large-input smoke when changing these patterns.
