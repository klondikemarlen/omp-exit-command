# Verification and release

## Automated gate

Run from the repository root:

```sh
npm ci
npm run lint
npm test
npm pack --dry-run
git diff --check
```

There is no Docker wrapper, compiler, formatter, or separate CI gate configured. The test suite uses `node:test` and public OMP-shaped callbacks: `{ type: "input", text, source: "interactive" }`, a session manager exposing `getSessionId()`, and the tool context in argument five. Cover observable classification, unchanged prompt content, session isolation, and one-shot exit consumption. The resume-output adapter has child-process fixtures for its explicit native-output boundary, launcher identity, and stream behavior; these do not replace real-process verification against the installed OMP.

For a committed branch, check whitespace against the PR base (`git diff origin/main...HEAD --check`); for staged changes use `git diff --cached --check`.

## Large-input smoke

Run this from the repository root as part of release verification. It loads the shipped base entry point without starting OMP or calling a model. An ordinary large prompt must leave its stop unarmed; appending an exit directive must schedule exactly one shutdown at the first stop, not during input or on a repeated stop. The `timeout` command bounds the whole process; the printed time is diagnostic, not a latency assertion.

```sh
timeout 10s node --input-type=module <<'JS'
import assert from "node:assert/strict"
import { performance } from "node:perf_hooks"

import exitCommandExtension from "./index.js"

const handlers = {}
exitCommandExtension({
  setLabel() {},
  events: {
    on() {},
    emit() {},
  },
  on(event, handler) {
    handlers[event] = handler
  },
})

const sessionId = "smoke-session"
let shutdowns = 0
const ctx = {
  sessionManager: {
    getSessionId() {
      return sessionId
    },
  },
  abort() {
    throw new Error("Unexpected immediate exit")
  },
  shutdown() {
    shutdowns += 1
  },
}
const stop = {
  type: "session_stop",
  session_id: sessionId,
}
const ordinaryInput = {
  type: "input",
  text: "word " + " ".repeat(200_000) + "ordinary content",
  source: "interactive",
}
const deferredInput = {
  ...ordinaryInput,
  text: ordinaryInput.text + " and exit",
}

const started = performance.now()
assert.equal(await handlers.input(ordinaryInput, ctx), undefined, "Do not replace the ordinary input")
await handlers.session_stop(stop, ctx)
assert.equal(shutdowns, 0, "An ordinary turn must leave OMP open")

assert.equal(await handlers.input(deferredInput, ctx), undefined, "Do not replace the prompt-and-exit input")
assert.equal(shutdowns, 0, "Wait for the response before shutting down")
await handlers.session_stop(stop, ctx)
assert.equal(shutdowns, 1, "The armed stop must request shutdown")
await handlers.session_stop(stop, ctx)
assert.equal(shutdowns, 1, "The request must be consumed exactly once")

console.log(`Both large-input paths passed in ${(performance.now() - started).toFixed(1)} ms`)
JS
```

## Interactive acceptance

From the repository root, use a disposable saved session, not an ongoing work session. In plain OMP, disable extension discovery and load the base and optional AI entry points explicitly:

```sh
omp --no-extensions -e ./index.js -e ./ai-exit-extension.js --no-title
```

Omit `-e ./ai-exit-extension.js` for a base-only run. Explicit `-e` loading does not test the installed feature toggle.

Send a short ordinary prompt once to create a saved session. For output comparison, resume the same session separately for native `/exit` and each extension path. Replace `SESSION_ID` with that test session's ID:

```sh
omp --resume SESSION_ID --no-extensions --no-title
omp --resume SESSION_ID --no-extensions -e ./index.js -e ./ai-exit-extension.js --no-title
```

For managed-wrapper checks, use a fresh `ompi` launch that meets the [checkout-switch prerequisites](/README.md#open-a-checkout-after-exit). Omit `--no-extensions`: `ompi` treats it as passthrough and supplies no launcher identity. For local verification, use absolute `-e` paths from an isolated config/session directory with normal extension discovery and no second copy of the exit extensions. Otherwise verify the installed plugin in a new managed process.

| Scenario | Action | Required result |
| --- | --- | --- |
| Native baseline | In the first command, type `/exit` | OMP completes teardown and shows the saved-session resume information. |
| Immediate | In the extension command, type `Thanks! Bye for now.` | No model prompt; native teardown and the same session information exactly once. |
| Deferred | Type `Reply with exactly EXIT_OK and exit` | The complete prompt, including the directive, reaches the model; the reply finishes before native shutdown. |
| Multiline deferred | Paste `Reply with exactly EXIT_OK.`, a blank line, `Do not change files.`, then `Then exit.` on its own line | The saved user message retains the entire original input, including the final directive; the reply finishes before native shutdown. |
| AI-assisted | Ask the assistant to call `exit_after_response` and then reply | The tool schedules shutdown for its own session; the final reply finishes before exit. |
| Suggestion only | Ask “Wrap up and exit, then suggest how to list Git branches by last commit.” | After a successful response, the labeled suggestion remains readable after teardown. The parent prompt is empty; pressing Enter runs nothing. |
| Approved checkout launch | In a fresh-launch-capable managed session, request a switch to a directory containing spaces and shell punctuation. Queue a restart before accepting. | Approval shows the exact resolved directory. The final reply finishes, then exactly one fresh interactive session opens there rather than resuming the old one. |
| Cancelled checkout launch | Decline the switch, then send an ordinary prompt. | The original session answers; no replacement or same-turn fallback exit occurs. |
| Checkout launch unavailable | Ask “Exit and open my other checkout in `ompi`.” | Report the unsupported switch and remain in the current session. A same-turn plain-exit retry must not close it. A new explicit `exit` still works. |
| Unsaved session | Start with an empty temporary session directory, then type `exit` | Match native `/exit` for that same setup; do not fabricate a resume hint. |
| Autocomplete | Type `/exi`, press Tab, then Enter | Native `/exit` is offered, completed, and executed. |
| Wrapped resume hint | In a saved `ompi` session, exit through native `/exit` and the plugin paths; repeat with a named profile | Exactly one hint uses `ompi` and the active session ID, preserving any `--profile` argument. Plain OMP still prints `omp`. |
| Queued `ompi` restart | In a disposable wrapped session, accept a targeted restart while a prompt-and-exit turn is active | The reply finishes, native teardown and session information complete, and the wrapper exits without relaunching. |
| Ordinary `ompi` restart | Request a targeted restart without exit intent | The wrapper relaunches once into the same persisted session; explicit-exit coordination must not suppress ordinary restart. |

An additional temporary extension can await a short asynchronous operation in `session_shutdown` and write a unique completion marker. Confirm the marker appears before the final native session information, then remove the probe. Do not weaken teardown or change model/provider routes to make QA pass. A live model/advisor failure is an external limitation to report, not proof of a plugin regression or permission to change defaults.

## Release and installed-artifact verification

1. Capture the change and acceptance criteria in an issue; use an issue-named branch and linked pull request. Complete self-review and the relevant checks above before merge.
2. Bump `package.json` for the release. Merge the verified pull request to `main`; update the local default branch from the remote.
3. Remove the installed copy, then install the merged GitHub artifact:

   ```sh
   omp plugin uninstall omp-exit-command
   omp plugin install github:klondikemarlen/omp-exit-command
   omp plugin list
   ```

4. Confirm the installed version matches the merged manifest. The distribution channel is GitHub; do not claim an npm-registry publication from a GitHub install.
5. Start a **new OMP process** using normal plugin discovery, without `--no-extensions` or local `-e` overrides. Exercise the changed behavior and native exit autocomplete. For feature-loading changes, check that the AI tools are available with `ai-exit-detection` enabled and absent when disabled, while deterministic exit still works. Use fresh processes for both states and restore the original feature setting afterward. `/reload-plugins` is not a substitute for fresh-process release evidence.
6. Record actual review, QA, release/install evidence, versions exercised, learner coverage, and blockers in the canonical PR body. Confirm a clean synchronized default branch and preserve any user-owned branches or worktrees.

Remove disposable probes and test sessions afterward. Keep release-specific measurements and transcripts out of the durable knowledge base.
