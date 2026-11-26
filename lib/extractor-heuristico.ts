import type { EventoExtraido, MomentoExtraido, ObraExtraida } from "./models";
import type { LineaFicha } from "./docx";

/**
 * Extracción alternativa SIN llamada a ningún modelo de IA: por reglas, aprovechando que
 * (a) los "momentos" de una boda/funeral salen de un vocabulario bastante cerrado más una
 *     señal de formato (negrita: en las fichas reales, el título de cada parte del evento
 *     va siempre en negrita, a veces también en otro color — el color no se usa porque no
 *     es consistente entre fichas, pero la negrita sí), y
 * (b) las líneas de obra casi siempre llevan comillas y/o una coma antes del compositor.
 *
 * No pretende ser tan fiable como la extracción con Claude (lib/extractor.ts) — en
 * particular, no normaliza compositores y falla en líneas atípicas — pero permite un
 * primer emparejamiento obra→partitura sin ningún coste ni
 * dependencia externa, apoyándose en que la persona revisa y confirma cada partitura
 * antes de generar la setlist.
 */

const MOMENTOS_CONOCIDOS = [
  "recepcion de invitados",
  "recepcion de feligreses",
  "recepcion del cuerpo",
  "recepcion del feretro",
  "introito",
  "kyrie",
  "ite missa est",
  "entrada del novio",
  "entrada de la novia",
  "entrada",
  "rito del matrimonio",
  "consentimiento",
  "aleluya",
  "bendicion de anillos y arras",
  "bendicion y entrega de anillos y arras",
  "ofertorio",
  "consagracion",
  "santo",
  "padre nuestro",
  "cordero de dios",
  "comunion",
  "accion de gracias",
  "bendicion final",
  "firmas de novios y testigos",
  "salida nupcial",
  "salida",
  "primera lectura",
  "segunda lectura",
  "salmo responsorial",
  "evangelio",
  "homilia",
  "oracion de los fieles",
  "preces",
  "peticiones",
  "ultima recomendacion",
  "despedida",
  "responso",
];

// "alborada eventos musicales" no es una marca dejada en el código: es el texto real
// (firma del negocio) con el que terminan las fichas reales usadas para probar esto —
// quitarlo rompería la detección de fin de programa en esos documentos.
const MARCADORES_FIN_PROGRAMA = ["notas", "alborada eventos musicales", "organiza"];
// Sin ":" a propósito: normalizarLinea() quita toda la puntuación (incluidos los dos
// puntos) antes de comparar, así que una marca con ":" literal (p.ej. la "oficia:" de
// antes de este cambio) nunca podía hacer match — bug real que dejaba pasar como
// "momento" cualquier línea de cabecera en negrita no cubierta por el límite de 8
// palabras (ver "ofici" más abajo). "ofici" (sin terminar la palabra) a propósito,
// para cubrir "Oficia:", "Oficiará", "Oficiante(s)" con la misma marca — comprobado
// contra las 18 fichas reales de este proyecto (agosto–octubre 2026) que ninguna
// línea real de programa/obra empieza por ninguna de estas raíces.
const MARCADORES_CABECERA = [
  "tipo de evento",
  "dia",
  "lugar",
  "ofici",
  "parroco",
  "sacristan",
  "colocacion",
  "componente",
  "cita",
  "calle",
  "tlf",
];

function normalizarLinea(linea: string): string {
  return linea
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Solo startsWith (antes también includes): en las fichas reales, estos campos de
// cabecera siempre encabezan la línea — includes() solo añadía riesgo de falso
// positivo a mitad de una línea de programa sin ningún caso real que lo necesitara.
function esLineaDeCabecera(normalizada: string): boolean {
  return MARCADORES_CABECERA.some((m) => normalizada.startsWith(m));
}

function esFinDelPrograma(normalizada: string): boolean {
  return MARCADORES_FIN_PROGRAMA.some((m) => normalizada.startsWith(m));
}

function esLineaDeTabla(lineaOriginal: string): boolean {
  return lineaOriginal.includes(" | ");
}

const CARACTERES_COMILLA = /["“”'’‘]/;

function pareceMomentoConocido(normalizada: string): boolean {
  return MOMENTOS_CONOCIDOS.some((m) => normalizada === m || normalizada.startsWith(m + " ") || normalizada.includes(m));
}

/**
 * Como pareceMomentoConocido, pero solo la coincidencia exacta o por prefijo (sin el
 * `.includes()` genérico) Y solo con una frase de MÁS DE UNA PALABRA del vocabulario —
 * la señal fuerte que de verdad significa "esta línea ES un momento conocido", usada
 * para saltarse el límite de 8 palabras (ver esMomento). Bug real (ficha 10.10.26):
 * "Recepción de Invitados (320 Invitados) Empezamos a tocar a las 12:20h" es el título
 * real pegado a una nota de horario en el mismo párrafo en negrita — 12 palabras, por
 * encima del límite, aunque empiece exactamente por un momento conocido. El límite de 8
 * palabras solo tiene sentido como guarda cuando la ÚNICA señal es la negrita (sin
 * vocabulario) — si ya hay coincidencia de vocabulario por prefijo, es una señal
 * demasiado fuerte para descartarla solo por la longitud.
 *
 * El filtro de "más de una palabra" (antes era un filtro de "sin coma", ver abajo) es
 * necesario porque algunos momentos del vocabulario son una sola palabra muy genérica
 * ("entrada", "salida", "santo"): una nota de logística puede empezar igual sin ser el
 * título de nada — bug real (ficha 05.10.26): "Entrada por calle de la Basílica,
 * lateral derecho de la iglesia..." (negrita) no es el momento "Entrada". Se intentó
 * primero exigir que la línea no llevara coma, pero eso rompía casos reales legítimos
 * donde la nota pegada al título SÍ lleva una coma (bug real, ficha 31.10.26, PDF por
 * WhatsApp: "Recepción de Invitados (220 Invitados) Comenzar a tocar, si se puede a las
 * 12:20h" se perdía entera por la coma de "si se puede") — exigir una frase de más de
 * una palabra del vocabulario distingue los dos casos reales sin ese efecto secundario,
 * porque los momentos de una sola palabra son justamente los más genéricos/ambiguos.
 */
function empiezaConMomentoConocido(normalizada: string): boolean {
  return MOMENTOS_CONOCIDOS.some((m) => m.includes(" ") && (normalizada === m || normalizada.startsWith(m + " ")));
}

/**
 * Una obra puede titularse igual que un momento real (ej. la pieza "Aleluya" vs. el
 * momento litúrgico "Aleluya"): si la línea lleva coma y el último trozo es un compositor
 * de verdad (termina como un nombre, y ese trozo en sí NO es otro momento conocido — para
 * no rechazar líneas como "Rito del Matrimonio, Consentimiento", que encadenan dos momentos
 * reales), es una obra con compositor, no el título de una parte.
 */
function pareceObraConCompositor(lineaOriginal: string): boolean {
  const sinParentesisFinal = lineaOriginal.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const partes = sinParentesisFinal.split(",").map((p) => p.trim()).filter(Boolean);
  if (partes.length < 2) return false;
  const ultimo = partes[partes.length - 1];
  if (!terminaComoNombre(ultimo)) return false;
  return !pareceMomentoConocido(normalizarLinea(ultimo));
}

/**
 * La negrita también vale para detectar el PRIMER momento de la ficha, no solo los
 * siguientes: una ficha real puede empezar directamente por un momento en negrita que no
 * está en `MOMENTOS_CONOCIDOS` (ej. "Recepción" a secas, sin "de Invitados"/"de
 * feligreses" — bug real visto en producción, antes se perdía junto con sus obras). El
 * filtro de líneas de cabecera (`esLineaDeCabecera`, ya aplicado por el llamador antes de
 * esta función) y el límite de 8 palabras son las guardas reales contra falsos positivos
 * (título del documento, notas editoriales en negrita) — comprobado contra las fichas
 * reales de este proyecto, donde ninguna nota/título en negrita antes del programa
 * sobrevive a esos dos filtros.
 */
function esMomento(lineaOriginal: string, normalizada: string, negrita: boolean): boolean {
  if (CARACTERES_COMILLA.test(lineaOriginal)) return false;
  if (pareceObraConCompositor(lineaOriginal)) return false;
  // El salto del límite de 8 palabras solo vale si la coincidencia es con una frase de
  // vocabulario de más de una palabra (ver el comentario de empiezaConMomentoConocido
  // para los dos bugs reales que esto distingue).
  if (empiezaConMomentoConocido(normalizada)) return true;
  if (normalizada.split(" ").length > 8) return false;
  if (pareceMomentoConocido(normalizada)) return true;
  return negrita;
}

const MESES: Record<string, number> = {
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
};

/** Busca un patrón "4 de septiembre de 2026" y lo convierte a ISO (YYYY-MM-DD). */
function extraerFechaIso(linea: string): string | null {
  const sinAcentos = linea
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");
  const m = sinAcentos.match(/(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})/);
  if (!m) return null;
  const mes = MESES[m[2]];
  if (!mes) return null;
  return `${m[3]}-${String(mes).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

/** Busca "Hora de la Boda: 18:30h" (o similar); ignora "Cita:" (hora de llegada, no del evento). */
function extraerHora(linea: string): string | null {
  const m = linea.match(/hora[^:\n]*:\s*(\d{1,2})[.:](\d{2})/i);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

function extraerCabecera(lineas: LineaFicha[]): { tipo_evento: string | null; fecha: string | null; hora: string | null } {
  let tipo_evento: string | null = null;
  let fecha: string | null = null;
  let hora: string | null = null;

  for (const { texto: linea } of lineas) {
    const normalizada = normalizarLinea(linea);
    // Este bucle no pasa antes por el filtro de líneas de cabecera (a diferencia del bucle
    // principal), así que aquí la negrita se ignora a propósito — solo el vocabulario cierra
    // la cabecera, para no cortar la extracción de tipo_evento/fecha/hora antes de tiempo.
    if (esMomento(linea, normalizada, false)) break; // ya terminó la cabecera

    if (tipo_evento === null && normalizada.startsWith("tipo de evento")) {
      const m = linea.match(/tipo de evento\s*:\s*(.+)/i);
      if (m) tipo_evento = m[1].trim();
    }
    if (fecha === null && normalizada.startsWith("dia")) {
      fecha = extraerFechaIso(linea);
    }
    if (hora === null) {
      hora = extraerHora(linea);
    }
  }

  return { tipo_evento, fecha, hora };
}

/**
 * Detecta si una línea es en realidad la continuación de una frase suelta del programa
 * (ej. una nota editorial de varias líneas que también lleva coma) en vez de un título u
 * compositor real: estos casi siempre empiezan por mayúscula, mientras que la
 * continuación de una frase empieza por minúscula.
 */
function empiezaEnMinuscula(texto: string): boolean {
  const letra = texto.match(/\p{L}/u)?.[0];
  if (!letra) return false;
  return letra === letra.toLowerCase() && letra !== letra.toUpperCase();
}

/**
 * El compositor real siempre acaba en un nombre (con mayúscula), aunque empiece por un
 * conector en minúscula (ej. "de 'Los Chicos del Coro'. B.Coulais"). Si ni siquiera la
 * última palabra parece un nombre, es que no es un compositor de verdad.
 */
function terminaComoNombre(texto: string): boolean {
  const palabras = texto.trim().split(/\s+/);
  const letra = (palabras[palabras.length - 1] ?? "").match(/\p{L}/u)?.[0];
  if (!letra) return false;
  return letra === letra.toUpperCase() && letra !== letra.toLowerCase();
}

/**
 * El filtro de minúscula inicial (`empiezaEnMinuscula`) solo se aplica cuando la línea
 * NO tiene forma de "título, compositor" — regresión real (2026-10-01): "4 vellos
 * mariñeiros, Popular Viveiro, Lugo" se perdía entera por empezar en minúscula, aunque
 * el compositor/procedencia ("Lugo") sí parece un nombre real. Antes el filtro se
 * aplicaba el primero de todos y descartaba la línea sin mirar si tenía coma. Sigue
 * descartando (vía `empiezaEnMinuscula`, más abajo) el caso que motivó el filtro
 * originalmente: una nota sin coma que continúa la frase de la línea anterior (ver
 * "pasará a interpretarse como primera de las firmas)", misma sesión). Límite conocido
 * y no resuelto aquí: una obra con coma cuyo compositor/colectivo también está mal
 * escrito en minúscula en la ficha original (ej. "son do ar, Luar na lubre" — el grupo
 * real es "Luar na Lúbre") sigue sin reconocerse, porque `terminaComoNombre` no puede
 * distinguir eso de un descarte real como "Preludio, para violín y piano"; solo se
 * arregla a mano en la ficha o con "Afinar con IA".
 */
function partirObra(lineaOriginal: string): ObraExtraida | null {
  // Quita paréntesis finales tipo "(Instrumental)", que no forman parte del título/compositor.
  const sinParentesisFinal = lineaOriginal.replace(/\s*\([^)]*\)\s*$/, "").trim();

  const comillas = sinParentesisFinal.match(/["“]([^"”]+)["”]/);
  const partes = sinParentesisFinal.split(",").map((p) => p.trim()).filter(Boolean);

  if (partes.length >= 2) {
    const compositor = partes[partes.length - 1];
    if (!terminaComoNombre(compositor)) return null; // el "compositor" deducido no acaba pareciendo un nombre
    const titulo = comillas ? comillas[1] : partes.slice(0, -1).join(", ");
    return { titulo, compositor };
  }

  if (empiezaEnMinuscula(lineaOriginal)) return null; // continuación de una frase, no una obra

  return { titulo: comillas ? comillas[1] : sinParentesisFinal, compositor: null };
}

export function extraerEventoHeuristico(lineas: LineaFicha[]): EventoExtraido {
  const cabecera = extraerCabecera(lineas);

  const momentos: MomentoExtraido[] = [];
  let momentoActual: MomentoExtraido | null = null;
  let dentroDelPrograma = false;
  let cabeceraVista = false;

  for (const { texto: linea, negrita } of lineas) {
    const normalizada = normalizarLinea(linea);

    if (esLineaDeTabla(linea) || esFinDelPrograma(normalizada)) break;
    if (!dentroDelPrograma) {
      if (esLineaDeCabecera(normalizada)) {
        cabeceraVista = true;
        continue;
      }
      // Ya pasado el filtro de cabecera: la negrita también puede marcar el primer
      // momento de la ficha, igual que a cualquier otro (ver comentario de esMomento).
      if (!esMomento(linea, normalizada, negrita)) continue;
      // Pero si la línea en negrita NO coincide con ningún momento conocido por
      // vocabulario, solo vale para arrancar el programa si ya hemos visto antes algún
      // campo real de cabecera — si no, es más probable que sea una nota editorial
      // suelta ANTES de la cabecera. Bug real (ficha 31.10.26, PDF por WhatsApp): "Hay
      // Bautizo a las 11.30h" (negrita, la primerísima línea del documento, antes
      // incluso de "Tipo de Evento:") arrancaba el programa y arrastraba toda la
      // cabecera real (Tipo de Evento, Lugar, Oficia...) como si fueran "obras" suyas.
      if (!cabeceraVista && !pareceMomentoConocido(normalizada)) continue;
      dentroDelPrograma = true;
    }

    if (esMomento(linea, normalizada, negrita)) {
      momentoActual = { nombre: linea, obras: [] };
      momentos.push(momentoActual);
    } else if (momentoActual) {
      const obra = partirObra(linea);
      if (obra) momentoActual.obras.push(obra);
    }
  }

  return {
    tipo_evento: cabecera.tipo_evento,
    fecha: cabecera.fecha,
    hora: cabecera.hora,
    parroquia: null,
    poblacion: null,
    interpretes: [],
    momentos,
  };
}
