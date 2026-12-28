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
