/** The signed-in pages under /portfolio, by address. '' is none of ours. */
export type Page = 'home' | 'one' | 'leads' | 'connect' | 'team' | '';

/** For Westrom staff: anyone else signed in is told so. */
export const STAFF_PAGES: ReadonlySet<Page> = new Set<Page>(['leads', 'connect', 'team']);

export function pageOf(pathname: string): { page: Page; id?: string } {
  const path = pathname.replace(/\/+$/, '');
  const id = path.match(/^\/portfolio\/(\d{1,12})$/)?.[1];
  if (id) return { page: 'one', id };
  const page = ({ '/portfolio': 'home', '/portfolio/leads': 'leads', '/portfolio/connect': 'connect', '/portfolio/team': 'team' } as Record<string, Page>)[path];
  return { page: page ?? '' };
}
