import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { clearTimeout, setTimeout } from "node:timers";
import webExt from "web-ext";

const root = fileURLToPath(new URL("../", import.meta.url));
const manifest = JSON.parse(await readFile(path.join(root, "manifest.json")));
const archive = path.join(root, "dist", `privacy-containers-${manifest.version}.xpi`);
const tempDir = await mkdtemp(path.join(os.tmpdir(), "privacy-containers-firefox-"));
const stage = path.join(tempDir, "addon");
const requests = [];
const smoke = process.argv.includes("--smoke");
let complete;
const result = new Promise((resolve) => { complete = resolve; });

const origin = http.createServer(async (request, response) => {
  if (request.url === "/result" && request.method === "POST") {
    let body = "";
    for await (const chunk of request) body += chunk;
    try {
      const report = JSON.parse(body);
      response.end("ok");
      complete(report);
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

async function prepareIntegrationTests() {
  origin.listen(0, "127.0.0.1");
  await once(origin, "listening");
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  execFileSync("unzip", ["-q", archive, "-d", stage]);
  await cp(path.join(root, "tests/firefox"), path.join(stage, "tests/firefox"), { recursive: true });
  const testManifest = JSON.parse(await readFile(path.join(stage, "manifest.json")));
  // Pre-grant the optional permission in this disposable profile only.
  assert.ok(testManifest.optional_permissions.includes("browsingData"));
  testManifest.optional_permissions = testManifest.optional_permissions.filter((name) => name !== "browsingData");
  testManifest.permissions.push("browsingData");
  testManifest.background.scripts.push("tests/firefox/start.js");
  await writeFile(path.join(stage, "manifest.json"), JSON.stringify(testManifest));
  await writeFile(path.join(stage, "tests/firefox/settings.json"), JSON.stringify({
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
    sourceDir: smoke ? root : stage,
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
    stopped.then(() => complete({ error: "Firefox exited before reporting results." }));
    await verifyResults();
  } finally {
    await runner.exit();
    await stopped;
  }
}

async function verifyResults() {
  const report = await result;
  for (const name of report.passed || []) console.log(`PASS ${name}`);
  assert.ok(!report.error, report.error);
  assert.equal(report.passed?.length, 25, "Not all browser scenarios completed");
  console.log(`Firefox ${report.firefox}: all integration scenarios passed`);
}

const timeout = setTimeout(() => {
  complete({ error: "Timed out waiting for Firefox." });
  // Give a stuck browser a chance to close before forcing the runner to exit.
  setTimeout(() => process.exit(1), 5000).unref();
}, smoke ? 30000 : 90000);

try {
  if (!smoke) await prepareIntegrationTests();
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
