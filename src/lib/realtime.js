import { supabase } from "./supabase";

/** Un seul rafraîchissement à la fois, même pendant une série de modifications. */
export function watchPublicTable({ topic, table, accepts, broadcast, refresh }) {
  let active = true;
  let connected = false;
  let fetching = false;
  let pending = false;
  let timer;
  let channel;

  const schedule = () => {
    if (!active) return;
    pending = true;
    if (timer || fetching) return;
    timer = setTimeout(async () => {
      timer = undefined;
      pending = false;
      fetching = true;
      try {
        await refresh();
      } finally {
        fetching = false;
        if (pending) schedule();
      }
    }, 60);
  };
  // StrictMode monte puis démonte une première fois l'application en développement.
  const start = setTimeout(() => {
    channel = supabase.channel(topic)
      .on("postgres_changes", { event: "*", schema: "public", table }, change => {
        if (!accepts || accepts(change)) schedule();
      });
    if (broadcast) channel.on("broadcast", { event: broadcast }, schedule);
    channel.subscribe(status => {
      connected = status === "SUBSCRIBED";
      if (connected) schedule();
    });
  }, 0);

  const catchUp = () => {
    if (document.visibilityState === "visible" && navigator.onLine) schedule();
  };
  const fallback = setInterval(() => {
    if (!connected) catchUp();
  }, 30_000);
  document.addEventListener("visibilitychange", catchUp);
  window.addEventListener("online", catchUp);
  return () => {
    active = false;
    clearTimeout(start);
    clearTimeout(timer);
    clearInterval(fallback);
    document.removeEventListener("visibilitychange", catchUp);
    window.removeEventListener("online", catchUp);
    if (channel) supabase.removeChannel(channel);
  };
}
