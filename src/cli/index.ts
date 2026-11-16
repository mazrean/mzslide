// mzslide CLI
import path from "node:path";
import { parseArgs } from "node:util";
import { loadDeck, SchemaError } from "../core/deck/load.js";
import { layoutDeck } from "../core/layout/index.js";
import { renderPng } from "../render/png/index.js";

const usage = `usage:
  mzslide build <deckDir> [--out <dir>] [--only <slideId,...>]   PNG をレンダリング（はみ出し検出つき）
  mzslide ir <deckDir>                                          LayoutIR を JSON で出力
  mzslide auth                                                  Google OAuth（ブラウザでログイン）
  mzslide export <deckDir> [--new] [--thumbnails]               Google スライドへ書き出し（--thumbnails で out/gslides/ に画像保存）
`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: { out: { type: "string" }, only: { type: "string" }, new: { type: "boolean" }, thumbnails: { type: "boolean" } },
  });
  switch (cmd) {
    case "build": {
      const dir = positionals[0] ?? die("deckDir が必要");
      const loaded = await loadDeck(dir);
      const { ir, diagnostics } = await layoutDeck(loaded.deck, { baseDir: loaded.dir, profile: loaded.profile, profileDir: loaded.profileDir });
      const out = values.out ?? path.join(loaded.dir, "out");
      const { files, overflows } = await renderPng(ir, out, { only: values.only?.split(",") });
      for (const f of files) console.log(f);
      for (const d of diagnostics) console.error(`${d.ruleId} ${d.slideId}: ${d.message}`);
      for (const o of overflows) console.error(`L020 ${o.slide}: ${o.id} がはみ出している（幅 ${o.width.toFixed(0)}px に ${o.need.toFixed(0)}px、高さ ${o.height.toFixed(0)}px に ${o.needH.toFixed(0)}px）`);
      if (diagnostics.length || overflows.length) process.exitCode = 1;
      return;
    }
    case "ir": {
      const loaded = await loadDeck(positionals[0] ?? die("deckDir が必要"));
      const { ir } = await layoutDeck(loaded.deck, { baseDir: loaded.dir, profile: loaded.profile, profileDir: loaded.profileDir });
      console.log(JSON.stringify(ir, (k, v) => (typeof v === "string" && v.startsWith("data:") ? `${v.slice(0, 40)}…` : v), 2));
      return;
    }
    case "auth": {
      const { authorize } = await import("../export/auth/index.js");
      await authorize({ interactive: true });
      console.log("認証できた");
      return;
    }
    case "export": {
      const { exportDeck } = await import("../export/gslides/run.js");
      const url = await exportDeck(positionals[0] ?? die("deckDir が必要"), { forceNew: !!values.new, thumbnails: !!values.thumbnails });
      console.log(url);
      return;
    }
    default:
      process.stdout.write(usage);
      if (cmd && cmd !== "help") process.exitCode = 1;
  }
}

function die(msg: string): never {
  console.error(msg);
  process.stdout.write(usage);
  process.exit(1);
}

main().catch((e) => {
  if (e instanceof SchemaError) console.error(e.message);
  else console.error(e);
  process.exit(1);
});
