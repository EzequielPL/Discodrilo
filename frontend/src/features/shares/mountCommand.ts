/**
 * Textos de la guía «Cómo conectar otro disco o carpeta»: la orden que vuelve a crear el
 * contenedor y la entrada de Compose (ADR 0027 §153 y §154). Todo se queda en el navegador:
 * la ruta del servidor no se envía a nadie.
 */

export interface Mount {
  /** Ruta en el servidor, ya normalizada con `hostPath`. */
  source: string;
  name: string;
  readOnly: boolean;
}

const WINDOWS_PATH = /^([a-z]):(?=[\\/]|$)/i;

/** El servidor es Windows: sus órdenes son para PowerShell y no para bash. */
export function isWindows({ source }: Mount): boolean {
  return WINDOWS_PATH.test(source);
}

/** Hay un carácter de control: ni se ve ni cabe en una línea. */
function hasControl(text: string): boolean {
  return [...text].some((char) => char < " " || char === "\u007f");
}

/**
 * La ruta como la llevan las órdenes, o null si no es absoluta. Las de Windows van con
 * `/`, que Docker acepta igual y no cambia de significado en ninguna terminal.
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

/** Lo que Docker acepta. Así el nombre va sin comillas en las órdenes. */
export function containerError(input: string): string | null {
  const name = input.trim();
  if (!name) return "Escribe el nombre del contenedor.";
  return /^[a-z0-9][a-z0-9_.-]+$/i.test(name)
    ? null
    : "Usa solo letras sin acento, números, puntos y guiones. Empieza por una letra o un número.";
}

/**
 * El argumento de `docker run`: `-v 'D:/:/shares/Disco D'`. Entre comillas simples nada es
 * especial, salvo ellas: van como las lee la terminal del servidor, PowerShell en Windows y
 * bash en Linux.
 */
export function volumeArgument(mount: Mount): string {
  const { source, name, readOnly } = mount;
  const text = `${source}:/shares/${name}${readOnly ? ":ro" : ""}`;
  // PowerShell trata las comillas tipográficas como las rectas.
  const inner = isWindows(mount)
    ? text.replace(/['‘’‚‛]/g, "$&$&")
    : text.replaceAll("'", "'\\''");
  return `-v '${inner}'`;
}

/** Texto fijo de la plantilla: lo que la terminal o Go cambiarían va por su código. */
function templateText(text: string): string {
  const codes: number[] = [];
  const format = text.replace(/[^\p{L}\p{N} /:._-]/gu, (char) => {
    codes.push(char.codePointAt(0)!);
    return "%c";
  });
  return `{{printf \`${format}\` ${codes.join(" ")}}}`;
}

/**
 * Consulta que escribe la orden `docker run` completa, con lo que ya tiene el contenedor y el
 * montaje nuevo. Discodrilo no conoce las rutas del servidor; Docker sí, y solo salen en la
 * terminal. Va sin comillas dobles: Windows PowerShell las quita al llamar a un programa.
 */
function inspectCommand(container: string, mount: Mount): string {
  // Un valor entre comillas simples, con las de dentro como en `volumeArgument`.
  const inner = isWindows(mount) ? "`%c%c` 39 39" : "`%c\\%c%c` 39 39 39";
  const quoted = (value: string) =>
    `{{printf \`%c%s%c\` 39 (join (split ${value} (printf \`%c\` 39)) (printf ${inner})) 39}}`;
  const volume = (source: string) =>
    quoted(`(printf \`%s:%s%s\` ${source} .Destination (or (and (not .RW) \`:ro\`) \`\`))`);
  const template = [
    `docker run -d --name ${container}`,
    "{{with .HostConfig.RestartPolicy.Name}} --restart {{.}}{{end}} --stop-timeout 15",
    "{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}",
    " -p {{if .HostIp}}{{.HostIp}}:{{end}}{{.HostPort}}:{{$p}}{{end}}{{end}}",
    // `PATH` es de la imagen: repetirlo lo dejaría fijo al actualizar.
    `{{range .Config.Env}}{{if ne (index (split . \`=\`) 0) \`PATH\`}} -e ${quoted(".")}{{end}}{{end}}`,
    `{{range .Mounts}} -v {{if eq .Type \`volume\`}}${volume(".Name")}{{else}}${volume(".Source")}{{end}}{{end}}`,
    ` ${templateText(volumeArgument(mount))} {{.Config.Image}}`,
  ].join("");
  return `docker container inspect ${container} --format '${template}'`;
}

/** Cómo se llama el contenedor de antes mientras se comprueba el nuevo. */
export function previousName(container: string): string {
  return `${container}-anterior`;
}

/** Quita el contenedor nuevo y vuelve al de antes. */
export function restoreCommands(container: string): string[] {
  return [
    `docker rm -f ${container}`,
    `docker rename ${previousName(container)} ${container}`,
    `docker start ${container}`,
  ];
}

/**
 * Orden de un solo pegado que vuelve a crear el contenedor con el montaje nuevo. Si no puede
 * leerlo o cambiarle el nombre, no toca nada; si no puede crear el nuevo, vuelve al de antes.
 * En una línea: varias terminales avisan o se paran al pegar más de una.
 */
export function recreateCommand(container: string, mount: Mount): string {
  const inspect = inspectCommand(container, mount);
  const previous = previousName(container);
  const rename = `docker rename ${container} ${previous}`;
  const stop = `docker stop ${previous}`;
  const restore = restoreCommands(container).join("; ");
  const done = "'Listo: ya puedes recargar Discodrilo.'";
  const failed = "'No se pudo crear. Has vuelto al contenedor de antes.'";
  if (!isWindows(mount)) {
    return (
      `orden=$(${inspect}) && ${rename} && { ${stop}; ` +
      `if eval "$orden"; then echo ${done}; else ${restore}; echo ${failed}; fi; }`
    );
  }
  return [
    // Sin esto, PowerShell lee mal los acentos de lo que escribe Docker.
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
    `$orden = (${inspect}) -join [char]10`,
    `if ($orden) { ${rename}`,
    // El 1 cuenta como fallo una orden que PowerShell no llegue a ejecutar.
    `if ($LASTEXITCODE -eq 0) { ${stop}; $global:LASTEXITCODE = 1; Invoke-Expression $orden`,
    `if ($LASTEXITCODE -eq 0) { ${done} } else { ${restore}; ${failed} } } }`,
  ].join("; ");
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
