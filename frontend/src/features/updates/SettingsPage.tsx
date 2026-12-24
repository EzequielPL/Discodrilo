import { useId, type ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Loading, QueryError, errorMessage } from "@/components/ui/QueryState";
import { PageHeader, Section } from "@/components/ui/Section";
import { api } from "@/lib/api";
import { formatDate, formatDay } from "@/lib/format";
import type { UpdateStatus } from "@/types/api";
import { UpdateActions } from "./Notifications";
import { useUpdateAction, useUpdates } from "./queries";

/** Ajustes de la instalación (solo admin): por ahora, las actualizaciones (ADR 0031). */
export function SettingsPage() {
  const updates = useUpdates();
  return (
    <>
      <PageHeader title="Ajustes" />
      {updates.data ? (
        <UpdatesSection status={updates.data} />
      ) : updates.isError ? (
        <QueryError error={updates.error} onRetry={() => void updates.refetch()} />
      ) : (
        <Loading />
      )}
    </>
  );
}

function UpdatesSection({ status }: { status: UpdateStatus }) {
  const check = useUpdateAction(api.checkUpdates);
  const notices = useUpdateAction(api.setUpdateNotices);
  const { latest, installer } = status;
  return (
    <Section
      title="Actualizaciones"
      actions={
        <Button
          variant="secondary"
          onClick={() => check.mutate()}
          pending={check.isPending}
          pendingLabel="Buscando…"
        >
          Buscar ahora
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        <dl className="grid gap-x-8 gap-y-4 text-sm sm:grid-cols-3">
          <Item label="Versión instalada">{status.current_version}</Item>
          <Item label="Última versión">
            {latest ? `${latest.version} (${formatDay(latest.published_at)})` : "Sin datos"}
          </Item>
          <Item label="Última comprobación">
            {status.checked_at ? formatDate(status.checked_at) : "Todavía no se ha comprobado"}
          </Item>
        </dl>
        {check.isError && <Alert tone="error">{errorMessage(check.error)}</Alert>}
        {status.update_available ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm font-medium">Discodrilo {latest?.version} disponible</p>
            <UpdateActions status={status} />
          </div>
        ) : (
          <p role="status" className="text-sm text-muted">
            {latest
              ? "Tienes la última versión."
              : status.checked_at && "No hay ninguna versión publicada."}
          </p>
        )}
        <div className="flex flex-col gap-4 border-t border-line pt-5">
          <NoticesSwitch
            checked={status.enabled}
            pending={notices.isPending}
            onChange={(enabled) => notices.mutate(enabled)}
          />
          {notices.isError && <Alert tone="error">{errorMessage(notices.error)}</Alert>}
          <div className="flex flex-col gap-1 text-sm">
            <p className="font-medium">
              Actualizar desde Discodrilo:{" "}
              {installer.state === "none"
                ? "no disponible"
                : installer.state === "pinned"
                  ? "versión fija"
                  : "disponible"}
            </p>
            <p className="max-w-prose text-muted">{INSTALLER_TEXT[installer.state]}</p>
          </div>
        </div>
      </div>
    </Section>
  );
}

const INSTALLER_TEXT = {
  none: "Instala el script de actualización en el servidor (Linux) para tener un botón «Actualizar» cuando salga una versión nueva. Las órdenes están en «Cómo actualizar» y en el README.",
  pinned:
    "El script está instalado, pero tu contenedor usa una versión fija de la imagen. Usa la etiqueta «latest» para poder actualizar desde aquí.",
  ready: "El script de actualización está instalado. Cuando salga una versión nueva podrás instalarla desde aquí.",
  installing: "Se está instalando la versión nueva.",
};

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 font-medium tabular-nums">{children}</dd>
    </div>
  );
}

/** Mismo interruptor que «Ajustar líneas» del visor (ADR 0027 §36). */
function NoticesSwitch({
  checked,
  pending,
  onChange,
}: {
  checked: boolean;
  pending: boolean;
  onChange: (checked: boolean) => void;
}) {
  const labelId = useId();
  const hintId = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelId}
      aria-describedby={hintId}
      aria-busy={pending || undefined}
      onClick={() => {
        if (!pending) onChange(!checked);
      }}
      className="group flex min-h-11 w-full items-center justify-between gap-4 rounded-sm text-left text-sm"
    >
      <span className="flex flex-col gap-1">
        <span id={labelId} className="font-medium">
          Avisar de versiones nuevas
        </span>
        <span id={hintId} className="max-w-prose text-muted">
          Consulta a GitHub una vez al día. No envía datos de tus archivos ni usuarios.
        </span>
      </span>
      <span
        aria-hidden="true"
        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-control bg-surface transition-colors group-aria-checked:border-accent group-aria-checked:bg-accent"
      >
        <span className="absolute left-0.5 size-3.5 rounded-full bg-control transition-transform group-aria-checked:translate-x-4 group-aria-checked:bg-on-accent" />
      </span>
    </button>
  );
}
