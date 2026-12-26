import { HardDrive, Lock } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Loading, QueryError } from "@/components/ui/QueryState";
import { Section } from "@/components/ui/Section";
import { formatBytes } from "@/lib/format";
import type { Disk } from "@/types/api";
import { useDisks } from "./queries";

/** «Discos» en Ajustes: lo montado en `/shares` y su espacio. Solo para ver y elegir. */
export function DisksSection() {
  const disks = useDisks();
  return (
    <Section
      title="Discos"
      description="Para usar los archivos de un disco, añádelo entero o añade una de sus carpetas."
    >
      {disks.data ? (
        disks.data.disks.length === 0 ? (
          <p className="text-sm text-muted">No hay discos montados.</p>
        ) : (
          <ul
            aria-label="Discos montados"
            className="divide-y divide-line rounded-md border border-line"
          >
            {disks.data.disks.map((disk) => (
              <DiskRow key={disk.mount} disk={disk} />
            ))}
          </ul>
        )
      ) : disks.isError ? (
        <QueryError error={disks.error} onRetry={() => void disks.refetch()} />
      ) : (
        <Loading label="Cargando discos…" />
      )}
      <p className="mt-3 text-sm text-muted">
        ¿Falta un disco? Móntalo en <code>/shares</code> y recrea el contenedor.
      </p>
    </Section>
  );
}

function DiskRow({ disk }: { disk: Disk }) {
  const { total_bytes: total, used_bytes: used, free_bytes: free } = disk;
  return (
    <li className="grid gap-2 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <HardDrive aria-hidden="true" className="size-5 shrink-0 text-muted" />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className="min-w-0 break-words font-medium">{disk.mount}</span>
          {disk.read_only && <Badge icon={Lock}>Solo lectura</Badge>}
          {disk.added === "none" && <Badge>Sin añadir</Badge>}
        </span>
        <span className="text-muted tabular-nums">
          {free === null || total === null ? (
            "Espacio desconocido"
          ) : (
            <>
              <span className="font-medium text-fg">{formatBytes(free)} libres</span> de{" "}
              {formatBytes(total)}
            </>
          )}
        </span>
      </div>
      {used !== null && total !== null && total > 0 && (
        <>
          {/* Lo mismo que dicen las cifras. */}
          <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-line">
            <span
              className="block h-full rounded-full bg-accent"
              style={{ width: `${Math.min(100, (used / total) * 100)}%` }}
            />
          </span>
          <p className="text-xs text-muted tabular-nums">{formatBytes(used)} usados</p>
        </>
      )}
    </li>
  );
}
