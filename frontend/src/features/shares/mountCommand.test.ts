import {
  composeEntry,
  dockerRunLine,
  hostPath,
  nameError,
  pathError,
  suggestedName,
  type Mount,
} from "./mountCommand";

const mount = (source: string, name: string, readOnly = false): Mount => ({ source, name, readOnly });

describe("ruta en el servidor", () => {
  test.each([
    // `"D:\"` rompería las comillas: siempre con `/`.
    ["D:\\", "D:/"],
    ["d:", "D:/"],
    ["D:/", "D:/"],
    [" E:\\Mis fotos\\ ", "E:/Mis fotos"],
    ["D:\\fotos\\2026", "D:/fotos/2026"],
    ["/", "/"],
    ["/mnt/datos", "/mnt/datos"],
    ["/mnt//datos/", "/mnt/datos"],
    ["/mnt/a\\b", "/mnt/a\\b"],
  ])("%s → %s", (input, expected) => {
    expect(hostPath(input)).toBe(expected);
    expect(pathError(input)).toBeNull();
  });

  test.each([
    "datos",
    "./datos",
    "../datos",
    "~/datos",
    "D",
    "D:datos",
    "\\\\nas\\fotos",
    "//nas/fotos",
    "/mnt/a:b",
    "D:\\a:b",
    "/mnt/../etc",
    "/mnt/a\nb",
  ])("«%s» no vale", (input) => {
    expect(hostPath(input)).toBeNull();
    expect(pathError(input)).toMatch(/^Escribe la ruta completa/);
  });

  test("vacía pide escribirla", () => {
    expect(pathError("  ")).toBe("Escribe la ruta del disco o de la carpeta en el servidor.");
  });
});

describe("nombre", () => {
  test.each([
    ["D:\\", "Disco D"],
    ["e:", "Disco E"],
    ["D:\\Mis fotos\\", "Mis fotos"],
    ["/mnt/datos/", "datos"],
    ["/", ""],
    ["datos", ""],
  ])("de «%s» propone «%s»", (path, name) => {
    expect(suggestedName(path)).toBe(name);
  });

  test("rechaza lo que Docker o Discodrilo no aceptan", () => {
    expect(nameError(" ")).toBe("Escribe un nombre.");
    for (const name of ["a/b", "a\\b", "a:b", "a\nb"]) {
      expect(nameError(name)).toBe("El nombre no puede llevar /, \\ ni :.");
    }
    for (const name of [".", "..", ".oculto"]) {
      expect(nameError(name)).toBe("El nombre no puede empezar por un punto.");
    }
    expect(nameError("Disco D", ["Disco D"])).toMatch(/^Ya hay un disco montado como «Disco D»/);
    expect(nameError("Disco D", ["Disco E"])).toBeNull();
    expect(nameError("L'été 2026")).toBeNull();
  });
});

describe("docker run", () => {
  test.each([
    [mount("D:/", "Disco D"), '-v "D:/:/shares/Disco D"'],
    [mount("D:/", "Disco D", true), '-v "D:/:/shares/Disco D:ro"'],
    [mount("/mnt/datos", "datos"), '-v "/mnt/datos:/shares/datos"'],
    [mount("/mnt/l'été", "l'été"), `-v "/mnt/l'été:/shares/l'été"`],
    // Lo que la terminal cambiaría, entre comillas simples de la suya.
    [mount("/mnt/$HOME", "a"), "-v '/mnt/$HOME:/shares/a'"],
    [mount('/mnt/"x"', "a!"), `-v '/mnt/"x":/shares/a!'`],
    [mount("/mnt/$l'a", "a"), `-v '/mnt/$l'\\''a:/shares/a'`],
    [mount("/mnt/a\\b", "a"), "-v '/mnt/a\\b:/shares/a'"],
    [mount("D:/$x", "l'a`b"), "-v 'D:/$x:/shares/l''a`b'"],
    [mount("D:/a", "“b” ’c"), "-v 'D:/a:/shares/“b” ’’c'"],
  ])("%j → %s", (value, line) => {
    expect(dockerRunLine(value)).toBe(line);
  });
});

describe("Compose", () => {
  test("forma larga, con la sangría de la lista", () => {
    expect(composeEntry(mount("D:/", "Disco D", true))).toBe(
      [
        "      - type: bind",
        "        source: 'D:/'",
        "        target: '/shares/Disco D'",
        "        read_only: true",
      ].join("\n"),
    );
  });

  test("escapa las comillas para YAML y el `$` para Compose", () => {
    const entry = composeEntry(mount("/mnt/l'$a", 'dos "#: ${b}'));
    expect(entry).toContain("source: '/mnt/l''$$a'");
    expect(entry).toContain(`target: '/shares/dos "#: $\${b}'`);
    expect(entry).not.toContain("read_only");
  });
});
