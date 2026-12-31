// La web de Kora. Solo escucha en esta computadora y le pide todo a la API por /api, así que el navegador nunca sale de este origen.
import type { ServerResponse } from "node:http";
import react from "@vitejs/plugin-react";
import { createLogger, defineConfig, type ProxyOptions } from "vite";

const API: ProxyOptions = {
  target: "http://127.0.0.1:4000",
  rewrite: (ruta) => ruta.replace(/^\/api/, ""),
  configure(proxy) {
    // Kora está apagada o todavía arranca. "llego" dice si alcanzó a recibir la petición antes de cortarse.
    proxy.on("error", (error, _req, res) => {
      if (!("writeHead" in res) || res.headersSent) return;
      const llego = (error as NodeJS.ErrnoException).code !== "ECONNREFUSED";
      (res as ServerResponse).writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: llego ? "Se perdió la conexión con Kora." : "Kora no está encendida.", sin_conexion: true, llego }));
    });
  },
};

// Mientras Kora arranca, la web pregunta cada pocos segundos: esos errores no hace falta escribirlos en la terminal.
const customLogger = createLogger();
const escribirError = customLogger.error;
customLogger.error = (mensaje, opciones) => {
  if (!mensaje.includes("http proxy error")) escribirError(mensaje, opciones);
};

const servidor = { host: "127.0.0.1", port: 5173, strictPort: true, proxy: { "/api": API } };

export default defineConfig({ plugins: [react()], customLogger, clearScreen: false, server: servidor, preview: servidor });
