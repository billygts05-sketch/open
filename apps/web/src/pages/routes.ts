export type PublicRoute = "tarifs" | "mentions-legales" | "cgu" | "confidentialite" | "cookies";

const ROUTES: readonly PublicRoute[] = [
  "tarifs",
  "mentions-legales",
  "cgu",
  "confidentialite",
  "cookies"
];

/** Lit la page publique depuis le fragment d'URL (`#/tarifs`, `#/cgu`, ...). */
export function readPublicRoute(hash: string = window.location.hash): PublicRoute | null {
  const candidate = hash.replace(/^#\/?/, "").replace(/\/+$/, "");

  return (ROUTES as readonly string[]).includes(candidate) ? (candidate as PublicRoute) : null;
}
