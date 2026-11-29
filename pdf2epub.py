#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
pdf2epub – wandelt eine PDF in ein EPUB mit fließendem Text um.

Damit lassen sich auf dem Kindle Schriftgröße, Schriftart, Zeilenabstand und
Ränder frei einstellen. Bei einer PDF geht das nicht, weil das Seitenlayout
fest ist.

Was der Konverter macht:
  * Kopf- und Fußzeilen sowie Seitenzahlen entfernen
  * Zeilen wieder zu Absätzen zusammenfügen, auch über Seitenwechsel hinweg
  * Silbentrennung am Zeilenende auflösen ("Bei-\nspiel" -> "Beispiel")
  * Überschriften erkennen (Schriftgröße, PDF-Inhaltsverzeichnis) und daraus
    Kapitel und ein Kindle-Inhaltsverzeichnis bauen
  * fett, kursiv und hochgestellt (Fußnotenzeichen) übernehmen
  * Bilder übernehmen, Grafikseiten als Bild einfügen, Titelseite als Cover
  * keine festen Schriftgrößen oder -arten, damit die Kindle-Einstellungen gelten

Nutzung:  python3 pdf2epub.py eingabe.pdf ausgabe.epub [--title T] [--author A]
Benötigt: PyMuPDF  (pip install pymupdf)

Rückgabewerte: 0 ok · 3 kein Text (gescannte PDF) · 4 PyMuPDF fehlt ·
               5 passwortgeschützt · 6 beschädigt · 1 sonstiger Fehler
"""

from __future__ import annotations

import argparse
import collections
import datetime
import hashlib
import html
import json
import re
import statistics
import sys
import uuid
import zipfile
from pathlib import Path

try:
    import pymupdf as fitz
except ImportError:
    try:
        import fitz  # ältere PyMuPDF-Versionen
    except ImportError:
        print("PyMuPDF fehlt (pip install pymupdf)", file=sys.stderr)
        sys.exit(4)

SENTENCE_END = re.compile(r'[.!?:…]["“”»«\'’)\]]*$')
PAGE_NUMBER = re.compile(r'^[\s\-–—|•·]*(?:seite\s+|page\s+|s\.\s*)?'
                         r'(\d{1,4}|[ivxlcdm]{1,7})(?:\s*(?:/|von|of)\s*\d{1,4})?[\s\-–—|•·]*$',
                         re.IGNORECASE)
BULLET = re.compile(r'^\s*(?:[•●▪■◦‣\-–—]\s|\(?\d{1,3}[.)]\s|\(?[a-z][.)]\s)')
INVALID_XML = re.compile('[\x00-\x08\x0b\x0c\x0e-\x1f￾￿�]')
MARGIN = 0.085            # oberer/unterer Seitenrand für Kopf-/Fußzeilen (Anteil der Seitenhöhe)

LANG_WORDS = {
    "de": "der die das und ist nicht mit sich auf für den dem ein eine auch als wird",
    "en": "the and of to is that with for as was on are be this by have",
    "fr": "le la les et des est une pour que dans qui pas sur sont avec",
    "es": "el la los las que de y en por una con para es del se",
    "it": "il di che la per una sono con non del gli della alla",
    "nl": "de het een en van dat is niet met zijn voor ook op",
}


# --------------------------------------------------------------------------
# Hilfsfunktionen
# --------------------------------------------------------------------------

def clean(s: str) -> str:
    return INVALID_XML.sub("", s.replace("\xa0", " "))


def norm_key(s: str) -> str:
    return re.sub(r"\d+", "#", re.sub(r"\s+", " ", s.strip().lower()))


def norm_title(s: str) -> str:
    return re.sub(r"[\W_]+", "", s.lower())


def span_style(span: dict) -> tuple:
    font = span.get("font", "")
    flags = span.get("flags", 0)
    bold = bool(flags & 16) or bool(re.search(r"bold|black|heavy|semibold", font, re.I))
    italic = bool(flags & 2) or bool(re.search(r"italic|oblique", font, re.I))
    sup = bool(flags & 1)
    return (bold, italic, sup)


class Line:
    __slots__ = ("runs", "x0", "y0", "x1", "y1", "size", "page", "text")

    def __init__(self, runs, bbox, size, page):
        self.runs = runs                      # Liste von [text, style]
        self.x0, self.y0, self.x1, self.y1 = bbox
        self.size = size
        self.page = page
        self.text = "".join(r[0] for r in runs).strip()


def make_line(line: dict, page: int) -> Line | None:
    runs, weights = [], collections.Counter()
    for sp in line.get("spans", []):
        t = clean(sp.get("text", ""))
        if not t:
            continue
        runs.append([t, span_style(sp)])
        if t.strip():
            weights[round(sp.get("size", 0) * 2) / 2] += len(t.strip())
    if not runs or not weights:
        return None
    size = weights.most_common(1)[0][0]
    # Hochstellung nur bei kleiner Schrift wirklich als <sup> behandeln
    for r in runs:
        if r[1][2] and len(r[0].strip()) > 4:
            r[1] = (r[1][0], r[1][1], False)
    return Line(runs, line["bbox"], size, page)


# --------------------------------------------------------------------------
# Absätze
# --------------------------------------------------------------------------

class Para:
    def __init__(self, kind="p", level=0, page=0):
        self.kind = kind          # p | h | li
        self.level = level
        self.page = page
        self.runs: list[list] = []
        self.first_y = self.last_y = None     # Lage auf der Seite (für Spaltenwechsel)
        self.indent = False                   # erste Zeile eingerückt?

    @property
    def text(self) -> str:
        return "".join(r[0] for r in self.runs).strip()

    def add_line(self, line: Line) -> None:
        runs = [list(r) for r in line.runs]
        # führende Leerzeichen der neuen Zeile entfernen
        while runs and not runs[0][0].strip():
            runs.pop(0)
        if not runs:
            return
        runs[0][0] = runs[0][0].lstrip()
        if self.runs:
            self.join_text(runs[0][0])
        self.runs.extend(runs)
        if self.first_y is None:
            self.first_y = line.y0
        self.last_y = line.y0

    def join_text(self, next_text: str) -> None:
        """Verbindet das Ende des Absatzes mit dem Anfang der nächsten Zeile."""
        last = self.runs[-1]
        last[0] = last[0].rstrip()
        t = last[0]
        if t.endswith("\xad"):                                   # weiches Trennzeichen
            last[0] = t[:-1]
        elif (len(t) >= 2 and t[-1] in "-‐" and t[-2].isalpha()
              and next_text[:1].islower()):
            last[0] = t[:-1]                                     # Silbentrennung auflösen
        elif t[-1:] in "-‐/" and t[-2:-1].isalpha():
            pass                                                 # "Ost-West", URL: ohne Leerzeichen
        else:
            last[0] = t + " "

    def merge(self, other: "Para") -> None:
        if not other.runs:
            return
        if self.runs:
            other.runs[0][0] = other.runs[0][0].lstrip()
            self.join_text(other.runs[0][0])
        self.runs.extend(other.runs)
        self.page, self.last_y = other.page, other.last_y

    def html(self) -> str:
        out, cur_style, buf = [], None, []

        def flush():
            if not buf:
                return
            text = html.escape("".join(buf), quote=False)
            b, i, s = cur_style
            if s:
                text = f"<sup>{text}</sup>"
            if i:
                text = f"<i>{text}</i>"
            if b and self.kind != "h":
                text = f"<b>{text}</b>"
            out.append(text)

        for text, style in self.runs:
            if style != cur_style and text.strip():
                flush()
                buf, cur_style = [], style
            elif cur_style is None:
                cur_style = style
            buf.append(text)
        flush()
        s = re.sub(r"\s+", " ", "".join(out)).strip()
        # Leerzeichen innerhalb der Tags nach außen ziehen
        return re.sub(r"\s+(</(?:b|i|sup)>)", r"\1 ", s).strip()


# --------------------------------------------------------------------------
# Konverter
# --------------------------------------------------------------------------

class Converter:
    def __init__(self, pdf: Path, title: str = "", author: str = ""):
        self.pdf = pdf
        try:
            self.doc = fitz.open(str(pdf))
        except Exception as e:                   # noqa: BLE001
            raise IOError("PDF ist beschädigt oder keine gültige PDF-Datei") from e
        if self.doc.needs_pass:
            raise PermissionError("PDF ist passwortgeschützt")
        meta = self.doc.metadata or {}
        self.title = title or (meta.get("title") or "").strip() or pdf.stem
        self.author = author or (meta.get("author") or "").strip()
        self.images: dict[str, tuple[str, bytes]] = {}   # name -> (media-type, data)
        self.stats = collections.Counter()

    # ---- Analyse ---------------------------------------------------------

    def extract(self):
        pages = []
        flags = fitz.TEXT_PRESERVE_IMAGES | getattr(fitz, "TEXT_MEDIABOX_CLIP", 0)
        for pno, page in enumerate(self.doc):
            d = page.get_text("dict", flags=flags, sort=False)
            blocks = []
            for b in d.get("blocks", []):
                if b.get("type") == 0:
                    lines = [ln for ln in (make_line(l, pno) for l in b.get("lines", [])) if ln and ln.text]
                    if lines:
                        blocks.append(("text", self.merge_same_baseline(lines)))
                elif b.get("type") == 1 and b.get("image"):
                    blocks.append(("img", b))
            pages.append({"blocks": blocks, "h": page.rect.height or 1, "w": page.rect.width or 1})
        return pages

    @staticmethod
    def merge_same_baseline(lines: list[Line]) -> list[Line]:
        """PyMuPDF zerlegt eine sichtbare Zeile manchmal in mehrere Stücke."""
        out: list[Line] = []
        for ln in lines:
            prev = out[-1] if out else None
            if (prev and abs(ln.y1 - prev.y1) < 0.35 * max(ln.size, 1)
                    and ln.x0 >= prev.x1 - 2):
                gap = ln.x0 - prev.x1
                if gap > 0.15 * ln.size and prev.runs and not prev.runs[-1][0].endswith(" "):
                    prev.runs[-1][0] += " "
                prev.runs.extend(ln.runs)
                prev.x1, prev.y0 = max(prev.x1, ln.x1), min(prev.y0, ln.y0)
                prev.text = "".join(r[0] for r in prev.runs).strip()
            else:
                out.append(ln)
        return out

    def find_furniture(self, pages) -> set:
        """Kopf-/Fußzeilen: Zeilen im Seitenrand, die auf vielen Seiten gleich sind."""
        n = len(pages)
        counts = collections.Counter()
        all_sizes = collections.Counter()
        for p in pages:
            for kind, blk in p["blocks"]:
                if kind == "text":
                    for ln in blk:
                        all_sizes[ln.size] += len(ln.text)
        approx_body = all_sizes.most_common(1)[0][0] if all_sizes else 10.0
        small: dict = {}
        for p in pages:
            seen = set()
            for kind, blk in p["blocks"]:
                if kind != "text":
                    continue
                for ln in blk:
                    if ln.y1 < MARGIN * p["h"] or ln.y0 > (1 - MARGIN) * p["h"]:
                        k = norm_key(ln.text)
                        seen.add(k)
                        small[k] = small.get(k, True) and ln.size < approx_body * 0.92
            counts.update(seen)
        threshold = max(3, int(0.25 * n))
        rep = {k for k, c in counts.items() if n >= 4 and c >= threshold}
        rep |= {k for k, c in counts.items() if c >= 2 and small.get(k)}
        return rep

    def is_furniture(self, ln: Line, page: dict, repeated: set) -> bool:
        in_margin = ln.y1 < MARGIN * page["h"] or ln.y0 > (1 - MARGIN) * page["h"]
        if not in_margin:
            return False
        if PAGE_NUMBER.match(ln.text):
            return True
        return norm_key(ln.text) in repeated

    def body_size(self, pages, repeated) -> float:
        sizes = collections.Counter()
        for p in pages:
            for kind, blk in p["blocks"]:
                if kind == "text":
                    for ln in blk:
                        if not self.is_furniture(ln, p, repeated):
                            sizes[ln.size] += len(ln.text)
        return sizes.most_common(1)[0][0] if sizes else 10.0

    def outline_titles(self) -> dict:
        """Kapitel aus dem PDF-Inhaltsverzeichnis (Lesezeichen)."""
        result = {}
        try:
            for level, title, page in self.doc.get_toc(simple=True):
                key = norm_title(title)
                if key and page >= 1:
                    result.setdefault(page - 1, []).append((key, min(level, 3)))
        except Exception:
            pass
        return result

    # ---- Bilder ----------------------------------------------------------

    def add_image(self, data: bytes, ext: str) -> str | None:
        ext = (ext or "").lower()
        media = {"jpeg": "image/jpeg", "jpg": "image/jpeg", "png": "image/png", "gif": "image/gif"}.get(ext)
        try:
            pix = fitz.Pixmap(data)
            ok_cs = pix.colorspace is not None and pix.colorspace.n in (1, 3)
            if not (media and ok_cs and not pix.alpha):
                if pix.colorspace is None or pix.colorspace.n not in (1, 3):
                    pix = fitz.Pixmap(fitz.csRGB, pix)
                if pix.alpha:
                    pix = fitz.Pixmap(pix, 0)
                try:
                    data, media, ext = pix.tobytes("jpeg", jpg_quality=85), "image/jpeg", "jpg"
                except Exception:
                    data, media, ext = pix.tobytes("png"), "image/png", "png"
        except Exception:
            if not media:
                return None
        name = f"img{len(self.images) + 1:04d}.{'jpg' if ext == 'jpeg' else ext}"
        self.images[name] = (media, data)
        return name

    def render_page(self, pno: int, zoom: float = 1.6) -> str | None:
        pix = self.doc[pno].get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
        try:
            data = pix.tobytes("jpeg", jpg_quality=82)
            return self.add_image(data, "jpeg")
        except Exception:
            return self.add_image(pix.tobytes("png"), "png")

    # ---- Aufbau ----------------------------------------------------------

    def build(self) -> list:
        pages = self.extract()
        repeated = self.find_furniture(pages)
        body = self.body_size(pages, repeated)
        outline = self.outline_titles()
        total_chars = sum(len(ln.text) for p in pages for k, b in p["blocks"] if k == "text" for ln in b)
        if total_chars < 40 * max(1, len(pages)) * 0.5 and total_chars < 2000:
            raise ValueError("kein Text gefunden")

        img_hashes = collections.Counter()
        for p in pages:
            img_hashes.update({hashlib.md5(b["image"]).hexdigest() for k, b in p["blocks"] if k == "img"})

        items: list = []
        for pno, p in enumerate(pages):
            page_chars = sum(len(ln.text) for k, b in p["blocks"] if k == "text" for ln in b)
            if pno == 0 and page_chars < 200:
                self.stats["cover_skipped"] += 1        # Titelbild wird zum Cover
                continue
            if page_chars < 250 and self.page_is_graphic(pno, p):
                name = self.render_page(pno)
                if name:
                    items.append(("img", name))
                    self.stats["graphic_pages"] += 1
                continue
            for kind, blk in p["blocks"]:
                if kind == "img":
                    name = self.keep_image(blk, p, img_hashes, len(pages))
                    if name:
                        items.append(("img", name))
                    continue
                lines = []
                for ln in blk:
                    if self.is_furniture(ln, p, repeated):
                        self.stats["furniture_removed"] += 1
                    else:
                        lines.append(ln)
                if lines:
                    items.extend(self.paragraphs(lines, body, outline.get(pno, [])))
        items = self.merge_across(items)
        self.stats["pages"] = len(pages)
        return items

    def page_is_graphic(self, pno: int, p: dict) -> bool:
        try:
            drawings = len(self.doc[pno].get_drawings())
        except Exception:
            drawings = 0
        big_images = sum(1 for k, b in p["blocks"] if k == "img"
                         and (b["bbox"][2] - b["bbox"][0]) * (b["bbox"][3] - b["bbox"][1]) > 0.3 * p["w"] * p["h"])
        return drawings > 40 or (big_images and page_has_text_overlay(p))

    def keep_image(self, blk: dict, p: dict, hashes: collections.Counter, npages: int) -> str | None:
        x0, y0, x1, y1 = blk["bbox"]
        if blk.get("width", 0) < 80 or blk.get("height", 0) < 80:
            return None
        if (x1 - x0) * (y1 - y0) < 0.015 * p["w"] * p["h"]:
            return None
        h = hashlib.md5(blk["image"]).hexdigest()
        if npages >= 4 and hashes[h] >= max(3, 0.25 * npages):   # Logo auf jeder Seite
            return None
        self.stats["images"] += 1
        return self.add_image(blk["image"], blk.get("ext", ""))

    def heading_level(self, text: str, size: float, body: float, all_bold: bool,
                      outline: list) -> int:
        key = norm_title(text)
        if key:
            for okey, level in outline:
                if key == okey or (len(key) > 6 and okey.startswith(key)) or (len(okey) > 6 and key.startswith(okey)):
                    return level
        if len(text) > 160:
            return 0
        if size >= body * 1.6:
            return 1
        if size >= body * 1.18:
            return 2
        if all_bold and len(text) < 90 and not SENTENCE_END.search(text) and len(text.split()) <= 12:
            return 3
        return 0

    def paragraphs(self, lines: list[Line], body: float, outline: list) -> list:
        out: list = []
        left = min(ln.x0 for ln in lines)
        right = max(ln.x1 for ln in lines)
        width = max(right - left, 1)
        gaps = [b.y0 - a.y0 for a, b in zip(lines, lines[1:]) if 0 < b.y0 - a.y0 < 4 * body]
        typical_gap = statistics.median(gaps) if gaps else body * 1.3

        cur: Para | None = None
        prev: Line | None = None
        for ln in lines:
            all_bold = all(r[1][0] for r in ln.runs if r[0].strip())
            level = self.heading_level(ln.text, ln.size, body, all_bold, outline) \
                if (ln.size >= body * 1.18 or all_bold or outline) else 0
            if level and len(lines) > 3 and ln.size < body * 1.18 and not outline:
                level = 0          # fette Zeile mitten im Fließtext: keine Überschrift
            if level:
                if cur and cur.kind == "h" and cur.level == level and prev and \
                        ln.y0 - prev.y1 < ln.size:
                    cur.add_line(ln)                       # mehrzeilige Überschrift
                else:
                    cur = Para("h", level, ln.page)
                    cur.add_line(ln)
                    out.append(("para", cur))
                prev = ln
                continue

            new_para = cur is None or cur.kind == "h"
            if not new_para and prev is not None:
                gap = ln.y0 - prev.y0
                indent = (ln.x0 - left > 0.8 * body and prev.x0 - left < 0.5 * body
                          and cur.kind != "li")
                short_prev = prev.x1 < right - 0.12 * width and SENTENCE_END.search(prev.text)
                big_gap = gap > 1.45 * typical_gap
                size_change = abs(ln.size - prev.size) > 1.5
                bullet = bool(BULLET.match(ln.text))
                new_para = big_gap or indent or bool(short_prev) or size_change or bullet
            if new_para:
                cur = Para("li" if BULLET.match(ln.text) else "p", 0, ln.page)
                cur.indent = ln.x0 - left > 0.8 * body
                out.append(("para", cur))
            cur.add_line(ln)
            prev = ln
        return out

    @staticmethod
    def merge_across(items: list) -> list:
        """Absätze zusammenfügen, die durch Seiten-/Spaltenwechsel getrennt wurden."""
        # Nutzt das Buch Einzüge für neue Absätze? Dann ist ein Absatz ohne Einzug
        # oben auf einer neuen Seite die Fortsetzung des vorherigen.
        normal, last_kind = [], "h"
        for kind, val in items:
            if kind != "para":
                continue
            if val.kind == "p" and last_kind != "h":       # nicht direkt nach Überschrift
                normal.append((kind, val))
            last_kind = val.kind
        uses_indent = len(normal) >= 5 and sum(i[1].indent for i in normal) >= 0.6 * len(normal)
        out: list = []
        for it in items:
            if it[0] == "para":
                para = it[1]
                if not para.runs or not para.text:
                    continue
                prev_i = next((i for i in range(len(out) - 1, -1, -1) if out[i][0] == "para"), None)
                prev = out[prev_i][1] if prev_i is not None else None
                if (prev and para.kind == "p" and prev.kind == "p" and uses_indent and not para.indent
                        and para.page != prev.page and SENTENCE_END.search(prev.text) and out[-1][0] == "para"):
                    prev.merge(para)
                    continue
                if prev and para.kind == "p" and prev.kind in ("p", "li") \
                        and not SENTENCE_END.search(prev.text):
                    # Seiten- oder Spaltenwechsel: neue Seite, oder es geht weiter oben weiter
                    jumped = para.page != prev.page or (
                        para.first_y is not None and prev.last_y is not None
                        and para.first_y < prev.last_y - 5)
                    lower = para.text[:1].islower()
                    mid_sentence = prev.kind == "p" and re.search(r"[\w,;\-–]$", prev.text)
                    if lower or (jumped and mid_sentence):
                        imgs = out[prev_i + 1:]          # Bilder dazwischen hinter den Absatz
                        del out[prev_i + 1:]
                        prev.merge(para)
                        out.extend(imgs)
                        continue
            out.append(it)
        return out

    # ---- EPUB schreiben --------------------------------------------------

    def detect_language(self, items) -> str:
        sample = " ".join(it[1].text for it in items[:400] if it[0] == "para").lower()
        words = collections.Counter(re.findall(r"[a-zäöüßéèàùâêîôûç]+", sample))
        scores = {lang: sum(words[w] for w in ws.split()) for lang, ws in LANG_WORDS.items()}
        best = max(scores, key=scores.get)
        return best if scores[best] > 5 else "de"

    def write(self, dest: Path) -> dict:
        items = self.build()
        lang = self.detect_language(items)

        # Kapitel aufteilen
        has_h1 = any(it[0] == "para" and it[1].kind == "h" and it[1].level == 1 for it in items)
        split_level = 1 if has_h1 else 2
        chapters: list[list] = [[]]
        size = 0
        for it in items:
            is_split = it[0] == "para" and it[1].kind == "h" and it[1].level <= split_level
            if (is_split and chapters[-1]) or size > 120_000:
                chapters.append([])
                size = 0
            chapters[-1].append(it)
            size += len(it[1].text) if it[0] == "para" else 200

        toc, files = [], []
        hid = 0
        for ci, chap in enumerate(chapters, 1):
            fname = f"kap{ci:04d}.xhtml"
            body_html, first = [], True
            for it in chap:
                if it[0] == "img":
                    body_html.append(f'<div class="bild"><img src="../images/{it[1]}" alt=""/></div>')
                    first = True
                    continue
                para = it[1]
                content = para.html()
                if not content:
                    continue
                if para.kind == "h":
                    hid += 1
                    lvl = para.level
                    body_html.append(f'<h{lvl} id="h{hid}">{content}</h{lvl}>')
                    if lvl <= 2:
                        toc.append((lvl, re.sub(r"<[^>]+>", "", content), f"text/{fname}#h{hid}"))
                    first = True
                else:
                    cls = "li" if para.kind == "li" else ("erster" if first else "")
                    body_html.append(f'<p class="{cls}">{content}</p>' if cls else f"<p>{content}</p>")
                    first = False
            title = html.escape(self.title, quote=False)
            files.append((fname, XHTML.format(lang=lang, title=title, body="\n".join(body_html))))
        if not toc:
            toc = [(1, self.title, f"text/{files[0][0]}")]
        self.stats["chapters"] = len(files)

        cover = self.make_cover()
        book_id = f"urn:uuid:{uuid.uuid4()}"
        with zipfile.ZipFile(dest, "w") as z:
            z.writestr(zipfile.ZipInfo("mimetype", (1980, 1, 1, 0, 0, 0)), "application/epub+zip",
                       compress_type=zipfile.ZIP_STORED)
            zw = lambda name, data: z.writestr(name, data, compress_type=zipfile.ZIP_DEFLATED)  # noqa: E731
            zw("META-INF/container.xml", CONTAINER)
            zw("OEBPS/style.css", CSS)
            for fname, content in files:
                zw(f"OEBPS/text/{fname}", content)
            for name, (_, data) in self.images.items():
                zw(f"OEBPS/images/{name}", data)
            if cover:
                zw("OEBPS/images/cover.jpg", cover)
            zw("OEBPS/nav.xhtml", self.nav(toc, lang))
            zw("OEBPS/toc.ncx", self.ncx(toc, book_id))
            zw("OEBPS/content.opf", self.opf(files, book_id, lang, bool(cover)))
        self.stats["language"] = lang
        return dict(self.stats)

    def make_cover(self) -> bytes | None:
        try:
            page = self.doc[0]
            zoom = min(2.0, 1600 / max(page.rect.height, 1))
            pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
            return pix.tobytes("jpeg", jpg_quality=85)
        except Exception:
            return None

    def nav(self, toc, lang) -> str:
        """Zweistufiges Inhaltsverzeichnis."""
        top = min(lvl for lvl, _, _ in toc)
        parts, open_li, in_sub = ["<ol>"], False, False
        for lvl, text, href in toc:
            link = f'<a href="{href}">{html.escape(text, quote=False) or "Abschnitt"}</a>'
            if lvl == top or not open_li:
                if in_sub:
                    parts.append("</ol>")
                    in_sub = False
                if open_li:
                    parts.append("</li>")
                parts.append(f"<li>{link}")
                open_li = True
            else:
                if not in_sub:
                    parts.append("<ol>")
                    in_sub = True
                parts.append(f"<li>{link}</li>")
        parts += (["</ol>"] if in_sub else []) + ["</li>", "</ol>"]
        return NAV.format(lang=lang, toc="\n".join(parts))

    def ncx(self, toc, book_id) -> str:
        points = []
        for i, (lvl, text, href) in enumerate(toc, 1):
            points.append(f'<navPoint id="n{i}" playOrder="{i}"><navLabel><text>'
                          f'{html.escape(text, quote=False) or "Abschnitt"}</text></navLabel>'
                          f'<content src="{href}"/></navPoint>')
        return NCX.format(id=book_id, title=html.escape(self.title, quote=False), points="\n".join(points))

    def opf(self, files, book_id, lang, cover) -> str:
        manifest = ['<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
                    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
                    '<item id="css" href="style.css" media-type="text/css"/>']
        if cover:
            manifest.append('<item id="cover-img" href="images/cover.jpg" media-type="image/jpeg" '
                            'properties="cover-image"/>')
        for name, (media, _) in self.images.items():
            manifest.append(f'<item id="{name.replace(".", "_")}" href="images/{name}" media-type="{media}"/>')
        spine = []
        for i, (fname, _) in enumerate(files, 1):
            manifest.append(f'<item id="k{i}" href="text/{fname}" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="k{i}"/>')
        esc = lambda s: html.escape(s, quote=False)  # noqa: E731
        now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        meta = [f"<dc:identifier id=\"bookid\">{book_id}</dc:identifier>",
                f"<dc:title>{esc(self.title)}</dc:title>",
                f"<dc:language>{lang}</dc:language>",
                f'<meta property="dcterms:modified">{now}</meta>']
        if self.author:
            meta.append(f"<dc:creator>{esc(self.author)}</dc:creator>")
        if cover:
            meta.append('<meta name="cover" content="cover-img"/>')
        return OPF.format(meta="\n    ".join(meta), manifest="\n    ".join(manifest),
                          spine="\n    ".join(spine))


def page_has_text_overlay(p: dict) -> bool:
    return any(k == "text" for k, _ in p["blocks"])


# --------------------------------------------------------------------------
# Vorlagen
# --------------------------------------------------------------------------

CONTAINER = """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>"""

# Bewusst keine festen Schriftgrößen/-arten: Der Kindle soll alles bestimmen.
CSS = """p { margin: 0; text-indent: 1.2em; }
p.erster, p.li { text-indent: 0; }
p.li { margin: 0.2em 0 0.2em 1.2em; text-indent: -1.2em; }
h1 { font-size: 1.6em; margin: 1.2em 0 0.8em; text-align: center; page-break-before: always; }
h2 { font-size: 1.3em; margin: 1.2em 0 0.6em; }
h3 { font-size: 1.1em; margin: 1em 0 0.4em; }
div.bild { text-align: center; margin: 1em 0; text-indent: 0; }
div.bild img { max-width: 100%; }
sup { font-size: 0.7em; vertical-align: super; line-height: 0; }
"""

XHTML = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="{lang}" lang="{lang}">
<head><meta charset="utf-8"/><title>{title}</title><link rel="stylesheet" type="text/css" href="../style.css"/></head>
<body>
{body}
</body>
</html>"""

NAV = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="{lang}" lang="{lang}">
<head><meta charset="utf-8"/><title>Inhalt</title></head>
<body>
<nav epub:type="toc" id="toc"><h1>Inhalt</h1>
{toc}
</nav>
</body>
</html>"""

NCX = """<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="{id}"/></head>
<docTitle><text>{title}</text></docTitle>
<navMap>
{points}
</navMap>
</ncx>"""

OPF = """<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    {meta}
  </metadata>
  <manifest>
    {manifest}
  </manifest>
  <spine toc="ncx">
    {spine}
  </spine>
</package>"""


# --------------------------------------------------------------------------

def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="PDF in ein EPUB mit fließendem Text umwandeln")
    ap.add_argument("pdf", type=Path)
    ap.add_argument("epub", type=Path, nargs="?")
    ap.add_argument("--title", default="")
    ap.add_argument("--author", default="")
    args = ap.parse_args(argv)
    dest = args.epub or args.pdf.with_suffix(".epub")
    try:
        conv = Converter(args.pdf, args.title, args.author)
        stats = conv.write(dest)
    except PermissionError as e:
        print(str(e), file=sys.stderr)
        return 5
    except IOError as e:
        print(str(e), file=sys.stderr)
        return 6
    except ValueError as e:
        print(f"{e} – vermutlich eine gescannte PDF (nur Bilder, kein Text)", file=sys.stderr)
        return 3
    except Exception as e:  # noqa: BLE001
        print(f"Umwandlung fehlgeschlagen: {e.__class__.__name__}: {e}", file=sys.stderr)
        return 1
    print(json.dumps(stats, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
