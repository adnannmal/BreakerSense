import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import process from "node:process";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const rehearsal = mode === "rehearsal";
  const proxyTarget = rehearsal ? "http://127.0.0.1:4001" : env.VITE_BACKEND_PROXY_TARGET;

  return {
    plugins: [react()],
    ...(rehearsal && { define: { "import.meta.env.VITE_API_URL": JSON.stringify("/backend") } }),
    cacheDir: ".vite-cache",
    // Optional local development proxy; production keeps its existing API URL.
    server: proxyTarget ? {
      proxy: {
        "/backend": {
          target: proxyTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/backend/, ""),
        },
      },
    } : undefined,
    preview: {
      host: true,
      port: Number(process.env.PORT) || 4173,
      allowedHosts: ["breakersense.up.railway.app"],
    },
  };
});
