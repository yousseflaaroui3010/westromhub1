/** The signed-in pages under /portfolio, by address. '' is none of ours. */
export type Page = 'home' | 'one' | 'leads' | 'connect' | 'team' | '';

/**
 * A possible client's page: everything under /portfolio/lead. Undefined: not one of those. Null: one whose link is
 * damaged. Email apps like to add a "." or ")" to a link; what comes after the 22 characters does not matter.
 */
export function leadToken(pathname: string): string | null | undefined {
  const rest = pathname.match(/^\/portfolio\/lead(?:\/+(.*))?$/);
  return rest ? rest[1]?.match(/^([\w-]{22})(?![\w-])/)?.[1] ?? null : undefined;
}

/** For Westrom staff: anyone else signed in is told so. */
export const STAFF_PAGES: ReadonlySet<Page> = new Set<Page>(['leads', 'connect', 'team']);

export function pageOf(pathname: string): { page: Page; id?: string } {
  const path = pathname.replace(/\/+$/, '');
  const id = path.match(/^\/portfolio\/(\d{1,12})$/)?.[1];
  if (id) return { page: 'one', id };
  const page = ({ '/portfolio': 'home', '/portfolio/leads': 'leads', '/portfolio/connect': 'connect', '/portfolio/team': 'team' } as Record<string, Page>)[path];
  return { page: page ?? '' };
}
