// Le premier onglet peut avoir installé le service worker lui-même. Dans ce
// cas Workbox ne marque pas toujours le contrôleur suivant comme une mise à jour.
export function updateAttempt(container, reload, onFailure) {
  let active = true;
  const clear = () => {
    active = false;
    clearTimeout(timer);
    container.removeEventListener("controllerchange", confirm);
  };
  const confirm = () => {
    if (!active || !container.controller) return;
    clear();
    reload();
  };
  const fail = () => {
    if (!active) return;
    clear();
    onFailure();
  };
  const timer = setTimeout(fail, 15_000);
  container.addEventListener("controllerchange", confirm);
  return { confirm, fail, cancel: clear };
}
