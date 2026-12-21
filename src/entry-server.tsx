// Build-time renderer for the public pages (scripts/prerender.mjs). It renders
// the same React tree the browser does, so the HTML a crawler reads is the page
// a visitor sees; the browser then hydrates it (main.tsx). Never runs in nginx.
import { StrictMode } from 'react';
import { prerenderToNodeStream } from 'react-dom/static';
import { StaticRouter } from 'react-router-dom';
import App from './App';

export { PAGES, NOT_FOUND, SITE, canonicalOf } from './seo/pages';

export async function render(url: string): Promise<string> {
  const { prelude } = await prerenderToNodeStream(
    <StrictMode>
      <StaticRouter location={url}>
        <App />
      </StaticRouter>
    </StrictMode>,
    // Everything inline: no hidden segments revealed by inline <script>, which
    // the site's Content-Security-Policy (script-src 'self') rightly blocks.
    { progressiveChunkSize: Number.POSITIVE_INFINITY },
  );
  const chunks: Buffer[] = [];
  for await (const chunk of prelude) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}
