// Claude Code 用の stdio MCP サーバ（SPEC F11）。GUI・generate と同じツール群（src/agent/tools.ts）を公開する。
// 使い方: claude mcp add mzslide -- npx -y @mazrean/mzslide mcp <talk-dir>
// （pnpm 経由は不可。pnpm が stdout にコマンドを表示し、プロトコルを壊す）
// stdout は MCP のプロトコルに使うので、ログは stderr に出す。
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { syncWithOutline } from "../agent/generate.js";
import { mergeStructure } from "../agent/merge.js";
import { toResult } from "../agent/sdk.js";
import { DeckSession } from "../agent/session.js";
import { AiSlideBody, deckTools, type ToolDef } from "../agent/tools.js";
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
  // 粒度を変えるので、生成・GUI のチャットの AI には渡さない（SPEC §11.2）
  const merge: ToolDef = {
    name: "merge_slides",
    description:
      "続いている複数のスライドを 1 枚に統合する（ユーザーに頼まれたときだけ）。slide は統合後の本文。違う項目のスライドなら、talk.md の項目も先頭の項目の子項目にまとめる。先に get_slide で元の本文を見ること",
    input: { slideIds: z.array(z.string()).min(2), slide: AiSlideBody },
    run: async (a) => {
      try {
        const { slideIds, slide } = a as { slideIds: string[]; slide: z.infer<typeof AiSlideBody> };
        const { slideId } = await mergeStructure(session, slideIds);
        const upsert = deckTools(session, { autosave: true, markSource: true, slideId }).find((t) => t.name === "upsert_slide")!;
        const r = await upsert.run({ outlineRef: session.slide(slideId).outlineRef, slide } as never);
        return r.isError ? { ...r, text: `${slideId} に統合したが、本文は書けなかった（先頭のスライドのまま）。${r.text}` } : r;
      } catch (e) {
        return { text: `失敗: ${(e as Error).message}`, isError: true };
      }
    },
  };
  return [...deckTools(session, { autosave: true, markSource: true }), sync, merge];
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
