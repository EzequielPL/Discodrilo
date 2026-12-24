import { useQuery } from "@tanstack/react-query";
import { Folder, FolderLock, HardDrive } from "lucide-react";
import { Link } from "react-router";
import { EmptyState } from "@/components/ui/EmptyState";
import { Loading, QueryError } from "@/components/ui/QueryState";
import { useCurrentUser } from "@/features/auth/session";
import { explorerHref } from "@/features/explorer/paths";
import { useFolderMenu } from "@/features/explorer/useFolderMenu";
import { SearchButton } from "@/features/search/SearchButton";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import type { Share } from "@/types/api";
import { canEditShare } from "./access";
import { PermissionBadge } from "./PermissionBadge";

/**
 * Inicio (ADR 0027 §51, revisado en §75): el título dice qué hay en la página,
 * sin saludo ni franja de cifras (repetían lo que ya muestra el mosaico).
 */
export function HomePage() {
  const me = useCurrentUser();
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const folderMenu = useFolderMenu();
  useDocumentTitle("Inicio");
  const list = shares.isSuccess ? shares.data.shares : null;
  const admin = me.role === "admin";

  return (
    <>
      <div className="mb-6 flex min-h-10 items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Carpetas compartidas</h1>
        <SearchButton className="max-md:hidden" />
      </div>
      {shares.isPending && <Loading />}
      {shares.isError && <QueryError error={shares.error} onRetry={() => void shares.refetch()} />}
      {list &&
        (list.length === 0 ? (
          <EmptyShares admin={admin} />
        ) : (
          <>
            <ul
              className="grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]"
              aria-label="Carpetas compartidas"
            >
              {list.map((share) => (
                <li
                  key={share.id}
                  onContextMenu={folderMenu.openFor({
                    shareId: share.id,
                    path: "",
                    name: share.name,
                    canEdit: canEditShare(share),
                  })}
                >
                  <ShareCard share={share} />
                </li>
              ))}
            </ul>
            {folderMenu.menu}
            {/* Solo el admin puede añadir carpetas, y no desde aquí (ADR 0027 §52). */}
            {admin && (
              <p className="mt-6 text-sm text-muted">
                ¿Más carpetas? Móntalas en <code>/shares</code> y reinicia el contenedor.
              </p>
            )}
          </>
        ))}
    </>
  );
}

// Cada tarjeta abre el explorador en la raíz del share; el enlace cubre toda la tarjeta.
function ShareCard({ share }: { share: Share }) {
  const Icon = share.read_only ? FolderLock : Folder;
  return (
    <article className="relative flex h-full flex-col gap-3 rounded-lg border border-line bg-surface p-4 transition-colors duration-150 hover:border-accent focus-within:border-accent sm:p-5">
      {/* Neutro siempre: el permiso lo dice la insignia (ADR 0027 §73). */}
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-md bg-sidebar text-muted"
      >
        <Icon className="size-6" />
      </span>
      <h2 className="break-words text-base font-semibold">
        <Link
          to={explorerHref(share.id)}
          className="after:absolute after:inset-0 after:rounded-lg after:content-[''] hover:text-accent"
        >
          {share.name}
        </Link>
      </h2>
      <div className="flex flex-wrap gap-2">
        <PermissionBadge share={share} />
      </div>
      {share.free_bytes !== null && (
        <p className="mt-auto text-sm text-muted">{formatBytes(share.free_bytes)} libres</p>
      )}
    </article>
  );
}

// Vacíos de §7: sin carpetas asignadas (usuario) y sin montajes (admin). Al
// admin se le explica cómo añadirlas (ADR 0027 §52), con rutas de ejemplo
// genéricas: la interfaz no muestra rutas reales del host.
function EmptyShares({ admin }: { admin: boolean }) {
  return admin ? (
    <EmptyState
      icon={HardDrive}
      title="No hay carpetas montadas"
      description={
        <>
          <p>
            Para añadir carpetas, móntalas en <code>/shares</code> y reinicia el contenedor. Por
            ejemplo:
          </p>
          <p className="mx-auto mt-3 w-fit max-w-full rounded-md border border-line bg-sidebar px-3 py-2 text-left text-fg">
            <code className="break-all">-v /media/fotos:/shares/fotos</code>
          </p>
          <p className="mt-3">
            Cada carpeta nueva empieza sin acceso para los demás usuarios: dáselo desde «Usuarios».
          </p>
        </>
      }
    />
  ) : (
    <EmptyState
      icon={FolderLock}
      title="Todavía no tienes acceso a ninguna carpeta"
      description="Pide al administrador que te dé acceso."
    />
  );
}
