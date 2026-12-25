// cover.js – draws book covers: big type, one simple shape, one strong colour.
// Everything is derived from the title, so the same book always gets the same cover,
// and two books rarely look alike on the Kindle's shelf.

const W = 1200, H = 1800;
const ARTICLE = /^(?:(?:the|an?|der|die|das|eine?|les?|la|une?|el|los|las|il|lo|gli|de|het|een)\s+|l['’]\s*)(?=\S)/i;
const FONT = '"Literata", Georgia, "Times New Roman", serif';

// Backgrounds and type differ clearly in lightness: most Kindles show covers in grey.
const DESIGNS = [
  { name: "Moon",   bg: "#2146d0", ink: "#fff4dc", shape: "#ff9d7a", draw: moon },
  { name: "Pages",  bg: "#d93a26", ink: "#fff3e0", shape: "#f9b29c", draw: pages },
  { name: "Letter", bg: "#f4efe3", ink: "#1b1914", shape: "#ffd23f", draw: letter },
  { name: "Tide",   bg: "#ffd23f", ink: "#1b1914", shape: "#1b1914", draw: tide },
];
export const DESIGN_COUNT = DESIGNS.length;

export function hash(s) {
  let h = 2166136261;
  for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Same title → same first design. */
export const firstDesign = (title) => hash(title.trim().toLowerCase()) % DESIGNS.length;

export const fontsReady = (text) => (document.fonts?.load
  ? Promise.all([document.fonts.load('600 100px "Literata"', text || "Aa"), document.fonts.load('400 40px "Literata"', text || "Aa")]).catch(() => {})
  : Promise.resolve());

export function drawCover(index, { title, author }) {
  const d = DESIGNS[index % DESIGNS.length];
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d");
  x.fillStyle = d.bg; x.fillRect(0, 0, W, H);
  const rnd = random(hash(title + "|" + author));
  const box = d.draw(x, d, rnd, title);                       // returns where the title may go
  setTitle(x, title, author, d, box);
  return c;
}

// ---------------------------------------------------------------- shapes

function moon(x, d, rnd) {
  const r = 430 + rnd() * 90, cx = 760 + rnd() * 260, cy = 1270 + rnd() * 160;
  x.fillStyle = d.shape; disc(x, cx, cy, r);
  x.save(); x.beginPath(); x.arc(cx, cy, r, 0, 7); x.clip();   // the shaded side
  x.fillStyle = "#f07f5c"; disc(x, cx + r * 0.42, cy + r * 0.3, r * 1.02);
  x.restore();
  const atFoot = Math.sqrt(Math.max(0, r * r - (H - 118 - cy) ** 2));     // half width of the disc where the author's line runs
  return { x: 100, y: 110, w: 1000, h: 640, author: "bottom", free: cx - atFoot - 150 };
}

function pages(x, d, rnd) {
  // a fan of sheets, opening from the lower left corner
  const n = 7, spread = 0.9 + rnd() * 0.25;
  x.save(); x.translate(150, 1690);
  for (let i = 0; i < n; i++) {
    x.save();
    x.rotate(-0.06 + (i / (n - 1)) * spread);
    x.fillStyle = mix("#d93a26", "#ffe4cf", 0.2 + (0.8 * i) / (n - 1));
    x.beginPath(); x.roundRect?.(0, -930, 560, 930, 10); if (!x.roundRect) x.rect(0, -930, 560, 930); x.fill();
    x.restore();
  }
  x.restore();
  return { x: 100, y: 110, w: 1000, h: 560, author: "under" };
}

function letter(x, d, rnd, title) {
  const main = title.trim().replace(ARTICLE, "");              // "Der Fluss" → F, otherwise most German covers get a D
  const ch = (main.match(/\p{L}|\p{N}/u) || ["A"])[0].toUpperCase();
  x.fillStyle = d.shape; disc(x, 330 + rnd() * 540, 1290, 380);
  x.fillStyle = d.ink; x.font = `600 1300px ${FONT}`; x.textBaseline = "alphabetic"; x.textAlign = "center";
  const m = x.measureText(ch), h = (m.actualBoundingBoxAscent || 950);
  const scale = Math.min(1.25, 1000 / h, 1040 / Math.max(1, m.width));
  x.save(); x.translate(W / 2, 1730); x.scale(scale, scale); x.fillText(ch, 0, 0); x.restore();
  x.textAlign = "left";
  return { x: 100, y: 100, w: 1000, h: 440, author: "under" };
}

function tide(x, d, rnd) {
  const n = 9, amp = 34 + rnd() * 40, len = 520 + rnd() * 320, shift = rnd() * 800;
  x.strokeStyle = d.shape; x.lineCap = "butt";
  for (let i = 0; i < n; i++) {
    x.lineWidth = 6 + i * 6.5;
    const y = 960 + i * 98 + i * i * 1.2;
    x.beginPath();
    for (let px = -40; px <= W + 40; px += 16) {
      const yy = y + Math.sin((px + shift + i * 46) / len * Math.PI * 2) * amp;
      if (px === -40) x.moveTo(px, yy); else x.lineTo(px, yy);
    }
    x.stroke();
  }
  return { x: 100, y: 110, w: 1000, h: 640, author: "under" };
}

// ---------------------------------------------------------------- type

function setTitle(x, title, author, d, box) {
  x.fillStyle = d.ink; x.textAlign = "left"; x.textBaseline = "alphabetic";
  let words = (title.trim() || "Untitled").split(/\s+/);
  let size = 54, a = author;
  const width = () => { x.font = `400 ${size}px ${FONT}`; return x.measureText(a).width; };
  while (size > 40 && width() > box.w) size -= 2;
  while (width() > box.w && a.length > 4) a = a.replace(/[\s,]*[^\s,]*…?$/, "") + "…";
  const atFoot = author && box.author === "bottom" && width() <= box.free;
  const h = box.h - (author && !atFoot ? 130 : 0);
  let best = fit(x, words, box.w, h);
  while (best.size < 46 && words.length > 6) {                 // far too long: shorten rather than print it tiny
    words = [...words.filter((w) => w !== "…").slice(0, -1), "…"];
    best = fit(x, words, box.w, h);
  }
  x.font = `600 ${best.size}px ${FONT}`;
  let y = box.y + best.size * 0.84;
  best.lines.forEach((l, i) => x.fillText(l, box.x, y + i * best.size * LEADING));
  if (!author) return;
  y += (best.lines.length - 1) * best.size * LEADING;           // last line of the title
  width();
  x.fillText(a, box.x, atFoot ? H - 100 : y + best.size * 0.24 + 92);
}

const LEADING = 1.08;

/** Largest type for the box, over 1…9 balanced lines. One more line has to pay off, and lonely words don't. */
function fit(x, words, w, h) {
  x.font = `600 100px ${FONT}`;
  const wide = words.map((t) => x.measureText(t).width), space = x.measureText(" ").width;
  let best = null;
  for (let n = 1; n <= Math.min(9, words.length); n++) {
    const cut = balance(wide, space, n);
    const size = Math.min(330, (w / cut.widest) * 100, h / (n * LEADING));
    const lonely = cut.rows.length > 1 && cut.rows.some(([a, b]) => b - a === 1 && wide[a] < 0.42 * cut.widest);
    if (!best || size * (lonely ? 0.8 : 1) > best.size * 1.12) best = { size, lines: cut.rows.map(([a, b]) => words.slice(a, b).join(" ")) };
  }
  return best;
}

/** Breaks words into n rows so that the widest row is as narrow as possible. */
function balance(wide, space, n) {
  const m = wide.length, sum = [0];
  wide.forEach((v, i) => sum.push(sum[i] + v));
  const row = (a, b) => sum[b] - sum[a] + space * (b - a - 1);
  const cost = Array.from({ length: n + 1 }, () => Array(m + 1).fill(Infinity)), from = cost.map((r) => r.slice());
  cost[0][0] = 0;
  for (let k = 1; k <= n; k++) for (let b = k; b <= m; b++) for (let a = k - 1; a < b; a++) {
    const c = Math.max(cost[k - 1][a], row(a, b));
    if (c < cost[k][b]) { cost[k][b] = c; from[k][b] = a; }
  }
  const rows = [];
  for (let k = n, b = m; k > 0; k--) { rows.unshift([from[k][b], b]); b = from[k][b]; }
  return { rows, widest: cost[n][m] };
}

// ---------------------------------------------------------------- helpers

function disc(x, cx, cy, r) { x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill(); }
function random(seed) { let s = seed || 1; return () => { s = Math.imul(s ^ (s >>> 15), 2246822507); s = Math.imul(s ^ (s >>> 13), 3266489909); s ^= s >>> 16; return (s >>> 0) / 4294967296; }; }
function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [A, B] = [p(a), p(b)];
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(",")})`;
}

/** Canvas → JPEG bytes, synchronously: the share sheet must open within the same tap. */
export function jpegBytes(canvas, quality = 0.9) {
  const bin = atob(canvas.toDataURL("image/jpeg", quality).split(",")[1]);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}
