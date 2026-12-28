import { useRef, useState, type ReactNode } from "react";
import { errorMessage } from "@/components/ui/QueryState";
import { useToast } from "@/components/ui/Toast";
import { isApiError } from "@/lib/api";
import type { UploadPolicy } from "@/types/api";
import { ConflictDialog, type ConflictChoice } from "./ConflictDialog";
import type { Picked } from "./files";
import { lacksSpace, planUpload, type UploadPlanResult } from "./plan";
import { UploadReviewDialog } from "./UploadReviewDialog";
import { useUploads, type FileToUpload } from "./UploadsProvider";

type Step =
  | { step: "idle" }
  | { step: "planning" }
  | { step: "review"; plan: UploadPlanResult }
  | { step: "conflicts"; plan: UploadPlanResult };

const POLICY: Record<Exclude<ConflictChoice, "skip">, UploadPolicy> = {
  replace: "replace",
  rename: "rename",
};

/**
 * Flujo de una subida desde el explorador (RF-5): plan → revisión (si hay no
 * subibles o falta espacio) → conflictos → cola global. Devuelve `start` y los
 * diálogos que hay que pintar.
 */
export function useUploadFlow({
  shareId,
  shareName,
  folder,
}: {
  shareId: string;
  shareName: string;
  folder: string;
}) {
  const uploads = useUploads();
  const toast = useToast();
  const [state, setState] = useState<Step>({ step: "idle" });
  // Cada inicio invalida las respuestas de planes anteriores (p. ej. si se canceló).
  const generation = useRef(0);

  function enqueue(plan: UploadPlanResult, choices: ConflictChoice[] = []) {
    const files: FileToUpload[] = plan.ready.map(({ file, path }) => ({
      file,
      path,
      policy: "fail",
    }));
    plan.conflicts.forEach(({ file, path }, index) => {
      const choice = choices[index] ?? "skip";
      if (choice !== "skip") files.push({ file, path, policy: POLICY[choice] });
    });
    setState({ step: "idle" });
    if (files.length === 0) {
      toast.success("No se ha subido nada: se queda lo que ya estaba.");
      return;
    }
    uploads.enqueue(shareId, files);
  }

  function afterReview(plan: UploadPlanResult) {
    if (plan.conflicts.length > 0) setState({ step: "conflicts", plan });
    else enqueue(plan);
  }

  async function start(picked: Picked) {
    if (state.step !== "idle") return;
    if (picked.files.length === 0) {
      if (picked.excluded > 0) {
        toast.error("No hay nada que subir: solo había archivos ocultos o de sistema.");
      }
      return;
    }
    const current = ++generation.current;
    setState({ step: "planning" });
    let plan: UploadPlanResult;
    try {
      plan = await planUpload(shareId, folder, picked.files, picked.excluded);
    } catch (error) {
      if (current !== generation.current) return;
      setState({ step: "idle" });
      toast.error(
        isApiError(error, "SHARE_READ_ONLY")
          ? "Esta carpeta compartida es de solo lectura: no se puede subir."
          : `No se pudo preparar la subida: ${errorMessage(error)}`,
      );
      return;
    }
    if (current !== generation.current) return;
    if (plan.rejected.length > 0 || lacksSpace(plan)) setState({ step: "review", plan });
    else afterReview(plan);
  }

  function cancel() {
    generation.current += 1;
    setState({ step: "idle" });
  }

  let dialogs: ReactNode = null;
  if (state.step === "review") {
    const { plan } = state;
    dialogs = (
      <UploadReviewDialog plan={plan} onCancel={cancel} onContinue={() => afterReview(plan)} />
    );
  } else if (state.step === "conflicts") {
    const { plan } = state;
    dialogs = (
      <ConflictDialog
        conflicts={plan.conflicts}
        shareName={shareName}
        onCancel={cancel}
        onDone={(choices) => enqueue(plan, choices)}
      />
    );
  }

  return { start, pending: state.step === "planning", dialogs };
}
