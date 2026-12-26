import { useQuery } from "@tanstack/react-query";
import { Folder, FolderLock, HardDrive, Plus } from "lucide-react";
import { Link } from "react-router";
import { buttonClass } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Loading, QueryError } from "@/components/ui/QueryState";
import { useCurrentUser } from "@/features/auth/session";
import { explorerHref } from "@/features/explorer/paths";
import { useFolderMenu } from "@/features/explorer/useFolderMenu";
import { SearchButton } from "@/features/search/SearchButton";
import { api } from "@/lib/api";
import { formatBytes, plural } from "@/lib/format";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import type { Share } from "@/types/api";
import { canEditShare } from "./access";
import { PermissionBadge } from "./PermissionBadge";
import { useDisks } from "./queries";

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
            {admin && <MoreFolders />}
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

/**
 * Solo para el admin, que añade las carpetas en Ajustes. Lo que se monta después no se
 * comparte solo (RF-13): aquí se dice que está sin añadir.
 */
function MoreFolders() {
  const disks = useDisks();
  const waiting = disks.data?.disks.filter((disk) => disk.added === "none").length ?? 0;
  const settings = (
    <Link to="/admin/ajustes" className="text-accent underline underline-offset-4">
      Ajustes
    </Link>
  );
  return (
    <p className="mt-6 text-sm text-muted">
      {waiting > 0 ? (
        <>
          Hay {waiting} {plural(waiting, "carpeta")} {plural(waiting, "montada")} sin añadir.{" "}
          {waiting === 1 ? "Añádela" : "Añádelas"} en {settings}.
        </>
      ) : (
        <>¿Más carpetas? Añádelas en {settings}.</>
      )}
    </p>
  );
}

// Vacíos de §7: sin carpetas asignadas (usuario) y sin carpetas añadidas (admin).
function EmptyShares({ admin }: { admin: boolean }) {
  return admin ? (
    <EmptyState
      icon={HardDrive}
      title="Todavía no has añadido carpetas"
      description="Elige qué discos o carpetas quieres ver en Discodrilo."
      actions={
        <Link to="/admin/ajustes" className={buttonClass()}>
          <Plus aria-hidden="true" className="size-4" />
          Añadir carpeta
        </Link>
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
