// Jukebox — Selection 101
// Sur le Mac (App/Ouvrir le jukebox) : on ajoute, modifie et publie.
// En ligne (GitHub Pages) : consultation seule.
"use strict";

// ——— Réglages faciles à modifier ———
const JUKEBOX = {
  positions: 80,                  // positions 00 → 79
  selectionA: (pos) => "1" + pos, // numéro à composer pour la face A
  selectionB: (pos) => "2" + pos, // numéro à composer pour la face B
};
const ADRESSE_45OJUKE = "https://45ojuke.fr/"; // bouton « Étiquettes »
const TAILLE_POCHETTE = 320;      // px, carré (≈ 13 Ko en WebP)
const QUALITE_POCHETTE = 0.7;     // qualité WebP (0 à 1)

// ——— Outils ———
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
const pad = (n) => String(n).padStart(2, "0");
const toutesPositions = Array.from({ length: JUKEBOX.positions }, (_, i) => pad(i));
const euros = (n) => n.toLocaleString("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: n >= 100 ? 0 : 2 });
// Prix court sans symbole (« 0,72 », « 12 ») pour la fourchette bas · moyen · haut.
const court = (n) => n.toLocaleString("fr-FR", { minimumFractionDigits: n % 1 && n < 100 ? 2 : 0, maximumFractionDigits: n >= 100 ? 0 : 2 });
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("visible"), 3000);
}

// ——— Serveur local (uniquement sur le Mac) ———
async function api(chemin, options = {}) {
  const r = await fetch(`/api/${chemin}`, { ...options, headers: { "X-Jukebox": "1", ...(options.headers || {}) } });
  const donnees = (r.headers.get("Content-Type") || "").includes("json") ? await r.json() : await r.blob();
  if (!r.ok) {
    // 404 sur l'API : le serveur du Mac est une ancienne version.
    const message = r.status === 404 && donnees?.erreur === "Inconnu"
      ? "Le serveur du Mac n'est pas à jour : ferme l'onglet et relance « Ouvrir le jukebox » (dossier App)."
      : donnees?.erreur || `Erreur ${r.status}`;
    const e = new Error(message);
    e.status = r.status;
    throw e;
  }
  return donnees;
}
const posterJson = (chemin, corps) => api(chemin, { method: "POST", body: JSON.stringify(corps), headers: { "Content-Type": "application/json" } });

async function modeEdition() {
  if (!["127.0.0.1", "localhost"].includes(location.hostname)) return null;
  try { return await api("etat"); } catch { return null; }
}

// ——— Discogs (via le serveur local, qui garde la clé) ———
const discogs = (chemin, params = {}) => api(`discogs?${new URLSearchParams({ chemin, ...params })}`);
const nettoyerArtiste = (s) => String(s || "").replace(/\s*\(\d+\)$/, "").replace(/\*$/, "").trim();

function facesDepuisTracklist(tracklist = []) {
  const pistes = tracklist.filter((t) => (t.type_ || "track") === "track" && t.title);
  const cote = (lettre) => pistes.filter((t) => String(t.position || "").trim().toUpperCase().startsWith(lettre));
  let a = cote("A"), b = cote("B");
  if (!a.length && !b.length) { a = pistes.slice(0, 1); b = pistes.slice(1, 2); }
  const titre = (liste) => liste.map((t) => t.title.trim()).join(" / ");
  return { a: titre(a), b: titre(b) };
}

// ——— Images ———
function chargerImage(source) {
  return new Promise((ok, ko) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => ko(new Error("Image illisible"));
    img.src = source;
  });
}
async function pochetteCarree(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await chargerImage(url);
    const cote = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement("canvas");
    c.width = c.height = Math.min(TAILLE_POCHETTE, cote);
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (img.naturalWidth - cote) / 2, (img.naturalHeight - cote) / 2, cote, cote, 0, 0, c.width, c.height);
    // Toujours en WebP : par le navigateur s'il sait le faire (Chrome), sinon par l'encodeur inclus (Safari).
    const natif = await new Promise((ok) => c.toBlob(ok, "image/webp", QUALITE_POCHETTE));
    if (natif?.type === "image/webp") return natif;
    const { encode } = await import("./outils/webp/webp.js");
    const webp = await encode(ctx.getImageData(0, 0, c.width, c.height), { quality: Math.round(QUALITE_POCHETTE * 100) });
    return new Blob([webp], { type: "image/webp" });
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ——— État ———
const lsGet = (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
// Filtres mémorisés sur l'appareil.
const FILTRES = ["emplacement", "tri", "inventaire", "doublon", "pochette", "prix", "discogs"];
const etat = { vinyles: [], vue: "jukebox", q: "", charge: false, edition: null, f: Object.fromEntries(FILTRES.map((k) => [k, lsGet(`jb.${k}`)])) };

// Mode d'affichage (sur grand écran) : grille, coverflow, liste, juke. Mémorisé sur l'appareil.
const MODES = ["grille", "coverflow", "liste", "juke"];
etat.mode = MODES.includes(lsGet("jb.mode")) ? lsGet("jb.mode") : "grille";
etat.affiches = [];
const mqBureau = matchMedia("(min-width: 820px)");
// Téléphone tourné sur le côté : carrousel plein écran.
const mqPaysage = matchMedia("(orientation: landscape) and (max-height: 540px) and (hover: none) and (pointer: coarse)");
const modeAffichage = () => (mqPaysage.matches ? "coverflow" : mqBureau.matches ? etat.mode : "grille");

let modeInventaire = false;
let inventaireCharge = false;
const presentsInventaire = new Set();
const pointagesEnCours = new Set();

function rendreInventaire() {
  $("barre-inventaire").hidden = !modeInventaire;
  $("btn-inventaire").setAttribute("aria-pressed", String(modeInventaire));
  $("reste-inventaire").checked = etat.f.inventaire === "a-verifier";
  $("filtre-inventaire").disabled = !inventaireCharge;
  $("tris-inventaire").hidden = $("tris-inventaire").disabled = !inventaireCharge;
  const presents = etat.vinyles.filter((v) => presentsInventaire.has(v.id)).length;
  $("compte-inventaire").textContent = `${presents} / ${etat.vinyles.length} pointés · ${etat.vinyles.length - presents} à vérifier`;
}

const comparer = (a, b) => String(a || "").localeCompare(String(b || ""), "fr", { sensitivity: "base" });
const parArtiste = (x, y) => comparer(x.artiste, y.artiste) || comparer(x.a, y.a);
const estPointe = (v) => presentsInventaire.has(v.id);
function comparerNombre(x, y, sens) {
  const connuX = Number.isFinite(x), connuY = Number.isFinite(y);
  if (connuX && connuY) return (x - y) * sens;
  return Number(connuY) - Number(connuX);
}
const TRIS = new Map([
  ["artiste-az", parArtiste],
  ["artiste-za", (x, y) => comparer(y.artiste, x.artiste) || comparer(x.a, y.a)],
  ["titre-az", (x, y) => comparer(x.a, y.a) || parArtiste(x, y)],
  ["titre-za", (x, y) => comparer(y.a, x.a) || parArtiste(x, y)],
  ["prix-croissant", (x, y) => comparerNombre(x.prix?.moyen, y.prix?.moyen, 1) || parArtiste(x, y)],
  ["prix-decroissant", (x, y) => comparerNombre(x.prix?.moyen, y.prix?.moyen, -1) || parArtiste(x, y)],
  ["annee-croissante", (x, y) => comparerNombre(x.infos?.annee, y.infos?.annee, 1) || parArtiste(x, y)],
  ["annee-decroissante", (x, y) => comparerNombre(x.infos?.annee, y.infos?.annee, -1) || parArtiste(x, y)],
  ["inventaire-pointes", (x, y) => Number(estPointe(y)) - Number(estPointe(x))],
  ["inventaire-a-verifier", (x, y) => Number(estPointe(x)) - Number(estPointe(y))],
]);
const triParInventaire = () => etat.f.tri.startsWith("inventaire-");
function filtreActif(cle) {
  if (cle === "discogs" && !etat.edition) return false;
  if ((cle === "inventaire" || (cle === "tri" && triParInventaire())) && !inventaireCharge) return false;
  return !!etat.f[cle];
}

// Les deux critères restent valables même si les éditions Discogs diffèrent.
function groupesDoublons(liste) {
  const groupes = new Map();
  for (const v of liste) {
    const release = releaseDe(v);
    const artiste = base(v.artiste), faceA = base(v.a), faceB = base(v.b);
    const cles = [];
    if (release) cles.push(`r:${release}`);
    if (artiste && faceA) cles.push(`t:${artiste}|${[faceA, faceB].sort().join("|")}`);
    for (const cle of cles) {
      if (!groupes.has(cle)) groupes.set(cle, []);
      groupes.get(cle).push(v);
    }
  }

  const dejaVus = new Set();
  return [...groupes.values()].filter((groupe) => {
    if (groupe.length < 2) return false;
    const cle = JSON.stringify(groupe.map((v) => v.id).sort());
    if (dejaVus.has(cle)) return false;
    dejaVus.add(cle);
    return true;
  });
}
function filtrer(liste) {
  const f = etat.f;
  const dbl = f.doublon ? new Set(groupesDoublons(etat.vinyles).flatMap((groupe) => groupe.map((v) => v.id))) : null;
  const l = liste.filter((v) => {
    if (dbl && !dbl.has(v.id)) return false;
    if (f.pochette && !!v.avecPochette !== (f.pochette === "avec")) return false;
    if (f.prix && !!v.prix?.moyen !== (f.prix === "avec")) return false;
    if (etat.edition && f.discogs && !!v.discogs !== (f.discogs === "oui")) return false;
    if (filtreActif("inventaire") && estPointe(v) !== (f.inventaire === "pointes")) return false;
    return true;
  });
  const ordre = (filtreActif("tri") && TRIS.get(f.tri)) || (dbl && parArtiste);
  return ordre ? l.sort(ordre) : l;
}

function trier(liste) {
  return liste.sort((x, y) => {
    if (x.pos && y.pos) return x.pos.localeCompare(y.pos);
    if (x.pos) return -1;
    if (y.pos) return 1;
    return comparer(x.artiste, y.artiste);
  });
}
const parPosition = () => new Map(etat.vinyles.filter((v) => v.pos).map((v) => [v.pos, v]));

// ——— Recherche dans la collection ———
function texteRecherche(texte) {
  return norm(texte).replace(/œ/g, "oe").replace(/æ/g, "ae")
    .replace(/\b(33|45|78)\s*tours?\b/g, "$1 rpm")
    .replace(/\b(7|10|12)\s*["″]/g, "$1 pouces ")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function texteDisque(v) {
  const i = v.infos || {};
  return texteRecherche([
    v.artiste, v.a, v.b, v.note, v.titresDiscogs?.artiste, v.titresDiscogs?.a, v.titresDiscogs?.b,
    i.label, i.catno, i.pays, ...(i.genres || []), ...(i.styles || []),
  ].join(" "));
}

function correspondNumero(v, numero) {
  return !!v.pos && (v.pos === pad(numero) || JUKEBOX.selectionA(v.pos) === numero || JUKEBOX.selectionB(v.pos) === numero);
}

function correspondDate(v, valeur, decennie) {
  const annee = Number(v.infos?.annee);
  if (!annee) return false;
  const date = decennie ? Math.floor(annee / 10) * 10 : annee;
  return (valeur.length === 2 ? date % 100 : date) === Number(valeur);
}

function dateImplicite(mot) {
  if (/^\d0$/.test(mot)) return true;
  if (/^(?:18|19|20)\d{2}$/.test(mot) || /^\d{2}$/.test(mot)) return false;
  return null;
}

function classerNumero(v, numero) {
  if (correspondNumero(v, numero)) return "numero";
  const decennie = dateImplicite(numero);
  if (decennie !== null && correspondDate(v, numero, decennie)) return "date";
  if (texteDisque(v).includes(numero)) return "autre";
  return "";
}

function rechercheCollection(q) {
  const conditions = [];
  const reste = norm(q)
    .replace(/^(?:genre|style|pays|label|format)(?:\s*:\s*|\s+)(?=\S)/, "")
    .replace(/\b(annees?)\s*:?\s*['’]?(\d{4}|\d{2})\b|\b(\d{2})['’]?s\b/g, (_, mot, date, dateCourte) => {
      conditions.push((v) => correspondDate(v, date || dateCourte, mot !== "annee"));
      return " ";
    })
    .replace(/\b(?:prix (?:inconnu|non renseigne)|sans prix)\b/g, () => {
      conditions.push((v) => !v.prix?.moyen);
      return " ";
    })
    .replace(/(?:(moins de|plus de)\s+)?\b(\d+(?:[.,]\d{1,2})?)(?:\s+(?:a|et)\s+(\d+(?:[.,]\d{1,2})?))?\s*(?:€|euros?\b)/g, (_, comparaison, montant, plafond) => {
      const bas = Number(montant.replace(",", "."));
      const haut = plafond ? Number(plafond.replace(",", ".")) : bas;
      conditions.push((v) => {
        const prix = v.prix?.moyen;
        if (!prix) return false;
        if (comparaison === "moins de") return prix < bas;
        if (comparaison === "plus de") return prix > bas;
        return prix >= bas && prix <= haut;
      });
      return " ";
    });
  const mots = texteRecherche(reste).split(" ").filter(Boolean);
  return (v) => {
    if (!conditions.every((condition) => condition(v))) return false;
    if (!mots.length) return conditions.length > 0;
    const texte = texteDisque(v);
    return mots.every((mot) => {
      const decennie = dateImplicite(mot);
      return texte.includes(mot) || (/^\d{1,3}$/.test(mot) && correspondNumero(v, mot))
        || (decennie !== null && correspondDate(v, mot, decennie));
    });
  };
}

// Ordre des résultats : emplacement, puis artiste, puis chanson, puis le reste (label, genre, pays…).
function pertinence(q) {
  const mots = texteRecherche(q).split(" ").filter(Boolean);
  const cache = new Map();
  const rang = (v) => {
    if (cache.has(v.id)) return cache.get(v.id);
    const artiste = " " + texteRecherche([v.artiste, v.titresDiscogs?.artiste].join(" "));
    const titres = " " + texteRecherche([v.a, v.b, v.titresDiscogs?.a, v.titresDiscogs?.b].join(" "));
    const debut = (champ, mot) => champ.includes(" " + mot);
    const score = mots.reduce((total, mot) => total + (
      /^\d{1,3}$/.test(mot) && correspondNumero(v, mot) ? 0
        : debut(artiste, mot) ? 1 : artiste.includes(mot) ? 1.5
          : debut(titres, mot) ? 2 : titres.includes(mot) ? 2.5 : 3), 0);
    cache.set(v.id, score);
    return score;
  };
  return (x, y) => rang(x) - rang(y);
}

// ——— Rendu ———
// Ventes Discogs sur la pochette : bas · moyen (en gras) · haut.
const titrePrix = (p) => `${p.source === "conseil" ? "Prix conseillés Discogs (VG · VG+ · NM)" : "Ventes Discogs"} — bas ${euros(p.bas || p.moyen)} · moyen ${euros(p.moyen)} · haut ${euros(p.haut || p.moyen)}`;
function prixTexte(p) {
  if (!p?.moyen) return "";
  return p.bas === p.moyen && p.haut === p.moyen ? `<b>${euros(p.moyen)}</b>`
    : `${court(p.bas || p.moyen)} · <b>${court(p.moyen)}</b> · ${court(p.haut || p.moyen)} €`;
}
function prixCarte(p) {
  if (!p?.moyen) return "";
  return `<span class="prix-disque" title="${titrePrix(p)}">${prixTexte(p)}</span>`;
}
function pastilleDiscogs(synchronise) {
  const libelle = synchronise ? "Synchronisé avec Discogs" : "Non synchronisé avec Discogs";
  const dessin = synchronise
    ? '<path d="M10 13a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-2 2m2 5a3.5 3.5 0 0 0-5 0l-4 4a3.5 3.5 0 0 0 5 5l2-2"/>'
    : '<path d="M14 6l2-2a3 3 0 0 1 4 4l-2 2M10 18l-2 2a3 3 0 0 1-4-4l2-2M4 4l16 16"/>';
  return `<span class="pastille-discogs${synchronise ? " actif" : ""}" role="img" aria-label="${libelle}" title="${libelle}">
    <svg viewBox="0 0 24 24" aria-hidden="true">${dessin}</svg>
  </span>`;
}
// Sans pochette physique : croix en filigrane sur toute l'image.
const symboleVinyle = `<span class="croix-sans-pochette" aria-hidden="true">
  <svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M0 0L100 100M100 0L0 100"/></svg>
</span>`;
// Disque pointé lors de l'inventaire : badge bleu dans un coin de la pochette.
const badgePointe = (v) => inventaireCharge && estPointe(v)
  ? '<span class="badge-pointe" role="img" aria-label="Pointé" title="Pointé"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 12.5 4 4 8-9"/></svg></span>'
  : "";
const attrAction = (v) => (modeInventaire ? `aria-pressed="${estPointe(v)}"` : 'aria-haspopup="dialog"');
function carte(v) {
  const num = v.pos ? `<span class="num">${v.pos}</span>` : '<span class="num reserve">Réserve</span>';
  const img = v.pochette
    ? `<img src="${esc(v.pochette)}" alt="" loading="lazy" decoding="async" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'sans'}))">`
    : `<div class="sans"></div>`;
  const selA = v.pos ? JUKEBOX.selectionA(v.pos) : "A";
  const selB = v.pos ? JUKEBOX.selectionB(v.pos) : "B";
  return `<button class="disque" data-id="${esc(v.id)}" ${attrAction(v)}>
    <div class="pochette${v.avecPochette ? "" : " sans-pochette-physique"}">
      ${img}${v.avecPochette ? "" : symboleVinyle}${num}${pastilleDiscogs(v.discogs)}${badgePointe(v)}${prixCarte(v.prix)}
    </div>
    <div class="infos">
      <span class="artiste">${esc(v.artiste)}</span>
      <span class="face"><b>${selA}</b><span>${esc(v.a)}</span></span>
      ${v.b ? `<span class="face"><b>${selB}</b><span>${esc(v.b)}</span></span>` : ""}
      ${v.infos ? `<span class="details">${esc([v.infos.annee, v.infos.label, (v.infos.styles || v.infos.genres || [])[0]].filter(Boolean).join(" · "))}</span>` : ""}
    </div>
  </button>`;
}
const carteLibre = (pos) => `<button class="disque libre" data-libre="${pos}">
    <div class="pochette"><strong>${pos}</strong></div>
    <div class="infos"><span class="artiste">Libre</span><span>${JUKEBOX.selectionA(pos)} · ${JUKEBOX.selectionB(pos)}</span></div>
  </button>`;

// Mode Liste : un tableau compact, triable en cliquant sur les en-têtes.
function enteteListe() {
  const tri = filtreActif("tri") ? etat.f.tri : "";
  const col = (libelle, croissant, decroissant, classe = "") => {
    const sens = tri === croissant ? "ascending" : decroissant && tri === decroissant ? "descending" : "";
    const suivant = sens === "ascending" && decroissant ? decroissant : croissant;
    const fleche = sens ? `<i aria-hidden="true">${sens === "ascending" ? "↑" : "↓"}</i>` : "";
    return `<button type="button" class="col-tri ${classe}${sens ? " actif" : ""}" data-tri="${suivant}" title="Trier par ${libelle.toLowerCase()}">${libelle}${fleche}</button>`;
  };
  return `<div class="ligne-entete">
    ${col("N°", "", null, "col-num")}<span></span>
    ${col("Artiste", "artiste-az", "artiste-za")}
    ${col("Face A", "titre-az", "titre-za")}
    <span>Face B</span>
    ${col("Année", "annee-croissante", "annee-decroissante")}
    <span class="col-label">Label</span>
    ${col("Prix", "prix-decroissant", "prix-croissant", "col-prix")}
  </div>`;
}
function vignette(v) {
  const img = v.pochette ? `<img src="${esc(v.pochette)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : "";
  return `<span class="vignette">${img}${v.avecPochette ? "" : symboleVinyle}${badgePointe(v)}</span>`;
}
function ligne(v) {
  const selA = v.pos ? JUKEBOX.selectionA(v.pos) : "A";
  const selB = v.pos ? JUKEBOX.selectionB(v.pos) : "B";
  return `<button class="disque ligne" data-id="${esc(v.id)}" ${attrAction(v)}>
    <span class="col-num">${v.pos ? esc(v.pos) : "<small>Rés.</small>"}</span>
    ${vignette(v)}
    <span class="col-artiste">${esc(v.artiste)}</span>
    <span class="col-face"><b>${selA}</b><span>${esc(v.a)}</span></span>
    <span class="col-face">${v.b ? `<b>${selB}</b><span>${esc(v.b)}</span>` : ""}</span>
    <span class="col-annee">${esc(v.infos?.annee || "")}</span>
    <span class="col-label">${esc(v.infos?.label || "")}</span>
    <span class="col-prix"${v.prix?.moyen ? ` title="${titrePrix(v.prix)}"` : ""}>${prixTexte(v.prix)}</span>
  </button>`;
}
const ligneLibre = (pos) => `<button class="disque ligne libre" data-libre="${pos}">
    <span class="col-num">${pos}</span><span class="vignette"></span>
    <span class="col-artiste">Libre</span>
    <span class="col-face"><b>${JUKEBOX.selectionA(pos)}</b></span>
    <span class="col-face"><b>${JUKEBOX.selectionB(pos)}</b></span>
    <span></span><span class="col-label"></span><span></span>
  </button>`;

// Mode Juke : les étiquettes du panneau de sélection.
function etiquette(v) {
  const selA = v.pos ? JUKEBOX.selectionA(v.pos) : "A";
  const selB = v.pos ? JUKEBOX.selectionB(v.pos) : "B";
  return `<button class="disque etiquette" data-id="${esc(v.id)}" ${attrAction(v)}>
    <span class="et-face"><b>${selA}</b><span>${esc(v.a)}</span></span>
    <span class="et-artiste">${esc(v.artiste)}</span>
    <span class="et-face"><b>${selB}</b><span>${esc(v.b || "")}</span></span>
    ${badgePointe(v)}
  </button>`;
}
const etiquetteLibre = (pos) => `<button class="disque etiquette libre" data-libre="${pos}">
    <span class="et-face"><b>${JUKEBOX.selectionA(pos)}</b></span>
    <span class="et-artiste">Libre · ${pos}</span>
    <span class="et-face"><b>${JUKEBOX.selectionB(pos)}</b></span>
  </button>`;

const RENDUS = {
  grille: { classe: "grille", disque: carte, libre: carteLibre },
  liste: { classe: "liste", disque: ligne, libre: ligneLibre, entete: enteteListe },
  juke: { classe: "juke", disque: etiquette, libre: etiquetteLibre },
};
const renduActuel = () => RENDUS[modeAffichage()] || RENDUS.grille;
const rendreDisque = (v) => renduActuel().disque(v);
// Entrées : un disque, ou le numéro d'une position libre.
const blocDisques = (entrees, rendu) => (rendu.entete ? rendu.entete() : "")
  + entrees.map((e) => (typeof e === "string" ? rendu.libre(e) : rendu.disque(e))).join("");

function resultatsNumeriques(liste, numero, rendu) {
  const groupes = { numero: [], date: [], autre: [] };
  for (const v of liste) {
    const groupe = classerNumero(v, numero);
    if (groupe) groupes[groupe].push(v);
  }
  const titres = {
    numero: `Numéro ${numero.length < 3 ? pad(numero) : numero}`,
    date: `${dateImplicite(numero) ? "Années" : "Année"} ${numero}`,
    autre: "Autres correspondances",
  };
  const html = Object.entries(groupes).map(([groupe, disques]) => disques.length ? `
    <section class="groupe-resultats">
      <h2>${titres[groupe]}</h2>
      <div class="${rendu.classe}">${blocDisques(disques, rendu)}</div>
    </section>` : "").join("");
  return { html, disques: [...groupes.numero, ...groupes.date, ...groupes.autre] };
}

function rendre() {
  const jukebox = etat.vinyles.filter((v) => v.pos);
  const reserve = etat.vinyles.filter((v) => !v.pos);
  $("nb-jukebox").textContent = `${jukebox.length}`;
  $("nb-reserve").textContent = `${reserve.length}`;
  const total = etat.vinyles.length;
  const connus = etat.vinyles.filter((v) => v.prix?.moyen);
  const valeur = etat.valeurDiscogs;
  const somme = (k) => connus.reduce((s, v) => s + (v.prix[k] || v.prix.moyen), 0)
    .toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
  $("total").hidden = !valeur && !connus.length;
  $("total").textContent = valeur ? valeur.median : connus.length ? `≈ ${somme("moyen")}` : "";
  const date = valeur?.date ? new Date(valeur.date * 1000).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" }) : "";
  $("total").title = valeur
    ? `Estimation de toute ta collection Discogs${date ? ` · relevée le ${date}` : ""}`
    : "Somme des prix connus dans Selection101";
  const estimation = valeur
    ? ` · Estimation Discogs · Faible ${valeur.bas} · Médiane ${valeur.median} · Élevée ${valeur.haut}`
    : connus.length ? ` · Prix connus dans Selection101 (${connus.length}/${total}) · Bas ${somme("bas")} · Moyen ${somme("moyen")} · Haut ${somme("haut")}` : "";
  $("sous-titre").textContent = `${total} disques` +
    estimation +
    (etat.balayage ? ` · comparaison des pochettes… ${etat.balayage}` : "");
  document.body.classList.toggle("recherche-active", !!etat.q);
  if (!etat.charge) return;
  $("btn-stats").disabled = false;
  $("btn-etiquettes").disabled = false;
  rendreInventaire();

  const emplacement = etat.f.emplacement;
  const onglet = emplacement || etat.vue;
  $("onglets-emplacement").hidden = emplacement === "tous";
  for (const [id, vue] of [["tab-jukebox", "jukebox"], ["tab-reserve", "reserve"]]) {
    $(id).classList.toggle("actif", vue === onglet);
    $(id).setAttribute("aria-selected", String(vue === onglet));
  }

  const mode = modeAffichage();
  const rendu = renduActuel();
  let html, vide = "", affiches, classe = rendu.classe;
  const filtresActifs = FILTRES.some(filtreActif);
  for (const s of document.querySelectorAll("[data-filtre]")) {
    const cle = s.dataset.filtre;
    s.value = filtreActif(cle) ? etat.f[cle] : "";
    s.parentElement.classList.toggle("actif", filtreActif(cle));
  }
  $("filtres-effacer").hidden = !filtresActifs;
  if (!etat.q && etat.vue === "jukebox" && !filtresActifs && !modeInventaire) {
    // Vue normale du jukebox : les 80 positions, libres comprises.
    const occ = parPosition();
    const entrees = toutesPositions.map((p) => occ.get(p) || p);
    affiches = entrees.filter((e) => typeof e !== "string");
    if (mode === "juke") {
      // Comme le panneau du jukebox : colonnes de 10 (100 → 109, puis 110 → 119 à côté…).
      const colonnes = [];
      for (let i = 0; i < entrees.length; i += 10) colonnes.push(`<div class="juke-colonne">${blocDisques(entrees.slice(i, i + 10), rendu)}</div>`);
      html = colonnes.join("");
      classe += " juke-panneau";
    } else {
      html = blocDisques(entrees, rendu);
    }
    $("compte-filtre").textContent = "";
  } else {
    // En mode Auto, recherche et doublons couvrent toute la collection.
    const perimetre = emplacement || (etat.q || etat.f.doublon ? "tous" : etat.vue);
    const source = perimetre === "jukebox" ? jukebox : perimetre === "reserve" ? reserve : etat.vinyles;
    const liste = filtrer(source);
    let nombre;
    if (/^\d{1,4}$/.test(etat.q)) {
      const groupes = resultatsNumeriques(liste, etat.q, rendu);
      html = groupes.html;
      affiches = groupes.disques;
      nombre = affiches.length;
      classe += " avec-groupes";
    } else {
      const res = etat.q ? liste.filter(rechercheCollection(etat.q)) : liste;
      // Sans tri choisi, les meilleurs résultats d'abord (le tri reste stable à égalité).
      if (etat.q && !(filtreActif("tri") && TRIS.get(etat.f.tri))) res.sort(pertinence(etat.q));
      html = blocDisques(res, rendu);
      affiches = res;
      nombre = res.length;
    }
    $("compte-filtre").textContent = filtresActifs || etat.q ? `${nombre} disque${nombre > 1 ? "s" : ""}` : "";
    if (!nombre) vide = etat.q ? "Aucun disque ne correspond." : filtresActifs ? "Aucun disque avec ce filtre." : "Aucun disque en réserve.";
  }
  $("etat").textContent = vide;
  etat.affiches = affiches;
  const grille = $("grille");
  grille.className = classe;
  grille.hidden = mode === "coverflow";
  grille.innerHTML = mode === "coverflow" || vide ? "" : html;
  majModes();
  rendreCarrousel(mode === "coverflow");
}

// ——— Modes d'affichage ———
function majModes() {
  for (const b of document.querySelectorAll("[data-mode]")) {
    const actif = b.dataset.mode === etat.mode;
    b.classList.toggle("actif", actif);
    b.setAttribute("aria-checked", String(actif));
  }
}
$("modes-affichage").addEventListener("click", (e) => {
  const b = e.target.closest("[data-mode]");
  if (!b || b.dataset.mode === etat.mode) return;
  etat.mode = b.dataset.mode;
  lsSet("jb.mode", etat.mode);
  rendre();
  window.scrollTo({ top: 0 });
  if (etat.mode === "coverflow") cf.piste.focus({ preventScroll: true });
});
mqBureau.addEventListener("change", () => rendre());
mqPaysage.addEventListener("change", () => rendre());

// ——— Carrousel (téléphone sur le côté, et mode Coverflow) ———
// Un clic sur la pochette du centre la retourne ; au dos, les infos du disque.
const cf = { piste: $("cf-piste"), html: "", index: -1, de: 0, a: -1, raf: 0, roue: 0, roueTimer: 0, cible: -1, cibleT: 0 };
function itemCarrousel(v) {
  const selA = v.pos ? JUKEBOX.selectionA(v.pos) : "A";
  const selB = v.pos ? JUKEBOX.selectionB(v.pos) : "B";
  const i = v.infos || {};
  const meta = [i.annee, i.label, i.pays].filter(Boolean).join(" · ");
  const styles = (i.styles?.length ? i.styles : i.genres || []).slice(0, 3).join(", ");
  const img = v.pochette
    ? `<img src="${esc(v.pochette)}" alt="" loading="lazy" decoding="async" draggable="false" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'sans'}))">`
    : '<div class="sans"></div>';
  const prix = v.prix?.moyen
    ? `<p class="cf-prix"><span>${v.prix.source === "conseil" ? "Prix conseillés Discogs" : "Ventes Discogs"} · bas · moyen · haut</span><strong>${prixTexte(v.prix)}</strong></p>` : "";
  return `<div class="cf-item" data-id="${esc(v.id)}"><div class="cf-carte">
    <div class="cf-face cf-recto pochette">
      ${img}${v.avecPochette ? "" : symboleVinyle}<span class="num${v.pos ? "" : " reserve"}">${v.pos || "Réserve"}</span>${badgePointe(v)}
    </div>
    <div class="cf-face cf-verso">
      <span class="cf-pos">${v.pos ? `N° ${v.pos}` : "Réserve"}</span>
      <h3>${esc(v.artiste)}</h3>
      <p class="face"><b>${selA}</b><span>${esc(v.a)}</span></p>
      ${v.b ? `<p class="face"><b>${selB}</b><span>${esc(v.b)}</span></p>` : ""}
      ${meta ? `<p class="cf-meta">${esc(meta)}</p>` : ""}
      ${styles ? `<p class="cf-meta">${esc(styles)}</p>` : ""}
      <div class="cf-bas">${prix}<button type="button" class="cf-fiche">Voir la fiche</button></div>
    </div>
  </div></div>`;
}
function pasCarrousel() {
  const it = cf.piste.children;
  return it.length > 1 ? it[1].offsetLeft - it[0].offsetLeft : it[0]?.offsetWidth || 1;
}
function rendreCarrousel(actif) {
  document.body.classList.toggle("cf-actif", actif);
  document.body.classList.toggle("cf-plein-ecran", actif && mqPaysage.matches);
  $("carrousel").hidden = !actif;
  if (!actif) {
    if (cf.html) { cf.html = ""; cf.piste.innerHTML = ""; }
    cf.index = -1;
    return;
  }
  const html = etat.affiches.map(itemCarrousel).join("");
  if (html !== cf.html) {
    const idCentre = cf.piste.children[cf.index]?.dataset.id;
    cf.html = html;
    cf.piste.innerHTML = html;
    cf.de = 0; cf.a = -1; cf.index = -1;
    const i = Math.max(0, etat.affiches.findIndex((v) => v.id === idCentre));
    cf.piste.scrollLeft = i * pasCarrousel();
  }
  majCoverflow();
}
function majCoverflow() {
  cf.raf = 0;
  const items = cf.piste.children;
  if (!items.length) {
    $("cf-legende").innerHTML = "<span>Aucun disque à afficher.</span>";
    return;
  }
  const pas = pasCarrousel();
  const largeur = items[0].offsetWidth;
  const pos = cf.piste.scrollLeft / pas;
  const de = Math.max(0, Math.floor(pos) - 6);
  const a = Math.min(items.length - 1, Math.ceil(pos) + 6);
  for (let i = cf.de; i <= cf.a; i++) if ((i < de || i > a) && items[i]) items[i].style.cssText = "";
  for (let i = de; i <= a; i++) {
    const o = i - pos, ecart = Math.abs(o), cote = Math.sign(o), pres = Math.min(ecart, 1);
    items[i].style.cssText = `transform: translateX(${(cote * pres * largeur * 0.28).toFixed(1)}px) translateZ(${(-Math.min(ecart, 4) * 60 - pres * 120).toFixed(1)}px) rotateY(${(-cote * pres * 58).toFixed(2)}deg);`
      + `z-index: ${1000 - Math.round(ecart * 10)}; opacity: ${Math.max(0, 1 - Math.max(0, ecart - 3) * 0.5).toFixed(2)}`;
  }
  cf.de = de; cf.a = a;
  const centre = Math.min(items.length - 1, Math.max(0, Math.round(pos)));
  if (centre !== cf.index) {
    items[cf.index]?.firstElementChild.classList.remove("retournee");
    for (const item of items) item.classList.remove("centre");
    items[centre].classList.add("centre");
    cf.index = centre;
    const v = etat.affiches[centre];
    $("cf-legende").innerHTML = v
      ? `<b>${esc(v.artiste)}</b><span>${esc(v.a)}${v.b ? ` · ${esc(v.b)}` : ""}</span><small>${centre + 1} / ${items.length}</small>` : "";
  }
}
function allerA(i) {
  const n = cf.piste.children.length;
  if (!n) return;
  cf.cible = Math.max(0, Math.min(n - 1, i));
  cf.cibleT = performance.now();
  const doux = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  cf.piste.scrollTo({ left: cf.cible * pasCarrousel(), behavior: doux ? "smooth" : "auto" });
}
// Pendant une animation, on part de la pochette visée plutôt que de celle du centre.
const indexBase = () => (cf.cible >= 0 && performance.now() - cf.cibleT < 450 ? cf.cible : cf.index);
const retourner = () => cf.piste.children[cf.index]?.firstElementChild.classList.toggle("retournee");

cf.piste.addEventListener("scroll", () => { if (!cf.raf) cf.raf = requestAnimationFrame(majCoverflow); }, { passive: true });
cf.piste.addEventListener("click", (e) => {
  const item = e.target.closest(".cf-item");
  if (!item) return;
  if (e.target.closest(".cf-fiche")) {
    const v = etat.vinyles.find((x) => x.id === item.dataset.id);
    if (v) ouvrirFiche(v);
    return;
  }
  const i = Array.prototype.indexOf.call(cf.piste.children, item);
  if (i !== cf.index) allerA(i);
  else retourner();
});
// Molette : une pochette à la fois. Le glissé horizontal du trackpad reste natif.
cf.piste.addEventListener("wheel", (e) => {
  if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
  e.preventDefault();
  cf.roue += e.deltaY;
  clearTimeout(cf.roueTimer);
  cf.roueTimer = setTimeout(() => { cf.roue = 0; }, 180);
  if (Math.abs(cf.roue) >= 50) {
    allerA(indexBase() + Math.sign(cf.roue));
    cf.roue = 0;
  }
}, { passive: false });
document.addEventListener("keydown", (e) => {
  if (!document.body.classList.contains("cf-actif") || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return;
  if (document.querySelector("dialog[open]") || [...document.querySelectorAll(".voile")].some((v) => !v.hidden)) return;
  if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  const n = cf.piste.children.length;
  if (e.key === "ArrowRight") allerA(indexBase() + 1);
  else if (e.key === "ArrowLeft") allerA(indexBase() - 1);
  else if (e.key === "Home") allerA(0);
  else if (e.key === "End") allerA(n - 1);
  else if ((e.key === "Enter" || e.key === " ") && !e.target.closest?.("button, a")) retourner();
  else return;
  e.preventDefault();
});
addEventListener("resize", () => {
  if (!document.body.classList.contains("cf-actif") || cf.index < 0) return;
  cf.piste.scrollLeft = cf.index * pasCarrousel();
  majCoverflow();
});

function changerVue(vue) {
  etat.vue = vue;
  if (etat.f.emplacement) changerFiltre("emplacement", vue);
  else rendre();
  window.scrollTo({ top: 0 });
}

// ——— Statistiques de la collection ———
function secondesPiste(duree) {
  if (!/^\d+(?::[0-5]\d){1,2}$/.test(duree || "")) return 0;
  return duree.split(":").reduce((total, partie) => total * 60 + Number(partie), 0);
}

function formatEcoute(secondes) {
  const heures = Math.floor(secondes / 3600);
  const minutes = Math.floor(secondes / 60) % 60;
  const reste = secondes % 60;
  return [heures && `${heures} h`, minutes && `${minutes} min`, reste && `${reste} s`].filter(Boolean).join(" ");
}

function rendreStats() {
  const perimetre = $("stats-perimetre").value;
  const disques = etat.vinyles.filter((v) => perimetre === "tous" || Boolean(v.pos) === (perimetre === "jukebox"));
  let ecoute = 0, dureesConnues = 0;
  let plusLongue = null, doyens = [];
  const artistes = new Map();
  for (const v of disques) {
    const artiste = v.artiste?.trim();
    if (artiste) {
      const nom = norm(artiste);
      const entree = artistes.get(nom) || { artiste, nombre: 0 };
      entree.nombre++;
      artistes.set(nom, entree);
    }
    const annee = Number(v.infos?.annee);
    if (Number.isInteger(annee) && annee > 0) {
      if (!doyens.length || annee < Number(doyens[0].infos.annee)) doyens = [v];
      else if (annee === Number(doyens[0].infos.annee)) doyens.push(v);
    }
    for (const piste of v.infos?.pistes || []) {
      const duree = secondesPiste(piste.duree);
      if (!duree) continue;
      dureesConnues++;
      ecoute += duree;
      if (!plusLongue || duree > plusLongue.duree) plusLongue = { piste, artiste, duree };
    }
  }
  const plusRepresentes = [...artistes.values()].sort((a, b) => b.nombre - a.nombre);
  const maximum = plusRepresentes[0]?.nombre;
  const premiers = plusRepresentes.filter((a) => a.nombre === maximum);
  const pochettes = disques.filter((v) => v.avecPochette).length;
  const cartes = [
    ["Temps d’écoute connu", ecoute ? formatEcoute(ecoute) : "Durée indisponible",
      dureesConnues ? `Calculé en additionnant les durées de ${dureesConnues} morceau${dureesConnues > 1 ? "x" : ""}.` : ""],
    ["Morceau le plus long", plusLongue && formatEcoute(plusLongue.duree),
      plusLongue && [plusLongue.piste.titre, plusLongue.artiste].filter(Boolean).join(" · ")],
    ["Plus ancienne année connue", doyens[0]?.infos.annee,
      doyens.length > 1 ? `${doyens.length} disques de cette année` : doyens[0] && [doyens[0].artiste, doyens[0].a].filter(Boolean).join(" · ")],
    ["En tête par nombre de disques", premiers.length === 1 ? premiers[0].artiste : premiers.length && `${premiers.length} artistes ex æquo`,
      maximum && `${maximum} disque${maximum > 1 ? "s" : ""}${premiers.length > 1 ? " par artiste" : ""}`],
    ["Pochettes en main", `${pochettes} / ${disques.length}`],
  ];
  $("stats-grille").innerHTML = cartes.map(([titre, valeur, detail]) => `<div>
    <dt>${esc(titre)}</dt><dd>${esc(valeur || "—")}${detail ? `<small>${esc(detail)}</small>` : ""}</dd>
  </div>`).join("");
}

$("btn-stats").addEventListener("click", () => {
  rendreStats();
  $("stats").showModal();
});
$("stats-perimetre").addEventListener("change", rendreStats);
$("stats").addEventListener("click", (e) => {
  if (e.target === $("stats")) $("stats").close();
});

// ——— Feuilles ———
function ouvrir(id) {
  $(id).hidden = false;
  document.documentElement.style.overflow = "hidden";
}
function fermer(id) {
  if (id === "fiche") return $("fiche").close();
  $(id).hidden = true;
  if ([...document.querySelectorAll(".voile")].every((v) => v.hidden)) document.documentElement.style.overflow = "";
}
document.addEventListener("click", (e) => {
  const voile = e.target.closest(".voile");
  if (voile && (e.target === voile || e.target.closest("[data-fermer]"))) fermer(voile.id);
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const ouvert = [...document.querySelectorAll(".voile")].reverse().find((v) => !v.hidden);
  if (ouvert) fermer(ouvert.id);
});

// ——— Fiche disque ———
let fiche = null; // { id, nouveau, pochette, blob, discogs, choixDoublon, remplacer }
const dialogueFiche = $("fiche");
const defilementFiche = dialogueFiche.querySelector(".fiche-defilement");
const fermetureFiche = dialogueFiche.querySelector("[data-fermer]");

dialogueFiche.addEventListener("click", (e) => {
  if ((e.target === dialogueFiche || e.target.closest("[data-fermer]")) && !$("btn-enregistrer").disabled) fermer("fiche");
});
dialogueFiche.addEventListener("cancel", (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (!$("btn-enregistrer").disabled) fermer("fiche");
});
dialogueFiche.addEventListener("keydown", (e) => {
  if (e.key === "Escape") e.stopPropagation();
});

// Flèches gauche / droite : fiche précédente / suivante (dans l'ordre affiché).
function ficheModifiee() {
  const v = etat.vinyles.find((x) => x.id === fiche?.id);
  if (!v) return true;
  return $("f-artiste").value !== (v.artiste || "") || $("f-a").value !== (v.a || "") || $("f-b").value !== (v.b || "") ||
    $("f-note").value !== (v.note || "") || $("f-avec-pochette").checked !== !!v.avecPochette ||
    ($("f-pos").value || "") !== (v.pos || "") || !!fiche.blob || fiche.discogs !== (v.discogs || null) || fiche.pochette !== (v.pochette || "");
}
dialogueFiche.addEventListener("keydown", (e) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.defaultPrevented) return;
  if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  if (!fiche || fiche.nouveau || $("btn-enregistrer").disabled) return;
  const liste = etat.affiches || [];
  const i = liste.findIndex((v) => v.id === fiche.id);
  if (i < 0 || liste.length < 2) return;
  e.preventDefault();
  if (etat.edition && ficheModifiee()) return toast("Enregistre d'abord tes modifications");
  const suivant = liste[(i + (e.key === "ArrowRight" ? 1 : -1) + liste.length) % liste.length];
  const v = etat.vinyles.find((x) => x.id === suivant.id) || suivant;
  dialogueFiche.close();
  ouvrirFiche(v);
});

// ——— Doublons ———
// Titre « de base » : sans majuscules, accents, ponctuation ni ce qui est entre parenthèses.
const base = (s) => norm(s).replace(/\(.*?\)|\[.*?\]/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
const releaseDe = (v) => v?.discogs || v?.prix?.release || null;
function doublonActuel() {
  const artiste = base($("f-artiste").value), a = base($("f-a").value);
  if (!artiste || !a) return null;
  // Simple modification d'un disque existant (titre et disque Discogs inchangés) : pas d'alerte.
  if (!fiche.nouveau && artiste === fiche.origine.artiste && a === fiche.origine.a && fiche.discogs === fiche.origine.discogs) return null;
  return etat.vinyles.find((v) => v.id !== fiche.id && v.id !== fiche.remplacer &&
    ((fiche.discogs && releaseDe(v) === fiche.discogs) || (base(v.artiste) === artiste && base(v.a) === a))) || null;
}
function afficherDoublon(d) {
  $("doublon-texte").textContent = `Tu as déjà ce disque : ${d.artiste} – ${d.a}, ${d.pos ? "position " + d.pos : "en réserve"}.`;
  $("doublon").dataset.id = d.id;
  $("doublon").hidden = false;
  $("doublon-choix").hidden = true;
  $("doublon").scrollIntoView({ block: "nearest" });
}
$("doublon-garder").addEventListener("click", () => {
  fiche.choixDoublon = $("doublon").dataset.id;
  $("doublon").hidden = true;
  $("doublon-choix").textContent = "Il sera ajouté en double.";
  $("doublon-choix").hidden = false;
});
$("doublon-remplacer").addEventListener("click", () => {
  fiche.remplacer = $("doublon").dataset.id;
  $("doublon").hidden = true;
  $("doublon-choix").textContent = "L'ancien sera supprimé à l'enregistrement.";
  $("doublon-choix").hidden = false;
});
$("doublon-annuler").addEventListener("click", () => fermer("fiche"));
for (const id of ["f-artiste", "f-a"]) {
  $(id).addEventListener("input", () => {
    if (!fiche) return;
    fiche.choixDoublon = fiche.remplacer = null;
    $("doublon").hidden = $("doublon-choix").hidden = true;
  });
}

function remplirPositions(posActuelle, idActuel) {
  const occ = parPosition();
  // Ordre : réserve, position actuelle, positions libres, puis positions occupées.
  const option = (p, lib) => `<option value="${p}">${esc(lib)}</option>`;
  const actuelle = toutesPositions.filter((p) => occ.get(p)?.id === idActuel).map((p) => option(p, `${p} · ce disque`));
  const libres = toutesPositions.filter((p) => !occ.has(p)).map((p) => option(p, `${p} · libre`));
  const occupees = toutesPositions.filter((p) => occ.has(p) && occ.get(p).id !== idActuel).map((p) => option(p, `${p} · ${occ.get(p).artiste}`));
  $("f-pos").innerHTML = [
    `<option value="">Réserve (hors jukebox)</option>`,
    ...actuelle,
    libres.length ? `<optgroup label="Libres">${libres.join("")}</optgroup>` : "",
    occupees.length ? `<optgroup label="Occupées (le disque passera en réserve)">${occupees.join("")}</optgroup>` : "",
  ].join("");
  $("f-pos").value = posActuelle || "";
  majSelections();
}
function majSelections() {
  const p = $("f-pos").value;
  $("f-pos").dataset.avant = p;
  $("sel-a").textContent = p ? JUKEBOX.selectionA(p) : "";
  $("sel-b").textContent = p ? JUKEBOX.selectionB(p) : "";
  // Le lien sous l'emplacement : « Mettre en réserve » si le disque est à sa place enregistrée,
  // sinon il annule le choix en cours (« Laisser en réserve » ou « Garder le N° xx »).
  const enPlace = posEnregistree();
  $("btn-reserve").hidden = !p;
  $("btn-reserve").textContent = p === enPlace ? "Mettre en réserve" : enPlace ? `Garder le N° ${enPlace}` : "Laisser en réserve";
  const o = p && parPosition().get(p);
  const r = !p && fiche?.remplacant && etat.vinyles.find((x) => x.id === fiche.remplacant.id);
  $("aide-pos").hidden = !(o && o.id !== fiche?.id) && !r;
  if (o) $("aide-pos").textContent = `${o.artiste} (actuellement au N° ${p}) passera en réserve pour laisser la place à ce disque.`;
  else if (r) $("aide-pos").textContent = `${r.artiste} – ${r.a} prendra le N° ${fiche.remplacant.pos}.`;
}
function afficherPochette(src) {
  const img = $("pochette-img");
  if (src) img.src = src; else img.removeAttribute("src");
  $("pochette-vide").hidden = !!src;
  majPochetteManquante();
}
$("pochette-img").addEventListener("error", () => afficherPochette(""));
// Sans pochette physique : croix sur l'image et mention « Pochette manquante » juste en dessous.
function majPochetteManquante() {
  const sans = !!fiche && !$("f-avec-pochette").checked && (!fiche.nouveau || !!$("pochette-img").getAttribute("src"));
  $("fiche-croix").hidden = !sans || !$("pochette-img").getAttribute("src");
  $("fiche-pochette-manquante").hidden = !sans;
}
$("f-avec-pochette").addEventListener("change", majPochetteManquante);
function majLienDiscogs() {
  const lien = $("lien-discogs");
  const release = releaseDe(fiche);
  lien.hidden = !release;
  $("fiche-prix").hidden = true;
  if (!release) return;

  lien.href = `https://www.discogs.com/release/${encodeURIComponent(release)}`;
  lien.textContent = `Discogs #${release} ↗`;
  const p = fiche.prix || {};
  const prix = [p.bas && `bas ${euros(p.bas)}`, p.moyen && `moyen ${euros(p.moyen)}`, p.haut && `haut ${euros(p.haut)}`].filter(Boolean).join(" · ");
  $("fiche-prix").textContent = p.source === "conseil" ? `Prix conseillés · ${prix}` : prix;
  $("fiche-prix").hidden = !prix;
}
const normaliserTitreDiscogs = (s) => norm(s).replace(/\s+/g, " ").replace(/^(.*), (the|les|la|le|los|die)$/, "$2 $1");
function titreAjuste(disque, face, titre) {
  const reference = disque.titresDiscogs?.[face];
  return typeof reference === "string" && normaliserTitreDiscogs(titre) !== normaliserTitreDiscogs(reference);
}
function majTitresAjustes() {
  for (const face of ["a", "b"]) {
    const champ = $(`f-${face}`);
    const original = $(`titre-discogs-${face}`);
    const ajuste = titreAjuste(fiche, face, champ.value);
    const reference = fiche.titresDiscogs?.[face];
    champ.classList.toggle("titre-ajuste", ajuste);
    original.hidden = !(ajuste && reference.trim());
    original.textContent = original.hidden ? "" : `Original Discogs : ${reference}`;
    if (!original.hidden) champ.setAttribute("aria-describedby", original.id);
    else champ.removeAttribute("aria-describedby");
  }
}
for (const face of ["a", "b"]) $(`f-${face}`).addEventListener("input", majTitresAjustes);

// ——— Vérifier un disque existant avec Discogs (les titres ne changent que si on le demande) ———
const depuisDiscogs = (rel) => {
  const faces = facesDepuisTracklist(rel.tracklist);
  return { artiste: nettoyerArtiste(rel.artists_sort || (rel.artists || []).map((a) => a.anv || a.name).join(" & ")), a: faces.a || rel.title || "", b: faces.b };
};
// Infos utiles d'une fiche Discogs (même règle que infos_discogs dans App/serveur.py).
const sansNumero = (n) => String(n || "").replace(/\s*\(\d+\)$/, "").replace(/\*$/, "").trim();
const AUTEURS_DISCOGS = /Written-By|Words By|Lyrics By|Music By|Composed By|Songwriter/i;
function infosDiscogs(rel) {
  const l = (rel.labels || [])[0] || {};
  const roles = (motif, credits = rel.extraartists) => [...new Set((credits || []).filter((a) => motif.test(a.role || "")).map((a) => sansNumero(a.name)))].slice(0, 6);
  const pistes = (rel.tracklist || []).filter((p) => (p.type_ || "track") === "track" && p.title?.trim()).map((p) => ({
    position: p.position || "", titre: p.title.trim(), duree: p.duration || "", auteurs: roles(AUTEURS_DISCOGS, p.extraartists || []),
  }));
  const infos = {
    label: sansNumero(l.name), catno: l.catno && l.catno.toLowerCase() !== "none" ? l.catno : "",
    pays: rel.country || "", annee: rel.year || null, genres: rel.genres || [], styles: rel.styles || [],
    auteurs: roles(AUTEURS_DISCOGS),
    pistes,
  };
  return Object.fromEntries(Object.entries(infos).filter(([, x]) => (Array.isArray(x) ? x.length : x !== "" && x !== null)));
}
function contenuInfosDiscogs(i) {
  if (!i) return "";
  const lignes = [
    ["Label", [i.label, i.catno].filter(Boolean).join(" – ")],
    ["Pays", i.pays],
    ["Année", i.annee],
    ["Genre", (i.genres || []).join(", ")],
    ["Style", (i.styles || []).join(", ")],
    ["Auteurs", (i.auteurs || []).join(", ")],
  ].filter(([, x]) => x);
  return lignes.map(([k, x]) => `<div><dt>${k}</dt><dd>${esc(x)}</dd></div>`).join("");
}
function majInfosDiscogs() {
  const dl = $("infos-discogs");
  dl.innerHTML = contenuInfosDiscogs(fiche?.infos);
  dl.hidden = !dl.innerHTML;

  const pistes = $("pistes-discogs");
  pistes.innerHTML = (fiche?.infos?.pistes || []).map((p) => `
    <li>
      <b>${esc(p.position)}</b>
      <span class="piste-titre">${esc(p.titre)}${p.auteurs?.length ? `<small>${esc(p.auteurs.join(", "))}</small>` : ""}</span>
      <span class="piste-duree">${esc(p.duree)}</span>
    </li>`).join("");
  $("bloc-pistes").hidden = !pistes.innerHTML;
  $("fiche-discogs").hidden = dl.hidden && $("bloc-pistes").hidden;
}
// Prix Discogs d'un disque, affichés dans le lien en bas de la fiche.
function chargerPrix(release) {
  const courante = fiche;
  if (fiche.prix && fiche.prix.source !== "conseil") return;
  api(`prix-release?id=${release}`).then((r) => {
    if (dialogueFiche.open && fiche === courante && Object.keys(r).length && fiche.discogs === release) {
      fiche.prix = r;
      majLienDiscogs();
    }
  }).catch(() => {});
}
async function proposerTitres(release, chargement = discogs(`releases/${release}`)) {
  const courante = fiche;
  const ul = $("discogs-resultats");
  try {
    const rel = await chargement;
    if (!dialogueFiche.open || fiche !== courante) return;
    if (String(releaseDe(fiche)) !== String(rel.id)) fiche.prix = null; // prix d'un autre disque Discogs
    fiche.discogs = rel.id;
    fiche.infos = infosDiscogs(rel);
    majInfosDiscogs();
    fiche.suggestion = depuisDiscogs(rel);
    fiche.titresDiscogs = fiche.suggestion;
    majTitresAjustes();
    const s = fiche.suggestion;
    $("sugg-texte").textContent = `${s.artiste} – ${s.a}${s.b ? " / " + s.b : ""}${rel.year ? ` (${rel.year}${rel.country ? ", " + rel.country : ""})` : ""}`;
    const identique = base(s.artiste) === base($("f-artiste").value) && s.a === $("f-a").value && s.b === $("f-b").value;
    $("sugg-utiliser").hidden = identique;
    if (identique) $("sugg-texte").textContent += " — tes titres sont déjà identiques.";
    $("suggestion").hidden = false;
    $("zone-discogs").hidden = true;
    ul.innerHTML = "";
    majLienDiscogs();
    chargerPrix(rel.id);
    const doublon = doublonActuel();
    if (doublon) afficherDoublon(doublon);
  } catch {
    if (!dialogueFiche.open || fiche !== courante) return;
    erreurFiche("Ce disque n'a pas pu être lu sur Discogs.");
    ul.innerHTML = "";
  }
}
function rechercherDepuisFiche() {
  $("suggestion").hidden = true;
  $("zone-discogs").hidden = false;
  $("discogs-q").value = `${$("f-artiste").value} ${$("f-a").value}`.replace(/\(.*?\)/g, "").trim();
  chercherDiscogs();
}
$("btn-verifier").addEventListener("click", () => {
  if (!etat.edition.discogs) return erreurFiche("Ajoute ta clé Discogs dans les réglages (⚙︎).");
  const connu = releaseDe(fiche);
  if (connu) proposerTitres(connu); else rechercherDepuisFiche();
});
$("sugg-autre").addEventListener("click", rechercherDepuisFiche);
$("sugg-utiliser").addEventListener("click", () => {
  const s = fiche.suggestion;
  $("f-artiste").value = s.artiste;
  $("f-a").value = s.a;
  $("f-b").value = s.b;
  majTitresAjustes();
  $("suggestion").hidden = true;
  $("fiche-statut").textContent = "Titres Discogs repris. Clique sur Enregistrer pour les conserver.";
  $("fiche-statut").hidden = false;
  const doublon = doublonActuel();
  if (doublon) afficherDoublon(doublon);
});

// ——— Comparer les pochettes avec Discogs (dans la page, sur le Mac) ———
// Empreinte d'une image : 24 × 24 zones moyennées (gris et couleurs), comparées par corrélation.
// Réglé sur la collection : deux pochettes différentes ne dépassent pas 0,70 ; au-dessus de 0,82, c'est la même image.
const SEUIL_POCHETTE = 0.82;
const VARIANTES = [1, 0.94, 0.88].flatMap((sc) => [-0.03, 0, 0.03].flatMap((dx) => [-0.03, 0, 0.03].map((dy) => [sc, dx, dy])));
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
function normaliser(v, canaux) {
  for (let c = 0; c < canaux; c++) {
    let m = 0;
    for (let i = c; i < v.length; i += canaux) m += v[i];
    m /= v.length / canaux;
    for (let i = c; i < v.length; i += canaux) v[i] -= m;
  }
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
}
const produit = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
async function empreintes(blob, variantes) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await chargerImage(url);
    const cote = Math.min(img.naturalWidth, img.naturalHeight);
    const a = Object.assign(document.createElement("canvas"), { width: 300, height: 300 });
    const ca = a.getContext("2d");
    ca.imageSmoothingQuality = "high";
    ca.drawImage(img, (img.naturalWidth - cote) / 2, (img.naturalHeight - cote) / 2, cote, cote, 0, 0, 300, 300);
    const b = Object.assign(document.createElement("canvas"), { width: 240, height: 240 });
    const cb = b.getContext("2d", { willReadFrequently: true });
    cb.imageSmoothingQuality = "high";
    return variantes.map(([sc, dx, dy]) => {
      const s = Math.round(300 * sc), x = Math.round((300 - s) / 2 + dx * 300), y = Math.round((300 - s) / 2 + dy * 300);
      cb.drawImage(a, x, y, s, s, 0, 0, 240, 240);
      const d = cb.getImageData(0, 0, 240, 240).data;
      const rgb = new Float64Array(576 * 3);
      for (let py = 0; py < 240; py++) {
        for (let px = 0; px < 240; px++) {
          const i = (py * 240 + px) * 4, k = (Math.floor(py / 10) * 24 + Math.floor(px / 10)) * 3;
          rgb[k] += d[i]; rgb[k + 1] += d[i + 1]; rgb[k + 2] += d[i + 2];
        }
      }
      const gris = new Float64Array(576).map((_, k) => rgb[3 * k] + rgb[3 * k + 1] + rgb[3 * k + 2]);
      return [normaliser(gris, 1), normaliser(rgb, 3)];
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
const ressemblance = ([[g0, c0]], autres) => Math.max(...autres.map(([g, c]) => 0.5 * produit(g0, g) + 0.5 * produit(c0, c)));

let correspondances = [];
async function discogsPatient(chemin, params) {
  try {
    return await discogs(chemin, params);
  } catch (e) {
    if (e.status !== 429) throw e;
    await pause(61000);
    return discogs(chemin, params);
  } finally {
    await pause(1100); // Discogs : 60 demandes par minute
  }
}
async function comparerPochettes() {
  const disques = etat.vinyles.filter((v) => v.pochette?.startsWith("covers/"));
  correspondances = [];
  $("btn-pochettes").disabled = true;
  for (const [i, v] of disques.entries()) {
    etat.balayage = `${i + 1}/${disques.length}`;
    $("btn-pochettes").textContent = `Comparaison… ${etat.balayage}`;
    rendre();
    try {
      const moi = await empreintes(await (await fetch(v.pochette)).blob(), [[1, 0, 0]]);
      const titre = v.a.replace(/\(.*?\)/g, "").trim();
      let r = await discogsPatient("database/search", { artist: v.artiste, track: titre, type: "release", per_page: "12" });
      if (!r.results?.length) r = await discogsPatient("database/search", { q: `${v.artiste} ${titre}`, type: "release", per_page: "12" });
      // Uniquement des 45 tours 17 cm (7") : jamais de maxi 30 cm.
      const est45 = (x) => /7"/.test((x.format || []).join(" "));
      const candidats = (r.results || []).filter((x) => est45(x) && x.cover_image && !x.cover_image.includes("spacer")).slice(0, 6);
      let meilleur = null;
      for (const c of candidats) {
        try {
          const image = await api(`image?url=${encodeURIComponent(c.cover_image)}`);
          const score = ressemblance(moi, await empreintes(image, VARIANTES));
          if (!meilleur || score > meilleur.score) meilleur = { score, release: c.id, image };
        } catch {}
      }
      if (meilleur && meilleur.score >= SEUIL_POCHETTE) {
        const rel = await discogsPatient(`releases/${meilleur.release}`);
        correspondances.push({ id: v.id, score: meilleur.score, release: rel.id, image: meilleur.image, infos: infosDiscogs(rel), ...depuisDiscogs(rel), annee: rel.year, pays: rel.country });
      }
    } catch {}
  }
  etat.balayage = "";
  rendre();
  $("btn-pochettes").disabled = false;
  $("btn-pochettes").textContent = "Comparer les pochettes";
  if (!correspondances.length) return toast("Aucune pochette identique trouvée sur Discogs");
  fermer("reglages");
  rendreCorrespondances();
  ouvrir("corresp");
}
function rendreCorrespondances() {
  $("corresp-resume").textContent = correspondances.length
    ? `${correspondances.length} disque${correspondances.length > 1 ? "s" : ""} dont la pochette est identique à celle d'une fiche Discogs. Appliquer remplace la pochette, les titres et l'identifiant Discogs.`
    : "Tout est appliqué.";
  $("corresp-liste").innerHTML = correspondances.map((c) => {
    const v = etat.vinyles.find((x) => x.id === c.id);
    c.apercu ||= URL.createObjectURL(c.image);
    const change = v.artiste !== c.artiste || v.a !== c.a || (v.b || "") !== c.b;
    return `<li><label class="corresp"><input type="checkbox" data-id="${esc(c.id)}" checked>
      <img src="${esc(v.pochette)}" alt="Ta pochette"><img src="${c.apercu}" alt="Pochette Discogs">
      <div><strong>${esc(c.artiste)} – ${esc(c.a)}${c.b ? " / " + esc(c.b) : ""}</strong>
      ${change ? `<span class="ancien">${esc(v.artiste)} – ${esc(titresDisque(v))}</span>` : ""}
      <small>Identique à ${Math.round(c.score * 100)} % · ${esc(v.pos ? "position " + v.pos : "réserve")}${c.annee ? ` · ${c.annee}` : ""}${c.pays ? `, ${esc(c.pays)}` : ""} · <a href="https://www.discogs.com/release/${c.release}" target="_blank" rel="noopener">voir ↗</a></small></div>
    </label></li>`;
  }).join("");
  $("corresp-appliquer").disabled = !correspondances.length;
}
$("btn-pochettes").addEventListener("click", () => {
  if (!etat.edition.discogs) return ($("r-pochettes").textContent = "Ajoute d'abord ta clé Discogs.");
  comparerPochettes();
});
$("corresp-tout").addEventListener("change", (e) => {
  for (const c of $("corresp-liste").querySelectorAll("input[type=checkbox]")) c.checked = e.target.checked;
});
$("corresp-appliquer").addEventListener("click", async () => {
  const ids = [...$("corresp-liste").querySelectorAll("input:checked")].map((c) => c.dataset.id);
  if (!ids.length) return;
  const b = $("corresp-appliquer");
  b.disabled = true;
  try {
    const nouvelles = new Map();
    for (const c of correspondances.filter((x) => ids.includes(x.id))) {
      const image = await pochetteCarree(c.image);
      const { chemin } = await api(`pochette?nom=${c.id}-${Date.now().toString(36)}.webp`, { method: "POST", body: image });
      nouvelles.set(c.id, { ...c, chemin });
    }
    const anciennes = [];
    await enregistrerCollection(etat.vinyles.map((v) => {
      const c = nouvelles.get(v.id);
      if (!c) return v;
      anciennes.push(v.pochette);
      const disque = { ...v, artiste: c.artiste, a: c.a, b: c.b, discogs: c.release, pochette: c.chemin, infos: c.infos, titresDiscogs: { artiste: c.artiste, a: c.a, b: c.b } };
      if (String(releaseDe(v)) !== String(c.release)) delete disque.prix;
      return disque;
    }));
    anciennes.forEach(retirerPochette);
    correspondances = correspondances.filter((c) => !nouvelles.has(c.id));
    rendre();
    rendreCorrespondances();
    toast(`${nouvelles.size} disque${nouvelles.size > 1 ? "s" : ""} mis à jour`);
  } catch (err) {
    toast(err.message);
  } finally {
    b.disabled = false;
  }
});

function erreurFiche(msg) {
  $("fiche-erreur").textContent = msg;
  $("fiche-erreur").hidden = false;
}

function rendreFicheLecture(v) {
  const position = v.pos ? `Position ${v.pos} · ${JUKEBOX.selectionA(v.pos)} / ${JUKEBOX.selectionB(v.pos)}` : "Réserve";
  const titre = (face) => {
    if (!titreAjuste(v, face, v[face])) return esc(v[face]);
    const reference = v.titresDiscogs[face];
    const original = reference.trim() ? `<small class="titre-discogs">Original Discogs : ${esc(reference)}</small>` : "";
    return `<mark class="titre-ajuste" title="Titre ajusté manuellement">${esc(v[face])}</mark>${original}`;
  };
  $("fiche-lecture").innerHTML = `
    <p class="lead">${esc(position)} · ${v.avecPochette ? "Avec pochette" : "Sans pochette"}</p>
    <p><b>Face A</b> ${titre("a")}</p>
    ${v.b ? `<p><b>Face B</b> ${titre("b")}</p>` : ""}
    ${v.note ? `<div><h3>Note</h3><p>${esc(v.note)}</p></div>` : ""}`;
}

// ——— Écouter : liens de recherche vers les sites d'écoute, pour chaque face ———
const SITES_ECOUTE = [
  ["Amazon Music", (q) => `https://music.amazon.fr/search/${encodeURIComponent(q)}`],
  ["Apple Music", (q) => `https://music.apple.com/fr/search?term=${encodeURIComponent(q)}`],
  ["Spotify", (q) => `https://open.spotify.com/search/${encodeURIComponent(q)}`],
  ["YouTube", (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`],
];
// « Temptations, The » → « The Temptations » ; « Prince (2) » → « Prince » ; face « X / Y » → « X ».
const artistePourRecherche = (s) => nettoyerArtiste(s).replace(/^(.*),\s*(The|Les|Le|La)$/i, "$2 $1");
const rechercheEcoute = (v, face) => `${artistePourRecherche(v.artiste)} ${String(v[face] || "").split(" / ")[0]}`.trim();
function rendreEcoute(v) {
  const bloc = $("fiche-ecoute");
  const faces = v ? ["a", "b"].filter((f) => String(v[f] || "").trim()) : [];
  bloc.innerHTML = faces.length ? `<h3>Écouter</h3>` + faces.map((f) => {
    const sel = v.pos ? ` <b>${esc((f === "a" ? JUKEBOX.selectionA : JUKEBOX.selectionB)(v.pos))}</b>` : "";
    const q = rechercheEcoute(v, f);
    return `<div class="face-ecoute"><span>Face ${f.toUpperCase()}${sel} · ${esc(v[f])}</span>
      <div class="liens-ecoute">${SITES_ECOUTE.map(([nom, url]) => `<a href="${esc(url(q))}" target="_blank" rel="noopener">${esc(nom)}</a>`).join("")}</div></div>`;
  }).join("") : "";
  bloc.hidden = !faces.length;
}

// ——— Ajouter au jukebox (disque en réserve) : prépare un mail de remplacement ———
const SUJET_REMPLACEMENT = "Jukebox - Remplacement musique";
const decrireDisque = (v) => `${v.artiste} – ${v.a}${v.b ? " / " + v.b : ""}`;

// Filtre une liste de boutons (data-cherche) selon le texte tapé, sans tenir compte des accents.
function filtrerListe(liste, q, vide) {
  const mots = norm(q).split(/\s+/).filter(Boolean);
  let n = 0;
  for (const li of $(liste).children) {
    const ok = mots.every((m) => li.dataset.cherche.includes(m));
    li.hidden = !ok;
    if (ok) n++;
  }
  $(vide).hidden = n > 0;
}

function ouvrirRemplacement(v) {
  $("remplacement-disque").textContent = decrireDisque(v);
  const parPos = new Map(etat.vinyles.filter((x) => x.pos).map((x) => [x.pos, x]));
  $("remplacement-liste").innerHTML = toutesPositions.map((pos) => {
    const o = parPos.get(pos);
    const titres = o
      ? `<span class="titres"><b>${esc(o.artiste)}</b><small>${esc(o.a)}${o.b ? " / " + esc(o.b) : ""}</small></span>`
      : `<span class="titres libre">Libre</span>`;
    const cherche = norm(`${pos} ${o ? `${o.artiste} ${o.a} ${o.b || ""}` : "libre"}`);
    return `<li data-cherche="${esc(cherche)}"><button type="button" data-remplacer="${pos}"><span class="num">${pos}</span>${titres}</button></li>`;
  }).join("");
  $("remplacement-liste").dataset.disque = v.id;
  $("remplacement-q").value = "";
  $("remplacement-vide").hidden = true;
  $("remplacement").showModal();
  if (matchMedia("(hover: hover)").matches) $("remplacement-q").focus();
}
$("remplacement-q").addEventListener("input", (e) => filtrerListe("remplacement-liste", e.target.value, "remplacement-vide"));

// ——— Mettre en réserve (disque du jukebox) : laisser l'emplacement vide ou y mettre un disque de la réserve ———
let posAvantReserve = "", posLiberee = "";
// pos : l'emplacement que le disque libère ; restaurer : la valeur à remettre si on annule.
function ouvrirMiseReserve(pos, restaurer = pos) {
  posLiberee = pos;
  posAvantReserve = restaurer;
  const artiste = $("f-artiste").value.trim(), a = $("f-a").value.trim(), b = $("f-b").value.trim();
  $("mise-reserve-disque").textContent = `N° ${pos} · ${artiste}${a ? " – " + a : ""}${b ? " / " + b : ""}`;
  $("mise-reserve-vide").textContent = `Laisser le N° ${pos} vide`;
  const reserve = etat.vinyles.filter((x) => !x.pos && x.id !== fiche?.id && x.id !== fiche?.remplacer)
    .sort((x, y) => norm(x.artiste).localeCompare(norm(y.artiste)) || norm(x.a).localeCompare(norm(y.a)));
  $("mise-reserve-liste").innerHTML = reserve.map((o) => {
    const cherche = norm(`${o.artiste} ${o.a} ${o.b || ""}`);
    return `<li data-cherche="${esc(cherche)}"><button type="button" data-remplacant="${esc(o.id)}"><span class="titres"><b>${esc(o.artiste)}</b><small>${esc(o.a)}${o.b ? " / " + esc(o.b) : ""}</small></span></button></li>`;
  }).join("");
  $("mise-reserve-q").value = "";
  $("mise-reserve-aucun").hidden = reserve.length > 0;
  $("mise-reserve").returnValue = "";
  $("mise-reserve").showModal();
  if (matchMedia("(hover: hover)").matches) $("mise-reserve-q").focus();
}
function choisirMiseReserve(remplacantId) {
  fiche.remplacant = remplacantId ? { id: remplacantId, pos: posLiberee } : null;
  $("f-pos").value = "";
  $("mise-reserve").close("choisi");
  majSelections();
}
$("mise-reserve-q").addEventListener("input", (e) => filtrerListe("mise-reserve-liste", e.target.value, "mise-reserve-aucun"));
$("mise-reserve-vide").addEventListener("click", () => choisirMiseReserve(null));
$("mise-reserve-liste").addEventListener("click", (e) => {
  const b = e.target.closest("[data-remplacant]");
  if (b) choisirMiseReserve(b.dataset.remplacant);
});
// Fermé sans choix (croix, Échap) : rien ne change, le disque reste à sa place.
$("mise-reserve").addEventListener("close", () => {
  if ($("mise-reserve").returnValue === "choisi") return;
  $("f-pos").value = posAvantReserve;
  majSelections();
});

$("btn-ajouter-jukebox").addEventListener("click", () => {
  const v = etat.vinyles.find((x) => x.id === fiche?.id);
  if (v && !v.pos && !etat.edition) ouvrirRemplacement(v);
});

// Image de la pochette en PNG (le presse-papiers n'accepte que le PNG).
async function pochettePng(source) {
  const img = await chargerImage(source);
  const c = Object.assign(document.createElement("canvas"), { width: img.naturalWidth, height: img.naturalHeight });
  c.getContext("2d").drawImage(img, 0, 0);
  return new Promise((ok, ko) => c.toBlob((blob) => (blob ? ok(blob) : ko(new Error("Image illisible"))), "image/png"));
}

$("remplacement-liste").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-remplacer]");
  if (!b) return;
  const v = etat.vinyles.find((x) => x.id === $("remplacement-liste").dataset.disque);
  if (!v) return;
  const pos = b.dataset.remplacer;
  const o = etat.vinyles.find((x) => x.pos === pos);
  const place = o ? `N° ${pos} – ${decrireDisque(o)}` : `N° ${pos} (position libre)`;
  // Case « Avec pochette » cochée : on le dit, et l'image affichée part dans le presse-papiers pour être collée dans le mail.
  const avecImage = !!(v.avecPochette && v.pochette);
  const pochette = v.avecPochette ? "Avec sa pochette" + (avecImage ? " (photo ci-dessous)" : "") : "Sans pochette";
  const corps = `Je souhaite ajouter ce disque dans le jukebox :\n${decrireDisque(v)}\n${pochette}\n\nà la place de : ${place}\n\n`;
  $("remplacement").close();
  let copiee = false;
  if (avecImage && navigator.clipboard?.write && window.ClipboardItem) {
    try {
      // ClipboardItem créé tout de suite (Safari exige le geste de l'utilisateur), l'image arrive ensuite.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": pochettePng(v.pochette) })]);
      copiee = true;
    } catch {}
  }
  location.href = `mailto:?subject=${encodeURIComponent(SUJET_REMPLACEMENT)}&body=${encodeURIComponent(corps)}`;
  if (avecImage) toast(copiee ? "Pochette copiée : colle-la dans le mail (⌘V)" : "Impossible de copier la pochette");
});

function ouvrirFiche(v, posLibre) {
  fiche = { id: v?.id || uid(), nouveau: !v, pochette: v?.pochette || "", blob: null, discogs: v?.discogs || null,
    origine: { artiste: base(v?.artiste), a: base(v?.a), discogs: v?.discogs || null }, prix: v?.prix || null, infos: v?.infos || null, titresDiscogs: v?.titresDiscogs || null, suggestion: null };
  const edition = !!etat.edition;
  $("fiche-lecture").hidden = edition;
  if (!edition) rendreFicheLecture(v);
  rendreEcoute(v);
  $("pochette-edit").disabled = !edition;
  $("pochette-img").alt = v ? `Pochette de ${v.artiste} — ${v.a}` : "";
  $("fiche-titre").textContent = v ? v.artiste || "Disque" : "Nouveau disque";
  $("f-artiste").value = v?.artiste || "";
  $("f-a").value = v?.a || "";
  $("f-b").value = v?.b || "";
  majTitresAjustes();
  $("f-note").value = v?.note || "";
  $("f-avec-pochette").checked = !!v?.avecPochette;
  majPochetteManquante();
  $("bloc-note").open = !!v?.note;
  remplirPositions(v ? v.pos : posLibre || "", v?.id);
  afficherPochette(v?.pochette || "");
  $("btn-supprimer").hidden = !v;
  // Disque en réserve, sur le site en ligne seulement : proposer un remplacement par mail (pas dans l'administration).
  $("btn-ajouter-jukebox").hidden = !v || !!v.pos || !!etat.edition;
  $("btn-supprimer").textContent = "Supprimer";
  delete $("btn-supprimer").dataset.confirmer;
  majLienDiscogs();
  majInfosDiscogs();
  $("zone-discogs").hidden = !!v;
  arreterRechercheDiscogs();
  $("discogs-q").value = "";
  $("discogs-resultats").innerHTML = "";
  $("fiche-erreur").hidden = $("fiche-statut").hidden = true;
  $("doublon").hidden = $("doublon-choix").hidden = true;
  $("suggestion").hidden = true;
  $("btn-verifier").hidden = !v;
  $("btn-enregistrer").disabled = false;
  $("btn-enregistrer").textContent = "Enregistrer";
  dialogueFiche.showModal();
  defilementFiche.scrollTop = 0;
  if (!v) $("discogs-q").focus();
}

async function chargerInventaire() {
  const { presents } = await api("inventaire");
  presentsInventaire.clear();
  for (const id of presents) presentsInventaire.add(id);
  inventaireCharge = true;
}

async function pointerDisque(v) {
  if (pointagesEnCours.has(v.id)) return;
  pointagesEnCours.add(v.id);
  const present = !presentsInventaire.has(v.id);
  try {
    await posterJson("inventaire", { id: v.id, present });
    if (present) presentsInventaire.add(v.id);
    else presentsInventaire.delete(v.id);

    const grille = $("grille");
    const trouverCarte = (id) => grille.querySelector(`[data-id="${CSS.escape(id)}"]`);
    const carteActuelle = trouverCarte(v.id);
    const avaitFocus = document.activeElement === carteActuelle;
    if (filtreActif("inventaire") || triParInventaire()) {
      const voisine = carteActuelle?.nextElementSibling || carteActuelle?.previousElementSibling;
      rendre();
      if (avaitFocus) (trouverCarte(v.id) || trouverCarte(voisine?.dataset.id) || $("filtre-inventaire")).focus({ preventScroll: true });
    } else {
      if (carteActuelle) {
        carteActuelle.outerHTML = rendreDisque(etat.vinyles.find((disque) => disque.id === v.id) || v);
        if (avaitFocus) trouverCarte(v.id)?.focus({ preventScroll: true });
      }
      rendreInventaire();
    }
  } catch (err) {
    toast(err.message);
  } finally {
    pointagesEnCours.delete(v.id);
  }
}

$("btn-inventaire").addEventListener("click", async () => {
  if (!etat.edition || !etat.charge) return;
  if (modeInventaire) {
    modeInventaire = false;
    rendre();
    return;
  }
  $("btn-inventaire").disabled = true;
  try {
    if (!inventaireCharge) await chargerInventaire();
    modeInventaire = true;
    rendre();
  } catch (err) {
    toast(err.message);
  } finally {
    $("btn-inventaire").disabled = false;
  }
});
$("reste-inventaire").addEventListener("change", (e) => changerFiltre("inventaire", e.target.checked ? "a-verifier" : ""));

$("grille").addEventListener("click", (e) => {
  const tri = e.target.closest("[data-tri]");
  if (tri) return changerFiltre("tri", tri.dataset.tri);
  const b = e.target.closest(".disque");
  if (!b) return;
  if (b.dataset.libre && etat.edition) return ouvrirFiche(null, b.dataset.libre);
  const v = etat.vinyles.find((x) => x.id === b.dataset.id);
  if (!v) return;
  if (modeInventaire) pointerDisque(v);
  else ouvrirFiche(v);
});
$("btn-ajouter").addEventListener("click", () => ouvrirFiche(null, ""));
// Choisir « Réserve » pour un disque du jukebox : on demande quoi faire de son emplacement.
const posEnregistree = () => (fiche && !fiche.nouveau && etat.vinyles.find((x) => x.id === fiche.id)?.pos) || "";
$("f-pos").addEventListener("change", () => {
  const avant = $("f-pos").dataset.avant || "";
  if (fiche) fiche.remplacant = null;
  majSelections();
  if (!$("f-pos").value && posEnregistree()) ouvrirMiseReserve(posEnregistree(), avant);
});
$("btn-reserve").addEventListener("click", () => {
  const p = $("f-pos").value, enPlace = posEnregistree();
  if (p && p === enPlace) return ouvrirMiseReserve(p);
  // Annule le choix en cours : retour à l'emplacement enregistré (ou à la réserve).
  if (fiche) fiche.remplacant = null;
  $("f-pos").value = enPlace;
  majSelections();
});
$("pochette-edit").addEventListener("click", () => $("pochette-fichier").click());
$("pochette-fichier").addEventListener("change", async (e) => {
  const f = e.target.files?.[0];
  const courante = fiche;
  e.target.value = "";
  if (!f) return;
  try {
    const blob = await pochetteCarree(f);
    if (!dialogueFiche.open || fiche !== courante) return;
    fiche.blob = blob;
    afficherPochette(URL.createObjectURL(blob));
  } catch {
    if (dialogueFiche.open && fiche === courante) erreurFiche("Cette image n'a pas pu être lue.");
  }
});

// Recherche Discogs
let discogsTimer, discogsCtl;
let fileApercusDiscogs = Promise.resolve();
let prochainApercuDiscogs = 0;
let repriseApercusDiscogs = 0;

function arreterRechercheDiscogs() {
  clearTimeout(discogsTimer);
  discogsCtl?.observateur?.disconnect();
  discogsCtl = null;
}
dialogueFiche.addEventListener("close", arreterRechercheDiscogs);

function afficherFacesResultat(bouton, faces) {
  bouton.querySelector("[data-face-a]").textContent = faces.a || "Non renseignée";
  bouton.querySelector("[data-face-b]").textContent = faces.b || "Non renseignée";
}

function chargerFacesResultats(liste, recherche) {
  const visibles = new Set();
  const enAttente = new Set();
  const active = () => dialogueFiche.open && discogsCtl === recherche;
  const indisponibles = (bouton) => afficherFacesResultat(bouton, { a: "Indisponible", b: "Indisponible" });
  const observateur = recherche.observateur = new IntersectionObserver((entrees) => {
    for (const { target: bouton, isIntersecting } of entrees) {
      if (!isIntersecting) {
        visibles.delete(bouton);
        continue;
      }
      visibles.add(bouton);
      if (enAttente.has(bouton)) continue;
      enAttente.add(bouton);

      fileApercusDiscogs = fileApercusDiscogs.then(async () => {
        if (active() && visibles.has(bouton)) {
          const delai = prochainApercuDiscogs - Date.now();
          if (delai > 0) await new Promise((resolve) => setTimeout(resolve, delai));
        }
        enAttente.delete(bouton);
        if (!active() || !visibles.has(bouton)) return;
        visibles.delete(bouton);
        observateur.unobserve(bouton);
        if (Date.now() < repriseApercusDiscogs) return indisponibles(bouton);

        const release = bouton.dataset.release;
        prochainApercuDiscogs = Date.now() + 1100;
        const chargement = discogs(`releases/${release}`);
        recherche.releases.set(release, chargement);
        try {
          const rel = await chargement;
          if (active()) afficherFacesResultat(bouton, facesDepuisTracklist(rel.tracklist));
        } catch (e) {
          recherche.releases.delete(release);
          if (e.status === 429) repriseApercusDiscogs = Date.now() + 60_000;
          if (active()) indisponibles(bouton);
        }
      });
    }
  }, { root: liste });
  liste.querySelectorAll("button[data-release]").forEach((bouton) => observateur.observe(bouton));
}

$("discogs-q").addEventListener("input", () => {
  arreterRechercheDiscogs();
  discogsTimer = setTimeout(chercherDiscogs, 450);
});
$("discogs-q").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); clearTimeout(discogsTimer); chercherDiscogs(); }
});
async function chercherDiscogs(page = 1) {
  arreterRechercheDiscogs();
  if (!dialogueFiche.open) return;
  const q = $("discogs-q").value.trim();
  const ul = $("discogs-resultats");
  if (q.length < 3) { ul.innerHTML = ""; return; }
  if (!etat.edition.discogs) {
    ul.innerHTML = `<li class="info">Ajoute ta clé Discogs dans les réglages (⚙︎) pour remplir automatiquement.</li>`;
    return;
  }
  ul.innerHTML = `<li class="info">Recherche…</li>`;
  const moi = (discogsCtl = { releases: new Map() });
  try {
    const r = await discogs("database/search", { q, type: "release", format: '7"', per_page: "50", page });
    if (!dialogueFiche.open || moi !== discogsCtl) return;
    // Uniquement des 45 tours 17 cm (7"), éditions françaises en tête : jamais de maxi ni d'autre format.
    const est45 = (x) => /7"/.test((x.format || []).join(" "));
    const res = Array.from(new Map((r.results || []).map((x) => [x.id, x])).values());
    res.sort((a, b) => (b.country === "France") - (a.country === "France"));
    const quarante5 = res.filter(est45);
    if (!res.length) { ul.innerHTML = `<li class="info">Rien trouvé. Essaie avec moins de mots.</li>`; return; }
    const ligne = (x) => {
      const catno = (x.catno || "").trim();
      const details = [x.year, x.country, x.label?.[0], catno.toLowerCase() === "none" ? "" : catno].filter(Boolean).join(" · ");
      const vignette = x.thumb ? `<img src="${esc(x.thumb)}" alt="" loading="lazy">` : `<span class="vignette"></span>`;
      return `<li><button type="button" data-release="${x.id}">
        ${vignette}
        <span>
          <strong>${esc(x.title)}</strong>
          <small>${esc(details)}</small>
          <span class="resultat-faces">
            <span><b>Face A</b><span data-face-a>…</span></span>
            <span><b>Face B</b><span data-face-b>…</span></span>
          </span>
        </span>
      </button></li>`;
    };
    ul.innerHTML = [
      `<li class="titre-resultats">45 tours (17 cm)</li>`,
      quarante5.length ? quarante5.map(ligne).join("") : `<li class="info">Aucun 45 tours 17 cm trouvé.</li>`,
      page > 1 ? `<li><button type="button" data-discogs-page="${page - 1}">Résultats précédents</button></li>` : "",
      page < r.pagination?.pages ? `<li><button type="button" data-discogs-page="${page + 1}">Résultats suivants</button></li>` : "",
    ].join("");
    ul.scrollTop = 0;
    chargerFacesResultats(ul, moi);
  } catch (e) {
    if (!dialogueFiche.open || moi !== discogsCtl) return;
    ul.innerHTML = `<li class="info">${e.status === 401 ? "Clé Discogs refusée — vérifie-la dans les réglages." : e.status === 429 ? "Discogs demande une petite pause, réessaie dans une minute." : "Discogs ne répond pas. Vérifie ta connexion."}</li>`;
  }
}
$("discogs-resultats").addEventListener("click", async (e) => {
  const pagination = e.target.closest("button[data-discogs-page]");
  if (pagination && discogsCtl) return chercherDiscogs(Number(pagination.dataset.discogsPage));
  const b = e.target.closest("button[data-release]");
  if (!b) return;
  const ul = $("discogs-resultats");
  const release = b.dataset.release;
  const chargement = discogsCtl?.releases.get(release) || discogs(`releases/${release}`);
  arreterRechercheDiscogs();
  ul.innerHTML = `<li class="info">Import…</li>`;
  if (!fiche.nouveau) return proposerTitres(release, chargement);
  const courante = fiche;
  try {
    const rel = await chargement;
    if (!dialogueFiche.open || fiche !== courante) return;
    const t = depuisDiscogs(rel);
    fiche.titresDiscogs = t;
    $("f-artiste").value = t.artiste;
    $("f-a").value = t.a;
    $("f-b").value = t.b;
    majTitresAjustes();
    $("fiche-titre").textContent = t.artiste || "Nouveau disque";
    fiche.discogs = rel.id;
    fiche.infos = infosDiscogs(rel);
    majInfosDiscogs();
    fiche.prix = null;
    majLienDiscogs();
    chargerPrix(rel.id);
    const image = (rel.images || []).find((i) => i.type === "primary") || (rel.images || [])[0];
    if (image?.uri && !fiche.blob) {
      try {
        const blob = await pochetteCarree(await api(`image?url=${encodeURIComponent(image.uri)}`));
        if (!dialogueFiche.open || fiche !== courante) return;
        if (!fiche.blob) {
          fiche.blob = blob;
          afficherPochette(URL.createObjectURL(blob));
        }
      } catch {}
    }
    if (!dialogueFiche.open || fiche !== courante) return;
    ul.innerHTML = "";
    $("zone-discogs").hidden = true;
    fiche.choixDoublon = fiche.remplacer = null;
    const doublon = doublonActuel();
    if (doublon) afficherDoublon(doublon);
  } catch {
    if (dialogueFiche.open && fiche === courante) ul.innerHTML = `<li class="info">Ce disque n'a pas pu être importé.</li>`;
  }
});

// Enregistrer la collection dans le dossier du Mac
async function enregistrerCollection(vinyles) {
  const avant = new Map(etat.vinyles.map((v) => [v.id, v]));
  const apres = new Set(vinyles.map((v) => v.id));
  const modifications = vinyles.filter((v) => avant.get(v.id) !== v);
  const { vinyles: enregistres } = await posterJson("collection", {
    modifications,
    // Version d'origine de chaque fiche : le serveur n'applique que les champs réellement modifiés.
    bases: Object.fromEntries(modifications.filter((v) => avant.has(v.id)).map((v) => [v.id, avant.get(v.id)])),
    supprimes: [...avant.keys()].filter((id) => !apres.has(id)),
  });
  etat.vinyles = trier(enregistres);
  majPublier();
}
// Disques importés depuis Discogs : leur miniature en ligne est remplacée par une pochette WebP enregistrée ici.
async function rapatrierPochettes() {
  const remplaces = new Map();
  for (const v of etat.vinyles.filter((x) => x.discogs && /^https?:/.test(x.pochette || ""))) {
    try {
      const rel = await discogs(`releases/${v.discogs}`);
      const image = (rel.images || []).find((i) => i.type === "primary") || (rel.images || [])[0];
      const blob = await pochetteCarree(await api(`image?url=${encodeURIComponent(image?.uri || v.pochette)}`));
      const { chemin } = await api(`pochette?nom=${v.id}-${Date.now().toString(36)}.webp`, { method: "POST", body: blob });
      remplaces.set(v.id, { ...v, pochette: chemin });
    } catch {}
  }
  if (!remplaces.size) return;
  await enregistrerCollection(etat.vinyles.map((v) => remplaces.get(v.id) || v));
  rendre();
}
const retirerPochette = (chemin) => {
  if (chemin?.startsWith("covers/")) api(`retirer-pochette?nom=${encodeURIComponent(chemin.slice(7))}`, { method: "POST" }).catch(() => {});
};

$("form-disque").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!etat.edition || !dialogueFiche.open || $("btn-enregistrer").disabled) return;
  const artiste = $("f-artiste").value.trim();
  const a = $("f-a").value.trim();
  if (!artiste || !a) return erreurFiche("Il faut au moins l'artiste et la face A.");
  const doublon = doublonActuel();
  if (doublon && fiche.choixDoublon !== doublon.id) return afficherDoublon(doublon);
  const btn = $("btn-enregistrer");
  btn.disabled = true;
  btn.textContent = "Enregistrement…";
  fermetureFiche.disabled = $("btn-supprimer").disabled = defilementFiche.inert = true;
  $("fiche-erreur").hidden = true;
  try {
    const ancien = etat.vinyles.find((v) => v.id === fiche.id);
    const remplace = fiche.remplacer && etat.vinyles.find((v) => v.id === fiche.remplacer);
    let pochette = fiche.pochette;
    if (fiche.blob) {
      const nom = `${fiche.id}-${Date.now().toString(36)}.webp`;
      pochette = (await api(`pochette?nom=${nom}`, { method: "POST", body: fiche.blob })).chemin;
    }
    const pos = $("f-pos").value || null;
    const note = $("f-note").value.trim();
    const disque = { id: fiche.id, artiste, a, b: $("f-b").value.trim(), pos };
    if (pochette) disque.pochette = pochette;
    if (note) disque.note = note;
    if ($("f-avec-pochette").checked) disque.avecPochette = true;
    if (fiche.discogs) disque.discogs = fiche.discogs;
    if (fiche.prix) disque.prix = fiche.prix;
    if (fiche.discogs && fiche.infos) disque.infos = fiche.infos;
    if (fiche.discogs && fiche.titresDiscogs) disque.titresDiscogs = fiche.titresDiscogs;
    let liste = etat.vinyles.map((v) => (pos && v.id !== disque.id && v.pos === pos ? { ...v, pos: null } : v)).filter((v) => v.id !== disque.id && v.id !== remplace?.id);
    // Mis en réserve avec un remplaçant choisi : le disque de la réserve prend l'emplacement libéré.
    const rp = !pos && fiche.remplacant;
    const remplacant = rp && liste.find((v) => v.id === rp.id && !v.pos) && !liste.some((v) => v.pos === rp.pos) ? rp : null;
    if (remplacant) liste = liste.map((v) => (v.id === remplacant.id ? { ...v, pos: remplacant.pos } : v));
    await enregistrerCollection([...liste, disque]);
    if (ancien?.pochette !== pochette) retirerPochette(ancien?.pochette);
    if (remplace?.pochette && remplace.pochette !== pochette) retirerPochette(remplace.pochette);
    fermer("fiche");
    rendre();
    const nouveau = remplacant && liste.find((v) => v.id === remplacant.id);
    toast(pos ? `Enregistré en ${pos}` : nouveau ? `En réserve · ${nouveau.artiste} au N° ${remplacant.pos}` : "Enregistré en réserve");
  } catch (err) {
    btn.disabled = false;
    btn.textContent = "Enregistrer";
    erreurFiche(`Enregistrement impossible : ${err.message}`);
  } finally {
    fermetureFiche.disabled = $("btn-supprimer").disabled = defilementFiche.inert = false;
  }
});

$("btn-supprimer").addEventListener("click", async () => {
  const b = $("btn-supprimer");
  if (!b.dataset.confirmer) {
    b.dataset.confirmer = "1";
    b.textContent = "Confirmer la suppression";
    return;
  }
  try {
    const ancien = etat.vinyles.find((v) => v.id === fiche.id);
    await enregistrerCollection(etat.vinyles.filter((v) => v.id !== fiche.id));
    retirerPochette(ancien?.pochette);
    fermer("fiche");
    rendre();
    toast(ancien?.discogs ? "Disque supprimé (et retiré de ta collection Discogs)" : "Disque supprimé");
  } catch {
    erreurFiche("Suppression impossible. Réessaie.");
  }
});

// ——— Publier en ligne ———
// Le bouton n'est actif que s'il y a des changements à mettre en ligne.
let verifPublier;
function majPublier() {
  clearTimeout(verifPublier);
  verifPublier = setTimeout(async () => {
    const b = $("btn-publier");
    if (b.textContent.startsWith("Publication")) return;
    try {
      const { n } = await api("changements");
      const aJour = n === 0;
      b.disabled = aJour;
      b.classList.toggle("a-jour", aJour);
      b.title = aJour ? "Rien de nouveau à publier" : n ? `${n} fichier${n > 1 ? "s" : ""} à mettre en ligne` : "";
    } catch {}
  }, 400);
}
$("btn-publier").addEventListener("click", async () => {
  if (!etat.edition.github) return ouvrirReglages("Ajoute ta clé GitHub pour publier.");
  const b = $("btn-publier");
  b.disabled = true;
  b.textContent = "Publication…";
  const suivi = setInterval(async () => {
    try {
      const p = await api("progression");
      if (p.total) b.textContent = `Publication… ${p.fait}/${p.total}`;
    } catch {}
  }, 700);
  try {
    const r = await api("publier", { method: "POST" });
    if (r.pages === false) toast(r.a_jour ? "Fichiers à jour sur GitHub, mais GitHub Pages n'est pas activé : le site n'est pas en ligne." : "Envoyé sur GitHub, mais GitHub Pages n'a pas pu être activé : le site n'est pas encore en ligne.");
    else toast(r.a_jour ? "Déjà à jour en ligne ✓" : "Publié ✓ — en ligne d'ici une minute");
  } catch (err) {
    toast(err.message);
  } finally {
    clearInterval(suivi);
    b.disabled = false;
    b.textContent = "Publier";
    majPublier();
  }
});

// ——— Export 45'O'Juke ———
// Format lu par 45'O'Juke : artiste;titre_face_a;titre_face_b, une ligne par étiquette.
// Il ignore les lignes vides : une position libre est donc marquée « – » si on veut garder l'alignement.
function trousExport() {
  const occ = parPosition();
  const occupees = toutesPositions.filter((p) => occ.has(p));
  if (!occupees.length) return [];
  return toutesPositions.slice(0, toutesPositions.indexOf(occupees.at(-1)) + 1).filter((p) => !occ.has(p));
}
function lignesExport(garderTrous) {
  const occ = parPosition();
  const occupees = toutesPositions.filter((p) => occ.has(p));
  const derniere = occupees.length ? toutesPositions.indexOf(occupees.at(-1)) : -1;
  const lignes = [];
  for (const p of toutesPositions.slice(0, derniere + 1)) {
    const v = occ.get(p);
    if (v) lignes.push([v.artiste, v.a, v.b || ""]);
    else if (garderTrous) lignes.push(["–", "", ""]);
  }
  return lignes;
}
function csv45(lignes) {
  const c = (s) => (/[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return "﻿" + ["artiste;titre_face_a;titre_face_b", ...lignes.map((l) => l.map(c).join(";"))].join("\n") + "\n";
}
function tsv45(lignes) {
  const c = (s) => s.replace(/[\t\r\n]+/g, " ");
  return ["artiste\ttitre_face_a\ttitre_face_b", ...lignes.map((l) => l.map(c).join("\t"))].join("\n") + "\n";
}
$("btn-export").addEventListener("click", () => {
  const nb = etat.vinyles.filter((v) => v.pos).length;
  const trous = trousExport();
  $("export-resume").textContent = nb
    ? `${nb} disque${nb > 1 ? "s" : ""} du jukebox, une étiquette par disque, dans l'ordre des positions.`
    : "Aucun disque dans le jukebox pour l'instant.";
  $("export-trous").hidden = !trous.length;
  if (trous.length) {
    const s = trous.length > 1 ? "s" : "";
    const liste = trous.length > 8 ? trous.slice(0, 8).join(", ") + "…" : trous.join(", ");
    $("export-trous-texte").textContent = `Position${s} libre${s} : ${liste}. 45'O'Juke saute les lignes vides, les étiquettes suivantes seraient décalées.`;
  }
  $("btn-csv").disabled = $("btn-copier").disabled = !nb;
  ouvrir("export");
});
// Bouton « Étiquettes » : ouvre 45'O'Juke avec la liste du jukebox déjà dans « Mes disques ».
// La liste voyage après le # de l'adresse (jamais envoyée à un serveur), en JSON UTF-8 encodé en base64url.
function lien45OJuke() {
  const octets = new TextEncoder().encode(JSON.stringify({ source: "Selection101", disques: lignesExport(true) }));
  let binaire = "";
  for (const o of octets) binaire += String.fromCharCode(o);
  return `${ADRESSE_45OJUKE}#disques=${btoa(binaire).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}
$("btn-etiquettes").addEventListener("click", () => {
  if (!etat.vinyles.some((v) => v.pos)) return toast("Aucun disque dans le jukebox pour l'instant.");
  window.open(lien45OJuke(), "_blank", "noopener");
});

$("btn-csv").addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv45(lignesExport($("export-garder").checked))], { type: "text/csv;charset=utf-8" }));
  a.download = `jukebox-45ojuke-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast("CSV prêt pour 45'O'Juke");
});
$("btn-copier").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(tsv45(lignesExport($("export-garder").checked)));
    toast("Liste copiée — colle-la dans 45'O'Juke");
  } catch {
    toast("Copie impossible sur ce navigateur");
  }
});

// ——— Réglages (clés gardées par le Mac dans App/reglages.json) ———
function ouvrirReglages(message) {
  $("r-github").value = "";
  $("r-discogs").value = "";
  $("r-github").placeholder = etat.edition.github ? "Enregistrée ✓" : "github_pat_…";
  $("r-discogs").placeholder = etat.edition.discogs ? "Enregistré ✓" : "Jeton personnel";
  $("r-statut").textContent = message || "";
  ouvrir("reglages");
}
$("btn-reglages").addEventListener("click", () => ouvrirReglages());

// ——— Synchronisation de la collection avec Discogs ———
let rapport = null;
const boutonSyncDiscogs = $("btn-sync-discogs");
const historiqueDiscogs = $("historique-discogs");
const selectHistorique = $("historique-entree");
let historique = [];
let restaurationEnCours = false;
let synchronisationEnCours = false;

function bilanDiscogs(p) {
  const changements = [];
  if (p.deplaces) changements.push(`${p.deplaces} ${p.deplaces === 1 ? "disque a changé" : "disques ont changé"} de dossier sur Discogs`);
  if (p.exportes) changements.push(`${p.exportes} ${p.exportes === 1 ? "disque ajouté" : "disques ajoutés"} à Discogs`);
  if (p.retires) changements.push(`${p.retires} ${p.retires === 1 ? "disque retiré" : "disques retirés"} de Discogs (absents de ton site)`);
  if (p.importes) changements.push(`${p.importes} ${p.importes === 1 ? "disque ajouté" : "disques ajoutés"} à ta réserve`);
  if (p.fiches_modifiees) changements.push(nbFichesModifiees(p.fiches_modifiees));

  const bilan = changements.length ? [`${changements.join(", ")}.`] : [];
  if (p.sans_reference) bilan.push(`${p.sans_reference} ${p.sans_reference === 1 ? "disque à lier" : "disques à lier"} à Discogs.`);
  if (p.info_cases) {
    bilan.push(p.info_cases === "Crée le champ « Case jukebox » (texte libre) dans les paramètres de collection Discogs."
      ? "Pour afficher les numéros de case, crée le champ « Case jukebox » (texte privé) sur Discogs."
      : p.info_cases);
  }
  if (p.conflits) bilan.push(`${p.conflits} ${p.conflits === 1 ? "fiche n’a pas été modifiée car elle a changé" : "fiches n’ont pas été modifiées car elles ont changé"} pendant la confirmation.`);
  if (p.erreur_valeur) bilan.push("Estimation Discogs non actualisée.");
  if (p.erreur_suppressions) bilan.push(`Disques supprimés pas encore retirés de Discogs : ${p.erreur_suppressions}`);
  return bilan.join("\n") || (p.erreur ? "" : "Synchronisation terminée.");
}

function afficherVerif(p) {
  synchronisationEnCours = !!p.en_cours;
  // Pendant la synchronisation, le bouton devient « Arrêter ».
  boutonSyncDiscogs.disabled = false;
  boutonSyncDiscogs.classList.toggle("arret", synchronisationEnCours);
  boutonSyncDiscogs.querySelector(".sync-discogs-complet").textContent = synchronisationEnCours ? "Arrêter la synchronisation" : "Synchroniser avec Discogs";
  boutonSyncDiscogs.querySelector(".sync-discogs-court").textContent = synchronisationEnCours ? "■ Arrêter" : "↻ Discogs";
  boutonSyncDiscogs.title = synchronisationEnCours ? "Arrêter et annuler la synchronisation" : "Synchroniser avec Discogs";
  boutonSyncDiscogs.setAttribute("aria-label", boutonSyncDiscogs.title);
  $("btn-valeur-discogs").disabled = synchronisationEnCours || actualisationValeurEnCours;
  controlesHistorique();
  rapport = p.rapport || rapport;
  $("btn-voir-verif").hidden = p.en_cours || !rapport;
  const statut = $("statut-sync-discogs");
  const etape = p.etape || "Synchronisation Discogs";
  const dernierBilan = p.exportes != null ? p : rapport;
  // Sous le titre : seulement la progression pendant la synchronisation.
  // Le bilan s'affiche dans « Historique des mises à jour ».
  statut.hidden = !p.en_cours;
  statut.textContent = p.en_cours ? (p.total ? `${etape} · ${p.fait}/${p.total}` : `${etape}…`) : "";
  const bilan = p.en_cours ? "" : [p.erreur, dernierBilan?.exportes != null && bilanDiscogs(dernierBilan)].filter(Boolean).join("\n");
  $("historique-bilan").hidden = !bilan;
  $("historique-bilan").textContent = bilan;
  if (p.en_cours) {
    $("r-verif").textContent = "Synchronisation en cours. Tu peux continuer à utiliser le jukebox.";
  } else if (rapport) {
    $("r-verif").textContent = `Dernière synchronisation le ${rapport.date}.` +
      (rapport.exportes == null ? "" : `\n${bilanDiscogs(rapport)}`);
  }
}

async function suivreVerif() {
  try {
    let progression;
    do {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      progression = await api("verification");
      if (progression.en_cours) afficherVerif(progression);
    } while (progression.en_cours);

    if (progression.plan) {
      afficherVerif(progression);
      return ouvrirConfirmation(progression.plan);
    }
    await chargerInventaire().catch(() => {});
    await charger();
    rapatrierPochettes();
    afficherVerif(progression);
    if (historiqueDiscogs.open) await chargerHistorique();
    majPublier();
    toast(progression.erreur || "Synchronisation Discogs terminée");
  } catch {
    afficherVerif({ en_cours: false });
    toast("Impossible de suivre la synchronisation Discogs");
  }
}

boutonSyncDiscogs.addEventListener("click", async () => {
  if (synchronisationEnCours) {
    if (!confirm("Arrêter la synchronisation et annuler ce qu’elle a changé ?")) return;
    boutonSyncDiscogs.disabled = true;
    try {
      await api("arreter-synchro", { method: "POST" });
      toast("Arrêt de la synchronisation…");
    } catch (err) {
      boutonSyncDiscogs.disabled = false;
      toast(err.message);
    }
    return;
  }
  if (!etat.edition.discogs) return ouvrirReglages("Ajoute ta clé Discogs pour synchroniser la collection.");
  boutonSyncDiscogs.disabled = true;
  try {
    await api("verifier", { method: "POST" });
    afficherVerif({ en_cours: true });
    await suivreVerif();
  } catch (err) {
    boutonSyncDiscogs.disabled = false;
    toast(err.message);
  }
});
$("btn-voir-verif").addEventListener("click", () => { fermer("reglages"); ouvrirVerif(); });

// Fenêtre de confirmation : la synchronisation n'applique que ce qui est coché.
const confirmation = $("confirmer-synchro");
let planSynchro = null;
function ouvrirConfirmation(plan) {
  planSynchro = plan;
  const imports = plan.imports || [], modifs = plan.modifs || [];
  $("cs-bloc-imports").hidden = !imports.length;
  $("cs-bloc-modifs").hidden = !modifs.length;
  $("cs-vide").hidden = !!(imports.length || modifs.length);
  $("cs-imports").innerHTML = imports.map((i) => `
    <li class="cs-import">
      <span><strong>${esc(i.artiste)}</strong> · ${esc(i.a)}${i.b ? ` / ${esc(i.b)}` : ""}
        <small>${[i.format, i.annee, i.label, `Discogs #${i.release}`, i.nombre > 1 ? `${i.nombre} exemplaires en trop` : ""].filter(Boolean).map(esc).join(" · ")}</small></span>
      <label class="bascule"><input type="checkbox" data-import="${i.release}" checked> Retirer de Discogs</label>
    </li>`).join("");
  $("cs-modifs").innerHTML = modifs.map((f) => `
    <details class="cs-modif${f.pointe ? " pointe" : ""}">
      <summary><input type="checkbox" data-modif="${esc(f.id)}"${f.pointe ? "" : " checked"} aria-label="Appliquer">
        <strong>${f.pointe ? "🔒 " : ""}${esc(f.artiste)} · ${esc(f.titre)}</strong>
        <small>${f.pos ? `Position ${esc(f.pos)}` : "Réserve"}${f.pointe ? " · Pointé" : ""}</small></summary>
      <table class="historique-table">
        <thead><tr><th scope="col">Champ</th><th scope="col">Avant</th><th scope="col">Après</th></tr></thead>
        <tbody>${lignesHistorique(f.champs).map(([nom, avant, apres]) => `<tr><th scope="row">${esc(nom)}</th><td>${esc(avant)}</td><td>${esc(apres)}</td></tr>`).join("")}</tbody>
      </table>
    </details>`).join("");
  $("cs-tout").checked = modifs.length > 0 && modifs.every((f) => !f.pointe);
  $("cs-appliquer").disabled = $("cs-annuler").disabled = false;
  if (!confirmation.open) confirmation.showModal();
}
// Cocher sans ouvrir le détail.
$("cs-modifs").addEventListener("click", (e) => { if (e.target.matches("input[data-modif]")) e.stopPropagation(); });
$("cs-modifs").addEventListener("change", () => {
  const cases = [...$("cs-modifs").querySelectorAll("input[data-modif]")];
  $("cs-tout").checked = cases.every((c) => c.checked);
});
$("cs-tout").addEventListener("change", (e) => {
  for (const c of $("cs-modifs").querySelectorAll("input[data-modif]")) c.checked = e.target.checked;
});
// Échap ne ferme pas : il faut choisir « Appliquer » ou « Annuler ».
confirmation.addEventListener("cancel", (e) => e.preventDefault());
$("cs-annuler").addEventListener("click", async () => {
  $("cs-appliquer").disabled = $("cs-annuler").disabled = true;
  try { await posterJson("annuler-synchro", { jeton: planSynchro?.jeton }); } catch {}
  planSynchro = null;
  confirmation.close();
  boutonSyncDiscogs.disabled = false;
  toast("Synchronisation annulée : rien n’a été modifié");
});
$("cs-appliquer").addEventListener("click", async () => {
  const imports = Object.fromEntries([...$("cs-imports").querySelectorAll("input[data-import]")].map((c) => [c.dataset.import, c.checked ? "retirer" : "garder"]));
  const modifs = [...$("cs-modifs").querySelectorAll("input[data-modif]:checked")].map((c) => c.dataset.modif);
  const pointes = (planSynchro?.modifs || []).filter((f) => f.pointe && modifs.includes(f.id)).length;
  if (pointes && !confirm(`${pointes} ${pointes === 1 ? "disque pointé sera modifié" : "disques pointés seront modifiés"}. Continuer ?`)) return;
  $("cs-appliquer").disabled = $("cs-annuler").disabled = true;
  try {
    await posterJson("appliquer-synchro", { jeton: planSynchro?.jeton, imports, modifs });
    planSynchro = null;
    confirmation.close();
    afficherVerif({ en_cours: true });
    await suivreVerif();
  } catch (err) {
    $("cs-appliquer").disabled = $("cs-annuler").disabled = false;
    toast(err.message);
    if (err.status === 409) { confirmation.close(); boutonSyncDiscogs.disabled = false; }
  }
});

let actualisationValeurEnCours = false;
$("btn-valeur-discogs").addEventListener("click", async (event) => {
  const bouton = event.currentTarget;
  const statut = $("r-valeur-discogs");
  actualisationValeurEnCours = true;
  bouton.disabled = true;
  statut.textContent = "Lecture de l’estimation Discogs…";
  try {
    etat.valeurDiscogs = await api("valeur-discogs", { method: "POST" });
    rendre();
    majPublier();
    statut.textContent = "Estimation Discogs actualisée.";
  } catch (err) {
    statut.textContent = err.message;
  } finally {
    actualisationValeurEnCours = false;
    bouton.disabled = synchronisationEnCours;
  }
});

const nbFichesModifiees = (n) => n <= 1 ? `${n} fiche modifiée` : `${n} fiches modifiées`;
const libellesHistorique = {
  artiste: "Artiste", a: "Face A", b: "Face B", discogs: "Référence Discogs", infos: "Infos Discogs",
  titresDiscogs: "Titres Discogs", prix: "Prix", bas: "Prix bas", moyen: "Prix moyen", haut: "Prix haut",
  source: "Source des prix", label: "Label", catno: "N° de catalogue",
  pays: "Pays", annee: "Année", genres: "Genres",
  styles: "Styles", auteurs: "Auteurs",
  pistes: "Pistes",
};
const dateHistorique = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "medium" });

function valeurHistorique(cle, valeur) {
  if (valeur == null || valeur === "" || (Array.isArray(valeur) && !valeur.length)) return "—";
  if (["bas", "moyen", "haut"].includes(cle) && typeof valeur === "number") {
    return valeur.toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
  }
  if (cle === "source" && valeur === "conseil") return "Prix conseillé par Discogs";
  if (cle === "pistes" && Array.isArray(valeur)) {
    return valeur.map((p) => [p.position, p.titre, p.duree, p.auteurs?.join(", ")].filter(Boolean).join(" · ")).join("\n");
  }
  return Array.isArray(valeur) ? valeur.join(", ") : String(valeur);
}

function lignesHistorique(champs) {
  return Object.entries(champs).flatMap(([cle, { avant, apres }]) => {
    const libelle = libellesHistorique[cle] || cle;
    if (["infos", "prix", "titresDiscogs"].includes(cle)) {
      const cles = new Set([...Object.keys(avant || {}), ...Object.keys(apres || {})]);
      return [...cles].filter((k) => JSON.stringify(avant?.[k]) !== JSON.stringify(apres?.[k])).map((k) => [
        cle === "titresDiscogs" ? `${libelle} · ${libellesHistorique[k] || k}` : libellesHistorique[k] || k,
        valeurHistorique(k, avant?.[k]), valeurHistorique(k, apres?.[k]),
      ]);
    }
    return [[libelle, valeurHistorique(cle, avant), valeurHistorique(cle, apres)]];
  });
}

function controlesHistorique() {
  const bloque = synchronisationEnCours || restaurationEnCours;
  $("historique-attente").hidden = !synchronisationEnCours;
  selectHistorique.disabled = restaurationEnCours;
  for (const bouton of historiqueDiscogs.querySelectorAll("#historique-restaurer, [data-restaurer-fiche]")) {
    bouton.disabled = bloque;
  }
}

function rendreHistorique() {
  const entree = historique.find((e) => e.id === selectHistorique.value);
  const fiches = entree?.fiches || [];
  const ouvertes = new Set([...$("historique-fiches").querySelectorAll("details[open]")].map((d) => d.dataset.fiche));
  $("historique-restaurer").hidden = !fiches.some((f) => !f.restauree);
  $("historique-fiches").innerHTML = fiches.map((f) => `
    <details data-fiche="${esc(f.id)}"${ouvertes.has(f.id) ? " open" : ""}>
      <summary><strong>${esc(f.artiste)} · ${esc(f.titre)}</strong><small>${f.pos ? `Position ${esc(f.pos)}` : "Réserve"}${f.restauree ? " · Restaurée" : ""}</small></summary>
      <table class="historique-table">
        <thead><tr><th scope="col">Champ</th><th scope="col">Avant</th><th scope="col">Après</th></tr></thead>
        <tbody>${lignesHistorique(f.champs).map(([nom, avant, apres]) => `<tr><th scope="row">${esc(nom)}</th><td>${esc(avant)}</td><td>${esc(apres)}</td></tr>`).join("")}</tbody>
      </table>
      ${f.restauree ? "" : `<button type="button" class="secondaire" data-restaurer-fiche="${esc(f.id)}">Restaurer cette fiche</button>`}
    </details>`).join("") || (entree ? "<p class=\"lead\">Aucune fiche modifiée pendant cette mise à jour.</p>" : "");
  controlesHistorique();
}

async function chargerHistorique(ident) {
  const statut = $("historique-statut");
  statut.textContent = "Chargement de l’historique…";
  try {
    historique = await api("historique-discogs");
    selectHistorique.innerHTML = historique.map((e) =>
      `<option value="${esc(e.id)}">${esc(dateHistorique.format(e.date * 1000))} · ${esc(e.titre)} · ${nbFichesModifiees(e.fiches.length)}</option>`).join("");
    if (historique.some((e) => e.id === ident)) selectHistorique.value = ident;
    $("historique-choix").hidden = !historique.length;
    statut.textContent = historique.length ? "" : "Les prochaines mises à jour des fiches apparaîtront ici.";
    rendreHistorique();
    return true;
  } catch (err) {
    historique = [];
    $("historique-choix").hidden = true;
    statut.textContent = err.message;
  }
  rendreHistorique();
  return false;
}

$("btn-historique-discogs").addEventListener("click", () => {
  historiqueDiscogs.showModal();
  chargerHistorique();
});
historiqueDiscogs.addEventListener("click", async (e) => {
  if (e.target === historiqueDiscogs) return historiqueDiscogs.close();
  const bouton = e.target.closest("#historique-restaurer, [data-restaurer-fiche]");
  if (!bouton || restaurationEnCours || synchronisationEnCours) return;
  const fiche = bouton.dataset.restaurerFiche;
  const id = selectHistorique.value;
  if (!confirm(fiche ? "Restaurer les valeurs précédentes de cette fiche ?" : "Restaurer les valeurs précédentes de toutes les fiches de cette mise à jour ?")) return;

  restaurationEnCours = true;
  controlesHistorique();
  const statut = $("historique-statut");
  statut.textContent = "Restauration en cours…";
  try {
    const { restaurees, conflits } = await posterJson("restaurer-fiches", { id, fiche });
    if (restaurees) {
      await charger();
      majPublier();
    }
    if (!await chargerHistorique(id)) return;
    const bilan = restaurees === 1 ? "1 fiche restaurée." : `${restaurees} fiches restaurées.`;
    const conflit = conflits === 1 ? "1 fiche a changé depuis cette mise à jour ou a été supprimée."
      : `${conflits} fiches ont changé depuis cette mise à jour ou ont été supprimées.`;
    statut.textContent = conflits ? `${bilan} ${conflit}` : bilan;
  } catch (err) {
    statut.textContent = err.message;
  } finally {
    restaurationEnCours = false;
    controlesHistorique();
  }
});
selectHistorique.addEventListener("change", () => {
  $("historique-statut").textContent = "";
  $("historique-fiches").replaceChildren();
  rendreHistorique();
});

const titresDisque = (v) => `${v.a}${v.b ? " / " + v.b : ""}`;
function differences() {
  if (!rapport) return [];
  return rapport.suggestions.filter((s) => {
    if (rapport.ignores.includes(s.id)) return false;
    const v = etat.vinyles.find((x) => x.id === s.id);
    return v && (v.artiste !== s.artiste || v.a !== s.a || (v.b || "") !== s.b);
  });
}
function rendreVerif() {
  const diffs = differences();
  const doublons = groupesDoublons(etat.vinyles);
  const introuvables = (rapport?.introuvables || []).map((id) => etat.vinyles.find((v) => v.id === id)).filter(Boolean);
  const ou = (v) => (v.pos ? `position ${v.pos}` : "réserve");

  $("verif-resume").textContent = `${etat.vinyles.length} disques · ${diffs.length} titre${diffs.length > 1 ? "s" : ""} à vérifier · ${doublons.length} doublon${doublons.length > 1 ? "s" : ""} · ${introuvables.length} non trouvé${introuvables.length > 1 ? "s" : ""}.`;
  $("verif-bloc-titres").hidden = !diffs.length;
  $("verif-titres").innerHTML = diffs.map((s) => {
    const v = etat.vinyles.find((x) => x.id === s.id);
    return `<li><div><strong>${esc(v.artiste)}${v.artiste !== s.artiste ? ` → ${esc(s.artiste)}` : ""}</strong>
      <span class="ancien">${esc(titresDisque(v))}</span><span class="nouveau">${esc(titresDisque(s))}</span>
      <small>${esc(ou(v))}${s.annee ? ` · Discogs : ${s.annee}` : ""}${s.pays ? `, ${esc(s.pays)}` : ""} · <a href="https://www.discogs.com/release/${s.release}" target="_blank" rel="noopener">voir ↗</a></small></div>
      <div class="choix"><button type="button" class="secondaire" data-maj="${esc(s.id)}">Mettre à jour</button><button type="button" class="texte" data-ignorer="${esc(s.id)}">Ignorer</button></div></li>`;
  }).join("");
  $("verif-bloc-doublons").hidden = !doublons.length;
  $("verif-doublons").innerHTML = doublons.map((g) => `<li><div><strong>${esc(g[0].artiste)} – ${esc(g[0].a)}</strong>
      <small>${g.map((v) => esc(ou(v))).join(" et ")}</small></div>
      <div class="choix">${g.map((v) => `<button type="button" class="secondaire" data-ouvrir="${esc(v.id)}">Ouvrir (${esc(v.pos || "réserve")})</button>`).join("")}</div></li>`).join("");
  $("verif-bloc-introuvables").hidden = !introuvables.length;
  $("verif-introuvables").innerHTML = introuvables.map((v) => `<li><div><strong>${esc(v.artiste)}</strong><small>${esc(titresDisque(v))} · ${esc(ou(v))}</small></div>
      <div class="choix"><button type="button" class="secondaire" data-ouvrir="${esc(v.id)}">Ouvrir</button></div></li>`).join("");
}
async function ouvrirVerif() {
  try { rapport = (await api("verification")).rapport || rapport; } catch {}
  if (!rapport) return toast("Lance d'abord « Vérifier la collection » dans les réglages.");
  rendreVerif();
  ouvrir("verif");
}
async function appliquer(ids) {
  const { modifiees, ecartees = 0 } = await posterJson("appliquer-titres-discogs", { ids, horodatage: rapport.horodatage });
  await charger();
  majPublier();
  rendreVerif();
  toast(nbFichesModifiees(modifiees) + (ecartees ? ` · ${ecartees} ignorée${ecartees > 1 ? "s" : ""} (pressage changé depuis la vérification)` : ""));
}
$("verif").addEventListener("click", async (e) => {
  const maj = e.target.closest("[data-maj]"), ign = e.target.closest("[data-ignorer]"), ouv = e.target.closest("[data-ouvrir]");
  try {
    if (maj) await appliquer([maj.dataset.maj]);
    if (ign) {
      await posterJson("ignorer", { id: ign.dataset.ignorer });
      rapport.ignores.push(ign.dataset.ignorer);
      rendreVerif();
    }
    if (ouv) {
      fermer("verif");
      ouvrirFiche(etat.vinyles.find((v) => v.id === ouv.dataset.ouvrir));
    }
  } catch (err) { toast(err.message); }
});
$("verif-tout").addEventListener("click", async () => {
  const ids = differences().map((s) => s.id);
  try { await appliquer(ids); } catch (err) { toast(err.message); }
});
$("form-reglages").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("r-statut").textContent = "Vérification…";
  try {
    const r = await posterJson("reglages", { github: $("r-github").value, discogs: $("r-discogs").value });
    Object.assign(etat.edition, r);
    majPublier();
    fermer("reglages");
    toast("Réglages enregistrés");
  } catch (err) {
    $("r-statut").textContent = err.message;
  }
});

// ——— Chargement ———
async function charger() {
  try {
    const r = await fetch(`data/vinyles.json?t=${Date.now()}`, { cache: "no-store" });
    const donnees = await r.json();
    etat.vinyles = trier(donnees.vinyles || []);
    etat.valeurDiscogs = donnees.valeurDiscogs || null;
    etat.charge = true;
    rendre();
  } catch {
    $("etat").textContent = location.protocol === "file:"
      ? "Ouvre le jukebox avec « Ouvrir le jukebox » dans le dossier App."
      : "Impossible de charger la collection. Vérifie ta connexion.";
  }
}

function changerFiltre(cle, valeur) {
  etat.f[cle] = valeur;
  lsSet(`jb.${cle}`, valeur);
  rendre();
}
for (const s of document.querySelectorAll("[data-filtre]")) {
  s.addEventListener("change", () => changerFiltre(s.dataset.filtre, s.value));
}
$("filtres-effacer").addEventListener("click", () => {
  for (const s of document.querySelectorAll("[data-filtre]")) {
    etat.f[s.dataset.filtre] = s.value = "";
    lsSet(`jb.${s.dataset.filtre}`, "");
  }
  rendre();
});
$("tab-jukebox").addEventListener("click", () => changerVue("jukebox"));
$("tab-reserve").addEventListener("click", () => changerVue("reserve"));
$("recherche").addEventListener("input", (e) => {
  etat.q = e.target.value.trim();
  rendre();
});

(async () => {
  etat.edition = await modeEdition();
  document.body.classList.toggle("edition", !!etat.edition);
  if (etat.edition) await chargerInventaire().catch(() => {});
  await charger();
  if (etat.edition) {
    majPublier();
    rapatrierPochettes();
    api("verification").then((p) => {
      afficherVerif(p);
      if (p.en_cours) suivreVerif();
      else if (p.plan) ouvrirConfirmation(p.plan);
    }).catch(() => { boutonSyncDiscogs.disabled = false; });
    // En revenant sur la page (après une modification ailleurs), on revérifie.
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") majPublier(); });
  } else {
    // En ligne : on recharge en revenant sur l'appli, pour voir la dernière publication.
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") charger(); });
  }
})();
