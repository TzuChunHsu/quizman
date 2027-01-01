/** Check HTTP If-None-Match against a current ETag for 304 Not Modified responses (G01). */
export function isEtagMatch(ifNoneMatch: string | null | undefined, currentEtag: string): boolean {
  if (!ifNoneMatch) return false;
  const clean = (s: string) => s.trim().replace(/^W\//, '').replace(/^"|"$/g, '');
  const target = clean(currentEtag);
  return ifNoneMatch.split(',').some((part) => clean(part) === target || part.trim() === '*');
}
