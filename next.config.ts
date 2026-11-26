import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfjs-dist carga internamente otros archivos suyos (mapas de caracteres, etc.)
  // con rutas que el empaquetado automático de Next no rastrea bien — empaquetado
  // entero en un chunk, fallaba en producción con "cannot find module .../.next/...".
  // Dejándolo fuera de ese empaquetado, se usa tal cual desde node_modules (igual que
  // en local), donde sí están todos sus archivos.
  serverExternalPackages: ["pdfjs-dist"],
};

export default nextConfig;
