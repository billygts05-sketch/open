import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // IPv4 explicite : "localhost" peut être résolu uniquement en ::1 (IPv6), ce qui rend
    // le serveur de développement injoignable depuis certains navigateurs ou aperçus intégrés.
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      // Même origine que le frontend : le cookie de session SameSite=Strict reste envoyé.
      "/api": {
        target: "http://127.0.0.1:4000",
        changeOrigin: false
      }
    }
  }
});
