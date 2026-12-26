// title.js – picks a presentable book title and author from what a PDF offers:
// its metadata (often "Microsoft Word - final2.docx"), its file name, and the biggest text on page 1.

const FILE_LIKE = /\.(pdf|epub|docx?|odt|rtf|pages|indd|qxd|qxp|tex|dvi|ps|pptx?|xlsx?|html?|txt|exe|cdr|ai|fm|wpd|key)\s*$/i;
const SITE_IN_BRACKETS = /[([{][^)\]}]*\b[\w-]+\.(?:org|com|net|io|info|me|cc|to|de|ro|eu|co\.uk)\b[^)\]}]*[)\]}]/gi;

/** "1. Teil", "Kapitel 3", "Contents": a heading inside a book, not the name of one. */
const SECTION = /^(?:(?:\d+|x{0,3}(?:ix|iv|v?i{0,3}))\s*[.)]?\s*)?(?:teil|kapitel|abschnitt|part|chapter|section|partie|chapitre|parte|cap[ií]tulo|capitolo|partea|capitolul|rozdzia[łl]|fejezet|hoofdstuk|deel|inhalt(?:sverzeichnis)?|(?:table of )?contents|vorwort|einleitung|einführung|preface|foreword|introduction|prolog(?:ue)?|impressum|abstract|zusammenfassung|summary|sommaire|table des matières|cuprins|indice|índice)\s*(?:\d+|x{0,3}(?:ix|iv|v?i{0,3})|one|two|three|first|eins|zwei|drei|un|une|unu)?\s*[.:]?$/i;

/** True for titles nobody would put on a cover. */
export function isJunk(s) {
  const t = (s || "").trim();
  if (t.length < 2) return true;
  if (!/\p{L}{2}/u.test(t)) return true;                                       // only digits/symbols
  if (/^(untitled|unbenannt|ohne titel|sans titre|document|dokument|scan|image|img|file|print|pdf|none|null|title|titel|book|buch)[\s_\-.\d()]*$/i.test(t)) return true;
  if (/^(microsoft (word|powerpoint|excel)|powerpoint[- ](presentation|präsentation)|präsentation|slide|folie)\b[\s\d]*(-.*)?$/i.test(t)) return true;
  if (/^(pii|doi|isbn|issn|arxiv)\b\s*[:\d]/i.test(t)) return true;                 // catalogue numbers
  if (FILE_LIKE.test(t)) return true;
  if (!/\s/.test(t) && /\d/.test(t) && /^[\w\-.]{12,}$/.test(t) && !/[a-z]{5}/i.test(t)) return true;   // ids, hashes
  return false;
}

/** "Rousseau_Social Contract (1).pdf" → "Rousseau – Social Contract" */
export function titleFromFileName(name) {
  let s = (name || "").normalize("NFC");
  while (FILE_LIKE.test(s)) s = s.replace(FILE_LIKE, "");
  s = s.replace(SITE_IN_BRACKETS, " ")
    .replace(/\s*\((?:\d{1,2}|copy|kopie)\)\s*$/i, "")
    .replace(/[\s_-]+(?:copy|kopie|compressed|komprimiert|ocr|final|scan)\s*$/i, "");
  if (!/\s/.test(s)) {
    s = s.replace(/_+/g, " ");                                                  // words_joined_like_this
    if (!/\s/.test(s) && (s.match(/-/g) || []).length >= 2) s = s.replace(/-+/g, " ");
    if (!/\s/.test(s) && (s.match(/\./g) || []).length >= 2) s = s.replace(/\.+/g, " ");
  } else {
    s = s.replace(/\s*_\s+|\s+_\s*/g, " – ").replace(/_/g, " – ");             // Author_Title of the book
  }
  s = s.replace(/\s+/g, " ").replace(/^[\s\-–—.,]+|[\s\-–—.,]+$/g, "");
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}

/** "Chapter 1 Why we run", "Part One", "Erster Teil", "1. Introduction": the book opens with its first section, so the file name says more.
    A later number ("Chapter 7 The Politics of Memory") or a file called "ch01.pdf" is one chapter on its own: there the heading says more. */
const PART = "(?:chapter|part|book|volume|kapitel|teil|buch|band|chapitre|partie|livre|tome|cap[ií]tulo|parte|libro|tomo|capitolo|capitolul|partea|cartea|volumul|rozdział|część|księga|tom|hoofdstuk|deel)";
const ORDINAL = "(?:0*1|i|first|erste[rs]?|premi(?:er|[eè]re)|primer[oa]?|prim[oa]|pierwsz[ya]|eerste)";
const OPENING = new RegExp(`^(?:${PART}\\s+(?:${ORDINAL}|one|the first|eins|unu|(?:î|i)nt(?:â|a)i)(?![\\p{L}\\p{N}])|${ORDINAL}[.)]?\\s+${PART}(?!\\p{L})|(?:1[.)]?|I[.)])\\s+\\p{L})`, "iu");
const PIECE = /^(?:ch|chap|chapter|kap|kapitel|cap|cap[ií]tulo|capitol(?:o|ul)?|chapitre|rozdzia[łl]|hoofdstuk|part|partea|teil|sec|section|unit|lesson|lektion|reading|week|woche)[\s.\-]*\d+$/iu;

/** Order: real metadata title, then a meaningful file name, then the biggest text on page 1.
    A one-word or all-lowercase file name ("tracemonkey", "typ_paper") says less than a longer title printed on the first page. */
export function pickTitle({ metaTitle = "", fileName = "", guess = "" }) {
  const tidy = (t) => t.replace(/\s+/g, " ").replace(/[\s*∗†‡§¶]+$/, "").trim();        // a footnote mark isn't part of the title
  if (!isJunk(metaTitle)) return tidy(metaTitle);
  const fromFile = titleFromFileName(fileName), printed = isJunk(guess) || SECTION.test(guess.trim()) ? "" : tidy(guess);
  const words = (t) => t.split(/\s+/).length, same = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (printed && same(printed) === same(fromFile)) return printed === printed.toUpperCase() ? fromFile : printed;
  const plain = !/\s/.test(fileName) && fileName === fileName.toLowerCase();
  const vague = isJunk(fromFile) || (words(fromFile) === 1 || plain) && words(printed) > words(fromFile) && (!OPENING.test(printed) || PIECE.test(fromFile));
  if (!vague) return fromFile;
  if (printed) return printed;
  return fromFile || "Untitled book";
}

export function pickAuthor(author = "") {
  const a = author.replace(/\s+/g, " ").trim();
  if (!a || a.length > 120 || !/\p{L}{2}/u.test(a)) return "";
  if (/^(admin(istrator)?|user|benutzer|owner|unknown|unbekannt|anonymous|author|autor|pc|microsoft( office)? user|office-?\d*|default|root|scanner|none|null|windows|hp|dell|lenovo|acer|asus)\b\s*\d*$/i.test(a)) return "";
  if (/0x[\da-f]+|[A-Z]+:[A-Z]+:|[@\\/<>{}]/i.test(a) || (!/\s/.test(a) && (a === a.toLowerCase() || /\d/.test(a)))) return "";     // account names and program leftovers
  return a;
}
