// epub.js – baut aus Absätzen und Bildern ein gültiges EPUB 3 (mit NCX für ältere Kindles).
// Enthält einen kleinen ZIP-Schreiber (unkomprimiert), damit keine weitere Bibliothek nötig ist.

const enc = new TextEncoder();
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s) => esc(s).replace(/"/g, "&quot;");

// Keine festen Schriftgrößen/-arten: der Kindle soll alles bestimmen.
const CSS = `p { margin: 0; text-indent: 1.2em; }
p.erster, p.li { text-indent: 0; }
p.li { margin: 0.2em 0 0.2em 1.2em; text-indent: -1.2em; }
h1 { font-size: 1.6em; margin: 1.2em 0 0.8em; text-align: center; page-break-before: always; }
h2 { font-size: 1.3em; margin: 1.2em 0 0.6em; }
h3 { font-size: 1.1em; margin: 1em 0 0.4em; }
div.bild { text-align: center; margin: 1em 0; text-indent: 0; }
div.bild img { max-width: 100%; }
sup { font-size: 0.7em; vertical-align: super; line-height: 0; }
`;

const CONTAINER = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

const xhtml = (lang, title, body) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="utf-8"/><title>${esc(title)}</title><link rel="stylesheet" type="text/css" href="../style.css"/></head>
<body>
${body}
</body>
</html>`;

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function buildEpub({ title, author, lang, items, images, cover }) {
  // Kapitel aufteilen
  const hasH1 = items.some((it) => it[0] === "para" && it[1].kind === "h" && it[1].level === 1);
  const splitLevel = hasH1 ? 1 : 2;
  const chapters = [[]];
  let size = 0;
  for (const it of items) {
    const isSplit = it[0] === "para" && it[1].kind === "h" && it[1].level <= splitLevel;
    if ((isSplit && chapters[chapters.length - 1].length) || size > 120000) { chapters.push([]); size = 0; }
    chapters[chapters.length - 1].push(it);
    size += it[0] === "para" ? it[1].text.length : 200;
  }

  const toc = [], files = [];
  let hid = 0;
  const previewParts = [];
  chapters.forEach((chap, ci) => {
    const fname = `kap${String(ci + 1).padStart(4, "0")}.xhtml`;
    const bodyHtml = [];
    let first = true;
    for (const it of chap) {
      if (it[0] === "img") {
        bodyHtml.push(`<div class="bild"><img src="../images/${it[1]}" alt=""/></div>`);
        first = true;
        continue;
      }
      const para = it[1];
      const content = para.html();
      if (!content) continue;
      if (para.kind === "h") {
        hid++;
        bodyHtml.push(`<h${para.level} id="h${hid}">${content}</h${para.level}>`);
        if (para.level <= 2) toc.push([para.level, content.replace(/<[^>]+>/g, ""), `text/${fname}#h${hid}`]);
        first = true;
      } else {
        const cls = para.kind === "li" ? "li" : (first ? "erster" : "");
        bodyHtml.push(cls ? `<p class="${cls}">${content}</p>` : `<p>${content}</p>`);
        first = false;
      }
    }
    if (previewParts.join("").length < 12000) previewParts.push(...bodyHtml);
    files.push([fname, xhtml(lang, title, bodyHtml.join("\n"))]);
  });
  if (!toc.length) toc.push([1, title, `text/${files[0][0]}`]);

  const bookId = `urn:uuid:${uuid()}`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");

  // nav.xhtml (zweistufig)
  const tocTitle = { de: "Inhalt", fr: "Table des matières", es: "Índice", it: "Indice", nl: "Inhoud" }[lang] || "Contents";
  const top = Math.min(...toc.map((t) => t[0]));
  const parts = ["<ol>"];
  let openLi = false, inSub = false;
  for (const [lvl, text, href] of toc) {
    const link = `<a href="${escAttr(href)}">${text || "Abschnitt"}</a>`;
    if (lvl === top || !openLi) {
      if (inSub) { parts.push("</ol>"); inSub = false; }
      if (openLi) parts.push("</li>");
      parts.push(`<li>${link}`);
      openLi = true;
    } else {
      if (!inSub) { parts.push("<ol>"); inSub = true; }
      parts.push(`<li>${link}</li>`);
    }
  }
  if (inSub) parts.push("</ol>");
  parts.push("</li>", "</ol>");
  const nav = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="utf-8"/><title>${tocTitle}</title></head>
<body>
<nav epub:type="toc" id="toc"><h1>${tocTitle}</h1>
${parts.join("\n")}
</nav>
</body>
</html>`;

  const ncx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${bookId}"/></head>
<docTitle><text>${esc(title)}</text></docTitle>
<navMap>
${toc.map(([, text, href], i) => `<navPoint id="n${i + 1}" playOrder="${i + 1}"><navLabel><text>${text || "Abschnitt"}</text></navLabel><content src="${escAttr(href)}"/></navPoint>`).join("\n")}
</navMap>
</ncx>`;

  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="css" href="style.css" media-type="text/css"/>',
  ];
  if (cover) manifest.push('<item id="cover-img" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>');
  for (const im of images) manifest.push(`<item id="${im.name.replace(".", "_")}" href="images/${im.name}" media-type="image/jpeg"/>`);
  const spine = [];
  files.forEach(([fname], i) => {
    manifest.push(`<item id="k${i + 1}" href="text/${fname}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="k${i + 1}"/>`);
  });
  const meta = [
    `<dc:identifier id="bookid">${bookId}</dc:identifier>`,
    `<dc:title>${esc(title)}</dc:title>`,
    `<dc:language>${lang}</dc:language>`,
    `<meta property="dcterms:modified">${now}</meta>`,
  ];
  if (author) meta.push(`<dc:creator>${esc(author)}</dc:creator>`);
  if (cover) meta.push('<meta name="cover" content="cover-img"/>');
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    ${meta.join("\n    ")}
  </metadata>
  <manifest>
    ${manifest.join("\n    ")}
  </manifest>
  <spine toc="ncx">
    ${spine.join("\n    ")}
  </spine>
</package>`;

  const entries = [
    ["mimetype", enc.encode("application/epub+zip")],
    ["META-INF/container.xml", enc.encode(CONTAINER)],
    ["OEBPS/content.opf", enc.encode(opf)],
    ["OEBPS/nav.xhtml", enc.encode(nav)],
    ["OEBPS/toc.ncx", enc.encode(ncx)],
    ["OEBPS/style.css", enc.encode(CSS)],
    ...files.map(([f, c]) => [`OEBPS/text/${f}`, enc.encode(c)]),
    ...images.map((im) => [`OEBPS/images/${im.name}`, im.data]),
  ];
  if (cover) entries.push(["OEBPS/images/cover.jpg", cover]);
  return { epub: zipStore(entries), chapters: files.length, previewHtml: previewParts.join("\n") };
}

// ---------------------------------------------------------------- ZIP (unkomprimiert)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipStore(entries) {
  return zipWrite(entries.map(([name, data]) => ({ name, data, method: 0, crc: crc32(data), usize: data.length })));
}

// Schreibt ZIP-Einträge. data ist bei method 8 bereits komprimiert (z. B. 1:1 aus einem
// vorhandenen EPUB übernommen), dann müssen crc und usize mitgegeben werden.
export function zipWrite(entries) {
  const chunks = [], central = [];
  let offset = 0;
  const DOS_TIME = 0, DOS_DATE = (0 << 9) | (1 << 5) | 1;      // 1980-01-01
  for (const { name, data, method, crc, usize } of entries) {
    const nameBytes = enc.encode(name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);                 // UTF-8-Dateinamen
    local.setUint16(8, method, true);
    local.setUint16(10, DOS_TIME, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, usize, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, method, true);
    cen.setUint16(12, DOS_TIME, true);
    cen.setUint16(14, DOS_DATE, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, usize, true);
    cen.setUint16(28, nameBytes.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cenSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cenSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let pos = 0;
  for (const c of all) { out.set(c, pos); pos += c.length; }
  return out;
}

export { crc32 };
