import {
  composeEntry,
  containerError,
  hostPath,
  nameError,
  pathError,
  recreateCommand,
  suggestedName,
  volumeArgument,
  type Mount,
} from "./mountCommand";

const mount = (source: string, name: string, readOnly = false): Mount => ({ source, name, readOnly });

describe("ruta en el servidor", () => {
  test.each([
    // Siempre con `/`.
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
    [mount("D:/", "Disco D"), "-v 'D:/:/shares/Disco D'"],
    [mount("D:/", "Disco D", true), "-v 'D:/:/shares/Disco D:ro'"],
    [mount("F:/Fotos", "Fotos"), "-v 'F:/Fotos:/shares/Fotos'"],
    [mount("/mnt/$HOME", 'a"!'), `-v '/mnt/$HOME:/shares/a"!'`],
    [mount("/mnt/a\\b", "a"), "-v '/mnt/a\\b:/shares/a'"],
    // El apóstrofo, como lo lee cada terminal.
    [mount("/mnt/l'été", "a"), "-v '/mnt/l'\\''été:/shares/a'"],
    [mount("D:/$x", "l'a`b"), "-v 'D:/$x:/shares/l''a`b'"],
    [mount("D:/a", "“b” ’c"), "-v 'D:/a:/shares/“b” ’’c'"],
  ])("%j → %s", (value, argument) => {
    expect(volumeArgument(value)).toBe(argument);
  });

  test("nombre del contenedor", () => {
    for (const name of ["discodrilo", " discodrilo2 ", "mi_disco.1-b"]) {
      expect(containerError(name)).toBeNull();
    }
    expect(containerError(" ")).toBe("Escribe el nombre del contenedor.");
    for (const name of ["a b", "-rm", "a;ls", "a'b", "$(ls)", "año", "a"]) {
      expect(containerError(name)).toMatch(/^Usa solo letras/);
    }
  });

  test("la orden lee el contenedor y añade lo nuevo antes de la imagen", () => {
    const command = recreateCommand("disco2", mount("F:/Fotos", "Fotos"));
    expect(command).toContain(
      "docker container inspect disco2 --format 'docker run -d --name disco2{{",
    );
    expect(command).toContain("{{printf `-v %cF:/Fotos:/shares/Fotos%c` 39 39}} {{.Config.Image}}'");
  });

  test.each([
    ["PowerShell", "F:/Fotos", /^\[Console].*; \$orden = \(docker .*Invoke-Expression \$orden;/],
    ["bash", "/mnt/fotos", /^orden=\$\(docker .*if eval "\$orden"; then/],
  ])("en %s: guarda el de antes, lo para, crea el nuevo y, si falla, vuelve", (_, path, shell) => {
    const command = recreateCommand("disco2", mount(path, "Fotos"));
    expect(command).toMatch(shell);
    expect(command).not.toContain("\n");
    const steps = [
      "docker rename disco2 disco2-anterior",
      "docker stop disco2-anterior",
      "docker rm -f disco2; docker rename disco2-anterior disco2; docker start disco2",
    ].map((step) => command.indexOf(step));
    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  test("nada de lo escrito rompe la consulta ni su plantilla", () => {
    const value = mount("/mnt/l'a\\\"`$b", "{{.Id}} 100%");
    const command = /docker container inspect .*?\.Config\.Image}}'/.exec(
      recreateCommand("discodrilo", value),
    )![0];
    // Solo las comillas que rodean la plantilla; dobles, ninguna.
    expect(command.match(/'/g)).toHaveLength(2);
    expect(command).not.toContain('"');
    const [, format, codes] = /printf `(-v [^`]*)` ([\d ]+)}} \{\{\.Config\.Image/.exec(command)!;
    const chars = codes!.split(" ").map((code) => String.fromCodePoint(Number(code)));
    expect(format!.replaceAll("%c", () => chars.shift()!)).toBe(volumeArgument(value));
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
