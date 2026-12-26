import test from "node:test";
import assert from "node:assert/strict";
import { bookStatus, indexCatalogue, libraryClock, readPreference, savePreference, searchCatalogue } from "../src/lib/catalogue.js";

const books = [
  { titre: "Test 10", auteur: "Éric", annee: 2020, tags: ["Édition", "réseau"], isbn: "9782100081813", date_ajout: "2025-01-02" },
  { titre: "Test 2", auteur: "Ali", annee: 2010, isbn: "0-030-78946-X", langue: "fr", categorie: "Données", emplacement: "A1", date_ajout: "2025-01-03" },
  { titre: "L’œuvre", sous_titre: "Un été", auteur: null, statut: "reserve" },
];
const index = indexCatalogue(books);
const search = (query, filters = {}, sort = "titre") => searchCatalogue(index, query, { disponibilite: "all", ...filters }, sort);

test("recherche d'ISBN avec ou sans espaces, tirets, X final", () => {
  assert.deepEqual(search("978-2-10 008181-3"), [books[0]]);
  assert.deepEqual(search("003078946x"), [books[1]]);
  assert.deepEqual(search("---"), []);
});
test("accents, ligatures, apostrophes, espaces et recherche par sous-titre", () => {
  for (const q of ["eric", "reseau", "edition"]) assert.deepEqual(search(q), [books[0]]);
  for (const q of ["l'oeuvre", " UN   ETE "]) assert.deepEqual(search(q), [books[2]]);
});
test("le catalogue et ses suggestions utilisent les mêmes filtres cumulés", () => {
  assert.deepEqual(search("test", { annee: "2010", langue: "fr", categorie: "Données" }), [books[1]]);
  assert.deepEqual(search("a1"), [books[1]]);
  assert.deepEqual(search("test", { disponibilite: "reserve" }), []);
  assert.deepEqual(search("", { disponibilite: "reserve" }), [books[2]]);
});
test("ordre naturel par défaut, parution et dates d'ajout distinctes, sans modifier l'index", () => {
  assert.deepEqual(search("test"), [books[1], books[0]]);
  assert.deepEqual(search("", {}, "annee"), [books[0], books[1], books[2]]);
  assert.deepEqual(search("", {}, "ajout"), [books[1], books[0], books[2]]);
  assert.deepEqual(search("test"), [books[1], books[0]]);
});
test("le statut tient compte du stock sans écraser les réservations et indisponibilités", () => {
  assert.equal(bookStatus({ statut: "disponible", exemplaires_disponibles: 0 }), "emprunte");
  assert.equal(bookStatus({ disponible: false }), "emprunte");
  assert.equal(bookStatus({ exemplaires_disponibles: 1 }), "disponible");
  for (const statut of ["reserve", "perdu", "en_reparation"]) assert.equal(bookStatus({ statut, exemplaires_disponibles: 0 }), statut);
});
test("l'heure de Bruxelles tient compte du changement de jour et de l'heure d'été", () => {
  assert.deepEqual(libraryClock(new Date("2026-01-04T23:05:00Z")), { day: "lundi", minutes: 5 });
  assert.deepEqual(libraryClock(new Date("2026-07-05T22:05:00Z")), { day: "lundi", minutes: 5 });
});
test("un navigateur qui refuse le stockage conserve un affichage utilisable", () => {
  assert.equal(readPreference("vue", "grille", "liste"), "grille");
  assert.doesNotThrow(() => savePreference("vue", "liste"));
});
