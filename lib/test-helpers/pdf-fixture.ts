import { PDFDocument, StandardFonts } from "pdf-lib";

/**
 * Construye un PDF sintético mínimo para tests, sin depender de ningún archivo real:
 * lib/pdf.ts detecta la negrita mirando si el nombre de la fuente (BaseFont) contiene
 * "bold" — las dos fuentes estándar de PDF (sin necesitar incrustar nada) ya cumplen
 * eso ("Helvetica" vs "Helvetica-Bold"), así que valen igual que una fuente real
 * incrustada por Word para ejercitar esa misma lógica.
 */

export interface TrozoFixturePdf {
  texto: string;
  bold?: boolean;
}

async function construirFuentes(pdf: PDFDocument) {
  return {
    normal: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  };
}

/** Un PDF con una línea por entrada, de arriba abajo. */
export async function construirPdfFixture(lineas: TrozoFixturePdf[]): Promise<Buffer> {
  return construirPdfFixtureConFilas(lineas.map((l) => [l]));
}

/** Como construirPdfFixture, pero cada fila puede tener varios trozos sueltos a la
 * misma altura en distinta columna (ej. "Componente" / "Teléfono" / "Vive en Zona"). */
export async function construirPdfFixtureConFilas(filas: TrozoFixturePdf[][]): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const fuentes = await construirFuentes(pdf);
  const pagina = pdf.addPage([595, 842]);
  let y = 800;
  for (const fila of filas) {
    let x = 40;
    for (const trozo of fila) {
      pagina.drawText(trozo.texto, { x, y, size: 12, font: trozo.bold ? fuentes.bold : fuentes.normal });
      x += 180;
    }
    y -= 20;
  }
  return Buffer.from(await pdf.save());
}
