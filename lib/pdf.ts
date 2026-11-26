import { PDFDocument, PDFDict, PDFName, PDFRef } from "pdf-lib";
import type { LineaFicha } from "./docx";

/**
 * Extrae las líneas de una ficha en PDF (ya no llega por email como .docx, sino por
 * WhatsApp como PDF) con la misma señal de negrita que extraerLineasDocx necesita:
 * lib/extractor-heuristico.ts detecta los momentos combinando vocabulario y negrita, y
 * un PDF no tiene `<w:b/>` — en vez de eso, Word (y cualquier otro editor) incrusta un
 * subconjunto de la fuente en negrita con su propio nombre PostScript (ej.
 * "Arial-BoldMT", "BookAntiqua-Bold"): basta con mirar si ese nombre contiene "bold" —
 * la misma técnica que usan herramientas como pdftotext/pdfplumber. Confirmado contra
 * las 10 fichas PDF reales de este proyecto (octubre-noviembre 2026): el nombre de
 * fuente que pdf.js asigna a cada trozo de texto (ej. "g_d0_f6") termina siempre en un
 * número que coincide, EN ORDEN (no en el nombre literal), con la posición de esa
 * fuente dentro del diccionario `/Resources/Font` de la página — comprobado con dos
 * generadores de PDF distintos (unas fichas usan claves `/F1`../F10`, otras `/TT2`,
 * `/G1`...; el nombre literal de la clave no coincide entre unas y otras, pero el
 * ORDEN sí).
 *
 * Límite conocido, no arreglable desde aquí: en una de las fichas reales usadas para
 * validar esto, una sola línea de obra salía con texto irreconocible tanto con pdf.js
 * como con `pdftotext` — no es un fallo de esta función, es que el PDF de origen no
 * lleva bien declarada la tabla de caracteres (ToUnicode) de esa fuente en concreto.
 * La persona lo verá en la revisión manual de obras y lo corregirá a mano o descartará
 * esa obra, igual que con cualquier otro fallo de la heurística.
 */

interface ItemTexto {
  texto: string;
  fontName: string;
  x: number;
  y: number;
}

/** El BaseFont de cada fuente de `/Resources/Font`, en el mismo orden en que pdf.js
 * numera sus propios nombres de fuente internos (ver comentario de arriba).
 *
 * Dos claves del diccionario pueden apuntar al MISMO objeto de fuente (ref indirecta
 * repetida) — pdf.js entonces les da un único número interno a las dos, no uno por
 * clave. Si no se tiene esto en cuenta, una fuente repetida desplaza el número de
 * todas las que vienen después y el emparejamiento por posición deja de ser fiable
 * (detectado con un PDF sintético de prueba al construir el fixture de test — no visto
 * en ninguna ficha real de Word, que nunca repite así una misma fuente, pero más
 * correcto no depender de que eso siga siendo verdad). */
async function negritaPorFuentePorPagina(buffer: Buffer): Promise<boolean[][]> {
  const pdf = await PDFDocument.load(buffer, { updateMetadata: false });
  return pdf.getPages().map((pagina) => {
    const lista: boolean[] = [];
    const yaVistos = new Map<string, number>();
    const fontDict = pagina.node.Resources()?.lookup(PDFName.of("Font"), PDFDict);
    if (fontDict) {
      for (const clave of fontDict.keys()) {
        const refODict = fontDict.get(clave);
        const claveDeIdentidad = refODict instanceof PDFRef ? refODict.tag : clave.toString();
        if (yaVistos.has(claveDeIdentidad)) continue; // misma fuente ya contabilizada con otro nombre de clave
        yaVistos.set(claveDeIdentidad, lista.length);
        const font = refODict instanceof PDFRef ? pdf.context.lookup(refODict, PDFDict) : (refODict as PDFDict);
        const baseFont = font?.get(PDFName.of("BaseFont"))?.toString() ?? "";
        lista.push(/bold/i.test(baseFont));
      }
    }
    return lista;
  });
}

// Dos líneas reales nunca están a menos de ~13pt de distancia en estas fichas; 1.5pt de
// tolerancia alcanza de sobra para redondear imprecisiones de coma flotante sin fundir
// dos líneas distintas en una.
const TOLERANCIA_MISMA_LINEA_PT = 1.5;

/**
 * Reconstruye las líneas visuales a partir de los trozos de texto posicionados: los
 * ordena por posición (de arriba abajo, de izquierda a derecha — el orden del propio
 * PDF no siempre coincide) y agrupa los que comparten la misma altura, como una fila de
 * una tabla ("Componente", "Teléfono" y "Vive en Zona" llegan como tres trozos sueltos a
 * la misma altura). Una línea cuenta como negrita solo si TODOS sus trozos lo están —
 * misma regla que analizarParrafo() en lib/docx.ts, por la misma razón: evitar un falso
 * positivo por un trozo suelto en negrita dentro de una línea que en conjunto no lo es.
 */
function agruparEnLineas(items: ItemTexto[], esNegrita: (fontName: string) => boolean | undefined): LineaFicha[] {
  const ordenados = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lineas: LineaFicha[] = [];
  let actual: ItemTexto[] = [];
  let yActual: number | null = null;

  const cerrarLinea = () => {
    if (actual.length === 0) return;
    const texto = actual
      .map((it) => it.texto)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (texto) {
      lineas.push({ texto, negrita: actual.every((it) => esNegrita(it.fontName) === true) });
    }
    actual = [];
  };

  for (const item of ordenados) {
    if (yActual === null || Math.abs(item.y - yActual) > TOLERANCIA_MISMA_LINEA_PT) {
      cerrarLinea();
      yActual = item.y;
    }
    actual.push(item);
  }
  cerrarLinea();
  return lineas;
}

interface PdfTextItem {
  str: string;
  fontName: string;
  transform: number[];
}

function esTextItem(item: object): item is PdfTextItem {
  return "str" in item && "fontName" in item;
}

export async function extraerLineasPdf(buffer: Buffer): Promise<LineaFicha[]> {
  const negritaPorPagina = await negritaPorFuentePorPagina(buffer);

  // Build "legacy": pensado para Node, sin asumir que exista window/DOM (al revés que
  // el build por defecto, orientado al navegador).
  const pdfjs: typeof import("pdfjs-dist/types/src/pdf") = await import("pdfjs-dist/legacy/build/pdf.mjs");

  // Sin esto, pdf.js intenta cargar su "worker" en Node con un import relativo
  // ("./pdf.worker.mjs", calculado dentro de la propia librería, no por este código) —
  // el empaquetado automático de la función de Netlify no lo detecta porque no hay
  // ningún import literal a ese archivo en todo el proyecto, y la carga falla en
  // producción ("Setting up fake worker failed"), aunque funcione en local. Importar
  // aquí el worker, con la misma ruta literal que sí se puede rastrear, hace que pdf.js
  // lo use directamente sin tener que cargarlo él mismo luego (ver, al final de ese
  // archivo, `globalThis.pdfjsWorker = { WorkerMessageHandler }`).
  await import("pdfjs-dist/legacy/build/pdf.worker.mjs");

  const documento = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;

  const lineas: LineaFicha[] = [];
  for (let i = 1; i <= documento.numPages; i++) {
    const pagina = await documento.getPage(i);
    const contenido = await pagina.getTextContent();
    const negritaDeLaPagina = negritaPorPagina[i - 1] ?? [];

    const esNegrita = (fontName: string): boolean | undefined => {
      const m = /_f(\d+)$/.exec(fontName);
      return m ? negritaDeLaPagina[Number(m[1]) - 1] : undefined;
    };

    const items: ItemTexto[] = [];
    for (const item of contenido.items) {
      if (esTextItem(item) && item.str.trim()) {
        items.push({ texto: item.str, fontName: item.fontName, x: item.transform[4], y: item.transform[5] });
      }
    }

    lineas.push(...agruparEnLineas(items, esNegrita));
  }
  return lineas;
}
