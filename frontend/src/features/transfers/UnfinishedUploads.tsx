import { useMutation, useQuery } from "@tanstack/react-query";
import { FileUp, TriangleAlert } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { explorerHref, folderText, parentPath, splitPath } from "@/features/explorer/paths";
import { canEditShare } from "@/features/shares/access";
import { api } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/format";
import type { UnfinishedUpload, UploadPolicy } from "@/types/api";
import { CONFLICT_MESSAGES, infoFromApiError, uploadErrorMessage } from "./errors";
import { storedLastModified } from "./resume";
import { CONFLICT_ACTIONS, MAX_VISIBLE, POLICY_LABELS, ProgressBar } from "./UploadList";
import { useUploads } from "./UploadsProvider";

const nameOf = (upload: UnfinishedUpload) => splitPath(upload.path).at(-1) ?? upload.path;

function percent({ offset, length }: UnfinishedUpload): number {
  return length === 0 ? 100 : Math.min(100, Math.floor((offset / length) * 100));
}

function sentText({ offset, length }: UnfinishedUpload): string {
  return `${formatBytes(offset)} de ${formatBytes(length)}`;
}

/** Misma consulta que el menú lateral. */
function useShares() {
  return useQuery({ queryKey: ["shares"], queryFn: api.shares });
}

interface ListProps {
  uploads: UnfinishedUpload[];
  onCancel: (upload: UnfinishedUpload) => void;
}

/** Subidas propias que se envían ahora mismo desde otra pestaña u otro dispositivo. */
export function ActiveElsewhere({ uploads, onCancel }: ListProps) {
  return (
    <List uploads={uploads} label="Subidas desde otra pestaña o dispositivo">
      {(upload) => (
        <Row key={upload.id} upload={upload}>
          <p className="text-xs text-muted">
            Subiéndose ahora desde otra pestaña o dispositivo · {sentText(upload)}
          </p>
          <Progress upload={upload} />
          <Actions>
            <CancelButton upload={upload} onCancel={onCancel} />
          </Actions>
        </Row>
      )}
    </List>
  );
}

/**
 * «A medias» (ADR 0027 §108): subidas paradas que el servidor guarda. El navegador no
 * puede volver a leer el archivo por su cuenta, así que hay que elegirlo otra vez.
 */
export function HalfwayUploads({ uploads, onCancel }: ListProps) {
  const titleId = useId();
  const { enqueue, finishUnfinished } = useUploads();
  const shares = useShares();
  const input = useRef<HTMLInputElement>(null);
  const [choosing, setChoosing] = useState<UnfinishedUpload | null>(null);
  const [mismatch, setMismatch] = useState<{ id: string; text: string } | null>(null);
  const [doubt, setDoubt] = useState<{
    upload: UnfinishedUpload;
    file: File;
    text: string;
  } | null>(null);

  const resume = (upload: UnfinishedUpload, file: File) =>
    enqueue(upload.share_id, [
      { file, path: upload.path, policy: upload.policy, uploadId: upload.id },
    ]);

  const choose = (upload: UnfinishedUpload) => {
    setMismatch(null);
    setChoosing(upload);
    input.current?.click();
  };

  // El servidor continúa por donde iba sin comparar lo ya recibido: con otro archivo
  // quedaría una mezcla de los dos.
  const check = (upload: UnfinishedUpload, file: File) => {
    const size = sizeMismatch(upload, file);
    if (size) {
      setMismatch({ id: upload.id, text: size });
      return;
    }
    const text = doubtAbout(upload, file);
    if (text) setDoubt({ upload, file, text });
    else resume(upload, file);
  };

  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId} className="mb-1 text-base font-semibold">
        A medias
      </h2>
      <p className="mb-3 max-w-prose text-sm text-muted">
        Subidas que se cortaron o se quedaron en pausa, aquí o en otro dispositivo. Elige otra vez
        el mismo archivo y seguirán donde se quedaron. Se eliminan tras 24 horas sin actividad.
      </p>
      <input
        ref={input}
        type="file"
        hidden
        data-testid="archivo-a-medias"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Así elegir dos veces el mismo archivo también avisa.
          event.target.value = "";
          if (file && choosing) check(choosing, file);
        }}
      />
      <List uploads={uploads} label="Subidas a medias">
        {(upload) => {
          const share = shares.data?.shares.find((item) => item.id === upload.share_id);
          // Hasta saber sus permisos no se le quita nada: decide el servidor.
          const blocked = shares.isSuccess && !(share && canEditShare(share));
          return (
            <Row key={upload.id} upload={upload}>
              <HalfwayBody
                upload={upload}
                blocked={blocked}
                onChoose={() => choose(upload)}
                onFinish={(policy) => void finishUnfinished(upload, policy)}
                onCancel={onCancel}
              />
              {mismatch?.id === upload.id && (
                <Alert tone="error" className="mt-2">
                  {mismatch.text}
                </Alert>
              )}
            </Row>
          );
        }}
      </List>

      {doubt && (
        <ConfirmDialog
          title="¿Es el mismo archivo?"
          confirmLabel="Sí, seguir"
          variant="primary"
          onConfirm={() => {
            setDoubt(null);
            resume(doubt.upload, doubt.file);
          }}
          onCancel={() => setDoubt(null)}
        >
          <p className="break-words">{doubt.text}</p>
          <p className="mt-2">
            Si el contenido no es exactamente el mismo, el archivo subido quedará dañado.
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}

function sizeMismatch(upload: UnfinishedUpload, file: File): string | null {
  if (file.size === upload.length) return null;
  let sizes = [formatBytes(file.size), formatBytes(upload.length)];
  if (sizes[0] === sizes[1]) {
    sizes = [file.size, upload.length].map((size) => `${size.toLocaleString("es-ES")} bytes`);
  }
  return `No es el mismo archivo: «${file.name}» ocupa ${sizes[0]} y el que empezaste a subir, ${sizes[1]}.`;
}

/** Motivo para dudar de que sea el mismo archivo, aunque mida igual. */
function doubtAbout(upload: UnfinishedUpload, file: File): string | null {
  const name = nameOf(upload);
  // macOS da los acentos descompuestos.
  if (file.name.normalize("NFC") !== name.normalize("NFC")) {
    return `Has elegido «${file.name}» para seguir la subida de «${name}». Mide lo mismo, pero se llama de otra forma.`;
  }
  const modified = storedLastModified(upload.id);
  if (modified !== null && modified !== file.lastModified) {
    return `«${file.name}» mide lo mismo, pero parece que se ha modificado desde que empezaste a subirlo.`;
  }
  return null;
}

function HalfwayBody({
  upload,
  blocked,
  onChoose,
  onFinish,
  onCancel,
}: {
  upload: UnfinishedUpload;
  /** Ya no puede subir a esa carpeta: solo le queda cancelarla. */
  blocked: boolean;
  onChoose: () => void;
  onFinish: (policy: UploadPolicy) => void;
  onCancel: (upload: UnfinishedUpload) => void;
}) {
  const name = nameOf(upload);
  const kept = `Se guarda hasta el ${formatDate(upload.expires_at)}`;
  const cancel = <CancelButton upload={upload} onCancel={onCancel} />;
  const lost = blocked && (
    <p className="text-xs text-warning">Ya no puedes subir archivos a esta carpeta.</p>
  );

  if (upload.state === "conflict") {
    const conflict = upload.conflict ?? "exists";
    return (
      <>
        <p className="text-xs text-warning">
          Conflicto pendiente: {CONFLICT_MESSAGES[conflict]}
        </p>
        <p className="text-xs text-muted">Ya está subido entero · {kept}</p>
        {lost}
        <Actions>
          {!blocked &&
            CONFLICT_ACTIONS[conflict].map((policy) => (
              <Button
                key={policy}
                variant={policy === "replace" ? "danger" : "secondary"}
                aria-label={`${POLICY_LABELS[policy]} ${name}`}
                onClick={() => onFinish(policy)}
              >
                {POLICY_LABELS[policy]}
              </Button>
            ))}
          {cancel}
        </Actions>
      </>
    );
  }

  const sent = upload.offset === upload.length;
  return (
    <>
      <p className="text-xs text-muted">
        {sent ? "Subido entero, pero sin guardar en la carpeta" : sentText(upload)} · {kept}
      </p>
      <Progress upload={upload} />
      {lost}
      <Actions>
        {!blocked &&
          (sent ? (
            <Button
              variant="secondary"
              aria-label={`Terminar ${name}`}
              onClick={() => onFinish(upload.policy)}
            >
              Terminar
            </Button>
          ) : (
            <Button
              variant="secondary"
              aria-label={`Elegir el archivo para seguir ${name}`}
              onClick={onChoose}
            >
              Elegir el archivo para seguir
            </Button>
          ))}
        {cancel}
      </Actions>
    </>
  );
}

function List({
  uploads,
  label,
  children,
}: {
  uploads: UnfinishedUpload[];
  label: string;
  children: (upload: UnfinishedUpload) => ReactNode;
}) {
  const rest = uploads.length - MAX_VISIBLE;
  return (
    <ul
      aria-label={label}
      className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface"
    >
      {uploads.slice(0, MAX_VISIBLE).map(children)}
      {rest > 0 && <li className="px-4 py-2 text-xs text-muted">… y {rest} más.</li>}
    </ul>
  );
}

function Row({ upload, children }: { upload: UnfinishedUpload; children: ReactNode }) {
  const shares = useShares();
  const share = shares.data?.shares.find((item) => item.id === upload.share_id);
  const conflict = upload.state === "conflict";
  const Icon = conflict ? TriangleAlert : FileUp;
  return (
    <li className="flex items-start gap-3 px-3 py-3 sm:px-4">
      <Icon
        aria-hidden="true"
        className={`mt-0.5 size-5 shrink-0 ${conflict ? "text-warning" : "text-muted"}`}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="break-words font-medium">{nameOf(upload)}</p>
        <p className="break-words text-sm text-muted">
          {share ? (
            <Link
              to={explorerHref(share.id, parentPath(upload.path))}
              className="text-accent underline-offset-4 hover:underline"
            >
              {folderText(share.name, upload.path)}
            </Link>
          ) : (
            shares.isSuccess && "Carpeta no disponible"
          )}
        </p>
        {children}
      </div>
    </li>
  );
}

function Progress({ upload }: { upload: UnfinishedUpload }) {
  return (
    <div className="mt-1">
      <ProgressBar value={percent(upload)} label={`Progreso de ${nameOf(upload)}`} />
    </div>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="mt-2 flex flex-wrap gap-2">{children}</div>;
}

function CancelButton({
  upload,
  onCancel,
}: {
  upload: UnfinishedUpload;
  onCancel: (upload: UnfinishedUpload) => void;
}) {
  return (
    <Button
      variant="ghost"
      aria-label={`Cancelar ${nameOf(upload)}`}
      onClick={() => onCancel(upload)}
    >
      Cancelar
    </Button>
  );
}

/** Fuera de las listas: la subida puede cambiar de una a otra con el diálogo abierto. */
export function CancelUnfinishedDialog({
  upload,
  onClose,
}: {
  upload: UnfinishedUpload;
  onClose: () => void;
}) {
  const { cancelUnfinished } = useUploads();
  const toast = useToast();
  const cancel = useMutation({
    mutationFn: () => cancelUnfinished(upload.id),
    onSuccess: () => {
      onClose();
      toast.success("Subida cancelada.");
    },
  });
  return (
    <ConfirmDialog
      title="Cancelar subida"
      confirmLabel="Cancelar subida"
      cancelLabel="Volver"
      pending={cancel.isPending}
      error={cancel.isError ? uploadErrorMessage(infoFromApiError(cancel.error)) : null}
      onConfirm={() => cancel.mutate()}
      onCancel={onClose}
    >
      <p className="break-words">
        Se eliminará del servidor lo que ya se había subido de «{nameOf(upload)}». El archivo de tu
        dispositivo no se toca.
      </p>
      {/* Siempre: en pausa o recién cortada, otra pestaña puede seguir con ella. */}
      <p className="mt-2">Si está abierta en otra pestaña o dispositivo, allí se cortará.</p>
    </ConfirmDialog>
  );
}
