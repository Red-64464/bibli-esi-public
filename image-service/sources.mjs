// The URL is derived from a provider identifier, never supplied by the caller.
export function sourceFor(path) {
  if (!path?.startsWith("/covers/v1/")) return null;
  if (path.includes("..") || path.includes("%") || path.includes("\\") || path.includes("#")) return null;
  const url = new URL(path, "http://localhost");
  if ([...url.searchParams.keys()].some(k => k !== "isbn")) return null;
  const isbn = url.searchParams.get("isbn") || "";
  if (isbn && !/^(?:\d{9}[\dX]|\d{13})$/.test(isbn)) return null;
  let match = url.pathname.match(/^\/covers\/v1\/ol\/(\d{1,12})\.webp$/);
  if (match) return { key: `ol-${match[1]}`, urls: [`https://covers.openlibrary.org/b/id/${match[1]}-L.jpg?default=false`] };
  match = url.pathname.match(/^\/covers\/v1\/isbn\/(\d{9}[\dX]|\d{13})\.webp$/);
  if (match) return { key: "isbn-" + match[1], urls: ["https://covers.openlibrary.org/b/isbn/" + match[1] + "-L.jpg?default=false"] };
  match = url.pathname.match(/^\/covers\/v1\/bnf\/(cb[a-zA-Z0-9]{1,20})\.webp$/);
  if (match) return {
    key: `bnf-${match[1]}${isbn ? `-${isbn}` : ""}`,
    urls: [
      `https://catalogue.bnf.fr/couverture?appName=NE&idArk=ark:/12148/${match[1]}&couverture=1`,
      ...(isbn ? [`https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`] : []),
    ],
  };
  match = url.pathname.match(/^\/covers\/v1\/google\/([a-zA-Z0-9_-]{1,32})\.webp$/);
  if (match) return { key: "google-" + match[1], urls: ["https://books.google.com/books/content?id=" + match[1] + "&printsec=frontcover&img=1&zoom=1&source=gbs_api"] };
  match = url.pathname.match(/^\/covers\/v1\/document\/(\d{1,15})-([0-9a-f]{10})\.webp$/);
  if (match) return { key: "document-" + match[1] + "-" + match[2], urls: ["https://imgv2-1-f.scribdassets.com/img/document/" + match[1] + "/original/" + match[2] + "/1?v=1"] };
  match = url.pathname.match(/^\/covers\/v1\/storage\/((?:[a-zA-Z0-9_-]{1,45}\/)?[a-zA-Z0-9_-]{1,120}\.(?:jpg|jpeg|png|webp))\.webp$/);
  if (match) return { key: `storage-${match[1].replace("/", "~")}`, urls: [`https://supabase.75.119.140.201.nip.io/storage/v1/object/public/bibli-covers/${match[1]}`] };
  return null;
}

export function allowedSource(value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
  if (url.hostname === "supabase.75.119.140.201.nip.io") return url.pathname.startsWith("/storage/v1/object/public/bibli-covers/");
  return ["books.google.com", "books.googleusercontent.com", "imgv2-1-f.scribdassets.com", "covers.openlibrary.org", "catalogue.bnf.fr", "archive.org"].includes(url.hostname)
    || /^ia\d+\.(?:us\.)?archive\.org$/.test(url.hostname);
}
