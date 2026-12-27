export function coverUrl(livre) {
  if (!livre.couverture_url) return "";
  try {
    const url = new URL(livre.couverture_url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return "";
    const googleId = url.searchParams.get("id");
    if (["books.google.com", "books.googleusercontent.com"].includes(url.hostname) && url.pathname === "/books/content" && googleId && /^[a-zA-Z0-9_-]{1,32}$/.test(googleId)) {
      return "/covers/v1/google/" + googleId + ".webp";
    }
    const document = url.pathname.match(/^\/img\/document\/(\d{1,15})\/original\/([0-9a-f]{10})\/1$/);
    if (url.hostname === "imgv2-1-f.scribdassets.com" && document) return "/covers/v1/document/" + document[1] + "-" + document[2] + ".webp";
    let match = url.pathname.match(/^\/b\/id\/(\d{1,12})-[LMS]\.jpg$/);
    if (url.hostname === "covers.openlibrary.org" && match) return `/covers/v1/ol/${match[1]}.webp`;
    match = url.pathname.match(/^\/b\/isbn\/(\d{9}[\dX]|\d{13})-[LMS]\.jpg$/i);
    if (url.hostname === "covers.openlibrary.org" && match) return "/covers/v1/isbn/" + match[1].toUpperCase() + ".webp";
    match = (url.searchParams.get("idArk") || "").match(/^ark:\/12148\/(cb[a-zA-Z0-9]{1,20})$/);
    if (url.hostname === "catalogue.bnf.fr" && url.pathname === "/couverture" && match) {
      const isbn = String(livre.isbn || "").replace(/[\s-]/g, "").toUpperCase();
      return `/covers/v1/bnf/${match[1]}.webp${/^(?:\d{9}[\dX]|\d{13})$/.test(isbn) ? `?isbn=${isbn}` : ""}`;
    }
    match = url.pathname.match(/^\/storage\/v1\/object\/public\/bibli-covers\/((?:[a-zA-Z0-9_-]{1,45}\/)?[a-zA-Z0-9_-]{1,120}\.(?:jpg|jpeg|png|webp))$/);
    if (url.hostname === "supabase.75.119.140.201.nip.io" && match) return `/covers/v1/storage/${match[1]}.webp`;
    return "";
  } catch { return ""; }
}
