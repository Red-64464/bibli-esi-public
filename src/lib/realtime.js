/** Une seule connexion visible, un seul rechargement pour une rafale de changements. */
export function watchCatalogue({ currentVersion, refresh, setLive }) {
  let stream, timer, expected, retries = 0, fetching = false, disposed = false, queued = false;
  const visible = () => !disposed && document.visibilityState === "visible" && navigator.onLine;
  const schedule = (delay = 100, eventOnly = false) => {
    if (!visible()) return;
    if (fetching) { queued = true; return; }
    if (timer) return;
    timer = setTimeout(async () => {
      timer = undefined;
      if (!visible() || (eventOnly && expected === currentVersion())) return;
      fetching = true;
      try { await refresh(); } catch { setLive(false); } finally {
        fetching = false;
        // Une requête déjà lancée peut rendre la version précédente.
        if (queued) { queued = false; schedule(); }
        else if (expected && expected !== currentVersion() && retries < 3) schedule(500 * 2 ** retries++, true);
      }
    }, delay);
  };
  const disconnect = () => {
    stream?.close();
    stream = undefined;
    expected = undefined;
    setLive(false);
  };
  const connect = event => {
    if (!visible()) { disconnect(); return; }
    if (stream) return;
    if (!window.EventSource) {
      // La première lecture est déjà lancée par React Query.
      if (event) schedule();
      return;
    }
    stream = new EventSource("/api/v1/events");
    stream.onmessage = event => {
      if (event.target !== stream) return;
      setLive(true);
      expected = event.data;
      retries = 0;
      if (expected !== currentVersion()) schedule(100, true);
    };
    stream.onerror = () => {
      if (stream?.readyState === EventSource.CLOSED) disconnect();
      else setLive(false);
    };
  };
  const start = setTimeout(connect, 0);
  const fallback = setInterval(() => {
    if (!visible()) return;
    if (stream?.readyState !== window.EventSource?.OPEN || !stream || (expected && currentVersion() !== expected)) {
      schedule();
      if (!stream) connect();
    }
  }, 30_000);
  document.addEventListener("visibilitychange", connect);
  window.addEventListener("online", connect);
  window.addEventListener("offline", disconnect);
  return () => {
    disposed = true;
    clearTimeout(start);
    clearTimeout(timer);
    clearInterval(fallback);
    document.removeEventListener("visibilitychange", connect);
    window.removeEventListener("online", connect);
    window.removeEventListener("offline", disconnect);
    stream?.close();
    stream = undefined;
  };
}
