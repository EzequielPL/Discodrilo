import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";

/**
 * Búsquedas que este navegador lanza a la vez. El servidor atiende 4 entre todos
 * los usuarios y esperar turno allí gasta los 10 s de cada una (ADR 0024): al buscar
 * en todas las carpetas, el resto espera aquí.
 */
const MAX_RUNNING = 2;

let running = 0;
const waiting: (() => void)[] = [];

/** Ejecuta `task` cuando le toca; si se cancela mientras espera, deja la cola. */
async function inTurn<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
  if (running < MAX_RUNNING) {
    running += 1;
  } else {
    await new Promise<void>((resolve, reject) => {
      function start() {
        signal.removeEventListener("abort", leave);
        resolve();
      }
      function leave() {
        waiting.splice(waiting.indexOf(start), 1);
        reject(new DOMException("Búsqueda cancelada", "AbortError"));
      }
      waiting.push(start);
      signal.addEventListener("abort", leave, { once: true });
    });
  }
  try {
    return await task();
  } finally {
    // El turno pasa al siguiente; si no hay nadie, queda libre.
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

/**
 * Búsqueda por nombre en un share (RF-10). Cambiar la consulta cancela la petición
 * anterior: Query aborta la señal de la consulta que deja de observarse y `request`
 * la pasa a fetch. `from` es la carpeta por la que empieza el servidor.
 */
export function searchQuery(shareId: string, query: string, from: string) {
  return queryOptions({
    queryKey: ["search", shareId, query, from],
    queryFn: ({ signal }) => inTurn(signal, () => api.search(shareId, query, from, signal)),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}
