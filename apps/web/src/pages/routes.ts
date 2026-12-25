export type PublicRoute =
  | "tarifs"
  | "mentions-legales"
  | "cgu"
  | "remboursement"
  | "confidentialite"
  | "cookies";

export type AppRoute =
  | { kind: "home" }
  | { kind: "public"; page: PublicRoute }
  | { kind: "forbidden" }
  | { kind: "not-found" };

const PUBLIC_ROUTES: readonly PublicRoute[] = [
  "tarifs",
  "mentions-legales",
  "cgu",
  "remboursement",
  "confidentialite",
  "cookies"
];

const FORBIDDEN_SEGMENT = "acces-refuse";

function isRootPath(pathname: string): boolean {
  return pathname === "/" || pathname === "/index.html";
}

/**
 * Lit la route de l'application :
 * - chemin inconnu (`/exemple`) -> page 404 ;
 * - fragment vide ou `#/` -> accueil (générateur) ;
 * - fragment public connu (`#/tarifs`, `#/cgu`, ...) -> page publique ;
 * - `#/acces-refuse` -> page 403 ;
 * - tout autre fragment -> page 404.
 */
export function readRoute(
  hash: string = window.location.hash,
  pathname: string = window.location.pathname
): AppRoute {
  if (!isRootPath(pathname)) {
    return { kind: "not-found" };
  }

  const fragment = hash.replace(/^#\/?/, "").replace(/\/+$/, "");

  if (fragment === "") {
    return { kind: "home" };
  }

  if (fragment === FORBIDDEN_SEGMENT) {
    return { kind: "forbidden" };
  }

  if ((PUBLIC_ROUTES as readonly string[]).includes(fragment)) {
    return { kind: "public", page: fragment as PublicRoute };
  }

  return { kind: "not-found" };
}
