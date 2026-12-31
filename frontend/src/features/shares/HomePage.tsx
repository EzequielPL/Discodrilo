import { useQuery } from "@tanstack/react-query";
import { FolderLock, HardDrive, Plus } from "lucide-react";
import { useId, type ReactNode } from "react";
import { Link } from "react-router";
import { buttonClass } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Loading, QueryError } from "@/components/ui/QueryState";
import { useCurrentUser } from "@/features/auth/session";
import { explorerHref } from "@/features/explorer/paths";
import { useFolderMenu } from "@/features/explorer/useFolderMenu";
import { SearchField } from "@/features/search/SearchField";
import { api } from "@/lib/api";
import { formatBytes, plural } from "@/lib/format";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import type { Disk, Share } from "@/types/api";
import { canEditShare } from "./access";
import { PermissionBadge } from "./PermissionBadge";
import { useDisks } from "./queries";
import { ShareIcon } from "./ShareIcon";

/**
 * Inicio (ADR 0027 §51, revisado en §75): los discos y las carpetas a los que se tiene
 * acceso (ADR 0034 §11), sin saludo ni franja de cifras (repetían lo que ya muestra el
 * mosaico).
 */
export function HomePage() {
  const me = useCurrentUser();
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const folderMenu = useFolderMenu();
  useDocumentTitle("Inicio");
  const list = shares.isSuccess ? shares.data.shares : null;
  const admin = me.role === "admin";
  const disks = list?.filter((share) => share.kind === "disk") ?? [];
  const folders = list?.filter((share) => share.kind !== "disk") ?? [];
  const item = (share: Share, card: ReactNode) => (
    <li
      key={share.id}
      className="min-w-0"
      onContextMenu={folderMenu.openFor({
        shareId: share.id,
        path: "",
        name: share.name,
        canEdit: canEditShare(share),
      })}
    >
      {card}
    </li>
  );

  return (
    <>
      <div className="mb-6 flex min-h-10 items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Inicio</h1>
        <SearchField className="max-md:hidden" />
      </div>
      {shares.isPending && <Loading />}
      {shares.isError && <QueryError error={shares.error} onRetry={() => void shares.refetch()} />}
      {list &&
        (list.length === 0 ? (
          <EmptyShares admin={admin} />
        ) : (
          <>
            <div className="flex flex-col gap-8">
              {disks.length > 0 && (
                <Group title="Discos">
                  <ul
                    className="grid grid-cols-[repeat(auto-fill,minmax(min(21rem,100%),1fr))] gap-4"
                    aria-label="Discos compartidos"
                  >
                    {disks.map((share) => item(share, <DiskCard share={share} />))}
                  </ul>
                </Group>
              )}
              {folders.length > 0 && (
                <Group title="Carpetas">
                  <ul
                    className="grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]"
                    aria-label="Carpetas compartidas"
                  >
                    {folders.map((share) => item(share, <FolderCard share={share} />))}
                  </ul>
                </Group>
              )}
            </div>
            {folderMenu.menu}
            {admin && <MoreFolders />}
          </>
        ))}
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-3 text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

const CARD =
  "relative flex h-full rounded-sm border border-line bg-surface transition-colors duration-150 hover:border-accent focus-within:border-accent";

// Cada tarjeta abre el explorador en la raíz del share; el enlace cubre toda la tarjeta.
function CardLink({ share }: { share: Share }) {
  return (
    <Link
      to={explorerHref(share.id)}
      className="after:absolute after:inset-0 after:rounded-sm after:content-[''] hover:text-accent"
    >
      {share.name}
    </Link>
  );
}

function DiskCard({ share }: { share: Share }) {
  const { free_bytes: free, total_bytes: total } = share;
  const space =
    free !== null && total !== null && total > 0
      ? { free, total, full: share.low_space }
      : null;
  return (
    <article className={`${CARD} items-center gap-4 py-4 pr-5 pl-4`}>
      <HardDrive
        aria-hidden="true"
        strokeWidth={1.25}
        data-icon="disk"
        className="size-14 shrink-0 text-muted"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3">
          {/* El margen deja sitio al contorno del foco, que `truncate` recortaría. */}
          <h3 className="-m-1 min-w-0 truncate p-1 text-base font-semibold" title={share.name}>
            <CardLink share={share} />
          </h3>
          {!canEditShare(share) && (
            <span className="shrink-0">
              <PermissionBadge share={share} />
            </span>
          )}
        </div>
        {space && (
          <>
            {/* Lo mismo que dicen las cifras. */}
            <div
              aria-hidden="true"
              data-testid="barra-disco"
              className="mt-2 mb-1.5 h-4 overflow-hidden rounded-sm bg-line"
            >
              <div
                className={`h-full ${space.full ? "bg-danger" : "bg-accent"}`}
                style={{ width: `${Math.max(0, Math.min(1, 1 - space.free / space.total)) * 100}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm text-muted tabular-nums">
              <span>
                {formatBytes(space.free)} libres de {formatBytes(space.total)}
              </span>
              {space.full && <span className="font-semibold text-danger">Casi lleno</span>}
            </div>
          </>
        )}
      </div>
    </article>
  );
}

function FolderCard({ share }: { share: Share }) {
  // Quien ve lo que la contiene ya tiene allí el espacio.
  const free = share.inside ? null : share.free_bytes;
  return (
    <article className={`${CARD} items-start gap-4 p-4`}>
      {/* Neutro siempre: si no se puede editar, lo dice la insignia (ADR 0027 §73 y §115). */}
      <span
        aria-hidden="true"
        className="flex size-12 shrink-0 items-center justify-center rounded-sm bg-sidebar text-muted"
      >
        <ShareIcon kind={share.kind} className="size-6" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col self-center">
        <h3 className="break-words text-base font-semibold">
          <CardLink share={share} />
        </h3>
        {(share.disk || free !== null) && (
          <p className="break-words text-sm text-muted">
            {share.disk && `En ${share.disk}`}
            {share.disk && free !== null && " · "}
            {free !== null && (
              <span className={share.low_space ? "font-semibold text-danger" : undefined}>
                {share.low_space && "Poco espacio: "}
                {formatBytes(free)} libres
              </span>
            )}
          </p>
        )}
        {!canEditShare(share) && (
          <div className="mt-2 flex">
            <PermissionBadge share={share} />
          </div>
        )}
      </div>
    </article>
  );
}

/** Montajes de los que no se comparte nada, ni entero su disco: se entra por él. */
function notAdded(disks: Disk[]): Disk[] {
  const whole = new Set(disks.filter(({ shared }) => shared).map(({ mount }) => mount));
  return disks.filter(
    ({ shared, folders, disk }) => !shared && folders === 0 && !(disk && whole.has(disk)),
  );
}

/** «1 disco», «2 carpetas montadas» o «3 discos y carpetas», con su verbo. */
function waitingText(waiting: Disk[]): { what: string; add: string } {
  const count = waiting.length;
  const disks = waiting.filter(({ kind }) => kind === "disk").length;
  if (disks === count) {
    return {
      what: `${count} ${plural(count, "disco")}`,
      add: count === 1 ? "Añádelo" : "Añádelos",
    };
  }
  if (disks === 0) {
    return {
      what: `${count} ${plural(count, "carpeta")} ${plural(count, "montada")}`,
      add: count === 1 ? "Añádela" : "Añádelas",
    };
  }
  return { what: `${count} discos y carpetas`, add: "Añádelos" };
}

/**
 * Solo para el admin, que añade los discos y las carpetas en Ajustes. Lo que se monta
 * después no se comparte solo (RF-13): aquí se dice que está sin añadir.
 */
function MoreFolders() {
  const disks = useDisks();
  const waiting = notAdded(disks.data?.disks ?? []);
  const { what, add } = waitingText(waiting);
  const settings = (
    <Link to="/admin/ajustes" className="text-accent underline underline-offset-4">
      Ajustes
    </Link>
  );
  return (
    <p className="mt-6 text-sm text-muted">
      {waiting.length > 0 ? (
        <>
          Hay {what} sin añadir. {add} en {settings}.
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
