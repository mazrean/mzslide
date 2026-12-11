// mzslide CLI
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import YAML from "yaml";
import { checkDeck, formatDiagnostic, overflowDiagnostics } from "../check/index.js";
import { loadDeck, SchemaError } from "../core/deck/load.js";
import { layoutDeck } from "../core/layout/index.js";
import { applyOverrides, hasErrors, type Diagnostic } from "../core/lint/index.js";
import { OutlineError, parseOutline } from "../core/outline/parse.js";
import { buildSkeleton } from "../core/outline/skeleton.js";
import { renderPng } from "../render/png/index.js";

const usage = `usage:
  mzslide skeleton <dir> [--out <deck.yaml>] [--profile <path>] [--force]
                                                     talk.md からスケルトン Deck（構造だけ）を作る
  mzslide lint <dir|deck.yaml> [--render]            lint（--render で描画のはみ出し L020 も調べる）
  mzslide build <dir|deck.yaml> [--out <dir>] [--only <slideId,...>]
                                                     PNG をレンダリング（lint とはみ出し検出つき）
  mzslide ir <dir|deck.yaml>                         LayoutIR を JSON で出力
  mzslide generate <dir> [--only <outlineRef,...>] [--force] [--no-review]
                   [--source <dir>] [--research]
                                                     AI でスライドを生成（talk.md → deck.yaml）
                                                     --source: 題材のディレクトリ。AI がコード・memory を読み、実験した結果を
                                                     research.md に残してから作る（--research で調べ直す）
  mzslide research <dir> --source <dir>              調査だけを行い、research.md を作り直す
  mzslide review <dir|deck.yaml> [--only <slideId,...>] [--write]
                                                     3 秒テスト（結果は evals/ に保存。--write で deck.yaml にも）
  mzslide gui <dir> [--port 5174] [--source <dir>]  GUI を開く（http://127.0.0.1:5174。空のディレクトリなら雛形を作る）
  mzslide icons search <keyword...>                  アイコンを探す（素材集 → Iconify。許可したライセンスのみ）
  mzslide icons fetch <dir|deck.yaml>                Deck で使うアイコンを素材集（~/.config/mzslide/icons/）に取り込む
  mzslide mcp <dir>                                  Claude Code 用の stdio MCP サーバ
`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      only: { type: "string" },
      profile: { type: "string" },
      render: { type: "boolean" },
      force: { type: "boolean" },
      write: { type: "boolean" },
      "no-review": { type: "boolean" },
      name: { type: "string" },
      port: { type: "string" },
      source: { type: "string" },
      research: { type: "boolean" },
    },
  });
  const openSource = async () => (values.source ? (await import("../agent/source.js")).openSource(values.source) : undefined);
  switch (cmd) {
    case "skeleton": {
      const dir = positionals[0] ?? die("dir が必要");
      const talk = dir.endsWith(".md") ? dir : path.join(dir, "talk.md");
      const { outline, warnings } = parseOutline(await readFile(talk, "utf8"));
      for (const w of warnings) console.error(`warn ${path.basename(talk)}:${w.line}: ${w.message}`);
      const out = values.out ?? path.join(path.dirname(talk), "deck.yaml");
      if (existsSync(out) && !values.force) die(`${out} は既にある（上書きするなら --force）`);
      const deck = buildSkeleton(outline, { ...(values.profile ? { profile: values.profile } : {}) });
      await writeFile(out, `# talk.md から生成したスケルトン（mzslide skeleton）\n${YAML.stringify(deck, { lineWidth: 0 })}`);
      console.log(out);
      return;
    }
    case "lint": {
      const target = positionals[0] ?? die("dir が必要");
      const { diagnostics } = await checkDeck(target, { render: !!values.render });
      report(diagnostics);
      if (!diagnostics.length) console.log("lint: 問題なし");
      return;
    }
    case "build": {
      const target = positionals[0] ?? die("dir が必要");
      const { loaded, ir, diagnostics } = await checkDeck(target);
      if (!loaded || !ir) return report(diagnostics);
      const out = values.out ?? path.join(loaded.dir, "out");
      const { files, overflows } = await renderPng(ir, out, { only: values.only?.split(",") });
      for (const f of files) console.log(f);
      report([...diagnostics, ...applyOverrides(loaded.deck, overflowDiagnostics(ir, overflows))]);
      return;
    }
    case "ir": {
      const loaded = await loadDeck(positionals[0] ?? die("dir が必要"));
      const { ir } = await layoutDeck(loaded.deck, { baseDir: loaded.dir, profile: loaded.profile, profileDir: loaded.profileDir });
      console.log(JSON.stringify(ir, (k, v) => (typeof v === "string" && v.startsWith("data:") ? `${v.slice(0, 40)}…` : v), 2));
      return;
    }
    case "generate": {
      const dir = positionals[0] ?? die("dir が必要");
      const { generateDeck } = await import("../agent/generate.js");
      const source = await openSource();
      if (values.research && !source) die("--research には --source が必要");
      const { summary, file } = await generateDeck(dir, {
        ...(source ? { source, research: !!values.research } : {}),
        only: values.only?.split(","),
        force: !!values.force,
        review: !values["no-review"],
        ...(values.profile ? { profile: values.profile } : {}),
        ...(values.name ? { evalName: values.name } : {}),
      });
      console.log(`生成: ${summary.ok}/${summary.items} 件が lint を通過、3 秒テスト ${summary.passed}/${summary.reviewed} 合格。推定 $${summary.costUsd.toFixed(2)} → ${file}`);
      return;
    }
    case "research": {
      const dir = positionals[0] ?? die("dir が必要");
      const source = (await openSource()) ?? die("--source が必要");
      const { ensureDeck } = await import("../agent/generate.js");
      const { runResearch } = await import("../agent/research.js");
      const { DeckSession } = await import("../agent/session.js");
      await ensureDeck(dir, values.profile);
      const { file, costUsd } = await runResearch(await DeckSession.open(dir), source, (t) => console.error(t));
      console.log(`${file}（推定 $${costUsd.toFixed(2)}）`);
      return;
    }
    case "review": {
      const { reviewDeck } = await import("../agent/run-review.js");
      const { summary, file } = await reviewDeck(positionals[0] ?? die("dir が必要"), { only: values.only?.split(","), write: !!values.write, evalName: values.name });
      console.log(`3 秒テスト: ${summary.passed}/${summary.total} 合格（${(summary.rate * 100).toFixed(0)}%）推定 $${summary.costUsd.toFixed(3)} → ${file}`);
      return;
    }
    case "gui": {
      const dir = positionals[0] ?? die("dir が必要");
      const { startServer } = await import("../server/index.js");
      const port = values.port ? Number(values.port) : 5174;
      const source = await openSource();
      const { url } = await startServer({ dir, port, ...(source ? { source } : {}) });
      console.log(`GUI: ${url}`);
      return;
    }
    case "icons": {
      const store = await import("../icons/store.js");
      const [sub, ...rest] = positionals;
      if (sub === "search") {
        for (const h of await store.searchIcons(rest, { limit: 20 })) console.log(`${h.id}\t${h.source}\t${h.license}${h.attribution ? `\t${h.attribution}` : ""}`);
        return;
      }
      if (sub === "fetch") {
        const loaded = await loadDeck(rest[0] ?? die("dir が必要"));
        const errors = await store.ensureDeckIcons(loaded.deck);
        for (const e of errors) console.error(`${e.id}: ${e.error}`);
        if (errors.length) process.exitCode = 1;
        else console.log(`アイコン ${store.iconsInDeck(loaded.deck).length} 個がそろった`);
        return;
      }
      die("icons search | icons fetch");
    }
    case "mcp": {
      const { startMcpServer } = await import("../mcp/server.js");
      await startMcpServer(positionals[0] ?? die("dir が必要"));
      return;
    }
    default:
      process.stdout.write(usage);
      if (cmd && cmd !== "help") process.exitCode = 1;
  }
}

function report(ds: Diagnostic[]) {
  for (const d of ds) console.error(formatDiagnostic(d));
  if (hasErrors(ds)) process.exitCode = 1;
}

function die(msg: string): never {
  console.error(msg);
  process.stdout.write(usage);
  process.exit(1);
}

main().catch((e) => {
  if (e instanceof SchemaError || e instanceof OutlineError) console.error(e.message);
  else console.error(e);
  process.exit(1);
});
