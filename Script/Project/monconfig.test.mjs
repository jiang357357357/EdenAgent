import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { businessOrigin, developmentBusinessOrigin, loadMonConfig } from "./monconfig.mjs"

test("development proxy follows the account deployment without importing its credentials", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "eden-binding-"))
  try {
    writeFileSync(path.join(root, "mon-service.json"), JSON.stringify({ coreBaseUrl: "https://core.example.org" }))
    assert.equal(developmentBusinessOrigin({}, root, root), "https://core.example.org")
    assert.equal(developmentBusinessOrigin({ MON_SERVICE_USER_ID: "1" }, root, root), "http://127.0.0.1:40092")
    assert.equal(developmentBusinessOrigin({ MON_SERVICE_USER_ID:"1", EDEN_AGENT_MON_PORT:"41992" }, root, root), "http://127.0.0.1:41992")
    assert.throws(() => developmentBusinessOrigin({ MONCORE_CORE_BASE_URL: "http://127.0.0.1:41011" },root,root), /不一致/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("business origin honors custom ports and rejects conflicting account sources", () => {
  const config = { get: () => "0.0.0.0", number: () => 41011 }
  assert.equal(businessOrigin({}, config), "http://127.0.0.1:41011")
  assert.equal(businessOrigin({ CORE_SERVER_PORT: "42011" }, config), "http://127.0.0.1:42011")
  assert.equal(businessOrigin({ MON_CORE_BASE_URL: "https://core.example.org/" }, config), "https://core.example.org")
  assert.throws(() => businessOrigin({ MON_CORE_BASE_URL: "http://127.0.0.1:41011",
    MONCORE_CORE_BASE_URL: "http://127.0.0.1:42011" }, config), /不一致/)
})

test("loads only the nearest module config and finds the dual-anchor workspace", () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), "monconfig-"))
  try {
    writeFileSync(path.join(workspace, ".monworkspace"), "modules: []\n")
    writeFileSync(path.join(workspace, ".monconfig"), "[server]\nPORT=1\n")
    const moduleRoot = path.join(workspace, "Agent")
    const nested = path.join(moduleRoot, "Script", "Project")
    mkdirSync(nested, { recursive: true })
    writeFileSync(
      path.join(moduleRoot, ".monconfig"),
      "[Server]\nport=40092\nURL=https://example.test/#fragment # comment\n",
    )

    const config = loadMonConfig(nested)
    assert.equal(config.get("SERVER", "port"), "40092")
    assert.equal(config.get("server", "URL"), "https://example.test/#fragment")
    assert.equal(config.moduleRoot, moduleRoot)
    assert.equal(config.workspaceRoot, workspace)
    assert.deepEqual(config.files, [path.join(moduleRoot, ".monconfig")])
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }
})

test("rejects malformed and invalid numeric values", () => {
  const moduleRoot = mkdtempSync(path.join(os.tmpdir(), "monconfig-"))
  try {
    writeFileSync(path.join(moduleRoot, ".monconfig"), "[test]\nCOUNT=many\n")
    const config = loadMonConfig(moduleRoot)
    assert.throws(() => config.number("test", "COUNT", 1), /must be an integer/)
    writeFileSync(path.join(moduleRoot, ".monconfig"), "[test]\nBROKEN\n")
    assert.throws(() => loadMonConfig(moduleRoot), /expected KEY=VALUE/)
  } finally {
    rmSync(moduleRoot, { recursive: true, force: true })
  }
})
