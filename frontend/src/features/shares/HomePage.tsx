import { useQuery } from "@tanstack/react-query";
import { Folder, FolderLock, HardDrive } from "lucide-react";
import { useId } from "react";
import { Link } from "react-router";
import { EmptyState } from "@/components/ui/EmptyState";
import { FolderIllustration } from "@/components/ui/FolderIllustration";
import { Loading, QueryError } from "@/components/ui/QueryState";
import { useCurrentUser } from "@/features/auth/session";
import { explorerHref } from "@/features/explorer/paths";
import { api } from "@/lib/api";
import { formatBytes, plural } from "@/lib/format";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import type { Share } from "@/types/api";
import { PermissionBadge } from "./PermissionBadge";

/** Se puede escribir en el share: permiso `editar` sobre un montaje que no es `ro`. */
export function canWrite(share: Pick<Share, "access" | "read_only">): boolean {
  return share.access === "edit" && !share.read_only;
}

export interface HomeSummary {
  /** Carpetas compartidas visibles para el usuario. */
  shares: number;
  /** De ellas, en las que puede escribir (editar y no `ro`). */
  writable: number;
  /**
   * Espacio libre para subir: el mayor de los shares en los que puede escribir
   * (null si no hay ninguno o no se conoce). `upTo` si esos shares no tienen
   * todos el mismo espacio libre: entonces se muestra «Hasta X».
   */
  free: { bytes: number; upTo: boolean } | null;
}

/**
 * Cifras de la franja de bienvenida (ADR 0027 §51), con los datos de `/shares`.
 * El espacio libre no se suma: varios shares suelen estar en el mismo disco y
 * la API no dice cuáles. Si todos los que admiten subidas muestran lo mismo
 * (mismo disco, o uno solo) se da esa cifra; si no, el mayor como «hasta».
 */
export function homeSummary(shares: Share[]): HomeSummary {
  const writable = shares.filter(canWrite);
  const known = writable.flatMap((share) => (share.free_bytes === null ? [] : [share.free_bytes]));
  const free =
    known.length === 0
      ? null
      : {
          bytes: Math.max(...known),
          // Se compara el texto mostrado: el mismo disco medido en instantes
          // distintos puede variar unos bytes.
          upTo: new Set(known.map(formatBytes)).size > 1,
        };
  return { shares: shares.length, writable: writable.length, free };
}

export function HomePage() {
  const me = useCurrentUser();
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  useDocumentTitle("Inicio");
  const list = shares.isSuccess ? shares.data.shares : null;

  return (
    <>
      <Welcome username={me.username} summary={list?.length ? homeSummary(list) : null} />
      {shares.isPending && <Loading />}
      {shares.isError && <QueryError error={shares.error} onRetry={() => void shares.refetch()} />}
      {list &&
        (list.length === 0 ? (
          <EmptyShares admin={me.role === "admin"} />
        ) : (
          <ul
            className="grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]"
            aria-label="Carpetas compartidas"
          >
            {list.map((share) => (
              <li key={share.id}>
                <ShareCard share={share} />
              </li>
            ))}
          </ul>
        ))}
    </>
  );
}

/**
 * Franja de bienvenida: ilustración decorativa (oculta en móvil), saludo como
 * `h1` y resumen en cifras grandes (lista de definiciones; la cifra se ve
 * encima de su etiqueta pero se lee después).
 */
function Welcome({ username, summary }: { username: string; summary: HomeSummary | null }) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="mb-6 flex items-center gap-6 rounded-lg border border-line bg-surface p-4 sm:p-6"
    >
      <FolderIllustration className="hidden w-36 shrink-0 sm:block lg:w-44" />
      <div className="min-w-0">
        <h1 id={titleId} className="break-words text-2xl font-bold">
          Hola, {username}
        </h1>
        {summary && (
          <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-3">
            <Stat
              value={String(summary.shares)}
              label={plural(summary.shares, "carpeta compartida", "carpetas compartidas")}
            />
            <Stat value={String(summary.writable)} label="con permiso de editar" />
            {summary.free && (
              <Stat
                value={`${summary.free.upTo ? "Hasta " : ""}${formatBytes(summary.free.bytes)}`}
                label="libres para subir"
              />
            )}
          </dl>
        )}
      </div>
    </section>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

// Cada tarjeta abre el explorador en la raíz del share; el enlace cubre toda la tarjeta.
function ShareCard({ share }: { share: Share }) {
  const writable = canWrite(share);
  const Icon = share.read_only ? FolderLock : Folder;
  return (
    <article className="relative flex h-full flex-col gap-3 rounded-lg border border-line bg-surface p-4 transition-colors duration-150 hover:border-accent focus-within:border-accent sm:p-5">
      {/* Acento si se puede escribir, neutro si solo ver (o montaje `ro`). */}
      <span
        aria-hidden="true"
        className={`flex size-12 items-center justify-center rounded-md ${
          writable ? "bg-selection text-accent" : "bg-sidebar text-muted"
        }`}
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

// Vacíos de §7: sin carpetas asignadas (usuario) y sin montajes (admin).
function EmptyShares({ admin }: { admin: boolean }) {
  return admin ? (
    <EmptyState
      icon={HardDrive}
      title="No hay carpetas montadas"
      description={
        <p>
          Monta cada carpeta como subcarpeta de <code>/shares</code> en el contenedor y reinicia
          Discodrilo para que aparezca aquí.
        </p>
      }
    />
  ) : (
    <EmptyState
      icon={FolderLock}
      title="No tienes carpetas asignadas"
      description="Pide a un administrador que te dé acceso a alguna carpeta."
    />
  );
}
