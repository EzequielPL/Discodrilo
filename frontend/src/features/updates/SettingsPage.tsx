import type { ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Loading, QueryError, errorMessage } from "@/components/ui/QueryState";
import { PageHeader, Section } from "@/components/ui/Section";
import { Switch } from "@/components/ui/Switch";
import { DisksSection } from "@/features/shares/DisksSection";
import { FoldersSection } from "@/features/shares/FoldersSection";
import { api } from "@/lib/api";
import { formatDate, formatDay } from "@/lib/format";
import type { UpdateStatus } from "@/types/api";
import { UpdateActions } from "./Notifications";
import { useUpdateAction, useUpdates } from "./queries";

/** Ajustes de la instalación (solo admin): qué se comparte (ADR 0034) y las actualizaciones (ADR 0031). */
export function SettingsPage() {
  const updates = useUpdates();
  return (
    <>
      <PageHeader title="Ajustes" />
      <div className="flex flex-col gap-6">
        <FoldersSection />
        <DisksSection />
        {updates.data ? (
          <UpdatesSection status={updates.data} />
        ) : (
          <Section title="Actualizaciones">
            {updates.isError ? (
              <QueryError error={updates.error} onRetry={() => void updates.refetch()} />
            ) : (
              <Loading />
            )}
          </Section>
        )}
      </div>
    </>
  );
}

function UpdatesSection({ status }: { status: UpdateStatus }) {
  const check = useUpdateAction(api.checkUpdates);
  const notices = useUpdateAction(api.setUpdateNotices);
  const { latest } = status;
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
          <Switch
            label="Avisar de versiones nuevas"
            hint="Consulta a GitHub una vez al día. No envía datos de tus archivos ni usuarios."
            checked={status.enabled}
            pending={notices.isPending}
            onChange={(enabled) => notices.mutate(enabled)}
          />
          {notices.isError && <Alert tone="error">{errorMessage(notices.error)}</Alert>}
        </div>
      </div>
    </Section>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 font-medium tabular-nums">{children}</dd>
    </div>
  );
}
