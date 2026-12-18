// Lays the stories of the printed newspaper (src/pages/print/[month].astro) out over A3
// pages, in the browser: each story gets a headline across the page, its cover photo
// over a few columns, and its text flowing through 4 columns from page to page, with
// photos in between. A story that ends halfway down a page is balanced so its columns
// end level, and the next story starts underneath. Unused photos fill "Fotoalbum" pages
// so the paper always has a multiple of 4 pages, as a printer needs.

type Pic = { ref: string; src: string; w: number; h: number; caption: string; story?: string };
type Story = { title: string; kicker: string; standfirst: string; byline: string; placements?: { ref: string; text: string; position: 'before' | 'after'; group?: string }[]; cover?: Pic; photos: Pic[]; album: Pic[] };
type Data = { monthLabel: string; edition: number; stories: Story[] };

type Token = { t?: string; br?: boolean; path: Element[] };
type Item =
  | { type: 'text'; el: Element; tokens: Token[]; start: number; lead: boolean }
  | { type: 'block'; el: Element }
  | { type: 'fig'; pic: Pic; keepOrder?: boolean; group?: string };

const MM = 96 / 25.4;
const COLS = 4;
const GAP = 6 * MM;
const SLACK = 2; // px kept free at the bottom of each column, in case print renders a hair taller
const MIN_WORDS = 5; // never leave fewer words than this at the bottom or top of a column

export async function layoutNewspaper() {
  const status = document.getElementById('status')!;
  const data: Data = JSON.parse(document.getElementById('print-data')!.textContent!);
  const paper = document.getElementById('paper')!;
  const anchor = document.getElementById('after-stories')!;

  // Measure with the real fonts, or line breaks change once they load.
  await Promise.all(
    [
      '11pt "Literata Variable"', 'italic 11pt "Literata Variable"', 'bold 11pt "Literata Variable"',
      '600 40pt "Newsreader Variable"', 'italic 14pt "Newsreader Variable"',
      '800 40pt "Archivo Variable"', '600 9pt "Archivo Variable"',
    ].map((f) => document.fonts.load(f, 'AaÉë')),
  );
  await document.fonts.ready;

  let sheets: HTMLElement[] = [];
  const newSheet = (section: string) => {
    const s = document.createElement('section');
    s.className = 'sheet story-page';
    s.innerHTML =
      `<header class="runhead"><span class="section">${section}</span>` +
      `<span>Travel Engineers · ${data.monthLabel} · Editie ${data.edition}</span><span class="pg"></span></header>` +
      `<div class="area"></div>`;
    paper.insertBefore(s, anchor);
    sheets.push(s);
    return s.querySelector('.area') as HTMLElement;
  };

  // ── Geometry, measured from a first sheet ──
  let area = newSheet('Reisverhalen');
  const W = area.clientWidth;
  const H = area.clientHeight;
  const colW = (W - GAP * (COLS - 1)) / COLS;
  const colX = (i: number) => i * (colW + GAP);
  const spanW = (n: number) => n * colW + (n - 1) * GAP;

  const sourceOf = (i: number) => document.querySelector(`.src-body[data-story="${i}"]`) as HTMLElement;

  // ── Text items ──
  const tokenize = (el: Element): Token[] => {
    const out: Token[] = [];
    const walk = (node: Node, path: Element[]) => {
      node.childNodes.forEach((ch) => {
        if (ch.nodeType === Node.TEXT_NODE) {
          for (const t of (ch.textContent ?? '').split(/(?<=\s)/)) if (t) out.push({ t, path });
        } else if (ch instanceof Element) {
          if (ch.tagName === 'BR') out.push({ br: true, path });
          else walk(ch, [...path, ch]);
        }
      });
    };
    walk(el, []);
    return out;
  };

  // Emphasise the complete opening sentence before measuring the columns.
  const emphasizeOpening = (tokens: Token[]): Token[] => {
    const text = tokens.map((tok) => tok.br ? '\n' : tok.t ?? '').join('');
    if (!text.trim()) return tokens;
    const segmenter = new Intl.Segmenter('nl', { granularity: 'sentence' });
    const first = segmenter.segment(text)[Symbol.iterator]().next().value?.segment ?? text;
    const end = first.trimEnd().length;
    const strong = document.createElement('strong');
    const boldElements = new Map<Element, Element>();
    const boldPath = (path: Element[]) => [strong, ...path.map((el) => {
      let copy = boldElements.get(el);
      if (!copy) { copy = el.cloneNode(false) as Element; boldElements.set(el, copy); }
      return copy;
    })];
    const result: Token[] = [];
    let offset = 0;
    for (const tok of tokens) {
      const value = tok.br ? '\n' : tok.t ?? '';
      const stop = offset + value.length;
      const before = value.slice(0, Math.max(0, end - offset));
      if (before) result.push(tok.br ? tok : { t: before, path: boldPath(tok.path) });
      const after = value.slice(Math.max(0, end - offset));
      if (after) result.push(tok.br ? tok : { t: after, path: tok.path });
      offset = stop;
    }
    return result;
  };

  const build = (it: Extract<Item, { type: 'text' }>, s: number, e: number) => {
    const p = document.createElement(it.el.tagName);
    if (it.lead && s === 0) p.className = 'lead';
    if (s > 0) p.className = 'cont';
    const clones = new Map<Element, Element>();
    for (let i = s; i < e; i++) {
      const tok = it.tokens[i];
      let parent: Element = p;
      for (const orig of tok.path) {
        let c = clones.get(orig);
        if (!c) {
          c = orig.cloneNode(false) as Element;
          clones.set(orig, c);
          parent.appendChild(c);
        }
        parent = c;
      }
      parent.appendChild(tok.br ? document.createElement('br') : document.createTextNode(i === e - 1 ? tok.t!.trimEnd() : tok.t!));
    }
    return p;
  };

  const figure = (pic: Pic, cls: string, width: number, maxRatio: number) => {
    const f = document.createElement('figure');
    f.className = cls;
    const img = document.createElement('img');
    img.src = pic.src;
    img.alt = '';
    img.style.height = `${(width * Math.min(pic.h / pic.w, maxRatio)).toFixed(1)}px`;
    f.appendChild(img);
    if (pic.caption) {
      const c = document.createElement('figcaption');
      c.textContent = pic.caption;
      f.appendChild(c);
    }
    return f;
  };

  const itemsFor = (i: number, story: Story): Item[] => {
    const blocks = [...sourceOf(i).children].filter((el) => {
      const empty = (el.textContent ?? '').replace(/[\s ]/g, '') === '';
      return !(empty && !el.querySelector('img'));
    });
    const items: Item[] = [];
    let firstText = true;
    for (const el of blocks) {
      if (el.tagName === 'P' && !el.querySelector('img')) {
        const tokens = tokenize(el);
        items.push({ type: 'text', el, tokens: firstText ? emphasizeOpening(tokens) : tokens, start: 0, lead: firstText });
        firstText = false;
      } else if (el.tagName === 'P' && el.querySelector('img')) {
        // A photo inside the story text: show it like the other inline photos.
        const img = el.querySelector('img')!;
        items.push({ type: 'fig', pic: { ref: img.src, src: img.currentSrc || img.src, w: Number(img.getAttribute('width')) || 4, h: Number(img.getAttribute('height')) || 3, caption: img.alt } });
      } else {
        items.push({ type: 'block', el });
      }
    }
    // Spread the story's photos through the text, between paragraphs.
    const textIdx = items.map((it, k) => (it.type === 'text' ? k : -1)).filter((k) => k >= 0);
    const placements = story.placements ?? [];
    const photos = story.photos.filter((pic) => !placements.some((placement) => placement.ref === pic.ref));
    const n = photos.length;
    const at = photos.map((_, j) => textIdx[Math.min(textIdx.length - 1, Math.floor(((j + 1) * textIdx.length) / (n + 1)))]);
    for (let j = n - 1; j >= 0; j--) items.splice(at[j] + 1, 0, { type: 'fig', pic: photos[j] });
    for (const placement of placements) {
      const pinned = story.photos.find((pic) => pic.ref === placement.ref);
      if (!pinned) continue;
      const marker = placement.text.toLocaleLowerCase('nl');
      const index = items.findIndex((it) => it.type === 'text' && (it.el.textContent ?? '').toLocaleLowerCase('nl').includes(marker));
      const at = index < 0 ? items.length : index + (placement.position === 'after' ? 1 : 0);
      items.splice(at, 0, { type: 'fig', pic: pinned, keepOrder: true, group: placement.group });
    }
    return items;
  };

  // ── Flow items into columns ──
  type Slot = { col: number; top: number };
  const flow = (queueIn: Item[], slots: Slot[], limit: number, target: HTMLElement) => {
    const queue = queueIn.slice();
    const cols: HTMLElement[] = [];
    let deferred: Item[] = [];
    let used = 0; // lowest column bottom, for balancing
    for (const slot of slots) {
      if (!queue.length && !deferred.length) break;
      const avail = limit - slot.top - SLACK;
      const col = document.createElement('div');
      col.className = 'col';
      col.style.cssText = `left:${colX(slot.col)}px;top:${slot.top}px;width:${colW}px`;
      target.appendChild(col);
      cols.push(col);
      if (avail < 25 * MM) continue;
      const fits = () => col.offsetHeight <= avail;

      // Photos that didn't fit at the bottom of the previous column go on top here.
      while (deferred.length) {
        const it = deferred[0] as Extract<Item, { type: 'fig' }>;
        const node = figure(it.pic, 'inline', colW, 1.34);
        col.appendChild(node);
        if (!fits() && col.children.length > 1) { node.remove(); break; }
        deferred.shift();
      }

      while (queue.length) {
        const it = queue[0];
        if (it.type === 'fig') {
          const following = queue[1];
          if (it.group && following?.type === 'fig' && following.group === it.group) {
            const first = figure(it.pic, 'inline', colW, 1.34);
            const second = figure(following.pic, 'inline', colW, 1.34);
            const hadContent = col.children.length > 0;
            col.append(first, second);
            if (fits()) { queue.splice(0, 2); continue; }
            first.remove();
            second.remove();
            if (hadContent) break;
          }
          const node = figure(it.pic, 'inline', colW, 1.34);
          col.appendChild(node);
          if (fits() || col.children.length === 1) { queue.shift(); continue; }
          node.remove();
          if (it.keepOrder) break;
          deferred.push(queue.shift()!); // keep the text going, photo goes to the next column
          continue;
        }
        if (it.type === 'block') {
          const node = it.el.cloneNode(true) as Element;
          col.appendChild(node);
          const heading = /^H[1-6]$/.test(it.el.tagName);
          // A heading needs a few lines of text under it, or it moves to the next column.
          const ok = fits() && (!heading || avail - col.offsetHeight > 22 * MM);
          if (ok || col.children.length === 1) { queue.shift(); continue; }
          node.remove();
          break;
        }
        // Text: the whole rest of the paragraph, or as many words as fit.
        const whole = build(it, it.start, it.tokens.length);
        col.appendChild(whole);
        if (fits()) { queue.shift(); continue; }
        whole.remove();
        let lo = it.start, hi = it.tokens.length;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          const part = build(it, it.start, mid);
          col.appendChild(part);
          const ok = fits();
          part.remove();
          if (ok) lo = mid; else hi = mid;
        }
        let k = Math.min(lo, it.tokens.length - MIN_WORDS);
        if (k - it.start >= MIN_WORDS) {
          // The most words that fit always ends at the end of a line.
          col.appendChild(build(it, it.start, k));
          queue[0] = { ...it, start: k };
        } else if (col.children.length === 0) {
          // An empty column that can't even take a few words: force it, to avoid a loop.
          k = Math.max(lo, it.start + 1);
          col.appendChild(build(it, it.start, k));
          if (k >= it.tokens.length) queue.shift(); else queue[0] = { ...it, start: k };
        }
        break;
      }
      used = Math.max(used, slot.top + col.offsetHeight);
    }
    return { rest: [...deferred, ...queue], cols, bottom: used };
  };

  // ── Stories ──
  let tops = Array(COLS).fill(0) as number[];
  const storyPage: number[] = [];
  const placeAbs = (el: HTMLElement, left: number, top: number, width: number) => {
    el.style.cssText += `;left:${left}px;top:${top}px;width:${width}px`;
    area.appendChild(el);
    return el;
  };
  const header = (story: Story, cont = false) => {
    const h = document.createElement('header');
    h.className = cont ? 'story-head cont' : 'story-head';
    h.innerHTML = cont
      ? `<span class="kicker">Vervolg</span> <h2></h2>`
      : `<p class="kicker"></p><h2></h2>${story.standfirst ? '<p class="standfirst"></p>' : ''}<p class="byline"></p>`;
    h.querySelector('h2')!.textContent = story.title;
    if (!cont) {
      h.querySelector('.kicker')!.textContent = story.kicker;
      h.querySelector('.byline')!.textContent = story.byline;
      if (story.standfirst) h.querySelector('.standfirst')!.textContent = story.standfirst;
    }
    return h;
  };
  const freshPage = (story?: Story) => {
    area = newSheet('Reisverhalen');
    tops = Array(COLS).fill(0);
    if (story) {
      const h = placeAbs(header(story, true), 0, 0, W);
      tops = Array(COLS).fill(h.offsetHeight + 4 * MM);
    }
  };

  for (let i = 0; i < data.stories.length; i++) {
    status.textContent = `Verhaal ${i + 1} van ${data.stories.length} opmaken…`;
    await new Promise((r) => setTimeout(r));
    const story = data.stories[i];
    let y0 = Math.max(...tops);
    let rule: HTMLElement | null = null;
    if (y0 > 0) {
      // Room for the headline, the cover and a good start of the text? Otherwise a new page.
      if (H - y0 < 150 * MM) { freshPage(); y0 = 0; }
      else {
        rule = document.createElement('div');
        rule.className = 'story-rule';
        rule.style.top = `${y0 + 3 * MM}px`;
        area.appendChild(rule);
        y0 += 8 * MM;
      }
    }
    const head = placeAbs(header(story), 0, y0, W);
    let y1 = y0 + head.offsetHeight + 5 * MM;
    storyPage[i] = sheets.length; // 1-based among story sheets; front page added later

    // Cover: 3 columns wide for landscape photos, 2 for portrait ones.
    let coverCols = 0;
    if (story.cover) {
      const landscape = story.cover.w / story.cover.h >= 1.15;
      coverCols = landscape ? 3 : 2;
      const width = spanW(coverCols);
      let fig = figure(story.cover, 'cover', width, landscape ? 0.75 : 1.25);
      placeAbs(fig, 0, y1, width);
      const maxH = H - y1 - 70 * MM;
      if (fig.offsetHeight > maxH) {
        // Too tall for what's left of the page: crop it shorter.
        fig.remove();
        const img = fig.querySelector('img')!;
        img.style.height = `${Math.max(60 * MM, parseFloat(img.style.height) - (fig.offsetHeight - maxH))}px`;
        fig = placeAbs(fig, 0, y1, width);
      }
      const coverBottom = y1 + fig.offsetHeight + 5 * MM;
      tops = Array.from({ length: COLS }, (_, c) => (c < coverCols ? coverBottom : y1));
    } else {
      tops = Array(COLS).fill(y1);
    }

    let queue = itemsFor(i, story);
    for (let guard = 0; guard < 40 && queue.length; guard++) {
      const slots = tops.map((top, col) => ({ col, top }));
      const trial = flow(queue, slots, H, area);
      if (trial.rest.length) {
        queue = trial.rest;
        freshPage(story);
        continue;
      }
      // The story ends on this page: find the lowest column height that still holds it all.
      trial.cols.forEach((c) => c.remove());
      let lo = Math.max(...tops) + 10 * MM, hi = H;
      while (hi - lo > 2) {
        const mid = (lo + hi) / 2;
        const t = flow(queue, slots, mid, area);
        t.cols.forEach((c) => c.remove());
        if (t.rest.length) lo = mid; else hi = mid;
      }
      const final = flow(queue, slots, hi, area);
      queue = final.rest;
      // Next story starts under the tallest column of this one (or the cover).
      const bottoms = final.cols.map((c) => c.offsetTop + c.offsetHeight);
      tops = Array(COLS).fill(Math.max(...bottoms, ...tops.map((t, c) => (c < coverCols ? t - 5 * MM : 0))));
    }
  }

  // ── Photos for the album pages ──
  const albumPics = data.stories.flatMap((s) => s.album);
  const coffeeIndex = albumPics.findIndex((pic) => pic.ref === '/uploads/img4920.jpeg');
  const hammockIndex = albumPics.findIndex((pic) => pic.ref === '/uploads/img7264.jpeg');
  if (coffeeIndex >= 0 && hammockIndex >= 0) {
    albumPics[coffeeIndex] = albumPics[hammockIndex];
    albumPics.splice(hammockIndex, 1);
  }
  const justified = (pics: Pic[], top: number, bottom: number, target: HTMLElement) => {
    // Rows of photos at their own proportions, scaled to fill the page width exactly.
    const capH = 9 * MM;
    const gap = 4 * MM;
    let y = top;
    let k = 0;
    while (k < pics.length) {
      const row: Pic[] = [];
      let sum = 0;
      const rowTarget = 92 * MM;
      while (k + row.length < pics.length) {
        const p = pics[k + row.length];
        const r = Math.min(Math.max(p.w / p.h, 0.6), 1.8);
        row.push(p);
        sum += r;
        if (sum * rowTarget + gap * (row.length - 1) >= W) break;
      }
      const full = sum * rowTarget + gap * (row.length - 1) >= W;
      const h = full ? (W - gap * (row.length - 1)) / sum : rowTarget;
      if (y + h + capH > bottom) break;
      let x = 0;
      for (const p of row) {
        const r = Math.min(Math.max(p.w / p.h, 0.6), 1.8);
        const f = document.createElement('figure');
        f.className = 'album-photo';
        f.innerHTML = `<img alt="">${p.caption ? '<figcaption></figcaption>' : ''}`;
        (f.querySelector('img') as HTMLImageElement).src = p.src;
        (f.querySelector('img') as HTMLImageElement).style.height = `${h}px`;
        if (p.caption) f.querySelector('figcaption')!.textContent = p.caption;
        f.style.cssText = `left:${x}px;top:${y}px;width:${h * r}px`;
        target.appendChild(f);
        x += h * r + gap;
      }
      k += row.length;
      y += h + capH + gap;
    }
    return k;
  };

  // Space left under the last story: fill it with photos rather than leave it white.
  let next = 0;
  const lastBottom = Math.max(...tops);
  if (H - lastBottom > 80 * MM && albumPics.length) {
    const t = document.createElement('div');
    t.className = 'album-title';
    t.innerHTML = '<p class="kicker">Nog meer foto\'s</p>';
    t.style.top = `${lastBottom + 6 * MM}px`;
    area.appendChild(t);
    next += justified(albumPics, lastBottom + 6 * MM + t.offsetHeight + 2 * MM, H, area);
  }

  // Pad to a multiple of 4 pages with album pages.
  const fixed = 1 + paper.querySelectorAll('.sheet[data-sheet]').length; // front + puzzles + back
  let total = fixed + sheets.length;
  let firstAlbum = 0;
  // If the unused photos run out, the album shows the month's other photos again, larger.
  const reuse = data.stories.flatMap((s) => [...(s.cover ? [s.cover] : []), ...s.photos]);
  while (total % 4 !== 0) {
    if (next >= albumPics.length) {
      if (!reuse.length) break;
      albumPics.push(...reuse);
      reuse.length = 0;
    }
    area = newSheet('Fotoalbum');
    if (!firstAlbum) firstAlbum = sheets.length;
    const t = document.createElement('div');
    t.className = 'album-title';
    t.innerHTML = `<p class="kicker">Fotoalbum</p><h2>Meer foto's van ${data.monthLabel.split(' ')[0]}</h2>`;
    area.appendChild(t);
    const placed = justified(albumPics.slice(next), t.offsetHeight + 5 * MM, H, area);
    next += placed;
    total++;
  }

  // ── Page numbers, index on the front page ──
  const all = [...paper.querySelectorAll('.sheet')] as HTMLElement[];
  all.forEach((s, i) => { const pg = s.querySelector('.pg'); if (pg) pg.textContent = `Pagina ${i + 1}`; });
  const pageOf = (el: Element) => all.indexOf(el as HTMLElement) + 1;
  document.querySelectorAll<HTMLElement>('.pg-ref[data-story]').forEach((el) => {
    el.textContent = String(storyPage[Number(el.dataset.story)] + 1);
  });
  document.querySelectorAll<HTMLElement>('.pg-ref[data-sheet]').forEach((el) => {
    const key = el.dataset.sheet;
    if (key === 'album') {
      if (firstAlbum) { el.textContent = String(firstAlbum + 1); el.closest('li')!.hidden = false; }
      return;
    }
    const sheet = paper.querySelector(`.sheet[data-sheet="${key}"]`);
    if (sheet) el.textContent = String(pageOf(sheet));
  });

  // ── Wait for the photos, then report ──
  const imgs = [...paper.querySelectorAll('img')];
  let loaded = 0, failed = 0;
  const report = () => {
    const pages = all.length;
    const fourOk = pages % 4 === 0;
    const base = `${pages} pagina's A3${fourOk ? '' : ` (geen veelvoud van 4: te weinig foto's voor het fotoalbum)`}`;
    if (loaded + failed < imgs.length) {
      status.textContent = `${base} · foto's laden ${loaded + failed}/${imgs.length}…`;
    } else {
      status.textContent = failed
        ? `${base} · ${failed} foto's konden niet laden, ververs de pagina`
        : `${base} · Klaar om te printen`;
      status.classList.toggle('ready', !failed);
    }
  };
  imgs.forEach((img) => {
    if (img.complete && img.naturalWidth) loaded++;
    else if (img.complete) failed++;
    else {
      img.addEventListener('load', () => { loaded++; report(); }, { once: true });
      img.addEventListener('error', () => { failed++; report(); }, { once: true });
    }
  });
  report();
  document.getElementById('print')!.addEventListener('click', () => window.print());
  document.documentElement.dataset.layout = 'done';
}
