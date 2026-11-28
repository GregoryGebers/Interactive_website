'use strict';

const { createEberclipReleases, RELEASES_PAGE } = require('../services/eberclipReleases.service');

// ---- eberhex.com/eberclip ----------------------------------------------------
// The page itself is static (public/eberclip/). These routes tell it which
// version is newest and send downloads to GitHub:
//
//   GET /eberclip/latest.json     { version, date, title, notes, installer, zip }
//   GET /eberclip/download        302 → the newest installer (EberClip-Setup-x.y.z.exe)
//   GET /eberclip/download/zip    302 → the newest portable zip
//
// The download links always mean "newest", so they can be shared anywhere (a
// YouTube description, Discord) and never go stale. They work without JavaScript.

function registerEberclipRoutes(app, releases = createEberclipReleases()) {
  app.get('/eberclip/latest.json', async (req, res) => {
    try {
      const release = await releases.latest();
      if (!release) {
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.status(404).json({ ok: false, reason: 'none-yet' });
      }
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.json({ ok: true, ...release });
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({ ok: false, reason: 'github-unreachable' });
    }
  });

  function download(kind) {
    return async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      let release;
      try {
        release = await releases.latest();
      } catch {
        // GitHub didn't answer and nothing is cached: GitHub's own page for the
        // newest release still gets people their download.
        return res.redirect(302, `${RELEASES_PAGE}/latest`);
      }
      const asset = release && release[kind];
      if (!asset) return res.redirect(302, '/eberclip/#not-yet');
      // A count of downloads, nothing about who: Render keeps logs briefly.
      console.log(`[eberclip] download ${kind} ${release.version}`);
      return res.redirect(302, asset.url);
    };
  }

  app.get('/eberclip/download', download('installer'));
  app.get('/eberclip/download/zip', download('zip'));
}

module.exports = { registerEberclipRoutes };
