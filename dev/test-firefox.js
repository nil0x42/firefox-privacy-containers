import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { clearTimeout, setTimeout } from "node:timers";
import webExt from "web-ext";

const root = fileURLToPath(new URL("../", import.meta.url));
const manifest = JSON.parse(await readFile(path.join(root, "manifest.json")));
const archive = path.join(root, "dist/amo", `privacy-containers-${manifest.version}.xpi`);
const tempDir = await mkdtemp(path.join(os.tmpdir(), "privacy-containers-firefox-"));
const stage = path.join(tempDir, "addon");
const requests = [];
const smoke = process.argv.includes("--smoke");
const upgrade = process.argv[2] === "--upgrade";
let result = Promise.withResolvers();

const origin = http.createServer(async (request, response) => {
  if (request.url === "/result" && request.method === "POST") {
    let body = "";
    for await (const chunk of request) body += chunk;
    try {
      const report = JSON.parse(body);
      response.end("ok");
      result.resolve(report);
    } catch (error) {
      response.writeHead(400).end(error.message);
    }
    return;
  }
  if (request.url === "/requests") {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(requests));
    return;
  }
  const observation = {
    url: request.url,
    headers: request.headers,
    route: request.headers["x-test-proxy"] || "direct",
  };
  requests.push(observation);
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  if (request.url === "/loading") {
    response.write(`<!doctype html><script>
      sessionStorage.setItem("early", "ready");
      document.title = "Storage ready";
    </script><p>${".".repeat(4096)}</p>`);
    const timer = setTimeout(() => response.end(), 5000);
    response.on("close", () => clearTimeout(timer));
    return;
  }
  const escaped = JSON.stringify(observation).replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  response.end(`<!doctype html><title>Integration target</title><pre id="request">${escaped}</pre>`);
});

const proxy = http.createServer((request, response) => {
  let target;
  try {
    target = new URL(request.url);
    assert.equal(target.protocol, "http:");
    assert.equal(target.hostname, "localhost");
    assert.equal(target.port, String(origin.address().port));
  } catch {
    response.writeHead(403).end("Only the local test target is allowed");
    return;
  }
  const upstream = http.request({
    hostname: "127.0.0.1",
    port: origin.address().port,
    path: target.pathname + target.search,
    method: request.method,
    headers: { ...request.headers, "x-test-proxy": "http" },
  }, (reply) => {
    response.writeHead(reply.statusCode, reply.headers);
    reply.pipe(response);
  });
  upstream.on("error", () => response.writeHead(502).end("Test proxy failed"));
  request.pipe(upstream);
});

async function prepareTests(seed = false) {
  const tests = path.join(stage, "tests/firefox");
  await cp(path.join(root, "tests/firefox"), tests, { recursive: true });
  const testManifest = JSON.parse(await readFile(path.join(stage, "manifest.json")));
  if (upgrade) {
    // Tags with a development manifest ran under the release ID on AMO.
    const gecko = testManifest.browser_specific_settings.gecko;
    if (seed && gecko.id === "privacy-containers-dev@addon") gecko.id = "privacy-containers@addon";
    assert.equal(gecko.id, "privacy-containers@addon");
    await cp(path.join(tests, "upgrade.js"), path.join(tests, "runner.js"));
  } else {
    // Pre-grant only for integration scenarios that exercise bulk cleanup.
    assert.ok(testManifest.optional_permissions.includes("browsingData"));
    testManifest.optional_permissions = testManifest.optional_permissions.filter((name) => name !== "browsingData");
    testManifest.permissions.push("browsingData");
  }
  testManifest.background.scripts.push("tests/firefox/start.js");
  await writeFile(path.join(stage, "manifest.json"), JSON.stringify(testManifest));
  await writeFile(path.join(tests, "settings.json"), JSON.stringify({
    seed,
    target: `http://localhost:${origin.address().port}`,
    control: `http://127.0.0.1:${origin.address().port}`,
    proxyPort: proxy.address().port,
  }));
}

async function runFirefox() {
  // Keep the temporary profile beside the staged extension, never inside it.
  process.env.TMPDIR = tempDir;
  process.env.MOZ_WEBRENDER = "0";
  const runner = await webExt.cmd.run({
    sourceDir: stage,
    firefox: process.env.FIREFOX_BINARY || "firefox",
    args: ["-headless"],
    noInput: true,
    noReload: true,
    pref: smoke ? {} : {
      "privacy.userContext.enabled": true,
      "network.proxy.allow_hijacking_localhost": true,
      // Older Firefox treats proxied localhost as insecure.
      "dom.securecontext.allowlist": "localhost",
      "dom.caches.testing.enabled": true,
    },
  });
  const stopped = new Promise((resolve) => { runner.registerCleanup(resolve); });
  try {
    if (smoke) return;
    stopped.then(() => result.resolve({ error: "Firefox exited before reporting results." }));
    if (upgrade) await verifyUpgrade(runner);
    else await verifyResults();
  } finally {
    await runner.exit();
    await stopped;
  }
}

async function verifyUpgrade(runner) {
  const before = await result.promise;
  assert.ok(!before.error, before.error);
  assert.equal(before.version, process.argv[3].slice(1));
  assert.equal(before.settings.config.proxies.length, 1);
  assert.equal(before.settings.config.hostRules.length, 1);
  assert.deepEqual(before.settings, before.stored);
  assert.equal(before.shortcut, "Ctrl+Shift+7");
  assert.equal(before.cookie, "list");
  assert.equal(before.access, true);
  result = Promise.withResolvers();
  // Reload in place. Removing the old add-on would discard its storage.
  await rename(stage, path.join(tempDir, "previous"));
  execFileSync("unzip", ["-q", archive, "-d", stage]);
  await prepareTests();
  await runner.reloadAllExtensions();
  const after = await result.promise;
  assert.ok(!after.error, after.error);
  assert.deepEqual(after, { ...before, version: manifest.version });
  console.log(`PASS Firefox upgrade ${before.version} -> ${after.version}`);
}

async function verifyResults() {
  const report = await result.promise;
  for (const name of report.passed || []) console.log(`PASS ${name}`);
  assert.ok(!report.error, report.error);
  assert.equal(report.passed?.length, 26, "Not all browser scenarios completed");
  console.log(`Firefox ${report.firefox}: all integration scenarios passed`);
}

const timeout = setTimeout(() => {
  result.resolve({ error: "Timed out waiting for Firefox." });
  // Give a stuck browser a chance to close before forcing the runner to exit.
  setTimeout(() => process.exit(1), 5000).unref();
}, smoke ? 30000 : 90000);

try {
  let initial = archive;
  if (upgrade) {
    const tag = process.argv[3];
    assert.match(tag, /^v\d+\.\d+\.\d+$/);
    initial = path.join(tempDir, "previous.zip");
    execFileSync("git", ["archive", "--format=zip", "-o", initial, tag], { cwd: root });
  }
  execFileSync("unzip", ["-q", initial, "-d", stage]);
  if (!smoke) {
    origin.listen(0, "127.0.0.1");
    await once(origin, "listening");
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    await prepareTests(upgrade);
  }
  await runFirefox();
} finally {
  for (const server of [proxy, origin]) {
    if (server.listening) {
      server.closeAllConnections();
      await new Promise((resolve) => { server.close(resolve); });
    }
  }
  await rm(tempDir, { recursive: true, force: true, maxRetries: 3 });
  clearTimeout(timeout);
}
