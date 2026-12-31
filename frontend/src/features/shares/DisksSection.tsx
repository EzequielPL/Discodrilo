import { CircleQuestionMark, Lock } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Loading, QueryError } from "@/components/ui/QueryState";
import { Section } from "@/components/ui/Section";
import { formatBytes } from "@/lib/format";
import type { Disk } from "@/types/api";
import { AddDiskDialog } from "./AddDiskDialog";
import { useDisks } from "./queries";
import { ShareIcon } from "./ShareIcon";

/**
 * «Discos» en Ajustes: los montados en `/shares` y su espacio. Una carpeta montada aparte
 * solo sale si no está su disco, que ya cuenta el mismo espacio.
 */
export function DisksSection() {
  const disks = useDisks();
  const [guide, setGuide] = useState(false);
  const mounted = disks.data?.disks ?? [];
  const list = mounted.filter((disk) => disk.kind === "disk" || disk.disk === null);
  return (
    <Section
      title="Discos"
      description="Para usar los archivos de un disco, añádelo entero o añade una de sus carpetas."
      actions={
        <Button variant="secondary" onClick={() => setGuide(true)}>
          <CircleQuestionMark aria-hidden="true" className="size-4" />
          Cómo conectar otro disco o carpeta
        </Button>
      }
    >
      {disks.data ? (
        list.length === 0 ? (
          <p className="text-sm text-muted">No hay discos montados.</p>
        ) : (
          <ul
            aria-label="Discos montados"
            className="divide-y divide-line rounded-sm border border-line"
          >
            {list.map((disk) => (
              <DiskRow key={disk.mount} disk={disk} />
            ))}
          </ul>
        )
      ) : disks.isError ? (
        <QueryError error={disks.error} onRetry={() => void disks.refetch()} />
      ) : (
        <Loading label="Cargando discos…" />
      )}
      {guide && (
        <AddDiskDialog mounted={mounted.map((disk) => disk.mount)} onClose={() => setGuide(false)} />
      )}
    </Section>
  );
}

function DiskRow({ disk }: { disk: Disk }) {
  const { total_bytes: total, used_bytes: used, free_bytes: free, low_space: full } = disk;
  return (
    <li className="grid gap-2 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <ShareIcon kind={disk.kind} />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className="min-w-0 break-words font-medium">{disk.mount}</span>
          {disk.read_only && <Badge icon={Lock}>Solo lectura</Badge>}
          {!disk.shared && disk.folders === 0 && <Badge>Sin añadir</Badge>}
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
              className={`block h-full rounded-full ${full ? "bg-danger" : "bg-accent"}`}
              style={{ width: `${Math.min(100, (used / total) * 100)}%` }}
            />
          </span>
          <p className="flex flex-wrap justify-between gap-x-3 text-xs text-muted tabular-nums">
            <span>{formatBytes(used)} usados</span>
            {full && <span className="font-semibold text-danger">Casi lleno</span>}
          </p>
        </>
      )}
    </li>
  );
}
