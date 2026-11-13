/** True when `pathname` is the item's page or one of its sub-pages (e.g. /shop/bags under /shop). */
export function isCurrent(pathname: string | null, href: string): boolean {
  return pathname === href || (pathname?.startsWith(`${href}/`) ?? false);
}
