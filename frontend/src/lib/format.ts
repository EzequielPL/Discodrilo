/** Singular o plural según `count`: plural(1, "carpeta") → "carpeta"; plural(3, "carpeta") → "carpetas". */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return count === 1 ? singular : pluralForm;
}

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

const numberFormat = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });

/** Recuento con separador de miles ("10.000"; el español no lo pone en "1000"). */
export function formatCount(count: number): string {
  return numberFormat.format(count);
}

/** Tamaño legible en base 1024 ("1,5 GB"). */
export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${numberFormat.format(value)} ${UNITS[unit]}`;
}

const dateFormat = new Intl.DateTimeFormat("es-ES", { dateStyle: "medium", timeStyle: "short" });

const dayFormat = new Intl.DateTimeFormat("es-ES", { dateStyle: "medium" });

/** Solo el día de una fecha RFC 3339, en formato local. */
export function formatDay(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dayFormat.format(date);
}

/**
 * Fechas de dos archivos que se comparan: «hoy» o el día; si son del mismo día, también
 * la hora, que es lo que los distingue.
 */
export function formatDatePair(a: Date, b: Date): [string, string] {
  if (a.toDateString() === b.toDateString()) return [dateFormat.format(a), dateFormat.format(b)];
  const today = new Date().toDateString();
  const day = (date: Date) => (date.toDateString() === today ? "hoy" : dayFormat.format(date));
  return [day(a), day(b)];
}

/** Fecha RFC 3339 en formato local; devuelve el texto original si no es válida. */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateFormat.format(date);
}
