// Un module partagé par le démarrage et le catalogue lance la lecture pendant
// le chargement de React. Le premier affichage reprend la même promesse.
function download() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  const body = fetch("/api/v1/catalogue", { credentials: "omit", signal: controller.signal })
    .then(response => {
      if (!response.ok) throw new Error("Catalogue indisponible");
      return response.json();
    })
    .finally(() => clearTimeout(timer));
  return { body, controller };
}

let first = import.meta.env.PROD ? download() : null;
// Une panne peut précéder le chargement de l'interface. La promesse d'origine
// reste rejetée pour permettre alors à l'application de lire son cache local.
first?.body.catch(() => {});

export async function readSnapshot(signal) {
  signal.throwIfAborted();
  const { body, controller } = first || download();
  first = null;
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await body;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
