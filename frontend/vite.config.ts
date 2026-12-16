import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cpSync, existsSync } from "node:fs";
import { resolve } from "node:path";

// O Excalidraw baixa as fontes de um CDN por padrão. Num app desktop elas
// precisam vir junto: copiamos para public/fonts (servido em /fonts).
function excalidrawFonts(): Plugin {
  return {
    name: "excalidraw-fonts",
    buildStart() {
      const src = resolve(__dirname, "node_modules/@excalidraw/excalidraw/dist/prod/fonts");
      const dst = resolve(__dirname, "public/fonts");
      if (existsSync(src) && !existsSync(dst)) cpSync(src, dst, { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [excalidrawFonts(), react(), tailwindcss()],
  build: { chunkSizeWarningLimit: 4000 },
});
