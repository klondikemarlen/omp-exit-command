import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

const SESSION_ID = "019c625b-b900-7000-8000-000000000001"
const NATIVE_HINT = `\nResume this session with\nomp --resume ${SESSION_ID}\n`
const WRAPPED_HINT = `\nResume this session with\nompi --resume ${SESSION_ID}\n`
const NATIVE_HINT_CHUNKS = [{
  text: NATIVE_HINT,
}]
const CHILD_SCRIPT = `
  import exitCommandExtension from "./exit-command-extension.js"

  const handlers = {}
  exitCommandExtension({
    events: {
      on() {},
    },
    setLabel() {},
    on(event, handler) { handlers[event] = handler },
  })
  const { chunks, kind, mode } = JSON.parse(process.argv[1])
  handlers.session_shutdown({}, {
    agent: { kind },
    mode,
    sessionManager: { getSessionId() { return "${SESSION_ID}" } },
  })
  for (const chunk of chunks) {
    if (chunk.buffer) {
      process.stderr.write(Buffer.from(chunk.text))
    } else {
      process.stderr.write(chunk.text, "utf8")
    }
  }
`

function unmanagedLaunchEnv() {
  const env = { ...process.env }
  delete env.OMP_INSTANCE_CONTROL_LAUNCH_DIR
  delete env.OMP_INSTANCE_CONTROL_LAUNCH_TOKEN
  return env
}

function managedLaunchEnv(t, record = {}) {
  const directory = mkdtempSync(join(tmpdir(), "exit-resume-test-"))
  t.after(() => rmSync(directory, {
    recursive: true,
    force: true,
  }))
  const env = unmanagedLaunchEnv()
  env.OMP_INSTANCE_CONTROL_LAUNCH_DIR = directory
  env.OMP_INSTANCE_CONTROL_LAUNCH_TOKEN = "test-launch-token"
  writeFileSync(join(directory, "launch.json"), JSON.stringify({
    version: 1,
    token: "test-launch-token",
    pid: process.pid,
    ...record,
  }))
  return env
}

function emitShutdownOutput(env, chunks, { kind = "main", mode = "tui" } = {}) {
  return spawnSync(process.execPath, [
    "--input-type=module",
    "-e",
    CHILD_SCRIPT,
    JSON.stringify({
      chunks,
      kind,
      mode,
    }),
  ], {
    cwd: import.meta.dirname,
    env,
    encoding: "utf8",
  })
}

test("when ompi owns the main terminal, the native resume hint uses ompi", (t) => {
  // Arrange
  const env = managedLaunchEnv(t)

  // Act
  const result = emitShutdownOutput(env, NATIVE_HINT_CHUNKS)

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, WRAPPED_HINT)
})

test("when the native hint includes a profile and color, both survive launcher substitution", (t) => {
  // Arrange
  const env = managedLaunchEnv(t)
  const chunks = [{
    text: `\n\x1b[2mResume this session with\x1b[22m\n\x1b[2momp --profile work --resume ${SESSION_ID}\x1b[22m\n`,
  }]

  // Act
  const result = emitShutdownOutput(env, chunks)

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, `\n\x1b[2mResume this session with\x1b[22m\n\x1b[2mompi --profile work --resume ${SESSION_ID}\x1b[22m\n`)
})

test("when OMP runs without a launcher, the native resume hint stays unchanged", () => {
  // Arrange
  const env = unmanagedLaunchEnv()

  // Act
  const result = emitShutdownOutput(env, NATIVE_HINT_CHUNKS)

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, NATIVE_HINT)
})

test("when a nested process inherits launcher variables, the native hint stays unchanged", (t) => {
  // Arrange
  const env = managedLaunchEnv(t, {
    pid: process.ppid,
  })

  // Act
  const result = emitShutdownOutput(env, NATIVE_HINT_CHUNKS)

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, NATIVE_HINT)
})

test("when the launcher token does not match, the native hint stays unchanged", (t) => {
  // Arrange
  const env = managedLaunchEnv(t, {
    token: "another-launch",
  })

  // Act
  const result = emitShutdownOutput(env, NATIVE_HINT_CHUNKS)

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, NATIVE_HINT)
})

test("when shutdown also writes diagnostics and another session's hint, only the first active resume hint changes", (t) => {
  // Arrange
  const env = managedLaunchEnv(t)
  const diagnostic = "Diagnostic: omp --resume another-session\n"
  const otherHint = "\nResume this session with\nomp --resume another-session\n"
  const chunks = [
    {
      text: diagnostic,
      buffer: true,
    },
    {
      text: otherHint,
    },
    ...NATIVE_HINT_CHUNKS,
    {
      text: diagnostic,
    },
    ...NATIVE_HINT_CHUNKS,
  ]

  // Act
  const result = emitShutdownOutput(env, chunks)

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, diagnostic + otherHint + WRAPPED_HINT + diagnostic + NATIVE_HINT)
})

test("when an RPC session shuts down under ompi, the native hint stays unchanged", (t) => {
  // Arrange
  const env = managedLaunchEnv(t)
  const session = {
    mode: "rpc",
  }

  // Act
  const result = emitShutdownOutput(env, NATIVE_HINT_CHUNKS, session)

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, NATIVE_HINT)
})

test("when a subagent shuts down under ompi, the native hint stays unchanged", (t) => {
  // Arrange
  const env = managedLaunchEnv(t)
  const session = {
    kind: "subagent",
  }

  // Act
  const result = emitShutdownOutput(env, NATIVE_HINT_CHUNKS, session)

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, NATIVE_HINT)
})
