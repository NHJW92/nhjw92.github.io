// Puzzle generators for the printed newspaper (src/pages/print/[month].astro).
// Both are deterministic: the same words and seed always give the same grid, so the
// puzzle doesn't change between a preview and the final print. Change `seed` in the
// month's yml file to get a different arrangement.

/** Small seeded random generator (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

function shuffle<T>(arr: T[], rand: () => number) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** "Abu Dhabi" -> "ABUDHABI", "Indonesië" -> "INDONESIE". */
export function letters(word: string) {
  return word
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
}

/** Letter count for a clue, e.g. "Abu Dhabi" -> "3,5". */
export function enumeration(word: string) {
  return word
    .split(/[\s-]+/)
    .map((w) => letters(w).length)
    .filter(Boolean)
    .join(',');
}

// ───────────────────────── Woordzoeker ─────────────────────────

export type WordSearch = {
  size: number;
  grid: string[][];
  /** Words that made it into the grid, as written in the yml (sorted). */
  words: string[];
  /** Words that did not fit; shown as a warning in the preview. */
  skipped: string[];
  /** The hidden message spelled by the leftover letters. */
  message: string;
  /** Cells used by words, for the solution. */
  used: boolean[][];
};

// Directions: right, down, diagonal down-right, diagonal up-right, left (backwards).
// No other backwards directions, so the puzzle stays friendly.
const WS_DIRS: [number, number][] = [
  [0, 1],
  [1, 0],
  [1, 1],
  [-1, 1],
  [0, -1],
];

export function wordSearch(opts: { words: string[]; size: number; message: string; seed: number; tries?: number }): WordSearch {
  const { size, message, seed } = opts;
  const target = letters(message).length;
  const pool = [...new Set(opts.words.map((w) => w.trim()).filter(Boolean))].filter((w) => {
    const l = letters(w).length;
    return l >= 3 && l <= size;
  });
  const rand = rng(seed);
  const tries = opts.tries ?? 400;
  let best: { grid: (string | null)[][]; placed: string[]; empties: number } | null = null;

  for (let t = 0; t < tries; t++) {
    const grid: (string | null)[][] = Array.from({ length: size }, () => Array(size).fill(null));
    let empties = size * size;
    const placed: string[] = [];
    // Long words first (they are hardest to fit), with some randomness in between.
    const order = shuffle(pool, rand).sort((a, b) => letters(b).length - letters(a).length + (rand() - 0.5) * 6);
    for (const word of order) {
      if (empties === target) break;
      const w = letters(word);
      let done = false;
      // Prefer placements that overlap existing letters: they use fewer cells,
      // which leaves room for more words.
      let bestSpot: { r: number; c: number; d: [number, number]; fresh: number } | null = null;
      for (let k = 0; k < 120 && !done; k++) {
        const d = WS_DIRS[Math.floor(rand() * WS_DIRS.length)];
        const r0 = Math.floor(rand() * size);
        const c0 = Math.floor(rand() * size);
        const r1 = r0 + d[0] * (w.length - 1);
        const c1 = c0 + d[1] * (w.length - 1);
        if (r1 < 0 || r1 >= size || c1 < 0 || c1 >= size) continue;
        let fresh = 0;
        let ok = true;
        for (let i = 0; i < w.length; i++) {
          const cell = grid[r0 + d[0] * i][c0 + d[1] * i];
          if (cell === null) fresh++;
          else if (cell !== w[i]) { ok = false; break; }
        }
        if (!ok || fresh === 0) continue;
        if (empties - fresh < target) continue;
        if (!bestSpot || fresh < bestSpot.fresh) bestSpot = { r: r0, c: c0, d, fresh };
        if (bestSpot.fresh < w.length && k > 40) done = true;
      }
      if (bestSpot) {
        for (let i = 0; i < w.length; i++) grid[bestSpot.r + bestSpot.d[0] * i][bestSpot.c + bestSpot.d[1] * i] = w[i];
        empties -= bestSpot.fresh;
        placed.push(word);
      }
    }
    if (!best || empties - target < best.empties - target || (empties === target && placed.length > best.placed.length)) {
      best = { grid, placed, empties };
    }
    if (empties === target && placed.length >= pool.length * 0.6) break;
  }

  if (!best || best.empties !== target) {
    throw new Error(
      `Woordzoeker: kon het raster van ${size}×${size} niet precies vullen met de boodschap "${message}" ` +
        `(${best ? best.empties - target : '?'} letters te veel over). Voeg woorden toe, kies een kleiner raster of verander de seed.`,
    );
  }
  const msg = letters(message);
  let m = 0;
  const used = best.grid.map((row) => row.map((c) => c !== null));
  const grid = best.grid.map((row) => row.map((c) => c ?? msg[m++]));
  return {
    size,
    grid,
    used,
    message,
    words: [...best.placed].sort((a, b) => a.localeCompare(b, 'nl')),
    skipped: pool.filter((w) => !best!.placed.includes(w)),
  };
}

// ───────────────────────── Kruiswoordpuzzel ─────────────────────────

export type ClueIn = { woord: string; omschrijving: string };
export type Clue = { n: number; word: string; clue: string; len: string; row: number; col: number; across: boolean };
export type Crossword = {
  rows: number;
  cols: number;
  /** Letter per cell, null for black squares. */
  grid: (string | null)[][];
  numbers: (number | null)[][];
  across: Clue[];
  down: Clue[];
  skipped: string[];
};

type Placement = { word: string; clue: string; w: string; r: number; c: number; across: boolean };

export function crossword(opts: { clues: ClueIn[]; maxCols: number; maxRows: number; seed: number; tries?: number }): Crossword {
  const { maxCols, maxRows, seed } = opts;
  const items = opts.clues
    .map((c) => ({ word: c.woord.trim(), clue: c.omschrijving.trim(), w: letters(c.woord) }))
    .filter((c) => c.w.length >= 2);
  const rand = rng(seed);
  const tries = opts.tries ?? 300;
  let best: { placed: Placement[]; area: number } | null = null;

  for (let t = 0; t < tries; t++) {
    const order = shuffle(items, rand).sort((a, b) => (t === 0 ? b.w.length - a.w.length : 0));
    const cells = new Map<string, { ch: string; a: boolean; d: boolean }>();
    const key = (r: number, c: number) => `${r},${c}`;
    let minR = 0, maxR = 0, minC = 0, maxC = 0;
    const placed: Placement[] = [];

    const put = (p: Placement) => {
      for (let i = 0; i < p.w.length; i++) {
        const r = p.r + (p.across ? 0 : i);
        const c = p.c + (p.across ? i : 0);
        const k = key(r, c);
        const cell = cells.get(k) ?? { ch: p.w[i], a: false, d: false };
        if (p.across) cell.a = true; else cell.d = true;
        cells.set(k, cell);
        minR = Math.min(minR, r); maxR = Math.max(maxR, r);
        minC = Math.min(minC, c); maxC = Math.max(maxC, c);
      }
      placed.push(p);
    };

    const fits = (w: string, r: number, c: number, across: boolean) => {
      const dr = across ? 0 : 1, dc = across ? 1 : 0;
      if (cells.has(key(r - dr, c - dc)) || cells.has(key(r + dr * w.length, c + dc * w.length))) return -1;
      let cross = 0;
      for (let i = 0; i < w.length; i++) {
        const rr = r + dr * i, cc = c + dc * i;
        const cell = cells.get(key(rr, cc));
        if (cell) {
          if (cell.ch !== w[i] || (across ? cell.a : cell.d)) return -1;
          cross++;
        } else {
          // No letters touching from the side, or words would run together.
          if (cells.has(key(rr + dc, cc + dr)) || cells.has(key(rr - dc, cc - dr))) return -1;
        }
      }
      const nMinR = Math.min(minR, r), nMaxR = Math.max(maxR, r + dr * (w.length - 1));
      const nMinC = Math.min(minC, c), nMaxC = Math.max(maxC, c + dc * (w.length - 1));
      if (nMaxR - nMinR + 1 > maxRows || nMaxC - nMinC + 1 > maxCols) return -1;
      return cross;
    };

    const [first, ...rest] = order;
    put({ ...first, r: 0, c: 0, across: rand() < 0.7 });
    let queue = rest;
    for (let pass = 0; pass < 3 && queue.length; pass++) {
      const left: typeof queue = [];
      for (const it of queue) {
        let bestSpot: { r: number; c: number; across: boolean; score: number } | null = null;
        for (const [k, cell] of cells) {
          const [r0, c0] = k.split(',').map(Number);
          for (let i = 0; i < it.w.length; i++) {
            if (it.w[i] !== cell.ch) continue;
            for (const across of [true, false]) {
              const r = across ? r0 : r0 - i;
              const c = across ? c0 - i : c0;
              const cross = fits(it.w, r, c, across);
              if (cross <= 0) continue;
              const area = (Math.max(maxR, r + (across ? 0 : it.w.length - 1)) - Math.min(minR, r) + 1) *
                (Math.max(maxC, c + (across ? it.w.length - 1 : 0)) - Math.min(minC, c) + 1);
              const score = cross * 40 - area * 0.15 + rand() * 6;
              if (!bestSpot || score > bestSpot.score) bestSpot = { r, c, across, score };
            }
          }
        }
        if (bestSpot) put({ ...it, r: bestSpot.r, c: bestSpot.c, across: bestSpot.across });
        else left.push(it);
      }
      queue = left;
    }
    const area = (maxR - minR + 1) * (maxC - minC + 1);
    const norm = placed.map((p) => ({ ...p, r: p.r - minR, c: p.c - minC }));
    if (!best || norm.length > best.placed.length || (norm.length === best.placed.length && area < best.area)) {
      best = { placed: norm, area };
    }
  }

  const placed = best!.placed;
  const rows = Math.max(...placed.map((p) => p.r + (p.across ? 1 : p.w.length)));
  const cols = Math.max(...placed.map((p) => p.c + (p.across ? p.w.length : 1)));
  const grid: (string | null)[][] = Array.from({ length: rows }, () => Array(cols).fill(null));
  for (const p of placed) for (let i = 0; i < p.w.length; i++) grid[p.r + (p.across ? 0 : i)][p.c + (p.across ? i : 0)] = p.w[i];

  // Standard numbering: row by row, a number wherever a word starts.
  const numbers: (number | null)[][] = Array.from({ length: rows }, () => Array(cols).fill(null));
  const starts = new Map<string, number>();
  let n = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (placed.some((p) => p.r === r && p.c === c)) {
        numbers[r][c] = ++n;
        starts.set(`${r},${c}`, n);
      }
    }
  }
  const clue = (p: Placement): Clue => ({
    n: starts.get(`${p.r},${p.c}`)!,
    word: p.word,
    clue: p.clue,
    len: enumeration(p.word),
    row: p.r,
    col: p.c,
    across: p.across,
  });
  const byN = (a: Clue, b: Clue) => a.n - b.n;
  return {
    rows,
    cols,
    grid,
    numbers,
    across: placed.filter((p) => p.across).map(clue).sort(byN),
    down: placed.filter((p) => !p.across).map(clue).sort(byN),
    skipped: items.filter((it) => !placed.some((p) => p.word === it.word)).map((it) => it.word),
  };
}
