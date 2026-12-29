import { dir, file, share } from "../../../tests/explorer";
import { withoutRepeated, type ShareSearch } from "./searchDedupe";

const disk = share("d", "disco1", { kind: "disk" });
const series = share("s", "series", { inside: { share_id: "d", path: "Media/Series" } });
const anime = share("a", "anime", { inside: { share_id: "d", path: "Media/Series/Anime" } });

const paths = (searches: ShareSearch[]) =>
  withoutRepeated(searches).map((results) => results.map((entry) => entry.path));

describe("resultados repetidos entre un disco y una carpeta de dentro", () => {
  test("se quedan en la de dentro; el resto del disco sigue", () => {
    expect(
      paths([
        { share: disk, results: [file("uno.txt"), file("Media/Series/uno-2.txt")] },
        { share: series, results: [file("uno-2.txt")] },
      ]),
    ).toEqual([["uno.txt"], ["uno-2.txt"]]);
  });

  test("compara carpetas enteras, no el principio del texto", () => {
    const inDisk = ["Media/Series 2/uno.txt", "Media/Series-uno.txt", "Media/Seriesuno.txt"];
    expect(
      paths([
        { share: disk, results: inDisk.map((path) => file(path)) },
        { share: series, results: [file("uno.txt"), file("2/uno.txt")] },
      ])[0],
    ).toEqual(inDisk);
  });

  test("tres niveles: cada archivo sale en la más interior que lo trae", () => {
    expect(
      paths([
        { share: anime, results: [file("uno.mkv")] },
        {
          share: disk,
          results: [
            file("Media/Series/Anime/uno.mkv"),
            file("Media/Series/uno.txt"),
            file("uno.txt"),
          ],
        },
        { share: series, results: [file("Anime/uno.mkv"), file("uno.txt")] },
      ]),
    ).toEqual([["uno.mkv"], ["uno.txt"], ["uno.txt"]]);
  });

  test("no se oculta lo que la de dentro no trae: falló, sigue buscando o se quedó corta", () => {
    const inDisk = [file("Media/Series/uno.txt"), file("Media/Series/dos.txt")];
    expect(
      paths([
        { share: disk, results: inDisk },
        { share: series, results: undefined },
      ]),
    ).toEqual([["Media/Series/uno.txt", "Media/Series/dos.txt"], []]);
    expect(
      paths([
        { share: disk, results: inDisk },
        { share: series, results: [file("dos.txt")] },
      ])[0],
    ).toEqual(["Media/Series/uno.txt"]);
  });

  test("la propia carpeta de dentro sigue saliendo en el disco", () => {
    expect(
      paths([
        { share: disk, results: [dir("Media/Series")] },
        { share: series, results: [] },
      ])[0],
    ).toEqual(["Media/Series"]);
  });

  test("una compartida que ya sale por su nombre no se repite dentro del disco", () => {
    const searches: ShareSearch[] = [
      { share: disk, results: [dir("Media/Series"), dir("Copias/Series")] },
      { share: series, results: [file("series.txt")] },
    ];
    const results = withoutRepeated(searches, [series]);
    expect(results.map((list) => list.map((entry) => entry.path))).toEqual([
      ["Copias/Series"],
      ["series.txt"],
    ]);
  });

  test("dos compartidas sin relación no se comparan", () => {
    expect(
      paths([
        { share: disk, results: [file("uno.txt")] },
        { share: share("o", "otra"), results: [file("uno.txt")] },
      ]),
    ).toEqual([["uno.txt"], ["uno.txt"]]);
  });
});
