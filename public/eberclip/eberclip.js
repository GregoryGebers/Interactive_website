'use strict';

// eberhex.com/eberclip (REL-10): fills in the newest version, its size and date,
// and its notes, from /eberclip/latest.json. Without this script the page still
// works: the download links redirect to the newest files on the server.

(function () {
  const RELEASES = 'https://github.com/GregoryGebers/eberclip-releases/releases';

  // Screenshots that fail to load leave their slot's placeholder showing.
  document.querySelectorAll('[data-slot] img').forEach((img) => {
    if (img.complete && !img.naturalWidth) img.remove();
    else img.addEventListener('error', () => img.remove(), { once: true });
  });

  const megabytes = (bytes) => `${Math.round(bytes / 1e6)} MB`;
  const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  function showRelease(r) {
    const parts = [`Version ${r.version}`];
    if (r.installer && r.installer.size) parts.push(megabytes(r.installer.size));
    if (r.date) parts.push(`released ${day(r.date)}`);
    const text = `${parts.join(', ')}. Windows 10 or 11, 64-bit.`;
    document.querySelectorAll('[data-download-meta]').forEach((el) => { el.textContent = text; });
    document.querySelectorAll('[data-download-installer]').forEach((el) => {
      el.textContent = `Download EberClip ${r.version}`;
    });
    if (r.notes) showNotes(r);
  }

  function showSoon() {
    document.querySelectorAll('[data-download]').forEach((el) => { el.hidden = true; });
    document.querySelectorAll('[data-download-meta]').forEach((el) => { el.hidden = true; });
    document.querySelectorAll('[data-soon]').forEach((el) => { el.hidden = false; });
  }

  // A small reader for EberClip's CHANGELOG style: "**Group**" lines, "- " bullets,
  // paragraphs and **bold**. Built with text nodes only, never innerHTML.
  function inline(parent, text) {
    text.split(/(\*\*[^*]+\*\*)/).forEach((bit) => {
      if (!bit) return;
      if (/^\*\*[^*]+\*\*$/.test(bit)) {
        const b = document.createElement('strong');
        b.textContent = bit.slice(2, -2);
        parent.append(b);
      } else {
        parent.append(document.createTextNode(bit));
      }
    });
  }

  function showNotes(r) {
    const box = document.querySelector('[data-news]');
    if (!box) return;
    box.replaceChildren();
    const head = document.createElement('p');
    inline(head, `**EberClip ${r.version}**${r.date ? `, ${day(r.date)}` : ''}.`);
    box.append(head);
    let list = null;
    let bullets = 0;
    const MAX = 14;
    for (const raw of r.notes.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) { list = null; continue; }
      const group = /^\*\*([^*]+)\*\*$/.exec(line);
      const bullet = /^[-*]\s+(.*)$/.exec(line);
      if (group) {
        const h = document.createElement('h3');
        h.textContent = group[1];
        box.append(h);
        list = null;
      } else if (bullet) {
        if (++bullets > MAX) continue;
        if (!list) { list = document.createElement('ul'); box.append(list); }
        const li = document.createElement('li');
        inline(li, bullet[1]);
        list.append(li);
      } else if (!/^#/.test(line)) {
        const p = document.createElement('p');
        inline(p, line);
        box.append(p);
        list = null;
      }
    }
    const more = document.createElement('p');
    const a = document.createElement('a');
    a.href = r.page || RELEASES;
    a.textContent = bullets > MAX ? 'Read the rest on GitHub' : 'Every version on GitHub';
    more.append(a);
    box.append(more);
  }

  fetch('/eberclip/latest.json', { headers: { Accept: 'application/json' } })
    .then((res) => res.json().then((body) => ({ status: res.status, body })))
    .then(({ status, body }) => {
      if (status === 200 && body && body.ok) showRelease(body);
      else if (status === 404) showSoon();
      // 503 (GitHub unreachable): leave the plain links, which still work.
    })
    .catch(() => {});
})();
