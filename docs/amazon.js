// amazon.js – which Amazon store someone uses, and the two pages this app links to.
// Kindle accounts belong to one store, so the guess can be changed in the dialog.

export const STORES = ["amazon.com", "amazon.de", "amazon.co.uk", "amazon.fr", "amazon.it", "amazon.es", "amazon.nl",
  "amazon.ca", "amazon.com.au", "amazon.com.br", "amazon.com.mx", "amazon.co.jp", "amazon.in"];

const BY_REGION = { DE: "amazon.de", AT: "amazon.de", CH: "amazon.de", LI: "amazon.de", LU: "amazon.de", GB: "amazon.co.uk", IE: "amazon.co.uk",
  FR: "amazon.fr", BE: "amazon.fr", IT: "amazon.it", ES: "amazon.es", NL: "amazon.nl", CA: "amazon.ca", AU: "amazon.com.au", BR: "amazon.com.br",
  MX: "amazon.com.mx", JP: "amazon.co.jp", IN: "amazon.in" };
const BY_ZONE = { "Europe/Berlin": "DE", "Europe/Busingen": "DE", "Europe/Vienna": "AT", "Europe/Zurich": "CH", "Europe/Luxembourg": "LU",
  "Europe/London": "GB", "Europe/Dublin": "IE", "Europe/Paris": "FR", "Europe/Rome": "IT", "Europe/Madrid": "ES", "Europe/Amsterdam": "NL",
  "America/Toronto": "CA", "America/Vancouver": "CA", "America/Montreal": "CA", "America/Edmonton": "CA", "America/Winnipeg": "CA", "America/Halifax": "CA",
  "America/Sao_Paulo": "BR", "America/Mexico_City": "MX", "Asia/Tokyo": "JP", "Asia/Kolkata": "IN", "Asia/Calcutta": "IN" };
const BY_LANGUAGE = { de: "amazon.de", fr: "amazon.fr", it: "amazon.it", es: "amazon.es", nl: "amazon.nl", ja: "amazon.co.jp" };

/** The region in the browser language first. Only "en-US" and "en-GB" say little, people use them everywhere, so there the time zone comes first.
 *  Countries with several languages get the store of the language. */
export function guessStore(language = navigator.language || "en-US", zone = zoneName()) {
  const [lang, region = ""] = language.split("-"), r = region.toUpperCase(), own = BY_LANGUAGE[lang.toLowerCase()];
  const here = /^Australia\//.test(zone) ? "AU" : BY_ZONE[zone];
  const country = here && (/^en-(GB|US)$/i.test(language) || !BY_REGION[r]) ? here : r;
  return (/^(BE|CH|LU)$/.test(country) && own) || BY_REGION[country] || (!r && own) || "amazon.com";
}
function zoneName() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } }

/** The "Preferences" tab of "Manage Your Content and Devices". The part after # picks the tab (it says "payment", but it is all of Preferences).
 *  Signing in on the way loses that part, and then the list of books may open instead. That is why the dialog names the tab as well. */
export const prefsUrl = (store) => `https://www.${store}/hz/mycd/preferences/myx#/home/settings/payment`;
/** Amazon's own upload page (drag and drop, up to 200 MB). */
export const uploadUrl = (store) => `https://www.${store}/sendtokindle`;

/** What to look for on that page, in the words of each store (from Amazon's help pages, Japanese from guides). Not known for amazon.nl, so that one stays English. */
const ES = { lang: "es", tab: "Preferencias", section: "Configuración de documentos personales", approved: "Lista de e‑mail de documentos personales aprobados" };
const LABELS = {
  "amazon.de": { lang: "de", tab: "Einstellungen", section: "Persönliche Dokumente-Einstellungen", approved: "E‑Mail‑Liste für genehmigte persönliche Dokumente" },
  "amazon.fr": { lang: "fr", tab: "Préférences", section: "Paramètres des documents personnels", approved: "Liste d’adresses e‑mails approuvées pour l’envoi de documents personnels" },
  "amazon.it": { lang: "it", tab: "Preferenze", section: "Impostazioni documenti personali", approved: "Elenco e‑mail approvate documenti personali" },
  "amazon.es": ES, "amazon.com.mx": ES,
  "amazon.com.br": { lang: "pt", tab: "Preferências", section: "Configurações de documentos pessoais", approved: "Lista aprovada de e‑mails para documentos pessoais" },
  "amazon.co.jp": { lang: "ja", tab: "設定", section: "パーソナル・ドキュメント設定", approved: "承認済みEメールアドレス一覧" },
};
export const labels = (store) => LABELS[store] || { lang: "en", tab: "Preferences", section: "Personal Document Settings", approved: "Approved Personal Document E‑mail List" };
