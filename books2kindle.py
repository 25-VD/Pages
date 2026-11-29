#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
books2kindle – bringt DRM-freie EPUBs und PDFs aus Apple Books auf den Kindle.

Weg: Amazons "Send to Kindle" per E-Mail (EPUBs werden von Amazon automatisch
in das Kindle-Format umgewandelt). Versendet wird über Apple Mail (Standard,
keine Zugangsdaten nötig) oder direkt per SMTP. Alternativ exportiert das Tool
die Dateien in einen Ordner, z. B. für den Upload auf amazon.de/sendtokindle.

Nur Python-Standardbibliothek. Läuft mit dem python3 von macOS.
"""

from __future__ import annotations

import argparse
import getpass
import json
import mimetypes
import os
import plistlib
import shutil
import smtplib
import sqlite3
import ssl
import subprocess
import sys
import tempfile
import time
import unicodedata
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass
from email.message import EmailMessage
from pathlib import Path

VERSION = "1.1"

HOME = Path.home()
DEFAULT_LIBRARIES = [
    # Bücher, die über iCloud synchronisiert werden
    HOME / "Library/Mobile Documents/iCloud~com~apple~iBooks/Documents",
    # lokale Apple-Books-Bibliothek
    HOME / "Library/Containers/com.apple.BKAgentService/Data/Documents/iBooks/Books",
]
BKLIBRARY_DIR = HOME / "Library/Containers/com.apple.iBooksX/Data/Documents/BKLibrary"
CONFIG_DIR = HOME / ".config/books2kindle"
CONFIG_FILE = CONFIG_DIR / "config.json"
HISTORY_FILE = CONFIG_DIR / "gesendet.json"
OUTBOX_DIR = HOME / "Library/Caches/books2kindle/ausgang"
DEFAULT_EXPORT_DIR = HOME / "Downloads/Books2Kindle"
APP_SUPPORT = HOME / "Library/Application Support/books2kindle"
CONVERTER_VENV = APP_SUPPORT / "venv"
CONVERTER_SCRIPT = Path(__file__).resolve().with_name("pdf2epub.py")
PDF_MODES = {
    "epub": "in fließenden Text umwandeln – Schriftgröße/-art am Kindle einstellbar (empfohlen)",
    "pdf": "als PDF lassen – Original-Layout (gut für Noten, Formulare, Grafiken)",
    "amazon": "von Amazon umwandeln lassen (einfacher, oft schlechteres Ergebnis)",
}

KINDLE_MAX_ATTACHMENTS = 25          # Amazon: max. 25 Anhänge pro E-Mail
DEFAULT_MAX_MB = 20                  # sicher für iCloud-Mail, Gmail, GMX, …
FONT_OBFUSCATION = {                 # harmlose Schrift-Verschleierung, kein DRM
    "http://www.idpf.org/2008/embedding",
    "http://ns.adobe.com/pdf/enc#RC",
}
SKIP_IN_EPUB = {"iTunesMetadata.plist", "iTunesMetadata-original.plist",
                "iTunesArtwork", ".DS_Store"}
DC_NS = "{http://purl.org/dc/elements/1.1/}"

IS_TTY = sys.stdout.isatty()


def c(text: str, code: str) -> str:
    return f"\033[{code}m{text}\033[0m" if IS_TTY else text


def info(msg: str) -> None:
    print(msg)


def warn(msg: str) -> None:
    print(c("⚠ " + msg, "33"))


def err(msg: str) -> None:
    print(c("✗ " + msg, "31"), file=sys.stderr)


def ok(msg: str) -> None:
    print(c("✓ " + msg, "32"))


# --------------------------------------------------------------------------
# Datenmodell
# --------------------------------------------------------------------------

@dataclass
class Book:
    path: Path
    kind: str                 # "epub" oder "pdf"
    title: str
    author: str = ""
    size: int = 0
    status: str = "ok"        # ok | drm | icloud | defekt
    note: str = ""
    pdf_encrypted: bool = False
    fixed_layout: bool = False

    @property
    def sendable(self) -> bool:
        return self.status in ("ok", "icloud")

    @property
    def key(self) -> str:
        name = self.path.name
        if name.startswith(".") and name.endswith(".icloud"):
            name = name[1:-len(".icloud")]
        return f"{name}|{self.kind}"


def human_size(n: int) -> str:
    if n <= 0:
        return "–"
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            s = f"{n:.0f} {unit}" if unit in ("B", "KB") else f"{n:.1f} {unit}"
            return s.replace(".", ",")
        n /= 1024
    return str(n)


def dir_size(p: Path) -> int:
    total = 0
    for root, _, files in os.walk(p):
        for f in files:
            try:
                total += (Path(root) / f).stat().st_size
            except OSError:
                pass
    return total


# --------------------------------------------------------------------------
# EPUB lesen (als Ordner – so speichert Apple Books sie – oder als ZIP)
# --------------------------------------------------------------------------

class EpubReader:
    def __init__(self, path: Path):
        self.path = path
        self.zip = None if path.is_dir() else zipfile.ZipFile(path)
        self._names = set(self.zip.namelist()) if self.zip else None

    def exists(self, name: str) -> bool:
        if self.zip:
            return name in self._names
        return (self.path / name).is_file()

    def read(self, name: str) -> bytes | None:
        try:
            if self.zip:
                return self.zip.read(name) if name in self._names else None
            p = self.path / name
            return p.read_bytes() if p.is_file() else None
        except (OSError, KeyError, zipfile.BadZipFile):
            return None

    def close(self) -> None:
        if self.zip:
            self.zip.close()


def epub_metadata(r: EpubReader) -> tuple[str, str, bool]:
    """Titel, Autor und ob das EPUB ein festes Seitenlayout hat."""
    container = r.read("META-INF/container.xml")
    if not container:
        return "", "", False
    try:
        root = ET.fromstring(container)
        opf_path = next(el.get("full-path") for el in root.iter()
                        if el.tag.endswith("rootfile") and el.get("full-path"))
        opf = r.read(opf_path)
        if not opf:
            return "", "", False
        oroot = ET.fromstring(opf)
    except (ET.ParseError, StopIteration):
        return "", "", False
    title = next((el.text.strip() for el in oroot.iter(DC_NS + "title")
                  if el.text and el.text.strip()), "")
    authors = [el.text.strip() for el in oroot.iter(DC_NS + "creator")
               if el.text and el.text.strip()]
    fixed = any(el.get("property") == "rendition:layout" and (el.text or "").strip() == "pre-paginated"
                for el in oroot.iter() if el.tag.endswith("meta")) or b"fixed-layout" in opf
    return title, ", ".join(authors[:3]), fixed


def epub_drm(r: EpubReader) -> str | None:
    if r.exists("META-INF/sinf.xml"):
        return "Apple-DRM (im Book Store gekauft)"
    if r.exists("META-INF/rights.xml"):
        return "Adobe-DRM"
    enc = r.read("META-INF/encryption.xml")
    if enc:
        try:
            root = ET.fromstring(enc)
        except ET.ParseError:
            return "unbekannte Verschlüsselung"
        algs = {el.get("Algorithm") for el in root.iter()
                if el.tag.endswith("EncryptionMethod")}
        if algs - FONT_OBFUSCATION:
            return "verschlüsselt (DRM)"
    return None


def pdf_is_encrypted(p: Path) -> bool:
    try:
        size = p.stat().st_size
        with p.open("rb") as f:
            head = f.read(65536)
            f.seek(max(0, size - 1_048_576))
            tail = f.read()
        return b"/Encrypt" in head or b"/Encrypt" in tail
    except OSError:
        return False


# --------------------------------------------------------------------------
# Bibliothek einlesen
# --------------------------------------------------------------------------

def load_library_metadata(libraries: list[Path]) -> dict[str, tuple[str, str]]:
    """Titel/Autor aus Apple Books' eigener Datenbank – dort stehen auch
    Titel, die du in Books geändert hast, und sinnvolle Namen für PDFs."""
    meta: dict[str, tuple[str, str]] = {}

    def put(path: str | None, title, author) -> None:
        if path and title:
            meta.setdefault(os.path.basename(str(path).rstrip("/")),
                            (str(title), str(author or "")))

    for db in sorted(BKLIBRARY_DIR.glob("BKLibrary*.sqlite")):
        for mode in ("ro", "ro&immutable=1"):
            try:
                uri = f"file:{urllib.parse.quote(str(db))}?mode={mode}"
                con = sqlite3.connect(uri, uri=True, timeout=2)
                rows = con.execute("SELECT ZTITLE, ZAUTHOR, ZPATH FROM ZBKLIBRARYASSET "
                                   "WHERE ZPATH IS NOT NULL").fetchall()
                con.close()
                for title, author, path in rows:
                    put(path, title, author)
                break
            except sqlite3.Error:
                continue

    for lib in libraries:
        try:
            with (lib / "Books.plist").open("rb") as f:
                data = plistlib.load(f)
            for item in data.get("Books", []):
                put(item.get("path"), item.get("itemName"), item.get("artistName"))
        except Exception:
            pass
    return meta


def make_book(path: Path, kind: str, meta: dict) -> Book:
    db_title, db_author = meta.get(path.name, ("", ""))
    fallback = path.stem
    book = Book(path=path, kind=kind, title=db_title or fallback, author=db_author)

    if kind == "epub":
        try:
            r = EpubReader(path)
        except (zipfile.BadZipFile, OSError) as e:
            book.status, book.note = "defekt", f"keine gültige EPUB ({e.__class__.__name__})"
            return book
        try:
            t, a, book.fixed_layout = epub_metadata(r)
            if not db_title and t:
                book.title = t
            if not db_author and a:
                book.author = a
            drm = epub_drm(r)
            if drm:
                book.status, book.note = "drm", drm
            elif not r.exists("META-INF/container.xml"):
                book.status, book.note = "defekt", "META-INF/container.xml fehlt"
        finally:
            r.close()
        book.size = dir_size(path) if path.is_dir() else path.stat().st_size
    else:
        book.size = path.stat().st_size
        if pdf_is_encrypted(path):
            book.pdf_encrypted = True
            book.note = "PDF ist verschlüsselt – Amazon lehnt sie evtl. ab"
    return book


def scan(libraries: list[Path]) -> tuple[list[Book], list[str]]:
    meta = load_library_metadata(libraries)
    books: list[Book] = []
    problems: list[str] = []

    def onerror(e: OSError) -> None:
        problems.append(f"{e.filename}: {e.strerror}")

    for lib in libraries:
        if not lib.exists():
            continue
        for root, dirs, files in os.walk(lib, onerror=onerror):
            rootp = Path(root)
            for d in list(dirs):
                if d.lower().endswith(".epub"):
                    dirs.remove(d)                     # EPUB-Paket: nicht hineingehen
                    books.append(make_book(rootp / d, "epub", meta))
                elif d.startswith("."):
                    dirs.remove(d)
            for f in files:
                p, low = rootp / f, f.lower()
                try:
                    if f.startswith(".") and low.endswith(".icloud"):
                        real = f[1:-len(".icloud")]
                        kind = Path(real).suffix.lower().lstrip(".")
                        if kind in ("epub", "pdf"):
                            t, a = meta.get(real, (Path(real).stem, ""))
                            books.append(Book(path=p, kind=kind, title=t, author=a,
                                              status="icloud", note="nur in iCloud – wird geladen"))
                    elif low.endswith(".epub"):
                        books.append(make_book(p, "epub", meta))
                    elif low.endswith(".pdf"):
                        books.append(make_book(p, "pdf", meta))
                except OSError as e:
                    problems.append(f"{p}: {e}")

    # Doppelte (z. B. lokal + iCloud) zusammenfassen, lokale Kopie bevorzugen
    unique: dict[tuple, Book] = {}
    rank = {"ok": 0, "icloud": 1, "drm": 2, "defekt": 3}
    for b in books:
        k = (b.kind, b.title.casefold().strip(), b.author.casefold().strip())
        if k not in unique or rank[b.status] < rank[unique[k].status]:
            unique[k] = b
    result = sorted(unique.values(), key=lambda b: (b.title.casefold(), b.author.casefold()))
    return result, problems


def ensure_local(book: Book, meta: dict, timeout: int = 180) -> Book | None:
    """Lädt ein nur in iCloud liegendes Buch herunter (via brctl)."""
    if book.status != "icloud":
        return book
    real = book.path.with_name(book.path.name[1:-len(".icloud")])
    info(f"  ☁  lade aus iCloud: {book.title} …")
    try:
        subprocess.run(["brctl", "download", str(book.path)],
                       capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        pass
    deadline = time.time() + timeout
    while time.time() < deadline:
        if real.exists() and not book.path.exists():
            time.sleep(1)
            nb = make_book(real, book.kind, meta)
            if nb.status == "ok" or nb.status == "drm":
                return nb
        time.sleep(2)
    warn(f"Download aus iCloud hat nicht geklappt: {book.title}. "
         "Öffne das Buch einmal in Apple Books und versuch es erneut.")
    return None


# --------------------------------------------------------------------------
# Dateien vorbereiten
# --------------------------------------------------------------------------

def safe_filename(title: str, author: str, ext: str, used: set[str]) -> str:
    base = f"{title} - {author}" if author else title
    base = unicodedata.normalize("NFC", base)
    base = "".join(ch for ch in base if ch.isprintable() and ch not in '/\\:*?"<>|')
    base = " ".join(base.split()).strip(" .") or "Buch"
    base = base[:120]
    name, i = f"{base}.{ext}", 2
    while name.casefold() in used:
        name, i = f"{base} ({i}).{ext}", i + 1
    used.add(name.casefold())
    return name


def pack_epub_dir(src: Path, dest: Path) -> None:
    """Apple Books speichert EPUBs entpackt als Ordner. Hier wird daraus
    wieder eine gültige .epub-Datei: 'mimetype' zuerst und unkomprimiert."""
    with zipfile.ZipFile(dest, "w") as z:
        mt = src / "mimetype"
        data = mt.read_bytes().strip() if mt.is_file() else b"application/epub+zip"
        z.writestr(zipfile.ZipInfo("mimetype", (1980, 1, 1, 0, 0, 0)), data,
                   compress_type=zipfile.ZIP_STORED)
        for root, dirs, files in os.walk(src):
            dirs[:] = sorted(d for d in dirs if d != "__MACOSX")
            for f in sorted(files):
                p = Path(root) / f
                rel = p.relative_to(src).as_posix()
                if rel == "mimetype" or f in SKIP_IN_EPUB or f.startswith("._"):
                    continue
                z.write(p, rel, compress_type=zipfile.ZIP_DEFLATED)


class PdfConverter:
    """Ruft pdf2epub.py mit PyMuPDF auf. PyMuPDF wird bei Bedarf einmalig in eine
    eigene Python-Umgebung installiert (nur für dieses Tool)."""

    def __init__(self) -> None:
        self.python: str | None = None
        self.unavailable = False

    @staticmethod
    def _has_pymupdf(py: str) -> bool:
        try:
            return subprocess.run([py, "-c", "import pymupdf"], capture_output=True,
                                  timeout=60).returncode == 0
        except (OSError, subprocess.TimeoutExpired):
            return False

    def ensure(self) -> bool:
        if self.python:
            return True
        if self.unavailable:
            return False
        if not CONVERTER_SCRIPT.exists():
            warn(f"{CONVERTER_SCRIPT.name} fehlt – lege es in denselben Ordner wie books2kindle.py.")
            self.unavailable = True
            return False
        for py in (CONVERTER_VENV / "bin/python3", Path(sys.executable)):
            if py.exists() and self._has_pymupdf(str(py)):
                self.python = str(py)
                return True
        info("\nZum Umwandeln von PDFs braucht das Tool einmalig die Bibliothek PyMuPDF "
             "(ca. 30 MB, wird nur für Books2Kindle installiert unter\n"
             f"  {CONVERTER_VENV})")
        if not ask("Jetzt installieren? (j/n)", "j").lower().startswith("j"):
            self.unavailable = True
            return False
        info("  Installiere … (das dauert etwa eine Minute)")
        py = CONVERTER_VENV / "bin/python3"
        steps = [[sys.executable, "-m", "venv", str(CONVERTER_VENV)],
                 [str(py), "-m", "pip", "install", "-q", "--upgrade", "pip"],
                 [str(py), "-m", "pip", "install", "-q", "pymupdf"]]
        for cmd in steps:
            r = subprocess.run(cmd, capture_output=True, text=True)
            if r.returncode != 0 and "pymupdf" in cmd:
                err("Installation fehlgeschlagen:\n" + (r.stderr or r.stdout).strip()[-800:])
                self.unavailable = True
                return False
        if not self._has_pymupdf(str(py)):
            err("PyMuPDF konnte nicht geladen werden.")
            self.unavailable = True
            return False
        ok("PyMuPDF installiert.")
        self.python = str(py)
        return True

    def convert(self, src: Path, dest: Path, title: str, author: str) -> tuple[bool, str]:
        try:
            r = subprocess.run([self.python, "-I", str(CONVERTER_SCRIPT), str(src), str(dest),
                                "--title", title, "--author", author],
                               capture_output=True, text=True, timeout=1800)
        except subprocess.TimeoutExpired:
            return False, "Umwandlung dauerte zu lange"
        if r.returncode == 0:
            try:
                st = json.loads(r.stdout.strip().splitlines()[-1])
                parts = [f"{st.get('pages', '?')} Seiten", f"{st.get('chapters', '?')} Kapitel"]
                if st.get("images") or st.get("graphic_pages"):
                    parts.append(f"{st.get('images', 0) + st.get('graphic_pages', 0)} Bilder")
                return True, ", ".join(parts)
            except (ValueError, IndexError):
                return True, ""
        if r.returncode == 3:
            return False, "keine Textebene (gescannte oder leere PDF) – lässt sich nicht umwandeln"
        if r.returncode == 6:
            return False, "PDF ist beschädigt"
        if r.returncode == 5:
            return False, "PDF ist passwortgeschützt"
        return False, (r.stderr.strip() or "unbekannter Fehler")[-300:]


CONVERTER = PdfConverter()


def prepare(book: Book, dest_dir: Path, used: set[str], pdf_mode: str = "pdf") -> tuple[Path, bool]:
    """Erzeugt die zu sendende Datei. Rückgabe: (Pfad, Amazon soll umwandeln)."""
    if book.kind == "pdf" and pdf_mode == "epub":
        if CONVERTER.ensure():
            dest = dest_dir / safe_filename(book.title, book.author, "epub", used)
            info(f"  ↻ wandle um: {book.title} …")
            success, msg = CONVERTER.convert(book.path, dest, book.title, book.author)
            if success:
                info(f"    → EPUB mit fließendem Text ({msg})" if msg else "    → EPUB mit fließendem Text")
                return dest, False
            warn(f"{book.title}: {msg}. Wird als PDF übertragen.")
            if dest.exists():
                dest.unlink()
            pdf_mode = "pdf"
        else:
            warn("Ohne PyMuPDF übernimmt Amazon die Umwandlung (Betreff 'Convert').")
            pdf_mode = "amazon"
    dest = dest_dir / safe_filename(book.title, book.author, book.kind, used)
    if book.kind == "epub" and book.path.is_dir():
        pack_epub_dir(book.path, dest)
    else:
        shutil.copyfile(book.path, dest)   # PDF: Amazon nimmt den Dateinamen als Titel
    return dest, (book.kind == "pdf" and pdf_mode == "amazon")


# --------------------------------------------------------------------------
# Konfiguration & Verlauf
# --------------------------------------------------------------------------

def load_json(p: Path, default):
    try:
        return json.loads(p.read_text("utf-8"))
    except (OSError, ValueError):
        return default


def save_json(p: Path, data) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, indent=2, ensure_ascii=False), "utf-8")


def ask(prompt: str, default: str = "") -> str:
    suffix = f" [{default}]" if default else ""
    try:
        v = input(f"{prompt}{suffix}: ").strip()
    except EOFError:
        v = ""
    return v or default


def ask_pdf_mode(default: str, question: str = "Wie sollen die PDFs auf den Kindle?") -> str:
    keys = list(PDF_MODES)
    info(f"\n{question}")
    for i, k in enumerate(keys, 1):
        info(f"  [{i}] {PDF_MODES[k]}")
    a = ask("Auswahl", str(keys.index(default) + 1 if default in keys else 1))
    return keys[int(a) - 1] if a.isdigit() and 1 <= int(a) <= len(keys) else default


def ask_kindle_address(cfg: dict) -> None:
    while True:
        k = ask("Kindle-E-Mail-Adresse (…@kindle.com)", cfg.get("kindle", "")).strip()
        if "@" in k and k.lower().endswith(("@kindle.com", "@free.kindle.com", "@kindle.cn")):
            cfg["kindle"] = k
            return
        warn("Das sieht nicht nach einer Kindle-Adresse aus (endet auf @kindle.com).")


def change_kindle_address(cfg: dict) -> None:
    """Nur die Kindle-Adresse ändern (aus dem Menü heraus)."""
    old = cfg.get("kindle", "")
    ask_kindle_address(cfg)
    save_json(CONFIG_FILE, cfg)
    if cfg["kindle"] != old:
        ok(f"Kindle-Adresse geändert: {cfg['kindle']}")
        warn("Deine Absender-Adresse muss bei Amazon genehmigt sein – die Liste gilt für alle "
             "Kindles deines Amazon-Kontos.")


def setup(cfg: dict) -> dict:
    info(c("\nEinrichtung", "1"))
    info("Deine Send-to-Kindle-Adresse findest du auf amazon.de → Konto → "
         "Inhalte und Geräte → Einstellungen → Einstellungen für persönliche Dokumente.")
    ask_kindle_address(cfg)

    info("\nVersand: [1] Apple Mail (empfohlen, nutzt dein Mail-Konto)  [2] SMTP direkt")
    m = ask("Auswahl", "2" if cfg.get("method") == "smtp" else "1")
    cfg["method"] = "smtp" if m == "2" else "mail"

    if cfg["method"] == "mail":
        cfg["sender"] = ask("Absender-Adresse in Mail (leer = Standardkonto)", cfg.get("sender", ""))
    else:
        cfg["smtp_host"] = ask("SMTP-Server (z. B. smtp.mail.me.com, smtp.gmail.com)",
                               cfg.get("smtp_host", ""))
        cfg["smtp_port"] = int(ask("Port (587 = STARTTLS, 465 = SSL)",
                                   str(cfg.get("smtp_port", 587))))
        cfg["smtp_user"] = ask("Benutzername", cfg.get("smtp_user", ""))
        cfg["sender"] = ask("Absender-Adresse", cfg.get("sender") or cfg["smtp_user"])
        info("Das Passwort (bei iCloud/Gmail: App-spezifisches Passwort) wird beim "
             "ersten Versand abgefragt und im macOS-Schlüsselbund gespeichert.")

    cfg["max_mb"] = int(ask("Max. Größe pro E-Mail in MB (iCloud/Gmail: 20, max. 50)",
                            str(cfg.get("max_mb", DEFAULT_MAX_MB))))
    cfg["pdf_mode"] = ask_pdf_mode(cfg.get("pdf_mode", "epub"), "Was soll standardmäßig mit PDFs passieren?")
    save_json(CONFIG_FILE, cfg)
    ok(f"Gespeichert in {CONFIG_FILE}")
    snd = cfg.get("sender") or "deine Absender-Adresse"
    warn(f"Wichtig: {snd} muss bei Amazon als 'genehmigte E-Mail-Adresse' "
         "eingetragen sein – sonst kommt nichts an.\n")
    return cfg


# --------------------------------------------------------------------------
# Versand
# --------------------------------------------------------------------------

MAIL_SCRIPT = r'''
on run argv
    set toAddr to item 1 of argv
    set fromAddr to item 2 of argv
    set subj to item 3 of argv
    set fileList to {}
    repeat with i from 4 to count of argv
        set end of fileList to (POSIX file (item i of argv)) as alias
    end repeat
    tell application "Mail"
        set msg to make new outgoing message with properties {subject:subj, content:"Gesendet mit books2kindle" & return & return, visible:false}
        tell msg
            make new to recipient at end of to recipients with properties {address:toAddr}
            if fromAddr is not "" then set sender to fromAddr
            repeat with f in fileList
                make new attachment with properties {file name:(contents of f)} at after the last paragraph
            end repeat
        end tell
        delay (2 + (count of fileList))
        send msg
    end tell
end run
'''


def send_via_mail(cfg: dict, subject: str, files: list[Path]) -> None:
    if sys.platform != "darwin":
        raise RuntimeError("Apple Mail gibt es nur auf dem Mac.")
    with tempfile.NamedTemporaryFile("w", suffix=".applescript", delete=False) as f:
        f.write(MAIL_SCRIPT)
        script = f.name
    try:
        res = subprocess.run(["osascript", script, cfg["kindle"], cfg.get("sender", ""),
                              subject, *map(str, files)], capture_output=True, text=True)
    finally:
        os.unlink(script)
    if res.returncode != 0:
        msg = res.stderr.strip()
        if "-1743" in msg or "nicht berechtigt" in msg or "not allowed" in msg.lower():
            msg += ("\nErlaube es unter Systemeinstellungen → Datenschutz & Sicherheit → "
                    "Automation → Terminal → Mail.")
        raise RuntimeError(msg or "osascript ist fehlgeschlagen")


def smtp_password(cfg: dict) -> str:
    user, host = cfg["smtp_user"], cfg["smtp_host"]
    if sys.platform == "darwin":
        r = subprocess.run(["security", "find-generic-password", "-s", "books2kindle",
                            "-a", f"{user}@{host}", "-w"], capture_output=True, text=True)
        if r.returncode == 0 and r.stdout.strip():
            return r.stdout.rstrip("\n")
    pw = getpass.getpass(f"SMTP-Passwort für {user}: ")
    if sys.platform == "darwin" and ask("Im Schlüsselbund speichern? (j/n)", "j").lower().startswith("j"):
        # Passwort über stdin an 'security' – taucht so nicht in der Prozessliste auf
        subprocess.run(["security", "add-generic-password", "-U", "-s", "books2kindle",
                        "-a", f"{user}@{host}", "-w"], input=f"{pw}\n{pw}\n",
                       capture_output=True, text=True)
    return pw


def send_via_smtp(cfg: dict, subject: str, files: list[Path], password: str) -> None:
    msg = EmailMessage()
    msg["From"] = cfg.get("sender") or cfg["smtp_user"]
    msg["To"] = cfg["kindle"]
    msg["Subject"] = subject
    msg.set_content("Gesendet mit books2kindle")
    for p in files:
        ctype = "application/epub+zip" if p.suffix.lower() == ".epub" else \
            (mimetypes.guess_type(p.name)[0] or "application/octet-stream")
        maintype, subtype = ctype.split("/", 1)
        msg.add_attachment(p.read_bytes(), maintype=maintype, subtype=subtype, filename=p.name)
    host, port = cfg["smtp_host"], int(cfg.get("smtp_port", 587))
    tls = ssl.create_default_context()          # Server-Zertifikat wirklich prüfen
    if port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=120, context=tls) as s:
            s.login(cfg["smtp_user"], password)
            s.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=120) as s:
            s.starttls(context=tls)
            s.login(cfg["smtp_user"], password)
            s.send_message(msg)


def batches(files: list[tuple[Book, Path]], max_bytes: int):
    batch, total = [], 0
    for item in files:
        size = item[1].stat().st_size
        if batch and (total + size > max_bytes or len(batch) >= KINDLE_MAX_ATTACHMENTS):
            yield batch
            batch, total = [], 0
        batch.append(item)
        total += size
    if batch:
        yield batch


def clean_outbox() -> None:
    """Alte vorbereitete Dateien löschen. (Nicht sofort nach dem Versand,
    weil Apple Mail die Anhänge erst im Hintergrund verschickt.)"""
    if not OUTBOX_DIR.exists():
        return
    cutoff = time.time() - 2 * 86400
    for d in OUTBOX_DIR.iterdir():
        try:
            if d.stat().st_mtime < cutoff:
                shutil.rmtree(d) if d.is_dir() else d.unlink()
        except OSError:
            pass


def resolve_icloud(selected: list[Book], libraries: list[Path]) -> list[Book]:
    meta = None
    out = []
    for b in selected:
        if b.status == "icloud":
            meta = meta if meta is not None else load_library_metadata(libraries)
            nb = ensure_local(b, meta)
            if nb is None:
                continue
            if nb.status == "drm":
                warn(f"Übersprungen (DRM): {nb.title}")
                continue
            b = nb
        out.append(b)
    return out


def do_send(cfg: dict, selected: list[Book], libraries: list[Path],
            pdf_mode: str, dry_run: bool) -> int:
    if not cfg.get("kindle"):
        cfg = setup(cfg)
    selected = resolve_icloud(selected, libraries)
    if not selected:
        warn("Nichts zu senden.")
        return 1

    clean_outbox()
    out = OUTBOX_DIR / time.strftime("%Y%m%d-%H%M%S")
    out.mkdir(parents=True, exist_ok=True)
    max_bytes = int(cfg.get("max_mb", DEFAULT_MAX_MB)) * 1024 * 1024

    used: set[str] = set()
    prepared, too_big = [], []
    for b in selected:
        if b.pdf_encrypted:
            warn(f"{b.title}: {b.note}")
        p, amazon_convert = prepare(b, out, used, pdf_mode)
        if p.stat().st_size > max_bytes:
            too_big.append((b, p))
        else:
            prepared.append((b, p, amazon_convert))

    history = load_json(HISTORY_FILE, {})
    password = None
    sent = 0
    # Dateien, die Amazon umwandeln soll, kommen in eigene E-Mails (Betreff "Convert")
    groups = [(True, [(b, p) for b, p, conv in prepared if conv]),
              (False, [(b, p) for b, p, conv in prepared if not conv])]
    all_batches = [(conv, batch) for conv, items in groups for batch in batches(items, max_bytes)]
    for i, (conv, batch) in enumerate(all_batches, 1):
        subject = "Convert" if conv else "Books2Kindle"
        files = [p for _, p in batch]
        size = sum(p.stat().st_size for p in files)
        label = f"E-Mail {i}: {len(files)} Datei(en), {human_size(size)}"
        if dry_run:
            info(c(f"[Testlauf] {label}", "36"))
            for p in files:
                info(f"    {p.name}")
            continue
        if cfg.get("method") == "smtp" and password is None:
            try:
                password = smtp_password(cfg)
            except (EOFError, KeyboardInterrupt):
                err("Kein Passwort eingegeben – Versand abgebrochen.")
                break
        info(f"→ {label} an {cfg['kindle']} …")
        try:
            if cfg.get("method") == "smtp":
                send_via_smtp(cfg, subject, files, password)
            else:
                send_via_mail(cfg, subject, files)
        except smtplib.SMTPAuthenticationError:
            err("Anmeldung beim Mailserver fehlgeschlagen – falsches Passwort? "
                "(Gespeichertes Passwort löschen: security delete-generic-password -s books2kindle)")
            break
        except smtplib.SMTPException as e:           # Server lehnt diese Mail ab
            err(f"Mailserver hat die E-Mail abgelehnt: {e}")
            continue
        except (ssl.SSLError, OSError) as e:
            err(f"Keine sichere Verbindung zum Mailserver: {e or e.__class__.__name__}")
            break
        except Exception as e:                       # noqa: BLE001
            err(f"Versand fehlgeschlagen: {e or e.__class__.__name__}")
            continue
        for b, p in batch:
            history[b.key] = {"title": b.title, "sent": time.strftime("%Y-%m-%d %H:%M")}
            ok(p.name)
            sent += 1
    if not dry_run:
        save_json(HISTORY_FILE, history)

    if too_big:
        warn(f"Zu groß für E-Mail (> {cfg.get('max_mb', DEFAULT_MAX_MB)} MB) – "
             "bitte per Browser auf https://www.amazon.de/sendtokindle hochladen (bis 200 MB):")
        for _, p in too_big:
            info(f"    {p}")
        if sys.platform == "darwin" and not dry_run:
            subprocess.run(["open", "-R", str(too_big[0][1])])
    if dry_run:
        info(f"\nVorbereitete Dateien: {out}")
    elif sent:
        ok(f"{sent} Buch/Bücher verschickt. Sie erscheinen nach ein paar Minuten auf dem Kindle.")
        if cfg.get("method") != "smtp":
            info("  (Apple Mail verschickt im Hintergrund – Mail kurz offen lassen.)")
    return 0 if (sent or dry_run) else 1


def do_export(selected: list[Book], libraries: list[Path], dest: Path, pdf_mode: str) -> int:
    selected = resolve_icloud(selected, libraries)
    dest.mkdir(parents=True, exist_ok=True)
    used = {p.name.casefold() for p in dest.iterdir()}
    for b in selected:
        p, _ = prepare(b, dest, used, "epub" if pdf_mode == "epub" else "pdf")
        ok(f"{p.name} ({human_size(p.stat().st_size)})")
    info(f"\nExportiert nach: {dest}")
    info("Jetzt z. B. auf https://www.amazon.de/sendtokindle ziehen, "
         "oder mit der App 'Send to Kindle' für Mac senden.")
    if sys.platform == "darwin":
        subprocess.run(["open", str(dest)])
    return 0


# --------------------------------------------------------------------------
# Anzeige & Auswahl
# --------------------------------------------------------------------------

STATUS_LABEL = {"ok": "", "icloud": "☁ iCloud", "drm": "🔒 DRM", "defekt": "defekt"}
FIXED_HINT = "Layout fix"   # EPUB mit festem Seitenlayout: Schrift nicht anpassbar


def print_table(books: list[Book], history: dict, show_all: bool) -> None:
    width = shutil.get_terminal_size((100, 20)).columns
    title_w = max(20, width - 42)
    info(c(f"{'Nr':>3}  {'Typ':4}  {'Größe':>8}  {'Status':11} Titel — Autor", "1"))
    for i, b in enumerate(books, 1):
        if not show_all and not b.sendable:
            continue
        status = STATUS_LABEL[b.status]
        if b.fixed_layout and b.sendable:
            status = FIXED_HINT
        if b.key in history and b.sendable:
            status = "✓ gesendet"
        text = b.title + (f" — {b.author}" if b.author else "")
        if len(text) > title_w:
            text = text[:title_w - 1] + "…"
        line = f"{i:>3}  {b.kind.upper():4}  {human_size(b.size):>8}  {status:11} {text}"
        info(c(line, "2") if not b.sendable else line)


def summary(books: list[Book]) -> str:
    n_ok = sum(b.sendable for b in books)
    n_drm = sum(b.status == "drm" for b in books)
    s = f"{len(books)} Bücher gefunden, {n_ok} übertragbar"
    if n_drm:
        s += f", {n_drm} mit DRM (Book-Store-Käufe – nicht übertragbar)"
    n_fixed = sum(b.fixed_layout and b.sendable for b in books)
    if n_fixed:
        s += (f"\n'{FIXED_HINT}' = {n_fixed} EPUB(s) mit festem Seitenlayout (z. B. Bilderbücher): "
              "dort ist die Schrift am Kindle nicht einstellbar.")
    return s


def parse_selection(text: str, books: list[Book], history: dict) -> list[Book]:
    text = text.strip().lower()
    if text in ("a", "alle", "all"):
        return [b for b in books if b.sendable]
    if text in ("n", "neu", "new"):
        return [b for b in books if b.sendable and b.key not in history]
    chosen: list[int] = []
    for part in text.replace(" ", ",").split(","):
        if not part:
            continue
        if "-" in part:
            a, _, z = part.partition("-")
            if not (a.isdigit() and z.isdigit()):
                raise ValueError(f"'{part}' verstehe ich nicht")
            chosen.extend(range(int(a), int(z) + 1))
        elif part.isdigit():
            chosen.append(int(part))
        else:
            raise ValueError(f"'{part}' verstehe ich nicht")
    result = []
    for n in chosen:
        if not 1 <= n <= len(books):
            raise ValueError(f"Nr. {n} gibt es nicht")
        b = books[n - 1]
        if not b.sendable:
            warn(f"Übersprungen: {b.title} ({b.note})")
            continue
        if b not in result:
            result.append(b)
    return result


def filter_search(books: list[Book], term: str | None) -> list[Book]:
    if not term:
        return books
    t = term.casefold()
    return [b for b in books if t in b.title.casefold() or t in b.author.casefold()]


def interactive(cfg: dict, libraries: list[Path]) -> int:
    info(c(f"\n📚 → 📖  Books2Kindle {VERSION}\n", "1"))
    if not cfg.get("kindle"):
        cfg = setup(cfg)
    books, problems = load_books(libraries)
    if not books:
        return 1
    history = load_json(HISTORY_FILE, {})
    print_table(books, history, show_all=False)
    info("\n" + summary(books))
    while True:
        try:
            sel = input(c("\nWelche Bücher? ", "1") +
                        "(z. B. 1,3,5-7 | a = alle | n = alle neuen | s = Suche | k = Kindle-Adresse | q = Ende): ")
        except EOFError:
            return 0
        sel = sel.strip()
        if sel.lower() in ("q", "quit", "exit", ""):
            return 0
        if sel.lower() == "k":
            change_kindle_address(cfg)
            continue
        if sel.lower() == "s":
            term = ask("Suchbegriff")
            hits = [(i, b) for i, b in enumerate(books, 1)
                    if term.casefold() in (b.title + " " + b.author).casefold()]
            for i, b in hits:
                info(f"{i:>3}  {b.kind.upper():4}  {STATUS_LABEL[b.status]:9} {b.title} — {b.author}")
            if not hits:
                warn("Nichts gefunden.")
            continue
        try:
            selected = parse_selection(sel, books, history)
        except ValueError as e:
            warn(f"Ungültige Eingabe: {e}")
            continue
        if not selected:
            warn("Keine übertragbaren Bücher ausgewählt.")
            continue
        info(f"\n{len(selected)} ausgewählt: " + ", ".join(b.title for b in selected[:5])
             + (" …" if len(selected) > 5 else ""))
        while True:
            act = ask(f"[s] an {cfg['kindle']} senden  [k] andere Kindle-Adresse  "
                      "[e] in Ordner exportieren  [x] abbrechen", "s").lower()
            if not act.startswith("k"):
                break
            change_kindle_address(cfg)
        pdf_mode = cfg.get("pdf_mode", "epub")
        if act[:1] in ("s", "e") and any(b.kind == "pdf" for b in selected):
            pdf_mode = ask_pdf_mode(pdf_mode)
        if act.startswith("s"):
            do_send(cfg, selected, libraries, pdf_mode, dry_run=False)
            history = load_json(HISTORY_FILE, {})
        elif act.startswith("e"):
            do_export(selected, libraries, Path(cfg.get("export_dir", DEFAULT_EXPORT_DIR)), pdf_mode)


def load_books(libraries: list[Path]) -> tuple[list[Book], list[str]]:
    existing = [lib for lib in libraries if lib.exists()]
    if not existing:
        err("Keine Apple-Books-Bibliothek gefunden. Gesucht in:")
        for lib in libraries:
            info(f"    {lib}")
        return [], []
    books, problems = scan(libraries)
    if problems:
        warn("Auf einige Ordner gab es keinen Zugriff. Erlaube dem Terminal den Zugriff unter "
             "Systemeinstellungen → Datenschutz & Sicherheit → Festplattenvollzugriff.")
        for p in problems[:3]:
            info(f"    {p}")
    if not books:
        warn("Keine EPUBs oder PDFs gefunden.")
    return books, problems


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------

def fix_launcher_permissions() -> None:
    """Nach Download über die GitHub-Weboberfläche fehlt oft das Ausführrecht
    der Startdatei – dann geht der Doppelklick nicht. Hier wird es nachgetragen."""
    launcher = Path(__file__).resolve().with_name("Books2Kindle.command")
    try:
        if launcher.exists() and not os.access(launcher, os.X_OK):
            launcher.chmod(launcher.stat().st_mode | 0o111)
    except OSError:
        pass


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        prog="books2kindle",
        description="DRM-freie EPUBs und PDFs aus Apple Books an den Kindle senden. "
                    "Ohne Befehl startet ein interaktives Menü.")
    ap.add_argument("--version", action="version", version=f"books2kindle {VERSION}")
    ap.add_argument("--library", action="append", type=Path, metavar="ORDNER",
                    help="anderen Ordner statt der Apple-Books-Bibliothek durchsuchen (mehrfach möglich)")
    sub = ap.add_subparsers(dest="cmd")

    p_list = sub.add_parser("list", help="Bücher auflisten")
    p_list.add_argument("--alle", "--all", action="store_true", help="auch DRM-geschützte zeigen")
    p_list.add_argument("--suche", "--search", metavar="TEXT")

    for name, hlp in (("send", "Bücher an den Kindle senden"),
                      ("export", "Bücher als Dateien in einen Ordner exportieren")):
        p = sub.add_parser(name, help=hlp)
        p.add_argument("auswahl", nargs="*", help="Nummern aus 'list', z. B. 1 3 5-7")
        p.add_argument("--alle", "--all", action="store_true", help="alle übertragbaren Bücher")
        p.add_argument("--neu", "--new", action="store_true", help="alle noch nicht gesendeten")
        p.add_argument("--suche", "--search", metavar="TEXT", help="nach Titel/Autor auswählen")
        p.add_argument("--pdf", choices=list(PDF_MODES), dest="pdf_mode",
                       help="PDFs: epub = umwandeln, Schrift anpassbar (Standard) · pdf = Original · "
                            "amazon = Amazon wandelt um")
        if name == "send":
            p.add_argument("--convert", action="store_const", const="amazon", dest="pdf_mode",
                           help=argparse.SUPPRESS)
            p.add_argument("--testlauf", "--dry-run", action="store_true",
                           help="nur vorbereiten und anzeigen, nichts senden")
        else:
            p.add_argument("-o", "--ziel", type=Path, help=f"Zielordner (Standard: {DEFAULT_EXPORT_DIR})")

    p_conv = sub.add_parser("umwandeln", help="beliebige PDF in ein EPUB umwandeln (zum Ansehen/Prüfen)")
    p_conv.add_argument("pdfs", nargs="+", type=Path, metavar="PDF")
    p_conv.add_argument("-o", "--ziel", type=Path, help=f"Zielordner (Standard: {DEFAULT_EXPORT_DIR})")

    sub.add_parser("setup", help="Kindle-Adresse und Versandart einrichten")
    sub.add_parser("verlauf", help="bereits gesendete Bücher anzeigen")

    args = ap.parse_args(argv)
    fix_launcher_permissions()
    cfg = load_json(CONFIG_FILE, {})
    libraries = args.library or [Path(p).expanduser() for p in cfg.get("libraries", [])] or DEFAULT_LIBRARIES

    try:
        if args.cmd is None:
            return interactive(cfg, libraries)
        if args.cmd == "setup":
            setup(cfg)
            return 0
        if args.cmd == "umwandeln":
            dest = args.ziel or Path(cfg.get("export_dir", DEFAULT_EXPORT_DIR))
            dest.mkdir(parents=True, exist_ok=True)
            used = {p.name.casefold() for p in dest.iterdir()}
            rc = 0
            for pdf in args.pdfs:
                if not pdf.is_file():
                    err(f"Nicht gefunden: {pdf}")
                    rc = 1
                    continue
                b = Book(path=pdf, kind="pdf", title=pdf.stem)
                out, _ = prepare(b, dest, used, "epub")
                if out.suffix == ".epub":
                    ok(f"{out}")
                else:
                    out.unlink()               # nicht umwandelbar: keine PDF-Kopie hinterlassen
                    rc = 1
            if sys.platform == "darwin":
                subprocess.run(["open", str(dest)])
            return rc
        if args.cmd == "verlauf":
            hist = load_json(HISTORY_FILE, {})
            for v in sorted(hist.values(), key=lambda v: v["sent"]):
                info(f"{v['sent']}  {v['title']}")
            if not hist:
                info("Noch nichts gesendet.")
            return 0

        books, _ = load_books(libraries)
        if not books:
            return 1
        history = load_json(HISTORY_FILE, {})

        if args.cmd == "list":
            shown = filter_search(books, args.suche)
            if args.suche:  # Nummern bleiben die aus der Gesamtliste
                for i, b in enumerate(books, 1):
                    if b in shown and (args.alle or b.sendable):
                        info(f"{i:>3}  {b.kind.upper():4}  {human_size(b.size):>8}  "
                             f"{STATUS_LABEL[b.status]:9} {b.title} — {b.author}")
            else:
                print_table(books, history, show_all=args.alle)
            info("\n" + summary(books))
            return 0

        if args.alle:
            selected = [b for b in books if b.sendable]
        elif args.neu:
            selected = [b for b in books if b.sendable and b.key not in history]
        elif args.suche:
            selected = [b for b in filter_search(books, args.suche) if b.sendable]
        elif args.auswahl:
            selected = parse_selection(",".join(args.auswahl), books, history)
        else:
            err("Bitte Nummern angeben oder --alle / --neu / --suche nutzen. Nummern zeigt 'list'.")
            return 2
        if not selected:
            warn("Keine übertragbaren Bücher ausgewählt.")
            return 1

        pdf_mode = args.pdf_mode or cfg.get("pdf_mode", "epub")
        if args.cmd == "send":
            return do_send(cfg, selected, libraries, pdf_mode, args.testlauf)
        return do_export(selected, libraries,
                         args.ziel or Path(cfg.get("export_dir", DEFAULT_EXPORT_DIR)), pdf_mode)
    except KeyboardInterrupt:
        info("\nAbgebrochen.")
        return 130
    except ValueError as e:
        err(str(e))
        return 2


if __name__ == "__main__":
    try:
        sys.exit(main())
    except BrokenPipeError:            # z. B. bei "books2kindle list | head"
        sys.exit(0)
