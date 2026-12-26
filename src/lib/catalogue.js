const compareFr = new Intl.Collator("fr", { sensitivity: "base", numeric: true }).compare;

function normalize(value) {
  return String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "")
    .toLowerCase().replaceAll("œ", "oe").replaceAll("’", "'").trim().replace(/\s+/g, " ");
}

function compactIsbn(value) {
  return normalize(value).replace(/[\s\p{Pd}]/gu, "");
}

// Les chaînes normalisées sont partagées entre toutes les frappes et les suggestions.
export function indexCatalogue(books) {
  return books.map(book => ({
    book,
    text: [book.titre, book.sous_titre, book.auteur, book.categorie, book.editeur, book.emplacement, book.tags]
      .flat().map(normalize).join("\n"),
    isbn: compactIsbn(book.isbn),
    added: Date.parse(book.date_ajout) || 0,
  })).sort((a, b) => compareFr(a.book.titre ?? "", b.book.titre ?? ""));
}

export function searchCatalogue(index, search, filters, sort) {
  const query = normalize(search);
  const isbn = compactIsbn(query);
  const matches = index.filter(({ book, text, isbn: code }) =>
    (!query || text.includes(query) || (isbn && code.includes(isbn))) &&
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
