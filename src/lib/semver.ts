export function parseSemver(raw: string): { core: number[]; pre: string[] } {
  const withoutBuild = raw.split("+")[0];
  const [corePart, prePart] = withoutBuild.split("-", 2);
  const core = corePart.split(".").map((n) => parseInt(n, 10) || 0);
  const pre = prePart ? prePart.split(".") : [];
  return { core, pre };
}

/**
 * SemVer 2.0 comparator:
 * - 1.0.7 > 1.0.7-beta.2 > 1.0.7-beta.1 > 1.0.6
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < Math.max(pa.core.length, pb.core.length); i++) {
    const diff = (pa.core[i] || 0) - (pb.core[i] || 0);
    if (diff !== 0) return diff;
  }
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
    const sa = pa.pre[i];
    const sb = pb.pre[i];
    if (sa === undefined) return -1;
    if (sb === undefined) return 1;
    const na = /^\d+$/.test(sa) ? parseInt(sa, 10) : null;
    const nb = /^\d+$/.test(sb) ? parseInt(sb, 10) : null;
    if (na !== null && nb !== null && na !== nb) return na - nb;
    if (sa !== sb) return sa.localeCompare(sb);
  }
  return 0;
}
