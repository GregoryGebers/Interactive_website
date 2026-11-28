'use strict';

// eberhex.com/eberclip: the release lookup (cache, stale fallback, pre-releases
// ignored) and the routes (latest.json, download redirects). GitHub is faked.

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const express = require('express');

const { createEberclipReleases, toRelease } = require('../src/server/services/eberclipReleases.service');
const { registerEberclipRoutes } = require('../src/server/routes/eberclip.routes');

const RELEASE = {
  tag_name: 'v2.0.1',
  name: 'v2.0.1',
  draft: false,
  prerelease: false,
  published_at: '2026-11-28T12:00:00Z',
  html_url: 'https://github.com/GregoryGebers/eberclip-releases/releases/tag/v2.0.1',
  body: '- Tracking fixes.',
  assets: [
    { name: 'EberClip-Setup-2.0.1.exe', browser_download_url: 'https://github.com/x/EberClip-Setup-2.0.1.exe', size: 179000000 },
    { name: 'EberClip-Setup-2.0.1.exe.blockmap', browser_download_url: 'https://github.com/x/b', size: 188000 },
    { name: 'EberClip-2.0.1-win-x64.zip', browser_download_url: 'https://github.com/x/EberClip-2.0.1-win-x64.zip', size: 228000000 },
    { name: 'latest.yml', browser_download_url: 'https://github.com/x/latest.yml', size: 400 },
  ],
};

/** A fake fetch that answers from a list (each item: a status + body, or an Error). */
function fakeFetch(answers) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const a = answers.length > 1 ? answers.shift() : answers[0];
    if (a instanceof Error) throw a;
    return { status: a.status, ok: a.status >= 200 && a.status < 300, json: async () => a.body };
  };
  fn.calls = calls;
  return fn;
}

test('toRelease picks the installer and zip, and ignores drafts and pre-releases', () => {
  const r = toRelease(RELEASE);
  assert.strictEqual(r.version, '2.0.1');
  assert.strictEqual(r.title, 'EberClip 2.0.1');
  assert.strictEqual(r.installer.name, 'EberClip-Setup-2.0.1.exe');
  assert.strictEqual(r.installer.size, 179000000);
  assert.strictEqual(r.zip.name, 'EberClip-2.0.1-win-x64.zip');
  assert.strictEqual(toRelease({ ...RELEASE, prerelease: true }), null);
  assert.strictEqual(toRelease({ ...RELEASE, draft: true }), null);
});

test('the lookup is cached for 10 minutes', async () => {
  let t = 0;
  const fetchImpl = fakeFetch([{ status: 200, body: RELEASE }]);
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
  const fetchImpl = fakeFetch([{ status: 200, body: RELEASE }, new Error('offline')]);
  const releases = createEberclipReleases({ fetchImpl, now: () => t, log: () => {} });
  assert.strictEqual((await releases.latest()).version, '2.0.1');
  t = 60 * 60 * 1000;
  assert.strictEqual((await releases.latest()).version, '2.0.1');

  const never = createEberclipReleases({ fetchImpl: fakeFetch([new Error('offline')]), log: () => {} });
  await assert.rejects(() => never.latest(), /offline/);
});

test('nothing published yet (404) is null, not an error', async () => {
  const releases = createEberclipReleases({ fetchImpl: fakeFetch([{ status: 404, body: {} }]) });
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
  await withApp(fixed(toRelease(RELEASE)), async (base) => {
    const res = await fetch(`${base}/eberclip/latest.json`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.version, '2.0.1');
    assert.strictEqual(body.installer.size, 179000000);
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
  await withApp(fixed(toRelease(RELEASE)), async (base) => {
    const inst = await fetch(`${base}/eberclip/download`, { redirect: 'manual' });
    assert.strictEqual(inst.status, 302);
    assert.strictEqual(inst.headers.get('location'), 'https://github.com/x/EberClip-Setup-2.0.1.exe');
    assert.strictEqual(inst.headers.get('cache-control'), 'no-store');
    const zip = await fetch(`${base}/eberclip/download/zip`, { redirect: 'manual' });
    assert.strictEqual(zip.headers.get('location'), 'https://github.com/x/EberClip-2.0.1-win-x64.zip');
  });
});

test('with nothing to download, the links go back to the page', async () => {
  for (const value of [null, new Error('offline')]) {
    await withApp(fixed(value), async (base) => {
      const res = await fetch(`${base}/eberclip/download`, { redirect: 'manual' });
      assert.strictEqual(res.status, 302);
      assert.strictEqual(res.headers.get('location'), '/eberclip/#not-yet');
    });
  }
});
