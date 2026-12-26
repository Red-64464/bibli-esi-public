import PropTypes from "prop-types";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { supabase } from "./lib/supabase";
import { watchPublicTable } from "./lib/realtime";
import { coverUrl } from "./lib/covers";
import { bookStatus as getStatut, indexCatalogue, libraryClock, readPreference, savePreference, searchCatalogue, shelfLabel } from "./lib/catalogue";
import * as Dialog from "@radix-ui/react-dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, useIsPresent, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { backdropMotion, dialogMotion, disclosureMotion, pageMotion, popoverMotion, resultsMotion } from "./lib/motion";
import {
  readPracticalInfo,
  readPublicCatalogue,
  writePracticalInfo,
  writePublicCatalogue,
} from "./lib/offlineCache";
import {
  Search,
  BookOpen,
  X,
  SlidersHorizontal,
  ChevronDown,
  Calendar,
  Globe,
  Tag,
  User,
  CheckCircle,
  XCircle,
  Clock,
  ArrowUp,
  LayoutGrid,
  List,
  Sun,
  Moon,
  Download,
  AlertTriangle,
} from "lucide-react";

const PAGE_SIZE = 24;
const PUBLIC_BOOK_COLUMNS =
  "id,titre,sous_titre,auteur,isbn,editeur,annee,langue,categorie,tags,resume,description,emplacement,exemplaires_total,exemplaires_disponibles,statut,disponible,couverture_url,date_ajout";
const HOURS_KEYS = ["library_hours", "library_is_closed", "library_closed_message"];
const EMPTY_BOOKS = [];

async function fetchPublicCatalogue({ signal }) {
  const pageSize = 500;
  const books = [];
  try {
    let total = null;
    let afterId;
    do {
      let query = supabase.from("bibli_public_livres")
        .select(PUBLIC_BOOK_COLUMNS, afterId ? {} : { count: "exact" })
        .order("id").limit(pageSize).abortSignal(signal);
      if (afterId) query = query.gt("id", afterId);
      const { data, count, error } = await query;
      signal.throwIfAborted();
      if (error) throw error;
      if (!data.length) break;
      if (!afterId) total = count;
      books.push(...data);
      afterId = data.at(-1).id;
    } while (total === null || books.length < total);
    writePublicCatalogue(books).catch(() => {});
    return { data: books, offline: false };
  } catch (error) {
    signal.throwIfAborted();
    const cached = await readPublicCatalogue().catch(() => null);
    if (cached) return { data: cached, offline: true };
    throw error;
  }
}

/* ─── Helpers statut ────────────────────────────────────────────── */

const STATUT_CONFIG = {
  disponible: {
    label: "Disponible",
    dot: "bg-emerald-950",
    badge: "bg-emerald-400 text-emerald-950 border border-emerald-200 shadow-md shadow-emerald-950/30",
    pill: "bg-green-500/10 border-green-500/20 text-green-400",
    Icon: CheckCircle,
  },
  emprunte: {
    label: "Emprunté",
    dot: "bg-red-950",
    badge: "bg-red-400 text-red-950 border border-red-200 shadow-md shadow-red-950/30",
    pill: "bg-red-500/10 border-red-500/20 text-red-400",
    Icon: XCircle,
  },
  reserve: {
    label: "Réservé",
    dot: "bg-amber-950",
    badge: "bg-amber-400 text-amber-950 border border-amber-200 shadow-md shadow-amber-950/30",
    pill: "bg-yellow-500/10 border-yellow-500/20 text-yellow-400",
    Icon: Clock,
  },
  perdu: {
    label: "Perdu",
    pill: "book-status book-status--perdu",
    Icon: XCircle,
  },
  en_reparation: {
    label: "En réparation",
    pill: "book-status book-status--en_reparation",
    Icon: AlertTriangle,
  },
};

/* ─── Badge statut ──────────────────────────────────────────────── */

function StatutBadge({ livre }) {
  const statut = getStatut(livre);
  const c = STATUT_CONFIG[statut] ?? STATUT_CONFIG.disponible;
  return (
    <span
      className={`book-status book-status--${statut} inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full`}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-current" />
      {c.label}
    </span>
  );
}

/* ─── Skeleton carte ────────────────────────────────────────────── */

function BookCardSkeleton() {
  return (
    <div className="bg-biblio-card rounded-xl border border-white/10 overflow-hidden flex flex-col animate-pulse">
      <div className="aspect-[2/3] bg-white/10" />
      <div className="p-3 flex flex-col gap-2">
        <div className="h-2.5 bg-white/10 rounded-full w-4/5" />
        <div className="h-2.5 bg-white/10 rounded-full w-3/5" />
        <div className="h-2 bg-white/10 rounded-full w-2/5 mt-1" />
      </div>
    </div>
  );
}

/* ─── Skeleton ligne liste ───────────────────────────────────────── */

function BookListRowSkeleton() {
  return (
    <div className="flex items-center gap-3 bg-biblio-card border border-white/10 rounded-xl px-3 py-2.5 animate-pulse">
      <div className="w-9 h-12 flex-shrink-0 rounded-lg bg-white/10" />
      <div className="flex-1 flex flex-col gap-2">
        <div className="h-2.5 bg-white/10 rounded-full w-2/3" />
        <div className="h-2 bg-white/10 rounded-full w-1/2" />
      </div>
      <div className="w-16 h-5 bg-white/10 rounded-full" />
    </div>
  );
}

function useBookCover(livre) {
  const src = useMemo(() => coverUrl(livre), [livre]);
  const [failedUrl, setFailedUrl] = useState(null);
  useEffect(() => {
    if (!failedUrl) return;
    if (failedUrl !== src) {
      setFailedUrl(null);
      return;
    }
    // Une couverture visitée hors ligne doit pouvoir se charger à la reconnexion.
    // L'événement online peut précéder la reconnexion du service worker.
    let timer;
    const retry = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setFailedUrl(null), 800);
    };
    window.addEventListener("online", retry);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", retry);
    };
  }, [failedUrl, src]);
  return src && failedUrl !== src ? { src, onError: () => setFailedUrl(src) } : null;
}

/* ─── Ligne liste ───────────────────────────────────────────────── */

function BookListRow({ livre, onClick, priority = false }) {
  const cover = useBookCover(livre);

  return (
    <div
      onClick={(event) => onClick(livre, event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onClick(livre, event.currentTarget);
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={`Voir le détail de ${livre.titre}`}
      className="public-list-row flex items-center gap-3 bg-biblio-card border border-white/10 rounded-xl px-3 py-2.5 cursor-pointer hover:border-biblio-accent/50 hover:bg-white/5 transition-all"
    >
      <div className="w-9 h-12 flex-shrink-0 rounded-lg overflow-hidden bg-white/5 flex items-center justify-center">
        {cover ? (
          <img
            {...cover}
            alt=""
            loading={priority ? "eager" : "lazy"}
            decoding="async"
            className="h-full w-full object-cover"
          />
        ) : (
          <BookOpen className="w-4 h-4 text-biblio-muted/30" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="font-medium text-sm text-biblio-text line-clamp-1 leading-tight">
          {livre.titre}
        </p>
        <p className="text-xs text-biblio-muted line-clamp-1 mt-0.5">
          {livre.auteur || "Auteur inconnu"}
          {livre.annee ? ` · ${livre.annee}` : ""}
        </p>
      </div>
      {livre.categorie && (
        <span className="hidden sm:inline text-[10px] text-biblio-accent/70 flex-shrink-0 max-w-[100px] truncate">
          {livre.categorie}
        </span>
      )}
      <div className="flex-shrink-0">
        <StatutBadge livre={livre} />
      </div>
    </div>
  );
}

/* ─── Carte livre ───────────────────────────────────────────────── */

function BookCard({ livre, onClick, priority = false }) {
  const cover = useBookCover(livre);

  return (
    <div
      onClick={(event) => onClick(livre, event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onClick(livre, event.currentTarget);
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={`Voir le détail de ${livre.titre}`}
      className="public-book-card flex flex-col cursor-pointer group"
    >
      {/* Couverture */}
      <div className="public-cover-stage relative flex items-center justify-center overflow-hidden">
        {cover ? (
          <img
            {...cover}
            alt={livre.titre}
            loading={priority ? "eager" : "lazy"}
            decoding="async"
            className="h-full w-full object-contain p-2 transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="public-cover-placeholder">
            <BookOpen aria-hidden="true" />
            <span>{livre.titre}</span>
            <small>Couverture indisponible</small>
          </div>
        )}
      </div>

      {/* Infos */}
      <div className="public-book-info flex-1 flex flex-col gap-1">
        <div className="mb-1 self-start">
          <StatutBadge livre={livre} />
        </div>
        <h3 className="font-semibold text-sm text-biblio-text line-clamp-2 leading-tight">
          {livre.titre}
        </h3>
        <p className="text-xs text-biblio-muted line-clamp-1">
          {livre.auteur || "Auteur inconnu"}
        </p>
        {livre.categorie && (
          <p className="text-[10px] text-biblio-accent/70 mt-auto pt-1 line-clamp-1">
            {livre.categorie}
          </p>
        )}
      </div>
    </div>
  );
}

/* ─── Modal détail livre ────────────────────────────────────────── */

function BookModal({ livre, onClose, onRestoreFocus }) {
  const cover = useBookCover(livre);
  const isPresent = useIsPresent();
  const statut = getStatut(livre);
  const c = STATUT_CONFIG[statut] ?? STATUT_CONFIG.disponible;
  const Icon = c.Icon;

  const tags = livre.tags
    ? Array.isArray(livre.tags)
      ? livre.tags
      : String(livre.tags)
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
    : [];

  const pctDispo =
    livre.exemplaires_total > 0
      ? Math.round(
          ((livre.exemplaires_disponibles ?? 0) / livre.exemplaires_total) *
            100,
        )
      : 0;

  return (
    <Dialog.Root open={isPresent} onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal forceMount>
      <Dialog.Overlay asChild>
        <m.div className="library-dialog-overlay" {...backdropMotion} />
      </Dialog.Overlay>
      <Dialog.Content asChild aria-describedby={undefined} onCloseAutoFocus={onRestoreFocus}>
        <m.div className="library-dialog" {...dialogMotion} inert={isPresent ? undefined : ""}>
        {/* Bouton fermer */}
        <Dialog.Close asChild>
        <button
          className="library-dialog-close absolute top-3 right-3 p-2 rounded-full bg-white/5 hover:bg-white/10 transition-colors z-10"
          aria-label="Fermer"
        >
          <X className="w-5 h-5 text-biblio-muted" />
        </button>
        </Dialog.Close>

        <div className="flex flex-col sm:flex-row gap-6 p-6">
          {/* Couverture */}
          <div className="flex-shrink-0 mx-auto sm:mx-0">
            <div className="w-36 h-52 sm:w-44 sm:h-64 bg-white/5 rounded-xl overflow-hidden border border-white/10 flex items-center justify-center">
              {cover ? (
                <img
                  {...cover}
                  alt={livre.titre}
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              ) : (
                <BookOpen className="w-16 h-16 text-biblio-muted/20" />
              )}
            </div>
          </div>

          {/* Détails */}
          <div className="flex-1 flex flex-col gap-4 min-w-0">
            {/* Statut pill */}
            <div
              className={`inline-flex items-center gap-2 self-start px-3 py-1.5 rounded-lg border text-sm font-medium ${c.pill}`}
            >
              <Icon className="w-4 h-4" />
              {c.label}
            </div>

            {/* Titre */}
            <div>
              <Dialog.Title asChild><h2 className="text-xl font-bold text-biblio-text leading-tight">
                {livre.titre}
              </h2></Dialog.Title>
              {livre.sous_titre && (
                <p className="text-biblio-muted mt-1 text-sm">
                  {livre.sous_titre}
                </p>
              )}
            </div>

            {/* Metadata */}
            <div className="grid grid-cols-2 gap-3">
              {livre.auteur && (
                <div className="flex items-start gap-2">
                  <User className="w-4 h-4 text-biblio-accent mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-xs text-biblio-muted">Auteur</p>
                    <p className="text-sm text-biblio-text">{livre.auteur}</p>
                  </div>
                </div>
              )}
              {livre.annee && (
                <div className="flex items-start gap-2">
                  <Calendar className="w-4 h-4 text-biblio-accent mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-xs text-biblio-muted">Année</p>
                    <p className="text-sm text-biblio-text">{livre.annee}</p>
                  </div>
                </div>
              )}
              {livre.categorie && (
                <div className="flex items-start gap-2">
                  <Tag className="w-4 h-4 text-biblio-accent mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-xs text-biblio-muted">Catégorie</p>
                    <p className="text-sm text-biblio-text">
                      {livre.categorie}
                    </p>
                  </div>
                </div>
              )}
              {livre.langue && (
                <div className="flex items-start gap-2">
                  <Globe className="w-4 h-4 text-biblio-accent mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-xs text-biblio-muted">Langue</p>
                    <p className="text-sm text-biblio-text">{livre.langue}</p>
                  </div>
                </div>
              )}
              {livre.emplacement && (
                <div className="flex items-start gap-2">
                  <BookOpen className="w-4 h-4 text-biblio-accent mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-xs text-biblio-muted">Étagère</p>
                    <p className="text-sm text-biblio-text">{shelfLabel(livre.emplacement)}</p>
                  </div>
                </div>
              )}
            </div>

            {/* Exemplaires */}
            {(livre.exemplaires_total != null ||
              livre.exemplaires_disponibles != null) && (
              <div className="bg-white/5 rounded-lg p-3 border border-white/10">
                <p className="text-xs text-biblio-muted mb-1">Exemplaires</p>
                <p className="text-sm text-biblio-text font-medium">
                  {livre.exemplaires_disponibles ?? "?"} /{" "}
                  {livre.exemplaires_total ?? "?"} disponible
                  {livre.exemplaires_disponibles !== 1 ? "s" : ""}
                </p>
                {livre.exemplaires_total > 0 && (
                  <div className="mt-2 h-1.5 bg-white/10 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-green-400 rounded-full transition-all duration-500"
                      style={{ width: `${pctDispo}%` }}
                    />
                  </div>
                )}
              </div>
            )}

            {/* ISBN */}
            {livre.isbn && (
              <p className="text-xs text-biblio-muted">ISBN : {livre.isbn}</p>
            )}
          </div>
        </div>

        {/* Résumé */}
        {(livre.resume || livre.description) && (
          <div className="px-6 pb-5 border-t border-white/5 pt-4">
            <h4 className="text-sm font-semibold text-biblio-text mb-2">
              Résumé
            </h4>
            <p className="text-sm text-biblio-muted leading-relaxed">
              {livre.resume || livre.description}
            </p>
          </div>
        )}

        {/* Tags */}
        {tags.length > 0 && (
          <div className="px-6 pb-6 flex flex-wrap gap-2">
            {tags.map((tag, i) => (
              <span
                key={i}
                className="text-xs px-2.5 py-1 bg-biblio-accent/10 text-biblio-accent rounded-full border border-biblio-accent/20"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
        </m.div>
      </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/* ─── Horaires helpers ───────────────────────────────────────────── */
/*
  Lit depuis la table "bibli_public_settings" (key/value) :
    library_hours        → JSON {"lundi":{"ouvert":true,"debut":"08:00","fin":"17:00"}, ...}
    library_is_closed    → "true" | "false"
    library_closed_message → texte libre (ou "EMPTY")
*/

// Correspondance JS getDay() → clé JSON
const JOURS_FR = [
  "dimanche",
  "lundi",
  "mardi",
  "mercredi",
  "jeudi",
  "vendredi",
  "samedi",
];
const JOURS_LONG = [
  "Dimanche",
  "Lundi",
  "Mardi",
  "Mercredi",
  "Jeudi",
  "Vendredi",
  "Samedi",
];
const JOURS_COURT = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];
const JOURS_ORDRE = [1, 2, 3, 4, 5, 6, 0]; // lundi → dimanche

function parseHeure(str) {
  if (!str) return null;
  const [h, m] = String(str).split(":").map(Number);
  return h * 60 + (m ?? 0);
}

function formatHeure(str) {
  if (!str) return "";
  const parts = String(str).split(":");
  const h = parseInt(parts[0], 10);
  const m = parts[1] ?? "00";
  return m === "00" ? `${h}h00` : `${h}h${m}`;
}

/* ─── Horaires partagés ─────────────────────────────────────────── */

function useLibraryHoursStatus() {
  const [hoursMap, setHoursMap] = useState(null); // { lundi: {ouvert,debut,fin}, ... }
  const [isClosed, setIsClosed] = useState(false);
  const [closedMsg, setClosedMsg] = useState("");
  const [now, setNow] = useState(() => new Date());
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);

  // La bibliothèque suit l'heure de Bruxelles, même si le visiteur est en voyage.
  useEffect(() => {
    let timer;
    function tick() {
      clearTimeout(timer);
      setNow(new Date());
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000));
    }
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  /* Les horaires sont relus dans la vue publique à chaque changement pertinent. */
  useEffect(() => {
    let cancelled = false;
    let revision = 0;

    const fetchAll = async () => {
      const request = ++revision;
      try {
        const { data, error } = await supabase
          .from("bibli_public_settings")
          .select("key,value")
          .in("key", HOURS_KEYS);
        if (error) throw error;

        if (!cancelled && request === revision && data) {
          setStale(false);
          const row = Object.fromEntries(data.map((r) => [r.key, r.value]));
          const practical = {
            hours: row.library_hours ?? "{}",
            isClosed: row.library_is_closed === "true",
            closedMsg: row.library_closed_message === "EMPTY" ? "" : row.library_closed_message ?? "",
          };
          writePracticalInfo(practical).catch(() => {});

          // Horaires JSON
          try {
            const parsed = JSON.parse(row.library_hours ?? "{}");
            setHoursMap(parsed);
          } catch {
            setHoursMap({});
          }

          // Fermeture exceptionnelle
          setIsClosed(practical.isClosed);

          // Message
          setClosedMsg(practical.closedMsg);
        }
      } catch {
        const cached = await readPracticalInfo().catch(() => null);
        if (cancelled || request !== revision) return;
        setStale(true);
        if (cached) {
          try { setHoursMap(JSON.parse(cached.hours || "{}")); } catch { setHoursMap({}); }
          setIsClosed(Boolean(cached.isClosed));
          setClosedMsg(cached.closedMsg || "");
        }
      } finally {
        if (!cancelled && request === revision) setLoading(false);
      }
    };

    fetchAll();
    const stop = watchPublicTable({
      topic: "public-hours-live", table: "bibli_settings", refresh: fetchAll,
      accepts: change => HOURS_KEYS.includes(change.new?.key ?? change.old?.key),
    });

    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  const { day, minutes } = libraryClock(now);
  const todayIdx = JOURS_FR.indexOf(day);
  const todayData = hoursMap?.[day];
  const open = parseHeure(todayData?.debut);
  const close = parseHeure(todayData?.fin);
  const active = !isClosed && todayData?.ouvert && open != null && close != null && close > open;
  const isOpen = Boolean(active && minutes >= open && minutes < close);
  const prochainEvenement = isOpen
    ? { type: "ferme", heure: formatHeure(todayData.fin) }
    : active && minutes < open
      ? { type: "ouvre", heure: formatHeure(todayData.debut) }
      : null;

  return {
    loading,
    stale,
    hoursMap,
    isClosed,
    closedMsg,
    todayIdx,
    isOpen,
    prochainEvenement,
  };
}


/* ─── Composant Horaires ─────────────────────────────────────────── */

function HorairesSection({ status }) {
  const {
    loading,
    hoursMap,
    isClosed,
    closedMsg,
    todayIdx,
    isOpen,
    prochainEvenement,
  } = status;
  const [collapsed, setCollapsed] = useState(false);
  const reduceMotion = useReducedMotion();

  if (loading) return <p role="status">Chargement des horaires…</p>;
  const hasHours = hoursMap && Object.keys(hoursMap).length > 0;
  if (!hasHours && !isClosed) {
    return <p role="status">Les horaires sont indisponibles pour le moment.</p>;
  }

  const fermetureExcep = isClosed;

  return (
    <section id="horaires-bibliotheque" className="mb-8 scroll-mt-24">
      <div className="bg-biblio-card border border-white/10 rounded-2xl overflow-hidden">
        {/* En-tête cliquable */}
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="w-full flex items-center justify-between px-5 py-4 hover:bg-white/5 transition-colors text-left"
          aria-expanded={!collapsed}
        >
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-biblio-accent/10 flex-shrink-0">
              <Clock className="w-4 h-4 text-biblio-accent" />
            </div>
            <span className="font-semibold text-biblio-text text-sm sm:text-base">
              Horaires d&apos;ouverture
            </span>

            {/* Badge ouvert / fermé */}
            {!fermetureExcep && (
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full flex-shrink-0 ${
                  isOpen
                    ? "bg-green-500/15 text-green-400 border border-green-500/25"
                    : "bg-red-500/15 text-red-400 border border-red-500/25"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                    isOpen ? "bg-green-400 animate-pulse" : "bg-red-400"
                  }`}
                />
                {isOpen ? "Ouvert" : "Fermé"}
                {prochainEvenement && (
                  <span className="font-normal opacity-75 hidden sm:inline">
                    &nbsp;·&nbsp;
                    {prochainEvenement.type === "ferme"
                      ? `jusqu'à ${prochainEvenement.heure}`
                      : `ouvre à ${prochainEvenement.heure}`}
                  </span>
                )}
              </span>
            )}

            {/* Badge fermeture exceptionnelle */}
            {fermetureExcep && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-red-500/15 text-red-400 border border-red-500/25 flex-shrink-0">
                <AlertTriangle className="w-3 h-3" />
                Fermé exceptionnellement
              </span>
            )}
          </div>

          <ChevronDown className={`w-4 h-4 text-biblio-muted flex-shrink-0 ml-2 transition-transform duration-300 ${collapsed ? "" : "rotate-180"}`} />
        </button>

        {/* Corps */}
        <AnimatePresence initial={false}>
        {!collapsed && (
          <m.div
            {...(reduceMotion ? {} : disclosureMotion)}
            className="overflow-hidden border-t border-white/10"
          >
            {/* Bandeau fermeture exceptionnelle */}
            {fermetureExcep && (
              <div className="flex items-start gap-3 bg-red-500/10 border-b border-red-500/20 px-5 py-4">
                <AlertTriangle className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-red-400 text-sm">
                    Fermeture exceptionnelle
                  </p>
                  {closedMsg && (
                    <p className="text-sm text-red-300/80 mt-0.5 leading-relaxed">
                      {closedMsg}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Grille 7 jours */}
            {hasHours && <div className="grid grid-cols-7 divide-x divide-white/5">
              {JOURS_ORDRE.map((jourIdx) => {
                const key = JOURS_FR[jourIdx];
                const d = hoursMap?.[key];
                const isToday = jourIdx === todayIdx;
                const ferme = !d || !d.ouvert;

                return (
                  <div
                    key={jourIdx}
                    className={`flex flex-col items-center py-4 px-0.5 sm:px-2 gap-1.5 ${
                      isToday ? "bg-biblio-accent/10" : ""
                    }`}
                  >
                    {/* Nom du jour */}
                    <span
                      className={`text-[11px] font-bold uppercase tracking-wider ${
                        isToday ? "text-biblio-accent" : "text-biblio-muted"
                      }`}
                    >
                      <span className="sm:hidden">
                        {JOURS_COURT[jourIdx].slice(0, 2)}
                      </span>
                      <span className="hidden sm:inline">
                        {JOURS_LONG[jourIdx]}
                      </span>
                    </span>

                    {/* Point indicateur du jour actuel */}
                    {isToday && (
                      <span className="w-1 h-1 rounded-full bg-biblio-accent" />
                    )}

                    {/* Plage horaire ou Fermé */}
                    {ferme ? (
                      <span className="text-[11px] text-biblio-muted/40 font-medium text-center">
                        Fermé
                      </span>
                    ) : (
                      <div className="flex flex-col items-center gap-0.5">
                        <span
                          className={`text-[11px] sm:text-xs font-semibold ${
                            isToday ? "text-biblio-text" : "text-biblio-muted"
                          }`}
                        >
                          {formatHeure(d.debut)}
                        </span>
                        <span className="w-3 h-px bg-biblio-muted/25" />
                        <span
                          className={`text-[11px] sm:text-xs font-semibold ${
                            isToday ? "text-biblio-text" : "text-biblio-muted"
                          }`}
                        >
                          {formatHeure(d.fin)}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>}
          </m.div>
        )}
        </AnimatePresence>
      </div>
    </section>
  );
}

function PublicScreen({ name, className, children }) {
  const isPresent = useIsPresent();
  const reduceMotion = useReducedMotion();

  return (
    <m.main
      className={className}
      data-page-motion={name}
      inert={isPresent ? undefined : ""}
      {...(reduceMotion ? {} : pageMotion)}
    >
      {children}
    </m.main>
  );
}

function HorairesPage({ status, onBack }) {
  return (
    <PublicScreen name="horaires" className="w-full max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 flex-1">
      <button
        type="button"
        onClick={onBack}
        className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold text-biblio-muted transition-colors hover:bg-white/10 hover:text-biblio-text"
      >
        ← Retour au catalogue
      </button>

      <div className="public-hours-heading mb-6 border-b border-white/10 pb-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-biblio-accent">
              Bibl’ESI
            </p>
            <h1 className="collection-title text-biblio-text">
              Horaires d&apos;ouverture
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-biblio-muted">
              Retrouvez les horaires de la semaine et les éventuelles fermetures exceptionnelles avant de vous déplacer.
            </p>
          </div>
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-biblio-accent/15 text-biblio-accent">
            <Clock className="h-7 w-7" />
          </div>
        </div>
      </div>

      {status.stale && status.hoursMap && <p role="status" className="mb-4 text-sm text-biblio-muted">Horaires enregistrés sur cet appareil. Ils peuvent avoir changé.</p>}
      <HorairesSection status={status} />
    </PublicScreen>
  );
}

/* ─── Pagination ────────────────────────────────────────────────── */

function Pagination({ page, totalPages, setPage }) {
  const reduceMotion = useReducedMotion();
  if (totalPages <= 1) return null;

  const goTo = (p) => {
    setPage(p);
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  };

  // Build page buttons with ellipsis: always show first, last, current ±1
  const pages = [];
  const delta = 1;
  const range = [];
  for (
    let i = Math.max(2, page - delta);
    i <= Math.min(totalPages - 1, page + delta);
    i++
  ) {
    range.push(i);
  }
  pages.push(1);
  if (range[0] > 2) pages.push("...");
  pages.push(...range);
  if (range[range.length - 1] < totalPages - 1) pages.push("...");
  if (totalPages > 1) pages.push(totalPages);

  const btnBase =
    "w-9 h-9 flex items-center justify-center rounded-lg text-sm font-medium transition-colors duration-150";
  const btnActive = "bg-biblio-accent text-white";
  const btnInactive =
    "bg-biblio-card border border-white/10 text-biblio-text hover:bg-biblio-accent/20";
  const btnDisabled = "opacity-30 pointer-events-none " + btnInactive;

  return (
    <div className="flex items-center justify-center gap-1.5 mt-8 mb-2 flex-wrap">
      <button
        className={btnBase + " " + (page === 1 ? btnDisabled : btnInactive)}
        onClick={() => goTo(page - 1)}
        disabled={page === 1}
        aria-label="Page précédente"
      >
        ‹
      </button>
      {pages.map((p, i) =>
        p === "..." ? (
          <span
            key={"ellipsis-" + i}
            className="w-9 h-9 flex items-center justify-center text-biblio-muted text-sm select-none"
          >
            …
          </span>
        ) : (
          <button
            key={p}
            onClick={() => goTo(p)}
            aria-current={p === page ? "page" : undefined}
            className={`${btnBase} ${p === page ? btnActive : btnInactive}`}
          >
            {p}
          </button>
        ),
      )}
      <button
        className={
          btnBase + " " + (page === totalPages ? btnDisabled : btnInactive)
        }
        onClick={() => goTo(page + 1)}
        disabled={page === totalPages}
        aria-label="Page suivante"
      >
        ›
      </button>
    </div>
  );
}

/* ─── App principale ────────────────────────────────────────────── */

function App() {
  const queryClient = useQueryClient();
  const reduceMotion = useReducedMotion();
  const {
    data: catalogueResult,
    isLoading: loading,
    isError: catalogueError,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ["public-catalogue"],
    queryFn: fetchPublicCatalogue,
    networkMode: "offlineFirst",
    retry: count => navigator.onLine && count < 2,
    refetchInterval: query => query.state.data?.offline || query.state.status === "error" ? 30_000 : false,
  });
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  const livres = catalogueResult?.data || EMPTY_BOOKS;
  const offlineCatalogue = Boolean(catalogueResult && (!online || catalogueResult.offline || catalogueError));
  const [recherche, setRecherche] = useState("");
  const [suggestionIndex, setSuggestionIndex] = useState(-1);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [filtres, setFiltres] = useState({
    disponibilite: "all",
    categorie: "",
    langue: "",
    annee: "",
  });
  const [tri, setTri] = useState("titre");
  const [showFilters, setShowFilters] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const livreSelectionne = selectedId && livres.find(livre => livre.id === selectedId);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [vue, setVue] = useState(() => readPreference("vue", "grille", "liste"));
  const [theme, setTheme] = useState(() => readPreference("theme", "light", "dark"));
  const [requestedPage, setPage] = useState(1);
  const [installPrompt, setInstallPrompt] = useState(null);
  const searchRef = useRef(null);
  const bookTrigger = useRef(null);
  const hoursStatus = useLibraryHoursStatus();
  const [pageView, setPageView] = useState(() =>
    window.location.hash === "#horaires" ? "horaires" : "catalogue",
  );

  const goToCatalogue = useCallback(() => {
    window.location.hash = "catalogue";
    setPageView("catalogue");
    window.scrollTo(0, 0);
  }, []);

  const goToHours = useCallback(() => {
    window.location.hash = "horaires";
    setPageView("horaires");
    window.scrollTo(0, 0);
  }, []);

  const openBook = (livre, trigger) => {
    bookTrigger.current = trigger;
    setSelectedId(livre.id);
  };

  /* ── Thème ── */
  useEffect(() => {
    if (theme === "light") {
      document.documentElement.classList.add("theme-light");
    } else {
      document.documentElement.classList.remove("theme-light");
    }
    savePreference("theme", theme);
  }, [theme]);

  /* ── Vue ── */
  useEffect(() => {
    savePreference("vue", vue);
  }, [vue]);

  /* ── PWA install prompt ── */
  useEffect(() => {
    const handler = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener("beforeinstallprompt", handler);
    const installed = () => setInstallPrompt(null);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("beforeinstallprompt", handler);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);

  /* ── Reset pagination quand les filtres changent ── */
  useEffect(() => {
    setPage(1);
  }, [recherche, filtres, tri]);

  /* ── Scroll tracker ── */
  useEffect(() => {
    const onScroll = () => setShowScrollTop(window.scrollY > 300);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  /* ── Navigation simple catalogue / horaires ── */
  useEffect(() => {
    const onHashChange = () => {
      setSelectedId(null);
      setShowSuggestions(false);
      setPageView(window.location.hash === "#horaires" ? "horaires" : "catalogue");
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  /* ── Catalogue live : Query gère le cache, Realtime invalide la requête ── */
  useEffect(() => watchPublicTable({
    topic: "public-books-live", table: "bibli_livres", broadcast: "catalogue_changed",
    refresh: () => queryClient.invalidateQueries({ queryKey: ["public-catalogue"] }),
  }), [queryClient]);


  /* ── Valeurs uniques pour les selects de filtres ── */
  const categories = useMemo(
    () => [...new Set(livres.map((l) => l.categorie).filter(Boolean))].sort(),
    [livres],
  );
  const langues = useMemo(
    () => [...new Set(livres.map((l) => l.langue).filter(Boolean))].sort(),
    [livres],
  );
  const annees = useMemo(
    () =>
      [...new Set(livres.map((l) => l.annee).filter(Boolean))].sort(
        (a, b) => b - a,
      ),
    [livres],
  );

  /* ── Filtrage + tri ── */
  const index = useMemo(() => indexCatalogue(livres), [livres]);
  const livresFiltres = useMemo(
    () => searchCatalogue(index, recherche, filtres, tri),
    [index, recherche, filtres, tri],
  );
  const suggestions = recherche.trim().length >= 2 ? livresFiltres.slice(0, 6) : EMPTY_BOOKS;
  const expanded = showSuggestions && suggestions.length > 0;
  const activeOption = expanded && suggestions[suggestionIndex];

  function chooseSuggestion(book) {
    setRecherche(book.titre);
    setShowSuggestions(false);
    setSuggestionIndex(-1);
  }

  function onSearchKeyDown(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" || event.key === "Enter") {
      if (event.key === "Enter" && activeOption) chooseSuggestion(activeOption);
      setShowSuggestions(false);
      setSuggestionIndex(-1);
    } else if (suggestions.length && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      const direction = event.key === "ArrowUp" ? -1 : 1;
      const start = activeOption ? suggestionIndex : direction === 1 ? -1 : 0;
      const next = (start + direction + suggestions.length) % suggestions.length;
      setShowSuggestions(true);
      setSuggestionIndex(next);
      requestAnimationFrame(() => document.getElementById(`suggestion-${next}`)?.scrollIntoView({ block: "nearest" }));
    }
  }

  const hasActiveFilters =
    filtres.disponibilite !== "all" ||
    filtres.categorie ||
    filtres.langue ||
    filtres.annee;

  const livresDisponibles = useMemo(() => livresFiltres.reduce(
    (total, livre) => total + Number(getStatut(livre) === "disponible"), 0,
  ), [livresFiltres]);

  const totalPages = Math.ceil(livresFiltres.length / PAGE_SIZE) || 1;
  const page = Math.min(requestedPage, totalPages);
  useEffect(() => {
    if (requestedPage > totalPages) setPage(totalPages);
  }, [requestedPage, totalPages]);
  const livresAffiches = useMemo(
    () => livresFiltres.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [livresFiltres, page],
  );
  const resultsKey = JSON.stringify([vue, page, loading, livresAffiches.map((livre) => livre.id)]);

  const handleInstall = useCallback(async () => {
    if (!installPrompt) return;
    setInstallPrompt(null);
    try {
      await installPrompt.prompt();
    } catch (error) {
      console.warn("Installation indisponible", error);
    }
  }, [installPrompt]);

  const resetFilters = () =>
    setFiltres({ disponibilite: "all", categorie: "", langue: "", annee: "" });

  /* ── Render ── */
  return (
    <div className="public-shell min-h-dvh overflow-x-hidden flex flex-col">
      {offlineCatalogue && pageView === "catalogue" && (
        <div className="bg-amber-500/15 border-b border-amber-400/30 px-4 py-2 text-center text-xs font-medium text-amber-200" role="status">
          Mode hors connexion : catalogue enregistré sur cet appareil. Les données peuvent être anciennes.
        </div>
      )}
      {/* ── Header ── */}
      <header className="public-header border-b border-white/10 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3">
          <div className="public-masthead flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={goToCatalogue}
              className="public-brand flex min-w-0 items-center gap-3 text-left"
              aria-label="Retour au catalogue Bibl'ESI"
            >
              <img
                src={theme === "light" ? "/images/brand/logo-light.png" : "/images/brand/logo-dark.png"}
                alt="Bibl'ESI"
                className="h-9 w-auto flex-shrink-0 sm:h-10"
              />
              <span className="block min-w-0">
                <span className="public-brand-name block truncate text-biblio-text">
                  Bibl’ESI
                </span>
                <span className="public-brand-subtitle block truncate">
                  Bibliothèque étudiante · ESI
                </span>
              </span>
            </button>

            <div className="flex items-center gap-2">
              <div className="public-nav hidden sm:flex">
                <button
                  type="button"
                  onClick={goToCatalogue}
                  aria-current={pageView === "catalogue" ? "page" : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                    pageView === "catalogue"
                      ? "bg-biblio-accent text-white shadow-sm"
                      : "text-biblio-muted hover:bg-white/10 hover:text-biblio-text"
                  }`}
                >
                  <BookOpen className="h-4 w-4" />
                  Catalogue
                </button>
                <button
                  type="button"
                  onClick={goToHours}
                  aria-current={pageView === "horaires" ? "page" : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                    pageView === "horaires"
                      ? "bg-biblio-accent text-white shadow-sm"
                      : "text-biblio-muted hover:bg-white/10 hover:text-biblio-text"
                  }`}
                >
                  <Clock className="h-4 w-4" />
                  Horaires
                </button>
              </div>

              <button
                type="button"
                onClick={pageView === "horaires" ? goToCatalogue : goToHours}
                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border text-sm font-medium transition-colors sm:hidden ${
                  pageView === "horaires"
                    ? "bg-biblio-accent border-biblio-accent text-white"
                    : "bg-white/5 border-white/10 text-biblio-muted hover:text-biblio-text hover:bg-white/10"
                }`}
                aria-label={pageView === "horaires" ? "Voir le catalogue" : "Voir les horaires"}
              >
                <Clock className="w-4 h-4" />
              </button>

              {/* Thème clair / sombre */}
              <button
                onClick={() =>
                  setTheme((t) => (t === "dark" ? "light" : "dark"))
                }
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/5 border border-white/10 text-biblio-muted hover:text-biblio-text hover:bg-white/10 transition-colors flex-shrink-0"
                aria-label="Basculer le thème"
              >
                {theme === "dark" ? (
                  <Sun className="w-4 h-4" />
                ) : (
                  <Moon className="w-4 h-4" />
                )}
              </button>

              {/* Installer l'appli (PWA) */}
              {installPrompt && (
                <button
                  onClick={handleInstall}
                  className="hidden items-center gap-1.5 rounded-xl bg-biblio-accent px-3 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-biblio-accent-hover sm:inline-flex"
                  aria-label="Installer l'application"
                >
                  <Download className="w-4 h-4" />
                  Installer
                </button>
              )}
            </div>
          </div>

          {/* Barre catalogue : recherche + filtres + tri */}
          <AnimatePresence initial={false}>
          {pageView === "catalogue" && (
          <m.div key="catalogue-intro" {...(reduceMotion ? {} : pageMotion)}>
            <section className="public-hero" aria-label="Bienvenue à la bibliothèque">
              <div>
                <p className="library-eyebrow">Bibliothèque étudiante · ESI</p>
                <h1>À chaque envie,<br /><em>un nouveau livre.</em></h1>
                <p>Le catalogue de Bibl’ESI, à portée de main.<br />Explorez les ouvrages et retrouvez votre prochaine lecture.</p>
              </div>
              {!offlineCatalogue && !catalogueError && catalogueResult && (
                <div className="public-hero-index"><span className="library-live-dot" aria-hidden="true" /><span>Disponibilités mises à jour en direct</span></div>
              )}
            </section>
                <div className="public-controls mt-3 flex w-full flex-col gap-2 sm:flex-row sm:items-center">
                  {/* Recherche avec autocomplete */}
                  <div className="relative min-w-0 flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-biblio-muted pointer-events-none" />
                    <input
                      type="text"
                      role="combobox"
                      aria-expanded={expanded}
                      aria-autocomplete="list"
                      aria-controls={expanded ? "book-suggestions" : undefined}
                      aria-activedescendant={activeOption ? `suggestion-${suggestionIndex}` : undefined}
                      name="recherche"
                      autoComplete="off"
                      ref={searchRef}
                      value={recherche}
                      onKeyDown={onSearchKeyDown}
                      onChange={(e) => {
                        setRecherche(e.target.value);
                        setShowSuggestions(true);
                        setSuggestionIndex(-1);
                      }}
                      onFocus={() => setShowSuggestions(true)}
                      onBlur={() => {
                        setShowSuggestions(false);
                        setSuggestionIndex(-1);
                      }}
                      placeholder="Titre, auteur, ISBN…"
                      aria-label="Rechercher un livre"
                      className="w-full bg-white/5 border border-white/10 rounded-lg pl-9 pr-9 py-2.5 text-biblio-text placeholder-biblio-muted focus:outline-none focus:ring-2 focus:ring-biblio-accent text-sm"
                    />
                    {recherche && (
                      <button
                        onClick={() => {
                          setRecherche("");
                          searchRef.current?.focus();
                        }}
                        className="absolute right-1 top-1/2 -translate-y-1/2 grid place-items-center w-10 h-10 text-biblio-muted hover:text-biblio-text transition-colors"
                        aria-label="Effacer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                    {/* Dropdown suggestions */}
                    <AnimatePresence>
                    {expanded && (
                      <m.div
                        id="book-suggestions"
                        role="listbox"
                        aria-label="Suggestions de livres"
                        {...popoverMotion}
                        className="absolute top-full left-0 right-0 mt-1 bg-biblio-card border border-white/10 rounded-xl shadow-2xl z-50 overflow-y-auto max-h-[45dvh]"
                      >
                        {suggestions.map((s, index) => (
                          <div
                            key={s.id}
                            id={`suggestion-${index}`}
                            role="option"
                            aria-selected={index === suggestionIndex}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => chooseSuggestion(s)}
                            className="w-full text-left px-4 py-2.5 cursor-pointer transition-colors border-b border-white/5 last:border-0"
                          >
                            <p className="text-sm text-biblio-text leading-tight">
                              {s.titre}
                            </p>
                            {s.auteur && (
                              <p className="text-xs text-biblio-muted">
                                {s.auteur}
                              </p>
                            )}
                          </div>
                        ))}
                      </m.div>
                    )}
                    </AnimatePresence>
                  </div>

                  {/* Bouton filtres */}
                  <button
                    onClick={() => setShowFilters(!showFilters)}
                    className={`flex items-center gap-1.5 px-3 py-2.5 rounded-lg border text-sm font-medium transition-colors flex-shrink-0 ${
                      showFilters || hasActiveFilters
                        ? "bg-biblio-accent border-biblio-accent text-white"
                        : "bg-white/5 border-white/10 text-biblio-muted hover:text-biblio-text hover:bg-white/10"
                    }`}
                    aria-label="Filtres"
                    aria-expanded={showFilters}
                    aria-controls="catalogue-filtres"
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                    <span className="hidden sm:inline">Filtres</span>
                    {hasActiveFilters && (
                      <span className="w-2 h-2 bg-white rounded-full" />
                    )}
                  </button>

                  {/* Tri */}
                  <div className="relative flex-shrink-0">
                    <select
                      aria-label="Trier les ouvrages"
                      value={tri}
                      onChange={(e) => setTri(e.target.value)}
                      className="appearance-none bg-white/5 border border-white/10 rounded-lg pl-3 pr-8 py-2.5 text-biblio-text text-sm focus:outline-none focus:ring-2 focus:ring-biblio-accent cursor-pointer"
                    >
                      <option value="titre">A → Z</option>
                      <option value="auteur">Auteur</option>
                      <option value="annee">Parution</option>
                      <option value="ajout">Ajouts récents</option>
                    </select>
                    <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-biblio-muted pointer-events-none" />
                  </div>
                </div>
          </m.div>
          )}
          </AnimatePresence>
        </div>

        {/* ── Panneau filtres ── */}
        <AnimatePresence>
        {pageView === "catalogue" && showFilters && (
          <m.div
            {...(reduceMotion ? {} : disclosureMotion)}
            id="catalogue-filtres"
            className="overflow-hidden border-t border-white/10 bg-biblio-bg/60 backdrop-blur-sm"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4">
              <div className="flex flex-wrap gap-4 items-end">
                {/* Disponibilité */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-biblio-muted font-semibold uppercase tracking-wider">
                    Disponibilité
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { val: "all", label: "Tous" },
                      ...Object.entries(STATUT_CONFIG).map(([val, { label }]) => ({ val, label })),
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        aria-pressed={filtres.disponibilite === opt.val}
                        onClick={() =>
                          setFiltres((f) => ({
                            ...f,
                            disponibilite: opt.val,
                          }))
                        }
                        className={`text-xs px-3 py-1.5 rounded-full border transition-colors font-medium ${
                          filtres.disponibilite === opt.val
                            ? "bg-biblio-accent border-biblio-accent text-white"
                            : "bg-white/5 border-white/10 text-biblio-muted hover:text-biblio-text hover:border-white/20"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Catégorie */}
                {categories.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="filter-category" className="text-xs text-biblio-muted font-semibold uppercase tracking-wider">
                      Catégorie
                    </label>
                    <select
                      id="filter-category"
                      value={filtres.categorie}
                      onChange={(e) =>
                        setFiltres((f) => ({
                          ...f,
                          categorie: e.target.value,
                        }))
                      }
                      className="biblio-select"
                    >
                      <option value="">Toutes</option>
                      {categories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Langue */}
                {langues.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="filter-language" className="text-xs text-biblio-muted font-semibold uppercase tracking-wider">
                      Langue
                    </label>
                    <select
                      id="filter-language"
                      value={filtres.langue}
                      onChange={(e) =>
                        setFiltres((f) => ({ ...f, langue: e.target.value }))
                      }
                      className="biblio-select"
                    >
                      <option value="">Toutes</option>
                      {langues.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Année */}
                {annees.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="filter-year" className="text-xs text-biblio-muted font-semibold uppercase tracking-wider">
                      Année
                    </label>
                    <select
                      id="filter-year"
                      value={filtres.annee}
                      onChange={(e) =>
                        setFiltres((f) => ({ ...f, annee: e.target.value }))
                      }
                      className="biblio-select"
                    >
                      <option value="">Toutes</option>
                      {annees.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Reset */}
                {hasActiveFilters && (
                  <button
                    onClick={resetFilters}
                    className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20 transition-colors font-medium"
                  >
                    <X className="w-3 h-3" />
                    Réinitialiser
                  </button>
                )}
              </div>
            </div>
          </m.div>
        )}
        </AnimatePresence>
      </header>

      {/* ── Contenu principal ── */}
      <AnimatePresence mode="wait" initial={false}>
      {pageView === "horaires" ? (
        <HorairesPage key="horaires" status={hoursStatus} onBack={goToCatalogue} />
      ) : (
      <PublicScreen key="catalogue" name="catalogue" className="public-main w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-28 flex-1">
        {categories.length > 0 && !recherche && !hasActiveFilters && (
          <section className="public-explore mb-6" aria-label="Explorer le catalogue par catégorie">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-biblio-text">Explorer le catalogue</p>
                <p className="mt-0.5 text-xs text-biblio-muted">Choisissez un thème pour affiner votre recherche.</p>
              </div>
              <span className="hidden text-xs font-medium text-biblio-muted sm:block">{livres.length} titres</span>
            </div>
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
              {categories.slice(0, 10).map((categorie) => (
                <button
                  key={categorie}
                  type="button"
                  onClick={() => setFiltres((f) => ({ ...f, categorie }))}
                  className="public-category-chip"
                >
                  <Tag className="h-3.5 w-3.5" />
                  <span>{categorie}</span>
                </button>
              ))}
              <button type="button" className="public-all-themes sm:hidden" onClick={() => {
                setShowFilters(true);
                requestAnimationFrame(() => document.querySelector('[aria-label="Filtres"]')?.scrollIntoView({ block: "center", behavior: "auto" }));
              }}>Tous les thèmes →</button>
            </div>
          </section>
        )}
        {/* Compteur + toggle grille/liste */}
        <div className="public-catalogue-heading flex items-center justify-between gap-2 mb-5">
          <div>
          <h2 className="collection-title">{recherche || hasActiveFilters ? "Votre recherche" : "La collection"}</h2>
          <div className="flex items-center gap-2 text-biblio-muted text-sm min-w-0">
            <BookOpen className="w-4 h-4 flex-shrink-0" />
            <span className="truncate" aria-live="polite" aria-atomic="true">
              <span className="text-biblio-text font-medium">
                {livresFiltres.length}
              </span>{" "}
              livre{livresFiltres.length !== 1 ? "s" : ""}
              {recherche && ` pour "${recherche}"`}
              {livresFiltres.length > 0 && (
                <span className="ml-2 text-biblio-muted/60">
                  ·{" "}
                  <span className="text-green-400 font-medium">
                    {livresDisponibles}
                  </span>{" "}
                  disponible{livresDisponibles !== 1 ? "s" : ""}
                </span>
              )}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-biblio-accent/30 bg-biblio-accent/10 px-2 py-1 text-xs font-semibold text-biblio-accent transition-colors hover:bg-biblio-accent hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
                Effacer le filtre
              </button>
            )}
          </div>
          {/* Toggle vue */}
          </div>
          <div className="flex gap-1 bg-white/5 border border-white/10 rounded-lg p-1 flex-shrink-0">
            <button
              onClick={() => setVue("grille")}
              className={`p-1.5 rounded-md transition-colors ${
                vue === "grille"
                  ? "bg-biblio-accent text-white"
                  : "text-biblio-muted hover:text-biblio-text"
              }`}
              aria-label="Vue grille"
              aria-pressed={vue === "grille"}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              onClick={() => setVue("liste")}
              className={`p-1.5 rounded-md transition-colors ${
                vue === "liste"
                  ? "bg-biblio-accent text-white"
                  : "text-biblio-muted hover:text-biblio-text"
              }`}
              aria-label="Vue liste"
              aria-pressed={vue === "liste"}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>

        <m.div key={resultsKey} {...(reduceMotion ? {} : resultsMotion)}>
        {/* Chargement — skeletons adaptés à la vue */}
        {loading ? (
          vue === "grille" ? (
            <div className="public-book-grid">
              {Array.from({ length: 12 }).map((_, i) => (
                <BookCardSkeleton key={i} />
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {Array.from({ length: 10 }).map((_, i) => (
                <BookListRowSkeleton key={i} />
              ))}
            </div>
          )
        ) : catalogueError && !catalogueResult ? (
          <div className="min-h-[42vh] text-center py-20" role="alert">
            <p>Le catalogue est temporairement indisponible. Vérifiez votre connexion.</p>
            <button type="button" className="mt-4 rounded-lg px-4 py-3 bg-biblio-accent text-white" disabled={isFetching} onClick={() => refetch()}>
              Réessayer
            </button>
          </div>
        ) : livresFiltres.length === 0 ? (
          <div className="min-h-[42vh] text-center py-20 flex flex-col items-center justify-center gap-4">
            <BookOpen className="w-14 h-14 text-biblio-muted/20" />
            <div>
              <p className="font-medium text-biblio-text mb-1">
                Aucun livre trouvé
              </p>
              <p className="text-sm text-biblio-muted">
                {recherche || hasActiveFilters
                  ? "Essayez de modifier vos filtres ou votre recherche."
                  : "Le catalogue est vide pour le moment."}
              </p>
            </div>
            {(recherche || hasActiveFilters) && (
              <button
                onClick={() => {
                  setRecherche("");
                  resetFilters();
                }}
                className="text-sm text-biblio-accent hover:underline"
              >
                Effacer les filtres
              </button>
            )}
          </div>
        ) : vue === "grille" ? (
            <div className="public-book-grid">
              {livresAffiches.map((livre, index) => (
                <BookCard
                  key={livre.id}
                  livre={livre}
                  priority={index < 6}
                  onClick={openBook}
                />
              ))}
            </div>
        ) : (
            <div className="flex flex-col gap-2">
              {livresAffiches.map((livre, index) => (
                <BookListRow
                  key={livre.id}
                  livre={livre}
                  priority={index < 8}
                  onClick={openBook}
                />
              ))}
            </div>
        )}
        </m.div>
        {!loading && livresFiltres.length > 0 && (
          <Pagination page={page} totalPages={totalPages} setPage={setPage} />
        )}
      </PublicScreen>
      )}
      </AnimatePresence>

      {/* Footer */}
      <footer className="public-footer border-t border-white/10 py-8 mt-auto">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <p className="text-center text-xs text-biblio-muted">
            Bibl’ESI — Bibliothèque étudiante de l’ESI
          </p>
          <span className="public-footer-note">Lire. Comprendre. Partager.</span>
        </div>
      </footer>


      {/* Scroll to top */}
      <AnimatePresence initial={false}>
      {showScrollTop && (
        <m.button
          {...popoverMotion}
          onClick={() => window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" })}
          className="fixed bottom-6 right-6 z-40 p-3 rounded-full bg-biblio-accent hover:bg-biblio-accent-hover text-white shadow-lg"
          aria-label="Remonter en haut"
        >
          <ArrowUp className="w-5 h-5" />
        </m.button>
      )}
      </AnimatePresence>

      {/* Modal détail */}
      <AnimatePresence>
      {livreSelectionne && (
        <BookModal
          key={livreSelectionne.id}
          livre={livreSelectionne}
          onClose={() => setSelectedId(null)}
          onRestoreFocus={(event) => {
            event.preventDefault();
            if (bookTrigger.current?.isConnected) bookTrigger.current.focus({ preventScroll: true });
          }}
        />
      )}
      </AnimatePresence>
    </div>
  );
}

export default App;

if (import.meta.env.DEV) {
  const book = PropTypes.shape({
    id: PropTypes.string.isRequired,
    titre: PropTypes.string.isRequired,
    sous_titre: PropTypes.string,
    auteur: PropTypes.string,
    categorie: PropTypes.string,
    couverture_url: PropTypes.string,
    annee: PropTypes.number,
    isbn: PropTypes.string,
    langue: PropTypes.string,
    emplacement: PropTypes.string,
    description: PropTypes.string,
    tags: PropTypes.oneOfType([PropTypes.arrayOf(PropTypes.string), PropTypes.string]),
    resume: PropTypes.string,
    statut: PropTypes.string,
    disponible: PropTypes.bool,
    exemplaires_total: PropTypes.number,
    exemplaires_disponibles: PropTypes.number,
  }).isRequired;
  const bookCard = { livre: book, onClick: PropTypes.func.isRequired, priority: PropTypes.bool };
  const day = PropTypes.shape({
    ouvert: PropTypes.bool,
    debut: PropTypes.string,
    fin: PropTypes.string,
  });
  const hoursStatus = PropTypes.shape({
    loading: PropTypes.bool.isRequired,
    stale: PropTypes.bool.isRequired,
    isClosed: PropTypes.bool.isRequired,
    isOpen: PropTypes.bool.isRequired,
    closedMsg: PropTypes.string,
    hoursMap: PropTypes.objectOf(day),
    todayIdx: PropTypes.number.isRequired,
    prochainEvenement: PropTypes.shape({
      type: PropTypes.oneOf(["ouvre", "ferme"]),
      heure: PropTypes.string,
    }),
  }).isRequired;

  StatutBadge.propTypes = { livre: book };
  BookListRow.propTypes = bookCard;
  BookCard.propTypes = bookCard;
  BookModal.propTypes = { livre: book, onClose: PropTypes.func.isRequired, onRestoreFocus: PropTypes.func };
  HorairesSection.propTypes = { status: hoursStatus };
  HorairesPage.propTypes = { status: hoursStatus, onBack: PropTypes.func.isRequired };
  PublicScreen.propTypes = { name: PropTypes.string.isRequired, className: PropTypes.string, children: PropTypes.node };
  Pagination.propTypes = { page: PropTypes.number.isRequired, totalPages: PropTypes.number.isRequired, setPage: PropTypes.func.isRequired };
}
