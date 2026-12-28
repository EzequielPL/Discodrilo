import { Link } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { formatBytes, plural } from "@/lib/format";
import { PLAN_STATUS_MESSAGES } from "./errors";
import { lacksSpace, type UploadPlanResult } from "./plan";

/** Filas visibles de la lista de no subibles; el resto se resume. */
const MAX_LISTED = 200;

export function filesText(count: number): string {
  return `${count} ${count === 1 ? "archivo" : "archivos"}`;
}

interface UploadReviewDialogProps {
  plan: UploadPlanResult;
  onContinue: () => void;
  onCancel: () => void;
}

/**
 * Revisión previa cuando el plan trae archivos no subibles (bloqueados, no
 * válidos, excluidos, en curso) o el total supera el espacio libre conocido.
 */
export function UploadReviewDialog({ plan, onContinue, onCancel }: UploadReviewDialogProps) {
  const uploadable = plan.ready.length + plan.conflicts.length;
  const uploadableSize = [...plan.ready, ...plan.conflicts].reduce(
    (sum, candidate) => sum + candidate.file.size,
    0,
  );
  const hidden = plan.rejected.length - MAX_LISTED;

  return (
    <Dialog title="Revisar la subida" onClose={onCancel} size="lg">
      <p className="text-sm">
        {uploadable > 0
          ? `Se ${plural(uploadable, "puede", "pueden")} subir ${filesText(uploadable)} (${formatBytes(uploadableSize)}).`
          : "No hay ningún archivo que se pueda subir."}
        {plan.conflicts.length > 0 &&
          ` ${plan.conflicts.length === 1 ? "Uno ya existe" : `${plan.conflicts.length} ya existen`}: a continuación podrás elegir qué hacer.`}
      </p>
      {lacksSpace(plan) && (
        <Alert tone="warning">
          Puede que no haya espacio suficiente: la subida ocupa {formatBytes(plan.totalSize)} y
          quedan {formatBytes(plan.freeSpace ?? 0)} libres.
        </Alert>
      )}
      {plan.rejected.length > 0 && (
        <div className="flex flex-col gap-2 text-sm">
          <p className="font-medium">
            No se {plural(plan.rejected.length, "subirá", "subirán")} {filesText(plan.rejected.length)}:
          </p>
          <ul className="flex max-h-60 flex-col gap-1 overflow-auto rounded-sm border border-line p-2">
            {plan.rejected.slice(0, MAX_LISTED).map((item) => (
              <li key={item.path} className="break-words">
                <span className="font-medium">{item.path}</span>
                <span className="text-muted">: {item.reason}</span>
              </li>
            ))}
            {hidden > 0 && <li className="text-muted">… y {filesText(hidden)} más.</li>}
          </ul>
          {plan.rejected.some((item) => item.reason === PLAN_STATUS_MESSAGES.in_progress) && (
            <p className="text-muted">
              Si empezaste tú la subida en curso, puedes seguirla o cancelarla en{" "}
              <Link to="/transferencias" className="text-accent underline underline-offset-4">
                Transferencias
              </Link>
              .
            </p>
          )}
        </div>
      )}
      {plan.excluded > 0 && (
        <p className="text-sm text-muted">
          Se omitieron {plan.excluded} {plan.excluded === 1 ? "elemento oculto o" : "elementos ocultos o"}{" "}
          de sistema.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} autoFocus={uploadable === 0}>
          {uploadable > 0 ? "Cancelar" : "Cerrar"}
        </Button>
        {uploadable > 0 && (
          <Button onClick={onContinue} autoFocus>
            Continuar
          </Button>
        )}
      </div>
    </Dialog>
  );
}
