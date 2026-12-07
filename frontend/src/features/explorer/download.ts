/**
 * Inicia una descarga nativa del navegador con un enlace temporal. El servidor
 * responde con `Content-Disposition: attachment`, así que la página no cambia y
 * el archivo se transmite directamente a disco (nunca se lee con fetch).
 */
export function startDownload(url: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = "";
  link.rel = "noopener";
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
}
