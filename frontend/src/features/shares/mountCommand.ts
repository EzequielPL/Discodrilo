/**
 * Textos de la guía «Cómo conectar otro disco»: el argumento de `docker run` y la entrada de
 * Compose. Todo se queda en el navegador: la ruta del servidor no se envía a nadie.
 */

export interface Mount {
  /** Ruta en el servidor, ya normalizada con `hostPath`. */
  source: string;
  name: string;
  readOnly: boolean;
}

const WINDOWS_PATH = /^([a-z]):(?=[\\/]|$)/i;

/** Hay un carácter de control: ni se ve ni cabe en una línea. */
function hasControl(text: string): boolean {
  return [...text].some((char) => char < " " || char === "\u007f");
}

/**
 * La ruta como la llevan las órdenes, o null si no es absoluta. Las de Windows van con
 * `/`, que Docker acepta igual: `"D:\"` acaba en `\"` y rompe las comillas en varias
 * terminales; `"D:/"` funciona en todas.
 */
export function hostPath(input: string): string | null {
  const text = input.trim();
  if (hasControl(text)) return null;
  const drive = WINDOWS_PATH.exec(text)?.[1];
  const rest = drive ? text.slice(2).replaceAll("\\", "/") : text;
  // Otro `:` lo leería Docker como separador (Windows tampoco lo permite).
  if (rest.includes(":") || (!drive && !rest.startsWith("/"))) return null;
  // `//servidor/…` es una ruta de red de Windows, que Docker no monta así.
  if (!drive && rest.startsWith("//")) return null;
  const segments = rest.split("/").filter(Boolean);
  if (segments.includes("..")) return null;
  return `${drive ? `${drive.toUpperCase()}:` : ""}/${segments.join("/")}`;
}

export function pathError(input: string): string | null {
  if (!input.trim()) return "Escribe la ruta del disco o de la carpeta en el servidor.";
  return hostPath(input)
    ? null
    : "Escribe la ruta completa. En Windows empieza por la letra del disco, como D:\\. En Linux, por /.";
}

/** Nombre propuesto: «Disco D» para una letra y, si no, el de la última carpeta. */
export function suggestedName(input: string): string {
  const path = hostPath(input);
  if (!path) return "";
  const last = path.split("/").filter(Boolean).at(-1);
  if (!last) return "";
  return last.endsWith(":") ? `Disco ${last[0]}` : last;
}

/** `mounted`: nombres de los montajes que ya hay en `/shares`. */
export function nameError(input: string, mounted: string[] = []): string | null {
  const name = input.trim();
  if (!name) return "Escribe un nombre.";
  if (/[\\/:]/.test(name) || hasControl(name)) return "El nombre no puede llevar /, \\ ni :.";
  // Cubre «.» y «..»; los demás nombres con punto delante no salen en Ajustes.
  if (name.startsWith(".")) return "El nombre no puede empezar por un punto.";
  if (mounted.includes(name)) return `Ya hay un disco montado como «${name}». Usa otro nombre.`;
  return null;
}

/**
 * Entre comillas dobles, que valen en bash, PowerShell y cmd. Si dentro hay algo que
 * la terminal cambiaría (`$`, `` ` ``…), entre simples, como las escriba la del servidor:
 * PowerShell en Windows y bash en Linux.
 */
function quote(text: string, windows: boolean): string {
  if (windows) {
    // PowerShell trata las comillas tipográficas como las rectas.
    return /[$`"“”„]/.test(text) ? `'${text.replace(/['‘’‚‛]/g, "$&$&")}'` : `"${text}"`;
  }
  return /[$`"\\!]/.test(text) ? `'${text.replaceAll("'", "'\\''")}'` : `"${text}"`;
}

/** La línea para `docker run`: `-v "D:/:/shares/Disco D"`. */
export function dockerRunLine({ source, name, readOnly }: Mount): string {
  const windows = WINDOWS_PATH.test(source);
  return `-v ${quote(`${source}:/shares/${name}${readOnly ? ":ro" : ""}`, windows)}`;
}

/**
 * La entrada para `volumes:` de Compose, con la sangría del ejemplo del README. En la forma
 * larga el `:` de la letra del disco no se confunde con el que separa las rutas.
 */
export function composeEntry({ source, name, readOnly }: Mount): string {
  // Entre comillas simples nada es especial en YAML, salvo ellas; `$` lo es en Compose.
  const value = (text: string) => `'${text.replaceAll("'", "''").replaceAll("$", "$$$$")}'`;
  return [
    "      - type: bind",
    `        source: ${value(source)}`,
    `        target: ${value(`/shares/${name}`)}`,
    ...(readOnly ? ["        read_only: true"] : []),
  ].join("\n");
}
