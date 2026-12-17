// The line drawn for one leg of the route: straight, or a smooth curve through `via` points.
export type LatLng = [number, number];

/** Chaikin smoothing (3 passes) through a → via… → b. Keeps both ends in place. */
export function legPath(a: LatLng, b: LatLng, via?: LatLng[] | null): LatLng[] {
  if (!via?.length) return [a, b];
  let pts: LatLng[] = [a, ...via, b];
  for (let pass = 0; pass < 3; pass++) {
    const out: LatLng[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [p, q] = [pts[i], pts[i + 1]];
      out.push([0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]], [0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]]);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}
