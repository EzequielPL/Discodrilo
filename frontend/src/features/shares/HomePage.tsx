import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/Badge";
import { Loading, QueryError } from "@/components/ui/QueryState";
import { PageHeader } from "@/components/ui/Section";
import { useCurrentUser } from "@/features/auth/session";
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

// El explorador llega en la fase 2: por ahora las tarjetas no enlazan a ningún sitio.
function ShareCard({ share }: { share: Share }) {
  return (
    <article className="flex h-full flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <h2 className="break-words text-base font-semibold">{share.name}</h2>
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

function EmptyShares({ admin }: { admin: boolean }) {
  return (
    <div className="rounded-lg border border-dashed border-line bg-surface p-6">
      {admin ? (
        <>
          <h2 className="text-base font-semibold">No hay carpetas montadas</h2>
          <p className="mt-1 text-sm text-muted">
            Monta cada carpeta como subcarpeta de <code>/shares</code> en el contenedor y reinicia
            Discodrilo para que aparezca aquí.
          </p>
        </>
      ) : (
        <>
          <h2 className="text-base font-semibold">No tienes carpetas asignadas</h2>
          <p className="mt-1 text-sm text-muted">
            Pide a un administrador que te dé acceso a alguna carpeta.
          </p>
        </>
      )}
    </div>
  );
}
