'use strict';

// ---- EberClip downloads (eberhex.com/eberclip) -------------------------------
// EberClip's installers live on GitHub, in the public, code-free repo
// GregoryGebers/eberclip-releases (published by EberClip's own CI). This server
// never stores or streams them: it finds out which release is the newest and
// redirects downloads there, so a 180 MB installer never touches Render.
//
// How it finds out: it reads latest.yml from GitHub's ".../releases/latest/download/"
// address, the same small file EberClip's own updater reads. That address always
// means the newest release that is neither a draft nor a pre-release, so
// EberClip's trial builds (2.1.0-rc.1) are never offered here. It is NOT the
// GitHub API on purpose: the API allows 60 unsigned calls an hour per IP, and
// Render's free servers share their IPs, so the API answered with errors from
// there (2026-11-28) while working fine from a PC.
//
// The answer is cached for 10 minutes, and a failed lookup serves the last good
// answer rather than breaking the page.

const RELEASES_REPO = 'GregoryGebers/eberclip-releases';
const RELEASES_PAGE = `https://github.com/${RELEASES_REPO}/releases`;
const LATEST_YML = `${RELEASES_PAGE}/latest/download/latest.yml`;
const TTL_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 8000;
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** @typedef {{ name: string, url: string, size: number|null }} Asset */
/** @typedef {{ version: string, date: string|null, title: string, notes: string, page: string, installer: Asset|null, zip: Asset|null }} Release */

const unquote = (v) => v.trim().replace(/^(['"])(.*)\1$/, '$2');

/**
 * The fields electron-builder writes into latest.yml (a fixed, simple shape),
 * read without a YAML library: version, path, releaseDate, the first file's
 * size, and the releaseNotes block.
 * @param {string} yml
 */
function parseLatestYml(yml) {
  const lines = String(yml).replace(/\r\n/g, '\n').split('\n');
  const top = {};
  let size = null;
  let notes = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = /^([A-Za-z]+):\s*(.*)$/.exec(line);
    if (m && m[1] === 'releaseNotes') {
      // A literal block ("|"): the indented lines that follow.
      if (m[2].trim().startsWith('|')) {
        const block = [];
        while (i + 1 < lines.length && (lines[i + 1].startsWith('  ') || lines[i + 1] === '')) block.push(lines[++i].slice(2));
        notes = block.join('\n').trim();
      } else {
        notes = unquote(m[2]);
      }
    } else if (m) {
      top[m[1]] = unquote(m[2]);
    } else if (size === null) {
      const s = /^\s+size:\s*(\d+)\s*$/.exec(line);
      if (s) size = Number(s[1]);
    }
  }
  return { version: top.version, path: top.path, date: top.releaseDate || null, size, notes: notes || '' };
}

/**
 * What the page needs, from a latest.yml.
 * @param {string} yml
 * @returns {Release|null}
 */
function toRelease(yml) {
  const y = parseLatestYml(yml);
  if (!y.version || !VERSION_RE.test(y.version) || !y.path || !/^[\w.-]+\.exe$/.test(y.path)) return null;
  const tag = `v${y.version}`;
  const file = (name, size) => ({ name, url: `${RELEASES_PAGE}/download/${tag}/${name}`, size });
  return {
    version: y.version,
    date: y.date,
    title: `EberClip ${y.version}`,
    notes: y.notes.slice(0, 20000),
    page: `${RELEASES_PAGE}/tag/${tag}`,
    installer: file(y.path, y.size),
    // Published next to the installer by the same build (electron-builder.yml).
    zip: file(`EberClip-${y.version}-win-x64.zip`, null),
  };
}

/**
 * @param {{ fetchImpl?: typeof fetch, now?: () => number, ttlMs?: number, log?: (msg: string) => void }} [opts]
 */
function createEberclipReleases(opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const now = opts.now || Date.now;
  const ttlMs = opts.ttlMs ?? TTL_MS;
  const log = opts.log || ((msg) => console.warn(msg));

  /** @type {{ at: number, release: Release|null }|null} */
  let cache = null;
  /** @type {Promise<Release|null>|null} */
  let inFlight = null;

  async function lookup() {
    const res = await fetchImpl(LATEST_YML, {
      headers: { 'User-Agent': 'eberhex-website' },
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 404: nothing published yet (or only pre-releases).
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for latest.yml`);
    const release = toRelease(await res.text());
    if (!release) throw new Error('latest.yml could not be read');
    return release;
  }

  /**
   * The newest normal release, or null when there's none yet. Throws only when
   * GitHub can't be reached AND nothing was ever fetched.
   * @returns {Promise<Release|null>}
   */
  async function latest() {
    if (cache && now() - cache.at < ttlMs) return cache.release;
    if (!inFlight) {
      inFlight = lookup()
        .then((release) => {
          cache = { at: now(), release };
          return release;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    try {
      return await inFlight;
    } catch (err) {
      log(`[eberclip] release lookup failed: ${err && err.message ? err.message : err}`);
      if (cache) return cache.release; // stale but good
      throw err;
    }
  }

  return { latest };
}

module.exports = { createEberclipReleases, toRelease, parseLatestYml, RELEASES_PAGE };
