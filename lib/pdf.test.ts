import { describe, it, expect } from "vitest";
import { extraerLineasPdf } from "./pdf";
import { construirPdfFixture, construirPdfFixtureConFilas } from "./test-helpers/pdf-fixture";

describe("extraerLineasPdf", () => {
  it("extrae una línea normal como no-negrita", async () => {
    const buf = await construirPdfFixture([{ texto: "Ofertorio" }]);
    expect(await extraerLineasPdf(buf)).toEqual([{ texto: "Ofertorio", negrita: false }]);
  });

  it("extrae una línea en negrita como negrita", async () => {
    const buf = await construirPdfFixture([{ texto: "Ofertorio", bold: true }]);
    expect(await extraerLineasPdf(buf)).toEqual([{ texto: "Ofertorio", negrita: true }]);
  });

  it("varias líneas se devuelven en orden, de arriba abajo", async () => {
    const buf = await construirPdfFixture([
      { texto: "Ofertorio", bold: true },
      { texto: "Ave María, F. Schubert" },
      { texto: "Santo", bold: true },
    ]);
    expect(await extraerLineasPdf(buf)).toEqual([
      { texto: "Ofertorio", negrita: true },
      { texto: "Ave María, F. Schubert", negrita: false },
      { texto: "Santo", negrita: true },
    ]);
  });

  it("varios trozos sueltos a la misma altura (columnas) se agrupan en una sola línea", async () => {
    // Igual que en una ficha real: "Componente", "Teléfono" y "Vive en Zona" llegan
    // como tres trozos de texto independientes a la misma altura, no como un párrafo.
    const buf = await construirPdfFixtureConFilas([
      [{ texto: "Componente", bold: true }, { texto: "Teléfono", bold: true }, { texto: "Vive en Zona", bold: true }],
      [{ texto: "Soprano" }, { texto: "Ruth González" }, { texto: "Getafe" }],
    ]);
    expect(await extraerLineasPdf(buf)).toEqual([
      { texto: "Componente Teléfono Vive en Zona", negrita: true },
      { texto: "Soprano Ruth González Getafe", negrita: false },
    ]);
  });

  it("una fila es negrita solo si TODOS sus trozos lo son (misma regla que docx)", async () => {
    const buf = await construirPdfFixtureConFilas([
      [{ texto: "Entrada del Novio", bold: true }, { texto: "(nota suelta sin negrita)" }],
    ]);
    expect(await extraerLineasPdf(buf)).toEqual([
      { texto: "Entrada del Novio (nota suelta sin negrita)", negrita: false },
    ]);
  });
});
