'use strict';

// eberhex.com/eberclip: the release lookup (latest.yml, cache, stale fallback)
// and the routes (latest.json, download redirects). GitHub is faked.

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const express = require('express');

const { createEberclipReleases, toRelease, parseLatestYml } = require('../src/server/services/eberclipReleases.service');
const { registerEberclipRoutes } = require('../src/server/routes/eberclip.routes');

// What electron-builder writes (copied from the real v2.0.0-rc.2 release, version changed).
const YML = `version: 2.0.1
files:
  - url: EberClip-Setup-2.0.1.exe
    sha512: rFWR6ADSrt8J4vwsSxV5oGoYsvydKjnL+6t7Eq3W22Zx828Agad1O5O9MidgquztpdyL4az5JAnkkYgNulJsTA==
    size: 178331154
path: EberClip-Setup-2.0.1.exe
sha512: rFWR6ADSrt8J4vwsSxV5oGoYsvydKjnL+6t7Eq3W22Zx828Agad1O5O9MidgquztpdyL4az5JAnkkYgNulJsTA==
releaseNotes: |
  **Updates**
  - The installed version now updates itself.

  Everything in 2.0.0 is in this version too.
releaseDate: '2026-11-28T18:15:37.906Z'
`;
const BASE = 'https://github.com/GregoryGebers/eberclip-releases/releases';

/** A fake fetch that answers from a list (each item: a status + text, or an Error). */
function fakeFetch(answers) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const a = answers.length > 1 ? answers.shift() : answers[0];
    if (a instanceof Error) throw a;
    return { status: a.status, ok: a.status >= 200 && a.status < 300, text: async () => a.text ?? '' };
  };
  fn.calls = calls;
  return fn;
}

test('latest.yml is read: version, installer, size, date and notes', () => {
  const y = parseLatestYml(YML);
  assert.strictEqual(y.version, '2.0.1');
  assert.strictEqual(y.path, 'EberClip-Setup-2.0.1.exe');
  assert.strictEqual(y.size, 178331154);
  assert.strictEqual(y.date, '2026-11-28T18:15:37.906Z');
  assert.strictEqual(y.notes, '**Updates**\n- The installed version now updates itself.\n\nEverything in 2.0.0 is in this version too.');

  const r = toRelease(YML);
  assert.strictEqual(r.version, '2.0.1');
  assert.strictEqual(r.installer.url, `${BASE}/download/v2.0.1/EberClip-Setup-2.0.1.exe`);
  assert.strictEqual(r.installer.size, 178331154);
  assert.strictEqual(r.zip.url, `${BASE}/download/v2.0.1/EberClip-2.0.1-win-x64.zip`);
  assert.strictEqual(r.page, `${BASE}/tag/v2.0.1`);
  assert.strictEqual(toRelease('version: 2.0.1\npath: ../evil.exe\n'), null);
  assert.strictEqual(toRelease('<html>not yaml</html>'), null);
});

test('it reads GitHub\'s "latest" address (never pre-releases, not the rate-limited API)', async () => {
  const fetchImpl = fakeFetch([{ status: 200, text: YML }]);
  await createEberclipReleases({ fetchImpl }).latest();
  assert.deepStrictEqual(fetchImpl.calls, [`${BASE}/latest/download/latest.yml`]);
});

test('the lookup is cached for 10 minutes', async () => {
  let t = 0;
  const fetchImpl = fakeFetch([{ status: 200, text: YML }]);
  const releases = createEberclipReleases({ fetchImpl, now: () => t });
  await releases.latest();
  t = 9 * 60 * 1000;
  await releases.latest();
  assert.strictEqual(fetchImpl.calls.length, 1);
  t = 11 * 60 * 1000;
  await releases.latest();
  assert.strictEqual(fetchImpl.calls.length, 2);
});

test('a failed lookup serves the last good answer; with none it throws', async () => {
  let t = 0;
  const fetchImpl = fakeFetch([{ status: 200, text: YML }, new Error('offline')]);
  const releases = createEberclipReleases({ fetchImpl, now: () => t, log: () => {} });
  assert.strictEqual((await releases.latest()).version, '2.0.1');
  t = 60 * 60 * 1000;
  assert.strictEqual((await releases.latest()).version, '2.0.1');

  const never = createEberclipReleases({ fetchImpl: fakeFetch([new Error('offline')]), log: () => {} });
  await assert.rejects(() => never.latest(), /offline/);
  const blocked = createEberclipReleases({ fetchImpl: fakeFetch([{ status: 403 }]), log: () => {} });
  await assert.rejects(() => blocked.latest(), /403/);
});

test('nothing published yet (404) is null, not an error', async () => {
  const releases = createEberclipReleases({ fetchImpl: fakeFetch([{ status: 404 }]) });
  assert.strictEqual(await releases.latest(), null);
});

// ---- routes -----------------------------------------------------------------

async function withApp(releases, fn) {
  const app = express();
  registerEberclipRoutes(app, releases);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const fixed = (value) => ({ latest: async () => { if (value instanceof Error) throw value; return value; } });

test('latest.json tells the page the newest version', async () => {
  await withApp(fixed(toRelease(YML)), async (base) => {
    const res = await fetch(`${base}/eberclip/latest.json`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.version, '2.0.1');
    assert.strictEqual(body.installer.size, 178331154);
  });
  await withApp(fixed(null), async (base) => {
    const res = await fetch(`${base}/eberclip/latest.json`);
    assert.strictEqual(res.status, 404);
    assert.strictEqual((await res.json()).reason, 'none-yet');
  });
  await withApp(fixed(new Error('offline')), async (base) => {
    const res = await fetch(`${base}/eberclip/latest.json`);
    assert.strictEqual(res.status, 503);
  });
});

test('download links redirect to the newest installer and zip on GitHub', async () => {
  await withApp(fixed(toRelease(YML)), async (base) => {
    const inst = await fetch(`${base}/eberclip/download`, { redirect: 'manual' });
    assert.strictEqual(inst.status, 302);
    assert.strictEqual(inst.headers.get('location'), `${BASE}/download/v2.0.1/EberClip-Setup-2.0.1.exe`);
    assert.strictEqual(inst.headers.get('cache-control'), 'no-store');
    const zip = await fetch(`${base}/eberclip/download/zip`, { redirect: 'manual' });
    assert.strictEqual(zip.headers.get('location'), `${BASE}/download/v2.0.1/EberClip-2.0.1-win-x64.zip`);
  });
});

test('nothing released yet: back to the page; GitHub unreachable: GitHub\'s own release page', async () => {
  await withApp(fixed(null), async (base) => {
    const res = await fetch(`${base}/eberclip/download`, { redirect: 'manual' });
    assert.strictEqual(res.headers.get('location'), '/eberclip/#not-yet');
  });
  await withApp(fixed(new Error('offline')), async (base) => {
    const res = await fetch(`${base}/eberclip/download`, { redirect: 'manual' });
    assert.strictEqual(res.headers.get('location'), `${BASE}/latest`);
  });
});
