/*
 * Every public page's title, description and canonical address, in one place.
 * The build pre-renders each page into its own HTML file with these in <head>
 * (scripts/prerender.mjs), so crawlers that do not run JavaScript (ChatGPT,
 * Claude, Perplexity) see the real page; the browser keeps them in step when
 * the visitor moves between pages (App.tsx).
 */

export const SITE = 'https://wgcassetguide.com';

export interface PageMeta {
  path: string;
  /** The file the build writes, served by nginx for `path`. */
  file: string;
  title: string;
  description: string;
  /** Not indexed (the 404 page). */
  noindex?: boolean;
}

export const PAGES: PageMeta[] = [
  {
    path: '/',
    file: 'index.html',
    title: 'Westrom Owner Advisory Hub | Property Tax, Insurance and Rent Tools for Texas Owners',
    description:
      'Free tools from Westrom Group for Texas rental property owners: check your property tax notice before protesting, review your insurance, and get an instant rent estimate.',
  },
  {
    path: '/taxes',
    file: 'taxes.html',
    title: 'Should You Protest Your Texas Property Taxes? | Westrom Owner Advisory Hub',
    description:
      'Upload your appraisal notice and see if a property tax protest is worth it, with your county deadline and the comparable values that support it. Free for Texas rental owners.',
  },
  {
    path: '/insurance',
    file: 'insurance.html',
    title: 'Rental Property Insurance Review | Westrom Owner Advisory Hub',
    description:
      'Review your rental property insurance declarations page: coverage gaps, deductibles and premium, and connect with brokers who insure Texas rentals.',
  },
  {
    path: '/privacy',
    file: 'privacy.html',
    title: 'Privacy Notice | Westrom Owner Advisory Hub',
    description: 'How the Westrom Owner Advisory Hub handles the documents and details you share: what is read, what is kept, and what is never sent anywhere.',
  },
];

export const NOT_FOUND: PageMeta = {
  path: '/404',
  file: '404.html',
  title: 'Page not found | Westrom Owner Advisory Hub',
  description: 'This page does not exist. Find property tax, insurance and rent tools for Texas rental owners on the Westrom Owner Advisory Hub.',
  noindex: true,
};

export function pageFor(pathname: string): PageMeta {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return PAGES.find((p) => p.path === clean) ?? NOT_FOUND;
}

export const canonicalOf = (p: PageMeta) => SITE + (p.path === '/' ? '/' : p.path);
