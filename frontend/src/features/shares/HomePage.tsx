import { useQuery } from "@tanstack/react-query";
import { FolderLock, HardDrive } from "lucide-react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { Loading, QueryError } from "@/components/ui/QueryState";
import { PageHeader } from "@/components/ui/Section";
import { useCurrentUser } from "@/features/auth/session";
import { explorerHref } from "@/features/explorer/paths";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import type { Share } from "@/types/api";

export function HomePage() {
  const me = useCurrentUser();
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });

  return (
    <>
      <PageHeader title="Inicio" />
      {shares.isPending && <Loading />}
      {shares.isError && <QueryError error={shares.error} onRetry={() => void shares.refetch()} />}
      {shares.isSuccess &&
        (shares.data.shares.length === 0 ? (
          <EmptyShares admin={me.role === "admin"} />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2" aria-label="Carpetas compartidas">
            {shares.data.shares.map((share) => (
              <li key={share.id}>
                <ShareCard share={share} />
              </li>
            ))}
          </ul>
        ))}
    </>
  );
}

// Cada tarjeta abre el explorador en la raíz del share; el enlace cubre toda la tarjeta.
function ShareCard({ share }: { share: Share }) {
  return (
    <article className="relative flex h-full flex-col gap-3 rounded-lg border border-line bg-surface p-4 transition-colors duration-150 hover:border-accent focus-within:border-accent">
      <h2 className="break-words text-base font-semibold">
        <Link
          to={explorerHref(share.id)}
          className="after:absolute after:inset-0 after:rounded-lg after:content-[''] hover:text-accent"
        >
          {share.name}
        </Link>
      </h2>
      <div className="flex flex-wrap gap-2">
        <Badge tone="accent">Permiso: {share.access === "edit" ? "Editar" : "Ver"}</Badge>
        {share.read_only && <Badge tone="warning">Solo lectura</Badge>}
      </div>
      {share.free_bytes !== null && (
        <p className="text-sm text-muted">{formatBytes(share.free_bytes)} libres</p>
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
