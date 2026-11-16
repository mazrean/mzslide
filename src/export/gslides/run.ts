// Google スライドへの書き出し（API を呼ぶ側）。
import { createReadStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { google, type slides_v1 } from "googleapis";
import { loadDeck, updateDeckMeta } from "../../core/deck/load.js";
import { layoutDeck } from "../../core/layout/index.js";
import { applyOverrides } from "../../core/lint/index.js";
import type { DeckIR } from "../../core/layout/ir.js";
import { authorize } from "../auth/index.js";
import { deckRequests, imageSources, pageObjectId } from "./requests.js";

type Auth = Awaited<ReturnType<typeof authorize>>;

export type ExportOptions = {
  /** 書き出し済みの presentationId があっても新規に作る */
  forceNew?: boolean;
  /** 書き出し後、各スライドのサムネイルを out/gslides/ に保存する（見た目の比較用） */
  thumbnails?: boolean;
};

export async function exportDeck(deckDir: string, opts: ExportOptions = {}): Promise<string> {
  const loaded = await loadDeck(deckDir);
  const { ir, diagnostics } = await layoutDeck(loaded.deck, { baseDir: loaded.dir, profile: loaded.profile, profileDir: loaded.profileDir });
  // 静的な lint と描画のはみ出しは呼び出し側（checkDeck）で調べる。ここではレイアウト時の error だけ止める
  const errors = applyOverrides(loaded.deck, diagnostics).filter((d) => d.severity === "error");
  if (errors.length) throw new Error(`lint エラーがあるので書き出せない:\n${errors.map((d) => `  ${d.ruleId} ${d.slideId}: ${d.message}`).join("\n")}`);

  const auth = await authorize();
  const slides = google.slides({ version: "v1", auth });
  const drive = google.drive({ version: "v3", auth });

  // 1. プレゼンテーションを用意する
  let presentationId = opts.forceNew ? undefined : loaded.deck.meta.presentationId;
  let existing: slides_v1.Schema$Presentation | undefined;
  if (presentationId) {
    existing = await slides.presentations.get({ presentationId }).then((r) => r.data).catch(() => undefined);
    if (!existing) presentationId = undefined;
  }
  if (!existing) {
    existing = (await slides.presentations.create({ requestBody: { title: ir.title } })).data;
    presentationId = existing.presentationId!;
  }
  const pid = presentationId!;
  const ps = existing.pageSize;
  console.error(`pageSize: ${ps?.width?.magnitude}×${ps?.height?.magnitude} ${ps?.width?.unit}（= ${emuToPt(ps?.width?.magnitude)}×${emuToPt(ps?.height?.magnitude)}pt）`);

  // 2. 画像を一時公開する（Drive にアップロード → リンク共有 → 取り込み後に削除）
  const uploaded: string[] = [];
  try {
    const urls = new Map<string, string>();
    for (const src of imageSources(ir)) {
      const id = await uploadPublic(drive, src);
      uploaded.push(id);
      urls.set(src, `https://drive.google.com/uc?export=download&id=${id}`);
    }

    // 3. 既存スライドを消し、全スライドを作り直す
    const del = (existing.slides ?? []).map((s) => ({ deleteObject: { objectId: s.objectId! } }));
    if (del.length) await batch(slides, pid, del);
    const perSlide = deckRequests(ir, urls);
    // 1 回の batchUpdate を数枚ずつに分ける（1 リクエストが大きくなりすぎないように）
    for (let i = 0; i < perSlide.length; i += 4) {
      await batch(slides, pid, perSlide.slice(i, i + 4).flat());
    }

    // 4. スピーカーノート
    const pres = (await slides.presentations.get({ presentationId: pid })).data;
    const notesReqs: slides_v1.Schema$Request[] = [];
    for (const s of ir.slides) {
      if (!s.notes) continue;
      const page = pres.slides?.find((p) => p.objectId === pageObjectId(s));
      const nid = page?.slideProperties?.notesPage?.notesProperties?.speakerNotesObjectId;
      if (nid) notesReqs.push({ insertText: { objectId: nid, insertionIndex: 0, text: s.notes } });
    }
    if (notesReqs.length) await batch(slides, pid, notesReqs);
  } finally {
    // 5. 一時公開した画像の後片付け
    for (const id of uploaded) await drive.files.delete({ fileId: id }).catch((e) => console.error(`一時画像を消せなかった ${id}: ${e}`));
  }

  const url = `https://docs.google.com/presentation/d/${pid}/edit`;
  await updateDeckMeta(loaded.file, { presentationId: pid, url });
  if (opts.thumbnails) await saveThumbnails(slides, pid, ir, path.join(loaded.dir, "out", "gslides"));
  return url;
}

const emuToPt = (v?: number | null) => (v ? Math.round((v / 12700) * 100) / 100 : "?");

async function uploadPublic(drive: ReturnType<typeof google.drive>, src: string): Promise<string> {
  let body: Readable;
  let mimeType: string;
  let name: string;
  if (src.startsWith("data:")) {
    const m = src.match(/^data:([^;]+);base64,(.*)$/s);
    if (!m) throw new Error("data URL の形式が違う");
    mimeType = m[1]!;
    body = Readable.from(Buffer.from(m[2]!, "base64"));
    name = `mzslide-tmp.${mimeType.split("/")[1]}`;
  } else {
    const ext = path.extname(src).toLowerCase();
    mimeType = ext === ".png" ? "image/png" : ext === ".gif" ? "image/gif" : "image/jpeg";
    body = createReadStream(src);
    name = `mzslide-tmp-${path.basename(src)}`;
  }
  const f = await drive.files.create({ requestBody: { name, mimeType }, media: { mimeType, body }, fields: "id" });
  const id = f.data.id!;
  await drive.permissions.create({ fileId: id, requestBody: { role: "reader", type: "anyone" } });
  return id;
}

async function batch(slides: slides_v1.Slides, presentationId: string, requests: slides_v1.Schema$Request[]) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await slides.presentations.batchUpdate({ presentationId, requestBody: { requests } });
    } catch (e) {
      const status = (e as { status?: number; code?: number }).status ?? (e as { code?: number }).code;
      if ((status === 429 || (typeof status === "number" && status >= 500)) && attempt < 6) {
        const wait = 2 ** attempt * 1000 + Math.random() * 500;
        console.error(`レート制限など（${status}）。${Math.round(wait)}ms 待って再試行`);
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      throw e;
    }
  }
}

async function saveThumbnails(slides: slides_v1.Slides, presentationId: string, ir: DeckIR, dir: string) {
  await mkdir(dir, { recursive: true });
  for (const [i, s] of ir.slides.entries()) {
    const t = await slides.presentations.pages.getThumbnail({
      presentationId,
      pageObjectId: pageObjectId(s),
      "thumbnailProperties.thumbnailSize": "LARGE",
      "thumbnailProperties.mimeType": "PNG",
    });
    const res = await fetch(t.data.contentUrl!);
    const file = path.join(dir, `${String(i + 1).padStart(2, "0")}_${s.id}.png`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
    console.error(file);
  }
}

export type { Auth };
