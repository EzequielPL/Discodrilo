import type { Entry, Share } from "@/types/api";

export interface ShareSearch {
  share: Share;
  /** Falta si la búsqueda no ha terminado o ha fallado. */
  results: Entry[] | undefined;
}

/**
 * Dónde está lo compartido dentro de la más amplia que lo contiene (`inside`): así
 * se comparan entre sí un disco, una carpeta suya y otra de dentro de esta.
 */
function placeOf({ id, inside }: Share): { root: string; base: string[] } {
  return inside
    ? { root: inside.share_id, base: inside.path.split("/").filter(Boolean) }
    : { root: id, base: [] };
}

/**
 * Resultados de cada búsqueda sin los repetidos: un disco y una carpeta de dentro
 * pueden estar compartidos a la vez, y sus archivos saldrían en las dos. Se quedan
 * en la más interior que los trae; si esa ha fallado, sigue buscando o se quedó
 * corta, en la de fuera. Tampoco salen las carpetas de `listed`, que ya se ven como
 * compartidas. Devuelve una lista por búsqueda, en el mismo orden.
 */
export function withoutRepeated(searches: ShareSearch[], listed: Share[] = []): Entry[][] {
  const places = searches.map(({ share }) => placeOf(share));
  const keyOf = ({ root, base }: (typeof places)[number], entry: Entry) =>
    // La ruta entera desde la raíz común; `/` separa también el id, que no la lleva.
    [root, ...base, entry.path].join("/");

  const alreadyListed = new Set(
    listed.map((share) => {
      const { root, base } = placeOf(share);
      return [root, ...base].join("/");
    }),
  );

  /** Hondura de la compartida más interior que trae cada archivo. */
  const deepest = new Map<string, number>();
  searches.forEach(({ results = [] }, index) => {
    const place = places[index]!;
    for (const entry of results) {
      const key = keyOf(place, entry);
      deepest.set(key, Math.max(deepest.get(key) ?? 0, place.base.length));
    }
  });
  return searches.map(({ results = [] }, index) => {
    const place = places[index]!;
    return results.filter((entry) => {
      const key = keyOf(place, entry);
      return deepest.get(key) === place.base.length && !alreadyListed.has(key);
    });
  });
}
