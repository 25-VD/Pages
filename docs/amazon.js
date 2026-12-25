// amazon.js – which Amazon store someone uses, and the two pages this app links to.
// Kindle accounts belong to one store, so the guess can be changed in the dialog.

export const STORES = ["amazon.com", "amazon.de", "amazon.co.uk", "amazon.fr", "amazon.it", "amazon.es", "amazon.nl",
  "amazon.ca", "amazon.com.au", "amazon.com.br", "amazon.com.mx", "amazon.co.jp", "amazon.in"];

const BY_REGION = { DE: "amazon.de", AT: "amazon.de", CH: "amazon.de", LI: "amazon.de", LU: "amazon.de", GB: "amazon.co.uk", IE: "amazon.co.uk",
  FR: "amazon.fr", IT: "amazon.it", ES: "amazon.es", NL: "amazon.nl", CA: "amazon.ca", AU: "amazon.com.au", BR: "amazon.com.br",
  MX: "amazon.com.mx", JP: "amazon.co.jp", IN: "amazon.in" };
const BY_ZONE = { "Europe/Berlin": "DE", "Europe/Busingen": "DE", "Europe/Vienna": "AT", "Europe/Zurich": "CH", "Europe/Luxembourg": "LU",
  "Europe/London": "GB", "Europe/Dublin": "IE", "Europe/Paris": "FR", "Europe/Rome": "IT", "Europe/Madrid": "ES", "Europe/Amsterdam": "NL",
  "America/Toronto": "CA", "America/Vancouver": "CA", "America/Montreal": "CA", "America/Edmonton": "CA", "America/Winnipeg": "CA", "America/Halifax": "CA",
  "America/Sao_Paulo": "BR", "America/Mexico_City": "MX", "Asia/Tokyo": "JP", "Asia/Kolkata": "IN", "Asia/Calcutta": "IN" };
const BY_LANGUAGE = { de: "amazon.de", fr: "amazon.fr", it: "amazon.it", es: "amazon.es", nl: "amazon.nl", ja: "amazon.co.jp" };

/** Region in the browser language first; "en-US" says little, so then the time zone, then the language. */
export function guessStore(language = navigator.language || "en-US", zone = zoneName()) {
  const [lang, region = ""] = language.split("-");
  const r = region.toUpperCase();
  if (r !== "US" && BY_REGION[r]) return BY_REGION[r];
  if (BY_REGION[BY_ZONE[zone]]) return BY_REGION[BY_ZONE[zone]];
  if (/^Australia\//.test(zone)) return "amazon.com.au";
  return (!r && BY_LANGUAGE[lang.toLowerCase()]) || "amazon.com";
}
function zoneName() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } }

/** The "Preferences" tab of "Manage Your Content and Devices". Asks to sign in first and then opens that page. */
export const prefsUrl = (store) => `https://www.${store}/hz/mycd/preferences/myx`;
/** Amazon's own upload page (drag and drop, up to 200 MB). */
export const uploadUrl = (store) => `https://www.${store}/sendtokindle`;

/** What the two sections on the preferences page are called (amazon.de shows them in German). */
export function labels(store) {
  return store === "amazon.de"
    ? { section: "Persönliche Dokumente-Einstellungen", approved: "E-Mail-Liste für genehmigte persönliche Dokumente" }
    : { section: "Personal Document Settings", approved: "Approved Personal Document E-mail List" };
}
