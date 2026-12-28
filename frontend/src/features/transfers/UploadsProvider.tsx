import { useQueryClient } from "@tanstack/react-query";
import { Upload, type DetailedError } from "tus-js-client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from "react";
import { meKey } from "@/features/auth/session";
import { ApiError, api, getCsrfToken } from "@/lib/api";
import type { UnfinishedUpload, UploadInfo, UploadPolicy } from "@/types/api";
import {
  fingerprintOf,
  forgetAllStored,
  forgetStored,
  forgetStoredUpload,
  storedUploadIds,
  uploadIdFromUrl,
} from "./resume";
import { infoFromApiError, infoFromTusError, uploadErrorMessage } from "./errors";
import {
  initialUploadsState,
  isActive,
  uploadsReducer,
  type NewUpload,
  type UploadItem,
  type UploadsState,
} from "./state";

/** Subidas simultáneas como máximo; el resto espera en cola. */
export const MAX_CONCURRENT_UPLOADS = 3;
/** Tamaño de cada PATCH (ADR 0005). */
export const CHUNK_SIZE = 8 * 1024 * 1024;
export const UPLOADS_ENDPOINT = "/api/v1/uploads";
export const uploadHistoryKey = ["upload-history"] as const;
/** Subidas propias sin terminar, también las de otros navegadores (ADR 0026 §30). */
export const unfinishedUploadsKey = ["unfinished-uploads"] as const;
/**
 * Esperas entre reintentos automáticos. Suman más que el plazo sin datos del
 * servidor (20 s): tras un corte de red, el PATCH viejo retiene la subida (423)
 * hasta entonces.
 */
export const RETRY_DELAYS = [0, 1000, 3000, 5000, 10000, 20000, 30000];
/** Intervalo mínimo entre actualizaciones de progreso de un mismo archivo. */
const PROGRESS_INTERVAL_MS = 250;
/** Lo que se espera como mucho a cancelar las subidas en el servidor al cerrar sesión. */
export const CANCEL_ALL_TIMEOUT_MS = 3000;
/** Las recargas del listado y del historial se agrupan para no repetirlas por cada archivo. */
const REFRESH_DELAY_MS = 300;

export interface FileToUpload {
  file: File;
  /** Ruta de destino relativa al share. */
  path: string;
  policy: UploadPolicy;
  /** Subida del servidor que se continúa con este archivo. */
  uploadId?: string;
}

export interface UploadsApi {
  state: UploadsState;
  enqueue: (shareId: string, files: FileToUpload[]) => void;
  pause: (id: string) => void;
  resume: (id: string) => void;
  retry: (id: string) => void;
  cancel: (id: string) => Promise<void>;
  resolveConflict: (id: string, policy: UploadPolicy) => Promise<void>;
  /**
   * Publica con `policy` una subida sin terminar que ya tiene todos sus bytes en el
   * servidor, aunque se empezara en otro navegador (ADR 0026 §30).
   */
  finishUnfinished: (upload: UploadInfo, policy: UploadPolicy) => Promise<void>;
  /** Cancela una subida sin terminar que no lleva esta pestaña. Falla si el servidor no puede. */
  cancelUnfinished: (uploadId: string) => Promise<void>;
  clearCompleted: () => void;
  setMinimized: (minimized: boolean) => void;
  /**
   * Oculta el panel sin detener nada; si ya no queda nada en curso, quita además
   * las completadas, que están en el historial.
   */
  hidePanel: () => void;
  /**
   * Detiene todo y cancela en el servidor lo que no terminó (antes de cerrar
   * sesión): si no, bloquearía esos destinos hasta la limpieza de 24 h. No falla
   * ni espera más de CANCEL_ALL_TIMEOUT_MS.
   */
  cancelAll: () => Promise<void>;
  /** Detiene todo y vacía el panel (al cerrar sesión). */
  reset: () => void;
}

const UploadsContext = createContext<UploadsApi | null>(null);

/** Lo que no cabe en el estado de React: el archivo y la instancia de tus. */
interface Runtime {
  file: File;
  fingerprint: string;
  upload: Upload | null;
  lastProgressAt: number;
}

/**
 * Si la subida que recuerda este navegador ya se publicó: pudo terminarse en otro. El
 * servidor la conserva 24 h y respondería «completada» sin guardar nada.
 */
async function alreadyPublished(uploadUrl: string | null): Promise<boolean> {
  const uploadId = uploadIdFromUrl(uploadUrl);
  if (!uploadId) return false;
  try {
    return (await api.upload(uploadId)).state === "completed";
  } catch {
    // Si ya no existe o no hay conexión, lo resuelve tus al reanudar.
    return false;
  }
}

/** Carpetas cuyo listado cambia al publicar `path`: su padre y todos los ancestros. */
function affectedFolders(path: string): string[] {
  const parts = path.split("/").filter(Boolean).slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/")).concat("");
}

/**
 * Estado de las subidas, por encima del router (ADR 0004): navegar entre carpetas
 * o pantallas no las interrumpe. Contexto + reducer; los objetos de tus y los
 * `File` viven en refs porque no son estado de interfaz.
 */
export function UploadsProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(uploadsReducer, initialUploadsState);
  const queryClient = useQueryClient();
  const stateRef = useRef(state);
  const runtimes = useRef(new Map<string, Runtime>());
  /** Subidas con tus en marcha (cuentan para el máximo simultáneo). */
  const transferring = useRef(new Set<string>());
  const nextId = useRef(1);
  const pendingRefresh = useRef(new Map<string, Set<string>>());
  const refreshTimer = useRef<number | null>(null);

  useLayoutEffect(() => {
    stateRef.current = state;
  });

  const findItem = useCallback(
    (id: string) => stateRef.current.items.find((item) => item.id === id),
    [],
  );

  /** `published`: dónde quedó el archivo; sin él (cancelada) solo cambia el historial. */
  const scheduleRefresh = useCallback(
    (published?: { shareId: string; path: string }) => {
      if (published) {
        const folders = pendingRefresh.current.get(published.shareId) ?? new Set<string>();
        for (const folder of affectedFolders(published.path)) folders.add(folder);
        pendingRefresh.current.set(published.shareId, folders);
      }
      if (refreshTimer.current !== null) return;
      refreshTimer.current = window.setTimeout(() => {
        refreshTimer.current = null;
        const pending = pendingRefresh.current;
        pendingRefresh.current = new Map();
        for (const [share, paths] of pending) {
          for (const folder of paths) {
            void queryClient.invalidateQueries({ queryKey: ["entries", share, folder] });
          }
          void queryClient.invalidateQueries({ queryKey: ["folder-picker", share] });
        }
        // El espacio libre de las tarjetas de Inicio.
        if (pending.size > 0) void queryClient.invalidateQueries({ queryKey: ["shares"] });
        void queryClient.invalidateQueries({ queryKey: uploadHistoryKey });
        void queryClient.invalidateQueries({ queryKey: unfinishedUploadsKey });
      }, REFRESH_DELAY_MS);
    },
    [queryClient],
  );

  useEffect(
    () => () => {
      if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
    },
    [],
  );

  const onAuthLost = useCallback(
    (status: number | null) => {
      if (status === 401) void queryClient.invalidateQueries({ queryKey: meKey, exact: true });
    },
    [queryClient],
  );

  /**
   * Pide el estado (`GET`) o publica (`finish`) y aplica la respuesta. Si una
   * publicación cortada sigue en `committing`, se reintenta sin retransmitir
   * (ADR 0026, punto 3); si `finish` responde 409, se vuelve a pedir decisión.
   */
  const settle = useCallback(
    async function settle(
      id: string,
      uploadId: string,
      kind: "status" | "finish",
      request: () => Promise<UploadInfo>,
      note: string | null = null,
    ): Promise<void> {
      let info: UploadInfo;
      try {
        info = await request();
      } catch (error) {
        const details = infoFromApiError(error);
        onAuthLost(details.status);
        if (kind === "finish" && error instanceof ApiError && error.code === "CONFLICT") {
          return settle(id, uploadId, "status", () => api.upload(uploadId), "El conflicto sigue sin resolverse");
        }
        const item = findItem(id);
        if (item?.conflict) {
          dispatch({ type: "conflict", id, conflict: item.conflict, error: uploadErrorMessage(details) });
        } else {
          dispatch({ type: "fail", id, error: uploadErrorMessage(details) });
        }
        return;
      }
      const item = findItem(id);
      if (!item) return;
      switch (info.state) {
        case "completed":
          dispatch({ type: "complete", id, finalPath: info.final_path });
          forgetStored(runtimes.current.get(id)?.fingerprint);
          forgetStoredUpload(uploadId);
          scheduleRefresh({ shareId: item.shareId, path: info.final_path ?? item.path });
          return;
        case "conflict":
          // Reanudada con otra política: ya se decidió al volver a elegir el archivo.
          if (note === null && kind === "status" && item.policy !== "fail" && item.policy !== info.policy) {
            return settle(id, uploadId, "finish", () => api.finishUpload(uploadId, item.policy));
          }
          dispatch({ type: "conflict", id, conflict: info.conflict ?? "exists", error: note });
          return;
        case "committing":
          if (kind === "status") {
            return settle(id, uploadId, "finish", () => api.finishUpload(uploadId, item.policy));
          }
          dispatch({ type: "fail", id, error: "La publicación no terminó; reinténtalo" });
          return;
        case "receiving":
          // Todos los bytes llegaron pero la publicación no terminó (p. ej. se
          // cortó la conexión al final): se publica sin retransmitir.
          if (kind === "status" && info.offset === info.length) {
            return settle(id, uploadId, "finish", () => api.finishUpload(uploadId, item.policy));
          }
          dispatch({
            type: "fail",
            id,
            error: "La transferencia no terminó; reinténtalo",
            transferred: false,
          });
      }
    },
    [findItem, onAuthLost, scheduleRefresh],
  );

  /** Consultas de estado en curso (evita repetirlas si el planificador se ejecuta dos veces). */
  const verifying = useRef(new Set<string>());

  /** Tras el último PATCH (204 aunque haya conflicto) se consulta el estado. */
  const verify = useCallback(
    async (id: string) => {
      if (verifying.current.has(id)) return;
      const item = findItem(id);
      const uploadId =
        item?.uploadId ?? uploadIdFromUrl(runtimes.current.get(id)?.upload?.url ?? null);
      dispatch({ type: "verify", id });
      if (!uploadId) {
        dispatch({ type: "fail", id, error: "No se pudo identificar la subida", transferred: false });
        return;
      }
      verifying.current.add(id);
      try {
        await settle(id, uploadId, "status", () => api.upload(uploadId));
      } finally {
        verifying.current.delete(id);
      }
    },
    [findItem, settle],
  );

  const createUpload = useCallback(
    (item: UploadItem, runtime: Runtime): Upload => {
      const { id } = item;
      const upload: Upload = new Upload(runtime.file, {
        endpoint: new URL(UPLOADS_ENDPOINT, window.location.origin).href,
        chunkSize: CHUNK_SIZE,
        retryDelays: RETRY_DELAYS,
        metadata: {
          share_id: item.shareId,
          path: item.path,
          policy: item.policy,
          filename: item.name,
        },
        fingerprint: () => Promise.resolve(runtime.fingerprint),
        storeFingerprintForResuming: true,
        // Transferida no es publicada: la huella se olvida al completarse (settle),
        // para poder decidir un conflicto aunque se cierre la pestaña.
        removeFingerprintOnSuccess: false,
        onBeforeRequest: (request) => {
          const method = request.getMethod();
          if (method !== "GET" && method !== "HEAD") {
            request.setHeader("X-CSRF-Token", getCsrfToken() ?? "");
          }
        },
        // Si HEAD falla (502 del proxy, 401…), tus-js-client olvida la URL y crea otra
        // subida, que choca (409) con la anterior. `uploadUrl` hace que cada reintento
        // reanude la misma; solo se descarta si ya no existe en el servidor.
        onAfterResponse: (request, response) => {
          if (request.getMethod() === "HEAD" && [404, 410].includes(response.getStatus())) {
            upload.options.uploadUrl = null;
          }
        },
        // Se reintenta solo lo transitorio: sin respuesta, 408 (cuerpo cortado),
        // 423 (otra petición de la subida en curso), un 409 de PATCH (el reintento
        // consulta el offset con HEAD) o de POST si la subida que ocupa el destino es
        // esta misma, o 5xx (salvo disco lleno).
        onShouldRetry: (error: DetailedError, retryAttempt: number) => {
          const status = error.originalResponse?.getStatus() ?? 0;
          const retry =
            status === 0 ||
            (status === 409
              ? error.originalRequest?.getMethod() === "PATCH" || Boolean(upload.options.uploadUrl)
              : status === 408 || status === 423 || (status >= 500 && status !== 507));
          // Solo para el panel (ADR 0027 §48): la decisión y las esperas son de tus.
          if (retry) {
            dispatch({ type: "retrying", id, attempt: (retryAttempt ?? 0) + 1, offline: status === 0 });
          }
          return retry;
        },
        onUploadUrlAvailable: () => {
          upload.options.uploadUrl = upload.url;
          const uploadId = uploadIdFromUrl(upload.url);
          if (uploadId) dispatch({ type: "created", id, uploadId });
        },
        onProgress: (sent) => {
          const now = Date.now();
          if (now - runtime.lastProgressAt < PROGRESS_INTERVAL_MS) return;
          runtime.lastProgressAt = now;
          dispatch({ type: "progress", id, bytes: sent, at: now });
        },
        onSuccess: () => {
          transferring.current.delete(id);
          const uploadId = uploadIdFromUrl(upload.url);
          if (uploadId) dispatch({ type: "created", id, uploadId });
          void verify(id);
        },
        onError: (error) => {
          transferring.current.delete(id);
          const info = infoFromTusError(error);
          onAuthLost(info.status);
          dispatch({ type: "fail", id, error: uploadErrorMessage(info) });
        },
      });
      return upload;
    },
    [onAuthLost, verify],
  );

  /** Arranca (o continúa) la transferencia de una subida en cola. */
  const begin = useCallback(
    async (item: UploadItem) => {
      if (item.transferred) {
        void verify(item.id);
        return;
      }
      const runtime = runtimes.current.get(item.id);
      if (!runtime) {
        dispatch({ type: "fail", id: item.id, error: "Vuelve a elegir el archivo para subirlo" });
        return;
      }
      transferring.current.add(item.id);
      dispatch({ type: "start", id: item.id });
      if (!runtime.upload) {
        const upload = createUpload(item, runtime);
        runtime.upload = upload;
        if (item.uploadId) {
          // Elegida en «Transferencias»: se sabe cuál es aunque se empezara en otro navegador.
          upload.options.uploadUrl = `${upload.options.endpoint}/${encodeURIComponent(item.uploadId)}`;
        } else {
          // Reanuda una subida anterior del mismo archivo y destino si el navegador la recuerda.
          try {
            const previous = await upload.findPreviousUploads();
            const match = previous.find(
              (candidate) =>
                candidate.metadata.share_id === item.shareId &&
                candidate.metadata.path === item.path,
            );
            if (match && (await alreadyPublished(match.uploadUrl))) {
              forgetStored(runtime.fingerprint);
            } else if (match) {
              upload.resumeFromPreviousUpload(match);
              upload.options.uploadUrl = match.uploadUrl;
            }
          } catch {
            // Sin almacenamiento local se empieza de cero.
          }
        }
      }
      // Pudo pausarse o cancelarse mientras se buscaba la subida anterior.
      if (!transferring.current.has(item.id)) return;
      runtime.upload?.start();
    },
    [createUpload, verify],
  );

  // Planificador: mantiene hasta MAX_CONCURRENT_UPLOADS transferencias en marcha.
  useEffect(() => {
    for (const item of state.items) {
      if (item.status !== "queued") continue;
      if (item.transferred) {
        void begin(item);
        continue;
      }
      if (transferring.current.size >= MAX_CONCURRENT_UPLOADS) continue;
      if (transferring.current.has(item.id)) continue;
      void begin(item);
    }
  }, [state.items, begin]);

  const hasActive = state.items.some(isActive);
  useEffect(() => {
    if (!hasActive) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      // Navegadores antiguos necesitan returnValue para mostrar el aviso.
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasActive]);

  const enqueue = useCallback((shareId: string, files: FileToUpload[]) => {
    const uploads: NewUpload[] = files.map(({ file, path, policy, uploadId }) => {
      const id = `subida-${nextId.current++}`;
      runtimes.current.set(id, {
        file,
        fingerprint: fingerprintOf(shareId, path, file),
        upload: null,
        lastProgressAt: 0,
      });
      return { id, shareId, path, size: file.size, policy, uploadId };
    });
    if (uploads.length > 0) dispatch({ type: "add", uploads });
  }, []);

  const stop = useCallback((id: string) => {
    transferring.current.delete(id);
    const upload = runtimes.current.get(id)?.upload;
    if (upload) void upload.abort(false).catch(() => {});
  }, []);

  const pause = useCallback(
    (id: string) => {
      stop(id);
      dispatch({ type: "pause", id });
    },
    [stop],
  );

  const resume = useCallback((id: string) => dispatch({ type: "resume", id }), []);
  const retry = useCallback((id: string) => dispatch({ type: "retry", id }), []);

  const cancelOnServer = useCallback(
    async (uploadId: string) => {
      // Fuera de la lista ya: si no, reaparecería como «a medias» hasta la siguiente consulta.
      await queryClient.cancelQueries({ queryKey: unfinishedUploadsKey });
      queryClient.setQueryData<{ uploads: UnfinishedUpload[] }>(
        unfinishedUploadsKey,
        (data) => data && { uploads: data.uploads.filter((upload) => upload.id !== uploadId) },
      );
      try {
        await api.cancelUpload(uploadId);
        forgetStoredUpload(uploadId);
      } finally {
        // Si falló, la consulta la devuelve a la lista.
        scheduleRefresh();
      }
    },
    [queryClient, scheduleRefresh],
  );

  const cancel = useCallback(
    async (id: string) => {
      const item = findItem(id);
      const runtime = runtimes.current.get(id);
      stop(id);
      dispatch({ type: "remove", id });
      runtimes.current.delete(id);
      if (runtime) forgetStored(runtime.fingerprint);
      const uploadId = item?.uploadId ?? uploadIdFromUrl(runtime?.upload?.url ?? null);
      if (!uploadId || item?.status === "completed") return;
      try {
        await cancelOnServer(uploadId);
      } catch {
        // Si ya no existe, nada; si falla, sigue en «A medias» y el servidor la limpia a las 24 h.
      }
    },
    [cancelOnServer, findItem, stop],
  );

  const cancelUnfinished = useCallback(
    async (uploadId: string) => {
      try {
        await cancelOnServer(uploadId);
      } catch (error) {
        // Caducó, se publicó o se canceló en otro sitio: ya no está a medias.
        if (!(error instanceof ApiError && error.status === 404)) throw error;
        forgetStoredUpload(uploadId);
      }
    },
    [cancelOnServer],
  );

  const resolveConflict = useCallback(
    async (id: string, policy: UploadPolicy) => {
      const uploadId = findItem(id)?.uploadId;
      if (!uploadId) return;
      dispatch({ type: "resolve", id, policy });
      await settle(id, uploadId, "finish", () => api.finishUpload(uploadId, policy));
    },
    [findItem, settle],
  );

  const finishUnfinished = useCallback(
    async (upload: UploadInfo, policy: UploadPolicy) => {
      const id = `subida-${nextId.current++}`;
      const { share_id: shareId, path, length: size, id: uploadId, conflict } = upload;
      dispatch({ type: "adopt", upload: { id, shareId, path, size, policy, uploadId }, conflict });
      await settle(id, uploadId, "finish", () => api.finishUpload(uploadId, policy));
    },
    [settle],
  );

  const clearCompleted = useCallback(() => {
    for (const item of stateRef.current.items) {
      if (item.status === "completed") runtimes.current.delete(item.id);
    }
    dispatch({ type: "clear-completed" });
  }, []);

  const setMinimized = useCallback(
    (minimized: boolean) => dispatch({ type: "minimize", minimized }),
    [],
  );

  const hidePanel = useCallback(() => {
    if (!stateRef.current.items.some(isActive)) clearCompleted();
    dispatch({ type: "hide" });
  }, [clearCompleted]);

  const cancelAll = useCallback(async () => {
    for (const id of runtimes.current.keys()) stop(id);
    const ids = new Set<string>();
    for (const item of stateRef.current.items) {
      if (item.status !== "completed" && item.uploadId) ids.add(item.uploadId);
    }
    // También las de pestañas ya cerradas.
    for (const uploadId of storedUploadIds()) ids.add(uploadId);
    if (ids.size === 0) return;
    let timer = 0;
    await Promise.race([
      Promise.allSettled([...ids].map((uploadId) => api.cancelUpload(uploadId))),
      new Promise((resolve) => {
        timer = window.setTimeout(resolve, CANCEL_ALL_TIMEOUT_MS);
      }),
    ]);
    window.clearTimeout(timer);
  }, [stop]);

  const reset = useCallback(() => {
    for (const id of runtimes.current.keys()) stop(id);
    runtimes.current.clear();
    transferring.current.clear();
    // Otro usuario del mismo navegador no debe ver ni reanudar estas subidas.
    forgetAllStored();
    dispatch({ type: "reset" });
  }, [stop]);

  const value = useMemo<UploadsApi>(
    () => ({
      state,
      enqueue,
      pause,
      resume,
      retry,
      cancel,
      resolveConflict,
      finishUnfinished,
      cancelUnfinished,
      clearCompleted,
      setMinimized,
      hidePanel,
      cancelAll,
      reset,
    }),
    [
      state,
      enqueue,
      pause,
      resume,
      retry,
      cancel,
      resolveConflict,
      finishUnfinished,
      cancelUnfinished,
      clearCompleted,
      setMinimized,
      hidePanel,
      cancelAll,
      reset,
    ],
  );

  return <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>;
}

/** Acceso a las subidas; requiere UploadsProvider por encima del router. */
export function useUploads(): UploadsApi {
  const uploads = useContext(UploadsContext);
  if (!uploads) throw new Error("useUploads fuera de UploadsProvider");
  return uploads;
}
