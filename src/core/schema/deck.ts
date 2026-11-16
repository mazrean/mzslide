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

// ---- 図 DSL（§8） ----
export const NodeStyle = z
  .string()
  .regex(/^(plain|dark|(box|fill)-[a-zA-Z]+)$/, "style は plain | dark | box-<color> | fill-<color>");

export const DiagramNode = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/),
  label: z.string().optional(),
  icon: z.string().optional(),
  style: NodeStyle.default("box-gray"),
  position: z.object({ row: z.number().int().min(0), col: z.number().int().min(0) }).optional(),
});
export const DiagramEdge = z.object({
  from: z.string(),
  to: z.string(),
  label: z.string().optional(),
  dashed: z.boolean().optional(),
  color: ColorToken.optional(),
});
export const DiagramGroup = z.object({
  id: z.string(),
  label: z.string().optional(),
  children: z.array(z.string()),
  style: z.enum(["dashed", "solid"]).default("dashed"),
});
export const Callout = z.object({ target: z.string(), text: z.string() });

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

export const Icons = z.object({ icons: z.array(z.object({ icon: z.string(), label: z.string().optional() })).min(1) });

export const Visual = z.union([
  z.object({ diagram: Diagram }),
  z.object({ code: Code }),
  z.object({ image: Image }),
  Icons,
]);

// ---- 段階表示（§6.3） ----
export const StepTarget = z
  .string()
  .regex(/^(node:[^\s]+|edge:[^\s]+->[^\s]+|group:[^\s]+|bullet:\d+(\.\d+)?|annot:\d+|line:\d+)$/);
export const Step = z.object({
  reveal: z.array(StepTarget).optional(),
  hide: z.array(StepTarget).optional(),
  highlight: z.array(StepTarget).optional(),
  dim: z.array(StepTarget).optional(),
});
export type Step = z.infer<typeof Step>;

// ---- スライド ----
const Base = {
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  outlineRef: z.string(),
  transition: z.string().optional(),
  notes: z.string().optional(),
  rationale: z.string().optional(),
  locked: z.boolean().optional(),
  lintOverride: z.array(z.string().regex(/^L\d{3}$/)).optional(),
  steps: z.array(Step).optional(),
};

export const TitleSlide = z.object({ ...Base, type: z.literal("title") });
export const ProfileSlide = z.object({ ...Base, type: z.literal("profile"), topic: z.string().optional() });
export const AgendaSlide = z.object({ ...Base, type: z.literal("agenda"), current: z.number().int().min(0) });
export const SectionSlide = z.object({ ...Base, type: z.literal("section"), text: z.string() });
export const InverseSlide = z.object({
  ...Base,
  type: z.literal("inverse"),
  lines: z.array(z.string()).min(1),
});
export const ContentSlide = z.object({
  ...Base,
  type: z.literal("content"),
  title: z.string(),
  lead: z.string().optional(),
  bullets: z.array(BulletItem).optional(),
  visual: Visual.optional(),
});
export const DiagramSlide = z.object({
  ...Base,
  type: z.literal("diagram"),
  title: z.string(),
  lead: z.string().optional(),
  bullets: z.array(BulletItem).optional(),
  diagram: Diagram,
});
export const CodeSlide = z.object({
  ...Base,
  type: z.literal("code"),
  title: z.string(),
  lead: z.string().optional(),
  bullets: z.array(BulletItem).optional(),
  code: Code,
});
export const ScreenshotSlide = z.object({
  ...Base,
  type: z.literal("screenshot"),
  /** 省略時は「画像を指定」の枠を描く（スケルトン用。lint L070） */
  image: Image.optional(),
  caption: z.string().optional(),
});
export const SummarySlide = z.object({
  ...Base,
  type: z.literal("summary"),
  title: z.string().default("まとめ"),
  bullets: z.array(BulletItem).min(1),
});
export const PromoSlide = z.object({
  ...Base,
  type: z.literal("promo"),
  title: z.string(),
  lead: z.string().optional(),
  bullets: z.array(BulletItem).default([]),
  image: Image.optional(),
  url: z.string().optional(),
});

export const Slide = z.discriminatedUnion("type", [
  TitleSlide,
  ProfileSlide,
  AgendaSlide,
  SectionSlide,
  InverseSlide,
  ContentSlide,
  DiagramSlide,
  CodeSlide,
  ScreenshotSlide,
  SummarySlide,
  PromoSlide,
]);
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
    presentationId: z.string().optional(),
    url: z.string().optional(),
  }),
  slides: z.array(Slide),
});
export type Deck = z.infer<typeof Deck>;

export const Profile = z.object({
  name: z.string(),
  ruby: z.string().optional(),
  avatar: z.string().optional(),
  qr: z.object({ url: z.string(), label: z.string(), icon: z.string().optional() }).optional(),
  bullets: z.array(BulletItem).default([]),
});
export type Profile = z.infer<typeof Profile>;
