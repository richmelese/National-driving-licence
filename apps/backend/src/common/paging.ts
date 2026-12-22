/** page / limit from query strings: page ≥ 1, 1 ≤ limit ≤ 100. */
export function pageParams(page?: string | number, limit?: string | number, defLimit = 25) {
  const p = Math.max(1, Math.floor(Number(page) || 1));
  const l = Math.min(100, Math.max(1, Math.floor(Number(limit) || defLimit)));
  return { page: p, limit: l, skip: (p - 1) * l };
}

/** The paged list shape shared by every server-paginated endpoint. */
export function paged<T>(items: T[], total: number, page: number, limit: number) {
  return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
}
