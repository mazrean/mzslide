// Claude Code 用の stdio MCP サーバ（SPEC F11）。GUI・generate と同じツール群（src/agent/tools.ts）を公開する。
// 使い方: claude mcp add mzslide -- <repo>/node_modules/.bin/tsx <repo>/src/cli/index.ts mcp <talk-dir>
// （pnpm 経由は不可。pnpm が stdout にコマンドを表示し、プロトコルを壊す）
// stdout は MCP のプロトコルに使うので、ログは stderr に出す。
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { syncWithOutline } from "../agent/generate.js";
import { toResult } from "../agent/sdk.js";
import { DeckSession } from "../agent/session.js";
import { deckTools, type ToolDef } from "../agent/tools.js";
import { openRenderer } from "../render/png/index.js";

/** ツール一覧（deckTools + アウトラインの再読み込み）。Claude Code は talk.md を直接編集できるので、反映するツールを足す */
export function mcpTools(session: DeckSession): ToolDef[] {
  const sync: ToolDef = {
    name: "sync_outline",
    description: "talk.md を読み直して deck.yaml に反映する（項目の追加・削除・並べ替え。生成済みのスライドは残す）。talk.md を編集した後に呼ぶ",
    input: {},
    run: async () => {
      try {
        await session.reloadOutline();
        const changes = syncWithOutline(session);
        await session.save();
        return { text: changes.length ? changes.join("\n") : "変更なし" };
      } catch (e) {
        return { text: `失敗: ${(e as Error).message}`, isError: true };
      }
    },
  };
  return [...deckTools(session, { autosave: true, markSource: true }), sync];
}

export async function startMcpServer(dir: string) {
  const renderer = await openRenderer();
  const session = await DeckSession.open(dir, { renderer });
  const server = new McpServer({ name: "mzslide", version: "0.1.0" });
  for (const t of mcpTools(session)) {
    server.registerTool(t.name, { description: t.description, inputSchema: t.input }, (async (args: unknown) => toResult(await t.run(args as never))) as never);
  }
  const close = async () => {
    await renderer.close();
    process.exit(0);
  };
  process.on("SIGINT", close);
  process.on("SIGTERM", close);
  process.stdin.on("close", close);
  await server.connect(new StdioServerTransport());
  console.error(`mzslide MCP サーバ: ${session.deck.meta.title}`);
}
