import { defineConfig } from "vite";
const page = (n) => new URL(`./${n}.html`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1").replace(/%20/g, " ");
export default defineConfig({ build: { target: "es2022", chunkSizeWarningLimit: 4000, rollupOptions: { input: { main: page("index"), make: page("make"), use: page("use"), mine: page("mine") } } } });
