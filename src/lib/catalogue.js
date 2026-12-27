const compareFr = new Intl.Collator("fr", { sensitivity: "base", numeric: true }).compare;

function normalize(value) {
  return String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "")
    .toLowerCase().replaceAll("œ", "oe").replaceAll("’", "'").trim().replace(/\s+/g, " ");
}

function compactIsbn(value) {
  return normalize(value).replace(/[\s\p{Pd}]/gu, "");
}

export function shelfLabel(value) {
  return typeof value === "string" ? value.replace(/^([1-5])([A-E])$/, "$2$1") : value;
}

// Seuls les ISBN-13 commençant par 978 possèdent un équivalent court.
// Conserver la saisie brute pour les recherches partielles.
function equivalentIsbn(code) {
  if (!/^\d{9}[\dx]$/.test(code) || code === "0000000000") return "";
  const check = [...code].reduce((n, c, i) => n + (c === "x" ? 10 : Number(c)) * (10 - i), 0);
  if (check % 11 !== 0) return "";
  const base = "978" + code.slice(0, 9);
  const sum = [...base].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0);
  return base + (10 - sum % 10) % 10;
}

// Calculer les homonymes une fois à la réception des livres.
export function ambiguousEditions(books) {
  const first = new Map(), duplicates = new Set();
  for (const book of books) {
    const key = normalize(book.titre);
    if (first.has(key)) {
      duplicates.add(first.get(key));
      duplicates.add(book.id);
    } else first.set(key, book.id);
  }
  return duplicates;
}

// Les chaînes normalisées sont partagées entre toutes les frappes et les suggestions.
export function indexCatalogue(books) {
  return books.map(book => {
    const isbn = compactIsbn(book.isbn);
    return {
      book,
      text: [book.titre, book.sous_titre, book.auteur, book.categorie, book.editeur, book.emplacement, shelfLabel(book.emplacement), book.tags]
        .flat().map(normalize).join("\n"),
      isbn,
      equivalent: equivalentIsbn(isbn),
      added: Date.parse(book.date_ajout) || 0,
    };
  }).sort((a, b) => compareFr(a.book.titre ?? "", b.book.titre ?? ""));
}

export function searchCatalogue(index, search, filters, sort) {
  const query = normalize(search);
  const isbn = compactIsbn(query);
  const equivalent = equivalentIsbn(isbn);
  const matches = index.filter(({ book, text, isbn: code, equivalent: other }) =>
    (!query || text.includes(query) || (isbn && (code.includes(isbn) || other === isbn)) || (equivalent && code === equivalent)) &&
    (filters.disponibilite === "all" || bookStatus(book) === filters.disponibilite) &&
    (!filters.categorie || book.categorie === filters.categorie) &&
    (!filters.langue || book.langue === filters.langue) &&
    (!filters.annee || String(book.annee) === filters.annee)
  );
  if (sort === "auteur") {
    matches.sort((a, b) => compareFr(a.book.auteur ?? "", b.book.auteur ?? ""));
  } else if (sort === "annee") {
    matches.sort((a, b) => (b.book.annee ?? 0) - (a.book.annee ?? 0));
  } else if (sort === "ajout") {
    matches.sort((a, b) => b.added - a.added);
  }
  return matches.map(entry => entry.book);
}

const unavailable = new Set(["reserve", "perdu", "en_reparation", "emprunte"]);

export function bookStatus(book) {
  if (unavailable.has(book.statut)) return book.statut;
  return book.disponible === false || book.exemplaires_disponibles === 0 ? "emprunte" : "disponible";
}

const brusselsClock = new Intl.DateTimeFormat("fr-BE", {
  timeZone: "Europe/Brussels", weekday: "long", hourCycle: "h23", hour: "2-digit", minute: "2-digit",
});

export function libraryClock(date) {
  const parts = Object.fromEntries(brusselsClock.formatToParts(date).map(({ type, value }) => [type, value]));
  return { day: parts.weekday, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

export function readPreference(key, fallback, alternative) {
  try {
    return localStorage.getItem(key) === alternative ? alternative : fallback;
  } catch {
    return fallback;
  }
}

export function savePreference(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Stockage bloqué ou saturé. Le choix reste actif pour cette session.
  }
}
