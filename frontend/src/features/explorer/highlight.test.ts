import { fold, matchRanges } from "./highlight";

describe("resaltado de la búsqueda", () => {
  test("pliega como el backend: mayúsculas, acentos y compatibilidad NFKD", () => {
    expect(fold("CANCIÓN")).toBe("cancion");
    expect(fold("Ñandú")).toBe("nandu");
    expect(fold("ﬁ")).toBe("fi");
    expect(fold("ＡＢＣ")).toBe("abc");
  });

  test("tramos en el nombre original, todas las apariciones", () => {
    expect(matchRanges("informe-anual.pdf", "infor")).toEqual([[0, 5]]);
    expect(matchRanges("Informes", "infor")).toEqual([[0, 5]]);
    expect(matchRanges("plantilla-informe.docx", "INFOR")).toEqual([[10, 15]]);
    expect(matchRanges("aa-aa", "aa")).toEqual([
      [0, 2],
      [3, 5],
    ]);
  });

  test("acentos compuestos y descompuestos se marcan enteros", () => {
    expect(matchRanges("Mi canción.mp3", "CANCION")).toEqual([[3, 10]]);
    // «o» + acento combinante (NFD): el acento entra en el tramo.
    const nfd = "canción";
    expect(matchRanges(nfd, "canción")).toEqual([[0, nfd.length]]);
  });

  test("una ligadura a medias marca el carácter entero; sin coincidencia, nada", () => {
    expect(matchRanges("ﬁchero", "f")).toEqual([[0, 1]]);
    expect(matchRanges("foto.jpg", "zzz")).toEqual([]);
    expect(matchRanges("foto.jpg", "   ")).toEqual([]);
  });
});
