import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, join } from 'node:path';

const dist = './dist';
const defaultOdDir = join(
  homedir(),
  'Library/Application Support/Open Design/namespaces/release-stable/data/projects/bcc-website-c9fd',
);
const odDir = process.env.OD_PROJECT_DIR ?? defaultOdDir;

if (!existsSync(odDir)) {
  console.log('ℹ️  Open Design mirror skipped (project folder not present).');
  process.exit(0);
}

const mimeByExt = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
};

const dataUriCache = new Map();
function toDataUri(webPath) {
  if (dataUriCache.has(webPath)) return dataUriCache.get(webPath);
  const filePath = join(dist, webPath.replace(/^\//, ''));
  const ext = extname(filePath).toLowerCase();
  const mime = mimeByExt[ext] ?? 'application/octet-stream';
  const buf = readFileSync(filePath);
  const uri = `data:${mime};base64,${buf.toString('base64')}`;
  dataUriCache.set(webPath, uri);
  return uri;
}

const pages = [
  { src: 'index.html', out: 'live-home.html', route: '/' },
  { src: 'youth/index.html', out: 'live-youth.html', route: '/youth/' },
  { src: 'adult/index.html', out: 'live-adult.html', route: '/adult/' },
  { src: 'facilities/index.html', out: 'live-facilities.html', route: '/facilities/' },
  { src: 'contact/index.html', out: 'live-contact.html', route: '/contact/' },
  { src: 'waiver/index.html', out: 'live-waiver.html', route: '/waiver/' },
  { src: '404.html', out: 'live-404.html', route: null },
];

const routeToFile = new Map(
  pages.filter((p) => p.route).map((p) => [p.route.replace(/\/$/, '') || '/', p.out]),
);

const nowIso = new Date().toISOString();
const today = nowIso.slice(0, 10);

function inlineCssAssets(css) {
  return css.replace(/url\((['"]?)(\/images\/[^'")]+)\1\)/g, (_, _q, p) => `url(${toDataUri(p)})`);
}

function transformHtml(raw) {
  let html = raw;

  // Inline external Astro stylesheets.
  html = html.replace(/<link rel="stylesheet" href="(\/_astro\/[^"]+)">/g, (_, href) => {
    const cssPath = join(dist, href.replace(/^\//, ''));
    const css = readFileSync(cssPath, 'utf8');
    return `<style>${inlineCssAssets(css)}</style>`;
  });

  // Inline image URLs inside existing <style> blocks (e.g. hero background).
  html = html.replace(/<style>([\s\S]*?)<\/style>/g, (_, css) => `<style>${inlineCssAssets(css)}</style>`);

  // Inline <img src="/images/..."> as data URIs.
  html = html.replace(/\bsrc="(\/images\/[^"]+)"/g, (_, p) => `src="${toDataUri(p)}"`);

  // Rewrite internal page links to the mirror filenames, preserving fragments.
  html = html.replace(/\bhref="(\/[^"]*)"/g, (full, href) => {
    if (href.startsWith('//') || href.startsWith('/_astro/') || href.startsWith('/favicon')) {
      return full;
    }
    const [pathPart, hash] = href.split('#');
    const key = pathPart === '/' ? '/' : pathPart.replace(/\/$/, '');
    const target = routeToFile.get(key);
    if (!target) return full;
    return `href="${target}${hash ? `#${hash}` : ''}"`;
  });

  return html;
}

for (const page of pages) {
  const srcPath = join(dist, page.src);
  const outPath = join(odDir, page.out);
  const sidecarPath = `${outPath}.artifact.json`;

  const transformed = transformHtml(readFileSync(srcPath, 'utf8'));
  writeFileSync(outPath, transformed, 'utf8');

  let createdAt = '2026-11-04T16:15:00.000Z';
  if (existsSync(sidecarPath)) {
    try {
      const existing = JSON.parse(readFileSync(sidecarPath, 'utf8'));
      if (existing.createdAt) createdAt = existing.createdAt;
    } catch {
      // keep default
    }
  }

  const sidecar = {
    version: 1,
    kind: 'html',
    title: page.out,
    entry: page.out,
    renderer: 'html',
    status: 'complete',
    exports: ['html', 'pdf', 'zip'],
    createdAt,
    updatedAt: nowIso,
    metadata: {
      inferred: true,
      reconciled: true,
      source: `live site mirror ${today}`,
    },
  };
  writeFileSync(sidecarPath, `${JSON.stringify(sidecar, null, 2)}\n`, 'utf8');
}

const notes = `# Live site mirror (${today})

Snapshot of the deployed site at \`dev.bouldercircuscenter.net\`, one self-contained HTML file per page. CSS and images are inlined, so each file renders on its own inside Open Design.

| File | Page |
|---|---|
| \`live-home.html\` | Home |
| \`live-youth.html\` | Youth program |
| \`live-adult.html\` | Adult classes |
| \`live-facilities.html\` | Rental facilities |
| \`live-contact.html\` | Contact |
| \`live-waiver.html\` | Waiver |
| \`live-404.html\` | Not found |

Links between these files are rewritten to the local filenames, so you can navigate the mirror.

## What to know

- These are generated copies, not the source of truth. The Astro repo at \`~/40-49_WORK/45_BCC/45.1_BCC_Website\` builds the real site. Regenerate this mirror anytime with \`npm run mirror\` (it also runs automatically at the end of \`npm run build\` on this machine).
- Edit here freely to explore, then hand the changes back to be ported into the Astro sources before the next build overwrites the mirror.
- The FitDegree schedule and the Skedda calendar are iframes pointing at the live services, so they still load (network required) and cannot be edited here.
- The youth page carries verbatim WordPress copy on purpose. Don't "improve" the wording in this mirror without checking, because the Astro page must stay word-for-word.
- Google Fonts load from the network. Everything else is embedded.
`;
writeFileSync(join(odDir, 'live-mirror-notes.md'), notes, 'utf8');

console.log(`✅ Open Design mirror: ${pages.length} artifacts refreshed in ${odDir}`);
