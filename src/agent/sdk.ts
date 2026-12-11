// Claude Agent SDK の薄い包み。認証は `claude login`（サブスク）を使い、ANTHROPIC_API_KEY は設定・要求しない（§11.1）。
// - 組み込みツールは既定ですべて無効（tools: []）。source を渡したときだけ、題材を読む・試すツールを使える（source.ts）
//   どちらでも Deck の変更は専用ツール経由だけ
// - settingSources: [] で、ユーザー・プロジェクトの設定や CLAUDE.md を読み込まない（生成文に混ざらないように）
import { createSdkMcpServer, query, tool, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { sourceOptions, type SourceAccess } from "./source.js";
import type { ToolDef, ToolOutput } from "./tools.js";

export const SERVER = "mzslide";

let warned = false;
export function warnApiKey() {
  if (warned || !process.env.ANTHROPIC_API_KEY) return;
  warned = true;
  console.error("warn: ANTHROPIC_API_KEY が設定されている。サブスクではなく API の従量課金になる（unset ANTHROPIC_API_KEY を推奨）");
}

export type RunResult = { text: string; ok: boolean; error?: string; costUsd: number; turns: number; toolCalls: string[] };

export type RunOptions = {
  system: string;
  prompt: string;
  /** プロンプトに添える画像（PNG） */
  images?: Buffer[];
  tools?: ToolDef[];
  model?: string;
  maxTurns?: number;
  signal?: AbortSignal;
  /** 題材のディレクトリを読ませる。exec ならコマンドも（auto mode） */
  source?: { access: SourceAccess; exec: boolean };
};

export async function runAgent(o: RunOptions): Promise<RunResult> {
  warnApiKey();
  const tools = o.tools ?? [];
  const server = tools.length
    ? createSdkMcpServer({
        name: SERVER,
        version: "0.1.0",
        tools: tools.map((t) => tool(t.name, t.description, t.input, async (args: unknown) => toResult(await t.run(args as never)))),
      })
    : undefined;
  const abortController = new AbortController();
  o.signal?.addEventListener("abort", () => abortController.abort());
  const res: RunResult = { text: "", ok: false, costUsd: 0, turns: 0, toolCalls: [] };
  try {
    for await (const m of query({
      prompt: o.images?.length ? userMessage(o.prompt, o.images) : o.prompt,
      options: {
        systemPrompt: o.system,
        tools: [],
        settingSources: [],
        ...(o.source ? sourceOptions(o.source.access, o.source.exec) : {}),
        ...(server ? { mcpServers: { [SERVER]: server }, allowedTools: tools.map((t) => `mcp__${SERVER}__${t.name}`) } : {}),
        ...(o.model ? { model: o.model } : {}),
        maxTurns: o.maxTurns ?? 20,
        abortController,
      },
    })) {
      if (m.type === "system" && m.subtype === "init" && o.source && m.permissionMode !== "auto") {
        console.error(`warn: auto mode を使えない（${m.permissionMode}）。コマンドの実行などは拒否される`);
      }
      if (m.type === "assistant") {
        for (const b of m.message.content) if (b.type === "tool_use") res.toolCalls.push(b.name.replace(`mcp__${SERVER}__`, ""));
      }
      if (m.type === "result") {
        res.costUsd = m.total_cost_usd;
        res.turns = m.num_turns;
        if (m.subtype === "success") {
          res.text = m.result;
          res.ok = !m.is_error;
        } else res.error = `${m.subtype}: ${m.errors?.join("; ") ?? ""}`;
      }
    }
  } catch (e) {
    // エラーの result の後に例外が投げられる
    res.ok = false;
    res.error ??= (e as Error).message;
  }
  return res;
}

/** ツールの結果 → MCP の CallToolResult（Agent SDK と stdio MCP サーバで共有） */
export function toResult(out: ToolOutput) {
  return {
    content: [
      { type: "text" as const, text: out.text },
      ...(out.images ?? []).map((png) => ({ type: "image" as const, data: png.toString("base64"), mimeType: "image/png" })),
    ],
    ...(out.isError ? { isError: true } : {}),
  };
}

async function* userMessage(text: string, images: Buffer[]): AsyncGenerator<SDKUserMessage> {
  yield {
    type: "user",
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: [
        ...images.map((png) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: png.toString("base64") } })),
        { type: "text" as const, text },
      ],
    },
  };
}
