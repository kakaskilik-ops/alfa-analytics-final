/* Self-hosted recovery runs before the module graph. Never touches Auth storage or credentials. */
(() => {
  const key = "alfa-asset-recovery-at";
  let recovering = false;
  const moduleError = (value) =>
    /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\w-]+ failed|Unable to preload CSS/i.test(
      String(value?.message ?? value ?? ""),
    );
  const recover = () => {
    if (recovering || navigator.onLine === false) return false;
    try {
      const previous = Number(sessionStorage.getItem(key) ?? 0);
      if (Date.now() - previous < 300000) return false;
      sessionStorage.setItem(key, String(Date.now()));
    } catch {
      return false;
    } // No reliable persistent guard: require a manual retry.
    recovering = true;
    const url = new URL(location.href);
    url.searchParams.set("__release", String(Date.now()));
    location.replace(url.href); // Retain route and owner session; at most once in five minutes.
    return true;
  };
  window.addEventListener("vite:preloadError", (event) => {
    if (recover()) event.preventDefault();
  });
  window.addEventListener("unhandledrejection", (event) => {
    if (moduleError(event.reason) && recover()) event.preventDefault();
  });
  window.addEventListener(
    "error",
    (event) => {
      const target = event.target;
      if (
        target instanceof HTMLScriptElement &&
        target.src.startsWith(location.origin + "/assets/")
      )
        recover();
    },
    true,
  );
})();
