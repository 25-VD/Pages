// reader.js – the pages on the drawn e-reader: real page turns, type size and typeface,
// so people see what their Kindle will do with the text before they send it.

const SIZES = [0.72, 0.84, 1, 1.18, 1.4, 1.68, 2];
const FACES = ["serif", "sans"];

export class Reader {
  /** @param view element whose box is the page; @param onChange called after every layout or page turn */
  constructor(view, onChange) {
    this.view = view;
    this.onChange = onChange || (() => {});
    this.flow = document.createElement("div");
    this.flow.className = "flow";
    view.append(this.flow);
    this.size = 2; this.face = 0; this.index = 0; this.pages = 1; this.gap = 32;
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(view);
    document.fonts?.addEventListener?.("loadingdone", () => this.layout());
  }

  set(nodes, lang) {
    this.flow.replaceChildren(...nodes);
    this.flow.lang = lang || "";
    this.index = 0;
    this.layout();
    this.index = this.openingPage(nodes); this.place(); this.onChange(this);
    this.flow.querySelectorAll("img").forEach((im) => im.addEventListener("load", () => this.layout(), { once: true }));
  }

  get canGrow() { return this.size < SIZES.length - 1; }
  get canShrink() { return this.size > 0; }
  grow(step) { this.size = Math.max(0, Math.min(SIZES.length - 1, this.size + step)); this.layout(); this.blink(); }
  toggleFace() { this.face = (this.face + 1) % FACES.length; this.layout(); this.blink(); }

  turn(step) {
    const i = Math.max(0, Math.min(this.pages - 1, this.index + step));
    if (i === this.index) return false;
    this.index = i; this.place(); this.blink(); this.onChange(this);
    return true;
  }

  /** Opens the book where reading starts. Title page and imprint are one page turn back. */
  openingPage(nodes) {
    const long = (el) => el && !/^H\d$/.test(el.tagName) && el.textContent.trim().length >= 160;
    const isHead = (el) => /^H\d$/.test(el.tagName);
    let i = nodes.findIndex((el, k) => { if (!isHead(el)) return false; while (k < nodes.length && isHead(nodes[k])) k++; return long(nodes[k]); });
    if (i < 0) i = nodes.findIndex(long);
    return i > 0 ? Math.min(this.pages - 1, this.pageOf(nodes[i])) : 0;
  }

  // ---- internals

  layout() {
    const w = this.view.clientWidth, h = this.view.clientHeight;
    if (!w || !h) return;
    const anchor = this.anchor();                                   // keep the reading position
    const f = this.flow;
    const px = Math.max(9, (w / 19.5) * SIZES[this.size]);
    const line = Math.round(px * 1.42);
    const rows = Math.max(3, Math.floor(h / line));
    f.dataset.face = FACES[this.face];
    f.style.setProperty("--px", px.toFixed(2) + "px");
    f.style.setProperty("--line", line + "px");
    f.style.setProperty("--page-h", rows * line + "px");
    f.style.width = w + "px";
    f.style.height = rows * line + "px";
    f.style.columnWidth = w + "px";
    f.style.columnGap = this.gap + "px";
    this.w = w;
    this.pages = Math.max(1, Math.round((f.scrollWidth + this.gap) / (w + this.gap)));
    this.index = anchor ? Math.min(this.pages - 1, this.pageOf(anchor)) : 0;
    this.place();
    this.onChange(this);
  }

  pageOf(el) { return Math.max(0, Math.floor((el.offsetLeft + 1) / ((this.w || 1) + this.gap))); }

  anchor() {
    if (!this.index || !this.w) return null;
    let last = null;
    for (const el of this.flow.children) {
      const p = this.pageOf(el);
      if (p === this.index) return el;
      if (p > this.index) break;
      last = el;
    }
    return last;
  }

  place() { this.flow.style.transform = `translateX(${-(this.w + this.gap) * this.index}px)`; }

  blink() {                                                         // the short refresh of an e-ink screen
    this.view.classList.remove("blink");
    void this.view.offsetWidth;
    this.view.classList.add("blink");
  }
}
