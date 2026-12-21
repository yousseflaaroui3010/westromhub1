// Pre-renders the public pages after `vite build`, so each one is served as
// complete HTML: its text, title, description and canonical are in the file,
// for every visitor and every crawler alike (no bot-only version). AI search
// crawlers (OpenAI, Anthropic, Perplexity) do not run JavaScript; Google does,
// later and less reliably. The browser hydrates the same markup (main.tsx).
//
// Writes dist/index.html, taxes.html, insurance.html, privacy.html, 404.html,
// and app.html: the empty shell for the client-only pages (/portfolio...).
import { build } from 'vite';
import { readFile, writeFile, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const outDir = resolve(root, 'dist-ssr');

await build({
  root,
  logLevel: 'warn',
  build: { ssr: 'src/entry-server.tsx', outDir, emptyOutDir: true, rollupOptions: { output: { entryFileNames: 'entry-server.mjs' } } },
});
const { render, PAGES, NOT_FOUND, canonicalOf } = await import(pathToFileURL(resolve(outDir, 'entry-server.mjs')).href);

const escapeAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const escapeText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function setHead(html, page) {
  const canonical = canonicalOf(page);
  const swap = (re, value, label) => {
    if (!re.test(html)) throw new Error(`prerender: ${label} not found in index.html`);
    html = html.replace(re, value);
  };
  swap(/<title>[^<]*<\/title>/, `<title>${escapeText(page.title)}</title>`, 'title');
  swap(/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${escapeAttr(page.description)}" />`, 'description');
  swap(/<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${escapeAttr(page.title)}" />`, 'og:title');
  swap(/<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${escapeAttr(page.description)}" />`, 'og:description');
  swap(/<meta property="twitter:title" content="[^"]*"\s*\/?>/, `<meta property="twitter:title" content="${escapeAttr(page.title)}" />`, 'twitter:title');
  swap(/<meta property="twitter:description" content="[^"]*"\s*\/?>/, `<meta property="twitter:description" content="${escapeAttr(page.description)}" />`, 'twitter:description');
  if (page.noindex) {
    swap(/<meta name="robots" content="[^"]*"\s*\/?>/, '<meta name="robots" content="noindex, follow">', 'robots');
    swap(/\s*<link rel="canonical" href="[^"]*"\s*\/?>/, '', 'canonical');
    swap(/\s*<meta property="og:url" content="[^"]*"\s*\/?>/, '', 'og:url');
  } else {
    swap(/<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${canonical}">`, 'canonical');
    swap(/<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${canonical}" />`, 'og:url');
  }
  return html;
}

const shell = await readFile(resolve(root, 'dist/index.html'), 'utf8');
if (!shell.includes('<div id="root"></div>')) throw new Error('prerender: empty #root not found in dist/index.html');
// The client-only pages keep the empty shell (never indexed), so they never
// flash the pre-rendered home page before their own content.
await writeFile(resolve(root, 'dist/app.html'), shell
  .replace(/<meta name="robots" content="[^"]*"\s*\/?>/, '<meta name="robots" content="noindex, nofollow">')
  .replace(/\s*<link rel="canonical" href="[^"]*"\s*\/?>/, ''));

for (const page of [...PAGES, NOT_FOUND]) {
  const body = await render(page === NOT_FOUND ? '/__not-found__' : page.path);
  if (body.length < 500) throw new Error(`prerender: ${page.path} rendered almost nothing (${body.length} bytes)`);
  const html = setHead(shell.replace('<div id="root"></div>', `<div id="root">${body}</div>`), page);
  await writeFile(resolve(root, 'dist', page.file), html);
  console.log(`prerender: ${page.path} -> dist/${page.file} (${Math.round(html.length / 1024)} KB)`);
}
await rm(outDir, { recursive: true, force: true });
