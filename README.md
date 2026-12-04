# omp-exit-command

Oh My Pi plugin that exits the app when you type an explicit exit command or a standalone conversational farewell.

## Install

With [Oh My Pi](https://github.com/can1357/oh-my-pi) installed, run:

```bash
omp plugin install github:klondikemarlen/omp-exit-command
```

`omp install github:klondikemarlen/omp-exit-command` also works; `omp plugin install` is clearer because this package ships an OMP runtime extension.

To update, run the same GitHub install command. Use `omp plugin list` to check the installed version, then start a new OMP process. `/reload-plugins` is not a substitute for restarting after an update. You do not need `ompi` for ordinary exit commands or AI-assisted exits.

## Local development install

For normal use, install from GitHub as shown above. For development on a local checkout, link the local package so OMP loads your working tree instead of a pinned GitHub commit:

```bash
git clone https://github.com/klondikemarlen/omp-exit-command.git
cd omp-exit-command
npm test
omp plugin link "$PWD"
```

Start a new OMP process to exercise local changes. Use the [explicit loading commands](/docs/workflows/verification-and-release.md#interactive-acceptance) to test the checkout without relying on plugin discovery.

## Release process

See the [verification and release workflow](/docs/workflows/verification-and-release.md) for the test gate, native-exit parity checks, and fresh-process verification of the released GitHub artifact.

## Behavior

- Immediate exit commands are intercepted by the OMP input hook, abort the active turn, and route to native `/exit` before reaching the chat model. OMP completes its normal teardown and prints its session information, including the resume hint for persisted sessions; the plugin does not print a separate hint or force the process to exit.
- Immediate exit examples: `exit`, `quit`, `Please exit after this now?`.
- Conversational farewells also exit immediately: `farewell`, `bye` / `bye for now`, `see you` (including `see you later`, `soon`, or `around`), `catch you later`, `talk to you later`, `take care`, `until next time`, and `have a good day` / `have a great night`. They may be prefixed with `thanks`, `thank you`, or `sounds good`.
- Farewells are anchored commands: requests that mention or quote one, such as `explain why people say farewell`, continue normally.
- Prompt-and-exit commands leave the entire original input visible to the model, including the exit directive, paragraphs, and whitespace. The plugin also schedules native graceful shutdown from OMP's `session_stop` hook after the main-session response completes, preserving normal teardown and session output.
- With `ompi` 0.9.2 or newer, immediate, prompt-and-exit, and AI-assisted exits override a queued restart instead of reopening the session. Update both packages and start a new process; older wrappers and already-running pre-update processes still let a pending restart consume a graceful exit.
- Wrapped sessions print `ompi --resume SESSION_ID` instead of `omp --resume SESSION_ID`, retaining any native `--profile NAME` argument. This applies to native `/exit` as well as the plugin's exit paths. Plain OMP keeps its native hint; sessions never saved to disk still have no hint. Start a new process after updating the plugin.
- Prompt-and-exit examples:
  - `do X and exit`
  - `do X then exit!`
  - `do X, exit after this`
  - `do X; exit`
  - `do X. exit`
  - `Thanks, and exit!`
  - `do X, farewell`
  - `do X and take care`
  - `do X. see you later`
  - Multiline instructions may end with `Then exit.` on a separate line; the complete input is preserved.
- Prompt-and-exit requires an OMP runtime that emits the `session_stop` extension hook.

## AI-assisted exit detection

Model-assisted exit detection is enabled by default. It reuses OMP's active model; this plugin does not bundle a tokenizer or model. The same `ai-exit-detection` feature enables post-exit suggestions and approved checkout switches.

Use `omp plugin features omp-exit-command` to see the feature state. To opt out, run the command below using the same OMP profile as your session, then start a new OMP process:

```bash
omp plugin features omp-exit-command --disable ai-exit-detection
```

Replace `--disable` with `--enable` to restore model-assisted detection.

When enabled, the assistant can call `exit_after_response` when you ask to exit after the current reply, or `exit_with_follow_up` when you also ask what to do next. Asking how to exit another program, such as Vim, is not an exit request. Turning off the feature leaves standalone `exit` / `quit`, farewells, and deterministic prompt-and-exit commands active.

### Suggest a command for after exit

For example, ask: “Wrap up and exit, then suggest how I could list the branches by last commit.” After a successful wrap-up, the agent can leave a copyable command labeled **Suggestion only — not run**. The command is text: nothing queues it, types it at the shell prompt, or executes it. If there is no meaningful suggestion, the agent can say so and still exit.

### Open a checkout after exit

Start an interactive `ompi` session with extensions enabled and `ai-exit-detection` on. Ask “Wrap up and exit, then start `ompi` in my `omp-tab-tether` checkout.” Review the resolved directory and approve the switch. After the final reply and native teardown, the same terminal opens a **fresh conversation** there. Only the destination directory is passed to the launcher; no generated shell command is evaluated. The calling shell’s working directory does not change. The new session loads its normal extensions, so approve only a checkout you trust.

If you ask to launch **with a handoff packet**, the assistant should explain that the launcher cannot pass it and keep this session open. You can still request a directory-only switch, then ask the new session to read the saved file. Approving the directory does not load the packet.

As specified in [the checkout-switch request](https://github.com/klondikemarlen/omp-exit-command/issues/42), an unclear next action is only a suggestion. A clear checkout switch that fails is different: you asked to open a particular directory, so OMP stays open rather than silently dropping that step.

Checkout switching requires [OMP Instance Control 3.2.0 or newer](https://github.com/klondikemarlen/omp-instance-control/blob/b08cb2e68a4269d80021659e170fb26a63582a67/CHANGELOG.md#320---2026-11-27), including its launcher and bundled adapter. Installing the controller as an OMP plugin alone does not make a plain `omp` session managed. Cancelling, an invalid destination, or a launcher that refuses the switch leaves the session open. A new standalone `exit` still goes directly to native exit.

If the launcher is missing or outdated, follow [OMP Instance Control's installation instructions](https://github.com/klondikemarlen/omp-instance-control#installation). In your shell, check `ompi control version` (plain `ompi --version` reports the OMP version). This checks what a new launch will use, not what your current session is running. If a compatible launcher is not yet available, keep working in the original session or open the destination manually in another terminal.

If you upgraded while OMP was open, finish your work, exit normally with `/exit`, and wait for the shell prompt. Start `ompi` again from the original directory and profile, using the printed resume hint if you want to continue the saved conversation, then retry the switch. Reloading plugins cannot replace the running launcher.

## Maintainer knowledge base

The [maintainer guide](/docs/README.md) covers runtime contracts, parsing and shutdown invariants, the JavaScript decision, and reproducible QA.
