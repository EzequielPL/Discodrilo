import { History, Search, X } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useNavigate } from "react-router";
import { useCurrentUser } from "@/features/auth/session";
import { useDebouncedValue } from "@/features/explorer/hooks";
import { explorerHref } from "@/features/explorer/paths";
import { SearchResults } from "@/features/explorer/SearchResults";
import { viewerHref } from "@/features/viewer/useViewerUrl";
import type { Share } from "@/types/api";
import { useSearchHistory, type PastSearch } from "./history";

const SEARCH_DELAY_MS = 300;
const SHOWN_SEARCHES = 8;

/** Lo que se recorre con las flechas: búsquedas recientes o resultados. */
const ITEM = "[data-search-item]";

interface SearchPanelProps {
  /** Carpetas a las que el usuario tiene acceso (al menos una). */
  shares: Share[];
  /** La que se está viendo; sin ella se busca en todas o en la que se elija. */
  current: Share | undefined;
  /** Carpeta de `current` que está abierta (`""`, la raíz): se empieza por ella. */
  folder: string;
  onClose: () => void;
}

/**
 * Barra de búsqueda flotante sobre <dialog> nativo. Vacía muestra las búsquedas
 * recientes; al escribir, los resultados. En el explorador busca en la carpeta
 * compartida que se está viendo, empezando por la carpeta abierta (ADR 0024 §15);
 * fuera de él, en todas o en la elegida (RF-10).
 */
export function SearchPanel({ shares, current, folder, onClose }: SearchPanelProps) {
  const navigate = useNavigate();
  const history = useSearchHistory(useCurrentUser().id);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pressedOutside = useRef(false);
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );

  const find = (id: string | null) => shares.find((share) => share.id === id);
  const [chosenId, setChosenId] = useState<string | null>(null);
  // Sin ninguna se busca en todas; con una sola carpeta no se pregunta.
  const share = current ?? find(chosenId) ?? (shares.length === 1 ? shares[0] : undefined);
  const where = share?.name ?? "todas las carpetas";

  const [text, setText] = useState("");
  // Consulta confirmada (Intro o una reciente): no espera al retardo de escritura.
  const [confirmed, setConfirmed] = useState("");
  const query = text.trim();
  const debounced = useDebouncedValue(query, SEARCH_DELAY_MS);
  const activeQuery = query === "" || query === confirmed ? query : debounced;

  const recent = history.items
    .filter((item) =>
      current ? item.shareId === current.id : item.shareId === null || find(item.shareId),
    )
    .slice(0, SHOWN_SEARCHES);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    inputRef.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, [opener]);

  function clearText() {
    setText("");
    inputRef.current?.focus();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!query) return;
    history.add({ shareId: share?.id ?? null, query });
    if (activeQuery === query) dialogRef.current?.querySelector<HTMLElement>(ITEM)?.focus();
    else setConfirmed(query);
  }

  function repeat(search: PastSearch) {
    history.add(search);
    setChosenId(search.shareId);
    setText(search.query);
    setConfirmed(search.query);
    inputRef.current?.focus();
  }

  function leave(href: string, state?: { viewer: true }) {
    history.add({ shareId: share?.id ?? null, query: activeQuery });
    onClose();
    navigate(href, { state });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    // Escape borra lo escrito y, con la barra vacía, cierra.
    if (event.key === "Escape") {
      event.preventDefault();
      if (text) clearText();
      else onClose();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const target = event.target as HTMLElement;
    // En las carpetas, las flechas cambian de opción (radios nativos).
    if (target instanceof HTMLInputElement && target.type === "radio") return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>(ITEM)];
    const row =
      target.closest<HTMLElement>(ITEM) ?? target.closest("li")?.querySelector<HTMLElement>(ITEM);
    const index = (row ? items.indexOf(row) : -1) + (event.key === "ArrowDown" ? 1 : -1);
    if (index < 0) inputRef.current?.focus();
    else items[Math.min(index, items.length - 1)]?.focus();
  }

  return (
    // `max-h-none`: el tope del navegador es menor que el del contenido y en móvil
    // cortaba los últimos resultados.
    <dialog
      ref={dialogRef}
      aria-label="Buscar"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={onKeyDown}
      // Clic fuera: tiene que empezar y acabar fuera (no al seleccionar texto).
      onPointerDown={(event) => {
        pressedOutside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (pressedOutside.current && event.target === event.currentTarget) onClose();
      }}
      className="mx-auto mb-auto mt-2 max-h-none w-[calc(100%-1rem)] max-w-2xl overflow-hidden rounded-[1.75rem] bg-surface/95 p-0 text-fg shadow-2xl backdrop-blur-xl transition-[opacity,translate] duration-150 ease-out backdrop:bg-black/40 starting:-translate-y-2 starting:opacity-0 sm:mt-[12vh]"
    >
      <div className="flex max-h-[calc(100dvh-1rem)] flex-col sm:max-h-[70vh]">
        <form
          role="search"
          onSubmit={submit}
          className="flex h-14 shrink-0 items-center gap-3 pl-5 pr-2"
        >
          <Search aria-hidden="true" className="size-5 shrink-0 text-accent" />
          {/* Sin contorno de foco: basta el cursor, es el único campo de la barra. */}
          <input
            ref={inputRef}
            type="search"
            aria-label={`Buscar en ${where}`}
            placeholder={`Buscar en ${where}…`}
            maxLength={255}
            autoComplete="off"
            enterKeyHint="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="h-full min-w-0 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
          />
          <button
            type="button"
            onClick={text ? clearText : onClose}
            aria-label={text ? "Borrar búsqueda" : "Cerrar buscador"}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors duration-150 hover:bg-selection hover:text-fg sm:size-10"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </form>
        {!current && shares.length > 1 && (
          <ShareChoice shares={shares} selected={share?.id ?? null} onSelect={setChosenId} />
        )}
        {/* `relative`: si no, los textos `sr-only` agrandan el diálogo y este se desplaza. */}
        {activeQuery && (
          <div className="relative min-h-0 overflow-y-auto px-2 pb-3">
            <SearchResults
              shares={share ? [share] : shares}
              query={activeQuery}
              from={current ? folder : ""}
              onOpenFolder={(shareId, path) => leave(explorerHref(shareId, path))}
              onOpenFile={(shareId, path) => leave(viewerHref(shareId, path), { viewer: true })}
              onNarrow={(shareId) => {
                setChosenId(shareId);
                inputRef.current?.focus();
              }}
            />
          </div>
        )}
        {!activeQuery && recent.length > 0 && (
          <div className="relative min-h-0 overflow-y-auto px-2 pb-2">
            <ul aria-label="Búsquedas recientes">
              {recent.map((item) => (
                <li
                  key={`${item.shareId ?? ""}/${item.query}`}
                  className="group flex items-center rounded-full focus-within:bg-selection hover:bg-selection"
                >
                  <button
                    type="button"
                    data-search-item
                    onClick={() => repeat(item)}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-full pl-3 text-left text-sm -outline-offset-2"
                  >
                    <History aria-hidden="true" className="size-5 shrink-0 text-muted" />
                    <span className="truncate">{item.query}</span>
                    {!current && shares.length > 1 && (
                      <span className="ml-auto max-w-40 shrink-0 truncate text-xs text-muted">
                        <span className="sr-only">en </span>
                        {find(item.shareId)?.name ?? "todas"}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      history.remove(item);
                      inputRef.current?.focus();
                    }}
                    aria-label={`Quitar «${item.query}» del historial`}
                    title="Quitar del historial"
                    className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted -outline-offset-2 hover:text-fg sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
                  >
                    <X aria-hidden="true" className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => {
                history.clear(current?.id);
                inputRef.current?.focus();
              }}
              className="ml-1 mt-1 inline-flex min-h-11 items-center rounded-full px-3 text-xs text-muted -outline-offset-2 hover:text-fg sm:min-h-9"
            >
              Borrar historial
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}

/** Dónde buscar: todas las carpetas o una, en una fila que se desplaza si no caben. */
function ShareChoice({
  shares,
  selected,
  onSelect,
}: {
  shares: Share[];
  /** `null`: todas. */
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const name = useId();
  const ref = useRef<HTMLDivElement>(null);

  // La elegida, siempre a la vista (también al repetir una búsqueda reciente).
  useLayoutEffect(() => {
    const row = ref.current;
    const chip = row?.querySelector<HTMLInputElement>("input:checked")?.parentElement;
    if (row && chip) row.scrollLeft = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
  }, [selected]);

  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label="Carpeta en la que buscar"
      className="scrollbar-none relative flex shrink-0 gap-2 overflow-x-auto px-4 pb-3 pt-1"
    >
      {[{ id: null, name: "Todas" }, ...shares].map((share) => (
        <label
          key={share.id ?? ""}
          className="relative inline-flex min-h-11 shrink-0 items-center rounded-full bg-sidebar px-3.5 text-sm font-medium transition-colors duration-150 hover:bg-selection has-[:checked]:bg-accent has-[:checked]:text-on-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent sm:min-h-8"
        >
          <input
            type="radio"
            name={name}
            checked={share.id === selected}
            onChange={() => onSelect(share.id)}
            className="sr-only"
          />
          <span className="max-w-48 truncate" title={share.name}>
            {share.name}
          </span>
        </label>
      ))}
    </div>
  );
}
