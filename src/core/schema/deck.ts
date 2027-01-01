// Deck スキーマ（SPEC §6）。AI と GUI が触るのはこの構造化データだけ。座標・色・フォントは持たない。
import { z } from "zod";
import { colorNames, type ColorName } from "../layout/tokens.js";

const ColorToken = z.enum(colorNames as [ColorName, ...ColorName[]]);

export const BulletItem = z.union([
  z.string(),
  z.object({
    text: z.string(),
    children: z.array(z.string()).optional(),
  }),
]);
export type BulletItem = z.infer<typeof BulletItem>;

// ---- 記号の辞書（§18） ----
/** 概念（特殊な単語）1 つと、その記号。図形だけ・アイコンだけ・重ね合わせのどれでもよい */
export const ConceptSymbol = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "英小文字・数字・ハイフン"),
  /** スライドに出す語 */
  term: z.string().min(1),
  /** 同じ概念の別の書き方（略称・英語・表記ゆれ） */
  aliases: z.array(z.string().min(1)).default([]),
  /** アイコン ID。2 つ目は右下に小さく重ねる */
  icons: z.array(z.string()).max(2).default([]),
  /** 地の図形。アイコンがなければ図形だけの記号になる */
  shape: z.enum(["circle", "square", "hexagon", "diamond", "triangle", "cylinder", "document"]).optional(),
  /** 赤（強調）と紺（図の飾り）は、概念の色にしない。緑は絵だけに使い、線には出さない */
  color: z.enum(["gray", "purple", "teal", "green", "orange"]).default("gray"),
});
/** deck.yaml に残っている形。前に決めた赤・紺の記号も読めるようにし、描くときに別の色にする（symbolColor） */
export const StoredSymbol = ConceptSymbol.extend({ color: z.enum(["gray", "purple", "teal", "green", "orange", "navy", "red"]).default("gray") });
export type ConceptSymbol = z.infer<typeof StoredSymbol>;

// ---- 図 DSL（§8） ----
export const NodeStyle = z
  .string()
  .regex(/^(plain|dark|code|(box|fill)-[a-zA-Z]+)$/, "style は plain | dark | code | box-<color> | fill-<color>");

/** グリッドの位置。0.5 刻み（2 つの列の間に置くとき 0.5） */
const GridPos = z.number().min(0).refine((v) => Number.isInteger(v * 2), "0.5 刻み");

export const DiagramNode = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/),
  label: z.string().optional(),
  icon: z.string().optional(),
  /** アイコンの色（トークン名）。省略時は文字の色（plain なら本文の色） */
  iconColor: ColorToken.optional(),
  /** 文字の色。省略時は style の色（box・plain は灰、fill・dark は白、code は本文の色） */
  textColor: ColorToken.optional(),
  /** 枠線の色。style に枠がなくても付く。省略時は style の色 */
  borderColor: ColorToken.optional(),
  /** 塗りの色。省略時は style の色（box・plain・code は塗りなし／白） */
  fillColor: ColorToken.optional(),
  style: NodeStyle.default("box-gray"),
  position: z.object({ row: GridPos, col: GridPos }).optional(),
});
export const DiagramEdge = z.object({
  from: z.string(),
  to: z.string(),
  label: z.string().optional(),
  dashed: z.boolean().optional(),
  color: ColorToken.optional(),
  /** ラベルの色（「信頼不可」を赤にするなど） */
  labelColor: ColorToken.optional(),
  /** 矢じりを付けるか */
  arrow: z.boolean().default(true),
  /** straight: 直線、elbow: 縦→横→縦（木構造）。省略時は、position で並べた図なら straight、自動配置なら elbow */
  route: z.enum(["straight", "elbow"]).optional(),
  /** block: 太い矢印の図形（「→ 変換後」のような大きな流れ） */
  kind: z.enum(["line", "block"]).default("line"),
});
export const DiagramGroup = z.object({
  id: z.string(),
  label: z.string().optional(),
  children: z.array(z.string()),
  style: z.enum(["dashed", "solid"]).default("dashed"),
  /** 枠線の色。省略時は gray */
  color: ColorToken.optional(),
  /** 見出しの色。省略時は gray */
  labelColor: ColorToken.optional(),
});
export const Callout = z.object({
  target: z.string(),
  text: z.string(),
  /** 吹き出しの塗り。省略時は navy */
  color: ColorToken.optional(),
  /** 文字の色。省略時は white */
  textColor: ColorToken.optional(),
});

export const Diagram = z.object({
  direction: z.enum(["down", "right"]).default("down"),
  nodes: z.array(DiagramNode).min(1),
  edges: z.array(DiagramEdge).default([]),
  groups: z.array(DiagramGroup).default([]),
  callouts: z.array(Callout).default([]),
});
export type Diagram = z.infer<typeof Diagram>;

// ---- コード（§9） ----
export const Code = z.object({
  lang: z.string(),
  src: z.string(),
  annotate: z
    .array(
      z.object({
        match: z.string(),
        nth: z.number().int().min(1).optional(),
        label: z.string().optional(),
        color: ColorToken.default("red"),
        /** ラベルの位置。left: コードの左（元資料の形）、below: 枠の下 */
        labelAt: z.enum(["left", "below"]).default("left"),
      }),
    )
    .default([]),
  focus: z.array(z.number().int().min(1)).optional(),
});
export type Code = z.infer<typeof Code>;

export const Image = z.object({
  src: z.string(),
  alt: z.string().optional(),
});

export const Icons = z.object({ icons: z.array(z.object({ icon: z.string(), label: z.string().optional(), iconColor: ColorToken.optional() })).min(1) });

/** 横棒グラフ。0 から始まる棒の長さで値を比べる */
export const Chart = z.object({
  /** 値の後ろに付ける単位（ms、%、倍 など） */
  unit: z.string().optional(),
  items: z
    .array(z.object({ label: z.string(), value: z.number().min(0), /** 主張の棒（1 本だけ目立たせる） */ highlight: z.boolean().optional() }))
    .min(2)
    .max(6),
});
export type Chart = z.infer<typeof Chart>;

/**
 * ユーザーが用意する部品（Web Component）。<deckDir>/components/<name>.js か、同梱の部品（src/render/html/components/）。
 * name はカスタム要素の名前で、ファイル名にもなる（英小文字・数字・ハイフン。ハイフンを 1 つ以上）。
 * props はそのまま要素の属性になる（キーは kebab-case にする）。仕組みは docs/SPEC.md §17
 */
export const Component = z.object({
  name: z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)+$/, "英小文字・数字・ハイフン（ハイフンを 1 つ以上。例: mz-counter）"),
  props: z
    // class・style・data-* などは描画で使い、on* はスクリプトになるので使えない
    .record(z.string().regex(/^(?!on|data-|(?:class|style|id|slot|is|part|hidden)$)[a-z][A-Za-z0-9-]*$/, "属性名に使えないキー"), z.union([z.string(), z.number(), z.boolean()]))
    .default({}),
});
export type Component = z.infer<typeof Component>;

export const Visual = z.union([
  z.object({ diagram: Diagram }),
  z.object({ code: Code }),
  z.object({ image: Image }),
  /** 画像を横に並べる（高さを揃える）。1 枚なら image と同じ */
  z.object({ images: z.array(Image).min(1).max(4) }),
  Icons,
  z.object({ chart: Chart }),
  z.object({ component: Component }),
]);

// ---- 段階表示（§6.3） ----
export const StepTarget = z
  .string()
  .regex(/^(recall|node:[^\s]+|edge:[^\s]+->[^\s]+|group:[^\s]+|callout:\d+|bullet:\d+(\.\d+)?|annot:\d+|line:\d+)$/);
export const Step = z.object({
  reveal: z.array(StepTarget).optional(),
  hide: z.array(StepTarget).optional(),
  highlight: z.array(StepTarget).optional(),
  dim: z.array(StepTarget).optional(),
});
export type Step = z.infer<typeof Step>;

// ---- スライド ----
// 本文（SlideBody）: AI が書く部分。管理用の項目（id, outlineRef, locked, lintOverride, variants）は持たない
const Common = {
  transition: z.string().optional(),
  notes: z.string().optional(),
  rationale: z.string().optional(),
  steps: z.array(Step).optional(),
};

/**
 * 説明済みの図の再掲（§18）。前のスライドの図を、縮小・簡略化して出す。
 * 元の図を直せば再掲も変わる。ほかに図・コードなどがあれば左に小さく、なければ中央に置く
 */
export const Recall = z.object({
  /** 図のあるスライドの id */
  from: z.string(),
  /** 残すノード（省略時はすべて） */
  keep: z.array(z.string()).optional(),
  /** 今話しているノード。ほかは薄くする */
  focus: z.array(z.string()).optional(),
});
export type Recall = z.infer<typeof Recall>;

export const TitleBody = z.object({ ...Common, type: z.literal("title") });
export const ProfileBody = z.object({ ...Common, type: z.literal("profile"), /** 自己紹介の箇条書き。talk.md の intro から入る */ bullets: z.array(BulletItem).optional(), topic: z.string().optional() });
export const AgendaBody = z.object({ ...Common, type: z.literal("agenda"), current: z.number().int().min(0) });
export const SectionBody = z.object({ ...Common, type: z.literal("section"), text: z.string() });
export const InverseBody = z.object({
  ...Common,
  type: z.literal("inverse"),
  lines: z.array(z.string()).min(1),
});
export const ContentBody = z.object({
  ...Common,
  type: z.literal("content"),
  title: z.string(),
  lead: z.string().optional(),
  bullets: z.array(BulletItem).optional(),
  visual: Visual.optional(),
  recall: Recall.optional(),
});
export const DiagramBody = z.object({
  ...Common,
  type: z.literal("diagram"),
  title: z.string(),
  lead: z.string().optional(),
  bullets: z.array(BulletItem).optional(),
  diagram: Diagram,
  recall: Recall.optional(),
});
export const CodeBody = z.object({
  ...Common,
  type: z.literal("code"),
  title: z.string(),
  lead: z.string().optional(),
  bullets: z.array(BulletItem).optional(),
  code: Code,
  recall: Recall.optional(),
});
export const ScreenshotBody = z.object({
  ...Common,
  type: z.literal("screenshot"),
  /** 省略時は「画像を指定」の枠を描く（スケルトン用。lint L070） */
  image: Image.optional(),
  caption: z.string().optional(),
});
/** 専用の部品を大きく見せるスライド。title があれば見出しの下、なければ全面 */
export const ComponentBody = z.object({
  ...Common,
  type: z.literal("component"),
  title: z.string().optional(),
  component: Component,
});
export const SummaryBody = z.object({
  ...Common,
  type: z.literal("summary"),
  title: z.string().default("まとめ"),
  bullets: z.array(BulletItem).min(1),
  recall: Recall.optional(),
});
export const PromoBody = z.object({
  ...Common,
  type: z.literal("promo"),
  title: z.string(),
  lead: z.string().optional(),
  bullets: z.array(BulletItem).default([]),
  image: Image.optional(),
  url: z.string().optional(),
});


/** スライドの本文（型ごと） */
export const SlideBody = z.discriminatedUnion("type", [TitleBody, ProfileBody, AgendaBody, SectionBody, InverseBody, ContentBody, DiagramBody, CodeBody, ScreenshotBody, ComponentBody, SummaryBody, PromoBody]);
export type SlideBody = z.infer<typeof SlideBody>;

/** 管理用の項目 */
const Managed = {
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  outlineRef: z.string(),
  /** true なら再生成で上書きしない（GUI で手編集したら自動で true） */
  locked: z.boolean().optional(),
  lintOverride: z.array(z.string().regex(/^L\d{3}$/)).optional(),
  /** 未採用の案 */
  variants: z.array(SlideBody).optional(),
  /** 分割の提案（GUI で承認すると、同じ outlineRef のスライドに置き換わる） */
  proposedSplit: z.array(SlideBody).optional(),
  /** 生成したときのアウトライン項目のハッシュ（変わった項目だけ再生成する。§11.6） */
  source: z.string().optional(),
  /** 3 秒テストの結果（review が書く） */
  review: z
    .object({ pass: z.boolean(), perceived: z.string(), reason: z.string().optional(), at: z.string() })
    .optional(),
};

export const TitleSlide = TitleBody.extend(Managed);
export const ProfileSlide = ProfileBody.extend(Managed);
export const AgendaSlide = AgendaBody.extend(Managed);
export const SectionSlide = SectionBody.extend(Managed);
export const InverseSlide = InverseBody.extend(Managed);
export const ContentSlide = ContentBody.extend(Managed);
export const DiagramSlide = DiagramBody.extend(Managed);
export const CodeSlide = CodeBody.extend(Managed);
export const ScreenshotSlide = ScreenshotBody.extend(Managed);
export const ComponentSlide = ComponentBody.extend(Managed);
export const SummarySlide = SummaryBody.extend(Managed);
export const PromoSlide = PromoBody.extend(Managed);
export const Slide = z.discriminatedUnion("type", [TitleSlide, ProfileSlide, AgendaSlide, SectionSlide, InverseSlide, ContentSlide, DiagramSlide, CodeSlide, ScreenshotSlide, ComponentSlide, SummarySlide, PromoSlide]);
export type Slide = z.infer<typeof Slide>;
export type SlideType = Slide["type"];

export const Deck = z.object({
  meta: z.object({
    title: z.string(),
    event: z.string().optional(),
    author: z.string().default("@mazrean"),
    outlineHash: z.string().default(""),
    /** 章名の一覧（目次スライド用）。M1 以降はアウトラインから自動で入る */
    chapters: z.array(z.string()).default([]),
    /** プロフィールファイル（deck.yaml からの相対パス）。省略時は ~/.config/mzslide/profile.yaml */
    profile: z.string().optional(),
  }),
  /** 記号の辞書（§18） */
  symbols: z.array(StoredSymbol).optional(),
  slides: z.array(Slide),
});
export type Deck = z.infer<typeof Deck>;

export const Profile = z.object({
  name: z.string(),
  ruby: z.string().optional(),
  avatar: z.string().optional(),
  qr: z.object({ url: z.string(), label: z.string(), icon: z.string().optional() }).optional(),
});
export type Profile = z.infer<typeof Profile>;
