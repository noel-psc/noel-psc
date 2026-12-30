import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import test from "node:test";

async function fixture(t, handler) {
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    handler(request, response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

async function run(t, origin, checks) {
  const dir = await mkdtemp(path.join(tmpdir(), "noel-acceptance-"));
  t.after(() => rm(dir, { recursive: true }));
  const runner = spawn(process.execPath, [path.join(import.meta.dirname, "acceptance.mjs"), origin, dir], { timeout: 20_000 });
  runner.stdin.end(JSON.stringify(checks));
  const [[code], stdout, stderr] = await Promise.all([once(runner, "close"), text(runner.stdout), text(runner.stderr)]);
  assert.doesNotMatch(stdout + stderr, /private-marker/);
  const results = JSON.parse(stdout);
  for (const result of results) {
    assert.ok(Number.isInteger(result.duration_ms) && result.duration_ms >= 0);
    delete result.duration_ms;
  }
  return { dir, code, results };
}

const works = { type: "browser", route: "/works", viewports: [390] };

test("scopes match exact accessible headings, while project counts exclude profiles and disabled links", async t => {
  const origin = await fixture(t, (_, res) => res.end(`<!doctype html><main style="height:1500px">
    <h1>作品</h1><a href="https://github.com/owner">GitHub</a>
    <ul><li><h2 aria-label="小二">标题</h2>使用 Svelte 5 [a.b]<span hidden>React</span></li>
    <li><a href="https://github.com/owner/project"><h2>小二号</h2>React</a></li>
    <li><a href="https://github.com/owner">profile</a>
        <a href="https://github.com/owner/hidden" hidden>hidden</a>
        <a href="https://github.com/owner/nope" style="pointer-events:none">disabled</a>
        <a href="https://github.com.invalid/owner/project">wrong host</a></li></ul>
    <script>
      if (localStorage.seen) document.querySelector('main').append('private-marker');
      localStorage.seen = 'yes';
    </script></main>`));
  const { dir, code, results } = await run(t, origin, [
    { ...works, viewports: [1280, 390], scope: { role: "listitem", heading: "小二" },
      expect: { visible: ["Svelte 5 [a.b]"], absent: ["React"], links: 0, overflow: false }, capture: { screenshot: true } },
    { ...works, expect: { public_project_links: 1, absent: ["private-marker"] } },
  ]);
  assert.deepEqual(results, [
    { index: 0, width: 1280, status: "passed", errors: [], screenshot: "check-0-1280.png" },
    { index: 0, width: 390, status: "passed", errors: [], screenshot: "check-0-390.png" },
    { index: 1, width: 390, status: "passed", errors: [] },
  ]);
  assert.equal(code, 0);
  const file = path.join(dir, results[1].screenshot);
  const png = await readFile(file);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(png.readUInt32BE(16), 390);
  assert.ok(png.readUInt32BE(20) >= 1500);
});

test("waits through lazy rendering and pending reads, rejects ambiguous scopes and redacts failures", async t => {
  const origin = await fixture(t, (_, res) => res.end(`<!doctype html><main><p role="status">正在加载…</p></main>
    <script>
      const main = document.querySelector('main');
      setTimeout(() => {
        main.innerHTML = '<h1>留言板</h1><p role="status">正在加载留言…</p>';
        setTimeout(() => {
          main.innerHTML = '<h1>留言板</h1><ul style="width:800px"><li><h2>同名</h2><a href="/">private-marker</a></li><li><h2>同名</h2></li></ul>';
        }, 180);
      }, 100);
    </script>`));
  const guestbook = { ...works, route: "/guestbook" };
  const { dir, code, results } = await run(t, origin, [
    { ...guestbook, expect: { absent: ["private-marker"], links: 0, overflow: false } },
    { ...guestbook, scope: { role: "listitem", heading: "同名" }, expect: { links: 1 } },
    { ...guestbook, expect: { visible: ["同名", "private-marker.*"] } },
  ]);
  assert.deepEqual(results, [
    { index: 0, width: 390, status: "failed", errors: ["absent[0]", "links", "overflow"], screenshot: "check-0-390.png" },
    { index: 1, width: 390, status: "failed", errors: ["scope"], screenshot: "check-1-390.png" },
    { index: 2, width: 390, status: "failed", errors: ["visible[1]"], screenshot: "check-2-390.png" },
  ]);
  assert.equal(code, 1);
  assert.deepEqual((await readdir(dir)).sort(), results.map(view => view.screenshot));
});

test("does not accept the server-rendered reader before React takes over", async t => {
  const origin = await fixture(t, (_, res) => res.end(`<!doctype html><main><h1>小记</h1></main>
    <script type="application/json" id="public-reading">{}</script>
    <script>setTimeout(() => {
      document.querySelector('main').append('private-marker');
      document.getElementById('public-reading').remove();
    }, 200)</script>`));
  const { code, results } = await run(t, origin, [{ ...works, route: "/", expect: { absent: ["private-marker"] } }]);
  assert.equal(code, 1);
  assert.deepEqual(results, [{ index: 0, width: 390, status: "failed", errors: ["absent[0]"], screenshot: "check-0-390.png" }]);
});

test("only anonymous same-origin reads reach the network, including redirects", async t => {
  const requests = [];
  const other = await fixture(t, (_, res) => { requests.push("foreign"); res.end(); });
  const origin = await fixture(t, (req, res) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.url === "/jump") return res.writeHead(302, { Location: other }).end();
    if (req.url !== "/works") return res.end();
    res.end(`<!doctype html><main></main><script>
      navigator.serviceWorker.register('/worker.js').catch(() => {});
      new WebSocket('${other.replace("http:", "ws:")}/socket');
      Promise.allSettled([fetch('/write', { method: 'POST' }), fetch('/jump'), fetch('${other}'),
        fetch('/token', { headers: { Authorization: 'private-marker' } }), fetch('/read', { method: 'HEAD' })
      ]).then(() => document.querySelector('main').innerHTML = '<h1>完成</h1>');
    </script>`);
  });
  const { code, results } = await run(t, origin, [{ ...works, expect: { visible: ["完成"] } }]);
  assert.deepEqual(results, [{ index: 0, width: 390, status: "passed", errors: [] }]);
  assert.equal(code, 0);
  assert.deepEqual(requests.sort(), ["GET /jump", "GET /works", "HEAD /read"]);
});

test("never accepts or captures redirected, replaced or failed pages", async t => {
  const origin = await fixture(t, (req, res) => {
    if (req.url === "/works") return res.writeHead(302, { Location: "/tools" }).end();
    if (req.url === "/tools") return res.writeHead(500).end("<main><h1>private-marker</h1></main>");
    res.end('<main><h1>private-marker</h1></main><script>history.replaceState(null, "", "/tools")</script>');
  });
  const { code, dir, results } = await run(t, origin, ["/works", "/tools", "/"].map(route => ({
    ...works, route, expect: { absent: ["missing"] }, capture: { screenshot: true },
  })));
  assert.equal(code, 1);
  assert.deepEqual(results, [0, 1, 2].map(index => ({ index, width: 390, status: "failed", errors: ["navigation"] })));
  assert.deepEqual(await readdir(dir), []);
});

test("rejects credentials, unsafe paths and free-form commands before navigation", async t => {
  const origin = await fixture(t, () => assert.fail("unexpected request"));
  const check = { ...works, expect: { links: 0 } };
  for (const [url, input] of [
    [origin.replace("://", "://user:private-marker@"), check],
    [origin, { ...check, route: "/works?private-marker" }],
    [origin, { ...check, script: "private-marker" }],
    [origin, { ...check, viewports: ["../private-marker"] }],
  ]) {
    const { code, results } = await run(t, url, [input]);
    assert.equal(code, 2);
    assert.deepEqual(results, []);
  }
});
