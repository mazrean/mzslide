// GUI の開発: mzslide のサーバ（5174）と Vite の開発サーバ（5173、API を 5174 へ転送）を起動する
// usage: pnpm dev [deckDir]
import { createServer } from "vite";
import { startServer } from "../src/server/index.js";

const dir = process.argv[2] ?? "fixtures/godebug/out/gen";
await startServer({ dir, port: 5174, webDist: "" });
const vite = await createServer({ configFile: "web/vite.config.ts" });
await vite.listen();
vite.printUrls();
