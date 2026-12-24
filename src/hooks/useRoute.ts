import { useEffect, useState } from "react";
import { parseRoute, studioUrl, type Route } from "../lib/studio";

const current = () => parseRoute(location.pathname, location.search);

/** Старые ссылки #/studio ведут на /studio, чтобы вход через Access не обходился. */
function redirectLegacyHash() {
  const match = /^#\/studio(?:\/([a-z0-9-]{1,64}))?\/?$/.exec(location.hash);
  if (match) location.replace(studioUrl(match[1]));
}

/** Магазин и фотостудия — одно приложение: страницу выбирает адрес. */
export function useRoute(): Route {
  const [route, setRoute] = useState(current);
  useEffect(() => {
    redirectLegacyHash();
    const onChange = () => setRoute(current());
    window.addEventListener("popstate", onChange);
    window.addEventListener("hashchange", redirectLegacyHash);
    return () => {
      window.removeEventListener("popstate", onChange);
      window.removeEventListener("hashchange", redirectLegacyHash);
    };
  }, []);
  return route;
}

/** Сменить товар в фотостудии без перезагрузки страницы. */
export function selectStudioProduct(productId: string) {
  history.replaceState(null, "", studioUrl(productId));
  window.dispatchEvent(new PopStateEvent("popstate"));
}
