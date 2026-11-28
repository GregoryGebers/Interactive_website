'use strict';

// ---- EberClip downloads (eberhex.com/eberclip) -------------------------------
// EberClip's installers live on GitHub, in the public, code-free repo
// GregoryGebers/eberclip-releases (published by EberClip's own CI). This server
// never stores or streams them: it asks GitHub which release is the newest and
// redirects downloads there, so a 180 MB installer never touches Render's
// free-tier bandwidth.
//
// "Newest" means GitHub's /releases/latest: the newest release that is neither a
// draft nor a pre-release. EberClip's trial builds (2.1.0-rc.1) are published as
// pre-releases on purpose, so this page never offers them.
//
// The answer is cached for 10 minutes (GitHub allows 60 unauthenticated calls an
// hour per IP), and a failed lookup serves the last good answer rather than
// breaking the page.

const RELEASES_REPO = 'GregoryGebers/eberclip-releases';
const RELEASES_PAGE = `https://github.com/${RELEASES_REPO}/releases`;
const API_LATEST = `https://api.github.com/repos/${RELEASES_REPO}/releases/latest`;
const TTL_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 5000;

/** @typedef {{ name: string, url: string, size: number }} Asset */
/** @typedef {{ version: string, date: string|null, title: string, notes: string, page: string, installer: Asset|null, zip: Asset|null }} Release */

/**
 * The parts of a GitHub release the page needs.
 * @param {any} r a release object from the GitHub API
 * @returns {Release|null}
 */
function toRelease(r) {
  if (!r || typeof r.tag_name !== 'string' || r.draft || r.prerelease) return null;
  const assets = Array.isArray(r.assets) ? r.assets : [];
  const pick = (re) => {
    const a = assets.find((x) => x && typeof x.name === 'string' && re.test(x.name));
    return a ? { name: a.name, url: String(a.browser_download_url), size: Number(a.size) || 0 } : null;
  };
  const version = r.tag_name.replace(/^v/, '');
  return {
    version,
    date: typeof r.published_at === 'string' ? r.published_at : null,
    title: typeof r.name === 'string' && r.name !== r.tag_name ? r.name : `EberClip ${version}`,
    notes: typeof r.body === 'string' ? r.body.slice(0, 20000) : '',
    page: typeof r.html_url === 'string' ? r.html_url : RELEASES_PAGE,
    installer: pick(/^EberClip-Setup-.+\.exe$/i),
    zip: pick(/^EberClip-.+-win-x64\.zip$/i),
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
    const res = await fetchImpl(API_LATEST, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'eberhex-website' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 404: nothing published yet (or only pre-releases).
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    return toRelease(await res.json());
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

module.exports = { createEberclipReleases, toRelease, RELEASES_PAGE };
