import { expect, test } from "vitest";

const sources = import.meta.glob<string>("../**/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Lo único redondo (ADR 0027 §162), con las veces que lo usa cada archivo. */
const ROUND: Record<string, number> = {
  "../app/Sidebar.tsx": 1, // contador
  "../app/UserMenu.tsx": 2, // usuario
  "../components/ui/Switch.tsx": 2, // interruptor
  "../features/shares/DisksSection.tsx": 2, // barra de espacio
  "../features/transfers/UploadList.tsx": 1, // barra de progreso
  "../features/transfers/UploadMenu.tsx": 1, // botón de subir
  "../features/transfers/UploadsPanel.tsx": 1, // cocodrilo de subidas
  "../features/updates/Notifications.tsx": 1, // contador
  "../features/users/UserDetailPage.tsx": 1, // usuario
  "../features/viewer/TextView.tsx": 2, // interruptor
};

const files = Object.entries(sources).filter(([path]) => !path.endsWith(".test.tsx"));

test("todas las esquinas miden lo mismo (§162)", () => {
  expect(files.length).toBeGreaterThan(50);
  const others = files.flatMap(([path, code]) =>
    [...code.matchAll(/(?<![\w-])rounded(?:-[a-z0-9]+)*(?:-[[(][^\s"'`]+)?(?![\w-])/g)]
      .map(([name]) => name)
      .filter(
        (name) =>
          !/^rounded(-[tblr])?-sm$/.test(name) &&
          !/^rounded-[lr]-\[calc\(var\(--radius-sm\)-1px\)\]$/.test(name) &&
          name !== "rounded-full",
      )
      .map((name) => `${path}: ${name}`),
  );
  expect(others).toEqual([]);
});

test("solo es redondo lo acordado (§162)", () => {
  const round = Object.fromEntries(
    files
      .map(([path, code]) => [path, code.split("rounded-full").length - 1] as const)
      .filter(([, count]) => count > 0),
  );
  expect(round).toEqual(ROUND);
});
