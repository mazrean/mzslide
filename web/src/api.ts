import type { Diagnostic } from "../../src/core/lint/index.js";
import type { Deck, Slide } from "../../src/core/schema/deck.js";

export type { Deck, Diagnostic, Slide };

export type DeckView = {
  version: number;
  deck: Deck;
  diagnostics: Diagnostic[];
  outlineChanged: string[];
  busy: string | null;
  canUndo: boolean;
  canRedo: boolean;
};

export type OutlineLine = { id: string; line: number };

export type ServerEvent = { type: "deck"; version: number } | { type: "log"; text: string } | { type: "busy"; task: string | null };

/** 書き込みの通信（GET 以外）の件数。ヘッダの「通信中…」に使う */
export const inflight = (() => {
  let n = 0;
  let ok = true;
  const ls = new Set<() => void>();
  const emit = () => ls.forEach((f) => f());
  return {
    get: () => n,
    lastOk: () => ok,
    subscribe: (f: () => void) => {
      ls.add(f);
      return () => void ls.delete(f);
    },
    start: () => {
      n++;
      emit();
    },
    end: (success: boolean) => {
      n--;
      ok = success;
      emit();
    },
  };
})();

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  if (method === "GET") return request<T>(method, url, body);
  inflight.start();
  let success = false;
  try {
    const r = await request<T>(method, url, body);
    success = true;
    return r;
  } finally {
    inflight.end(success);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return data as T;
}

export const api = {
  deck: () => call<DeckView>("GET", "/api/deck"),
  putDeck: (deck: Deck) => call<DeckView>("PUT", "/api/deck", { deck }),
  getField: (slideId: string, elementId: string) => call<{ value: string }>("GET", `/api/slides/${slideId}/field?elementId=${encodeURIComponent(elementId)}`),
  setField: (slideId: string, elementId: string, value: string) => call<DeckView>("PATCH", `/api/slides/${slideId}/field`, { elementId, value }),
  setColor: (slideId: string, kind: string, index: number, prop: string, value: string | null) => call<DeckView>("PATCH", `/api/slides/${slideId}/color`, { kind, index, prop, value }),
  lock: (slideId: string, locked: boolean) => call<DeckView>("POST", `/api/slides/${slideId}/lock`, { locked }),
  adopt: (slideId: string, n: number) => call<DeckView>("POST", `/api/slides/${slideId}/variants/${n}/adopt`),
  split: (slideId: string, accept: boolean) => call<DeckView>("POST", `/api/slides/${slideId}/split`, { accept }),
  merge: (slideIds: string[]) => call<DeckView>("POST", "/api/merge", { slideIds }),
  undo: () => call<DeckView>("POST", "/api/undo"),
  redo: () => call<DeckView>("POST", "/api/redo"),
  outline: () => call<{ text: string; lines: OutlineLine[] }>("GET", "/api/outline"),
  putOutline: (text: string) => call<DeckView & { changes: string[]; warnings: { line: number; message: string }[]; lines: OutlineLine[] }>("PUT", "/api/outline", { text }),
  generate: (opts: { only?: string[]; force?: boolean } = {}) => call<{ started: boolean }>("POST", "/api/generate", opts),
  chat: (slideId: string, message: string, history: { role: "user" | "assistant"; text: string }[]) =>
    call<DeckView & { text: string }>("POST", `/api/slides/${slideId}/chat`, { message, history }),
  searchIcons: (q: string) => call<{ hits: { id: string; source: "local" | "iconify"; license: string; attribution?: string }[] }>("GET", `/api/icons/search?q=${encodeURIComponent(q)}`),
  importIcon: (b: { name: string; license: string; source?: string; memo?: string; keywords?: string[]; recolor?: boolean; replace?: boolean; data?: string; url?: string; slideId?: string; elementId?: string }) =>
    call<DeckView & { id: string }>("POST", "/api/icons/import", b),
  fetchDeckIcons: () => call<DeckView & { errors: { id: string; error: string }[] }>("POST", "/api/icons/fetch-deck"),
  /** 画像を Deck の assets/ に保存する（data は base64）。返る src をスライドに書く */
  uploadImage: (name: string, data: string) => call<{ src: string }>("POST", "/api/images", { name, data }),
  review: (slideId: string) => call<DeckView>("POST", `/api/slides/${slideId}/review`),
};

export function connectEvents(on: (e: ServerEvent) => void): () => void {
  let ws: WebSocket | undefined;
  let closed = false;
  const open = () => {
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/events`);
    ws.onmessage = (m) => on(JSON.parse(String(m.data)) as ServerEvent);
    ws.onclose = () => {
      if (!closed) setTimeout(open, 1000);
    };
  };
  open();
  return () => {
    closed = true;
    ws?.close();
  };
}

/** 箇条書き・本文のテキスト（一覧表示用） */
export function slideLabel(s: Slide): string {
  switch (s.type) {
    case "title":
      return "タイトル";
    case "profile":
      return "自己紹介";
    case "agenda":
      return `目次 ${s.current}`;
    case "inverse":
      return s.lines.join(" ");
    case "section":
      return s.text;
    case "screenshot":
      return s.caption ?? "画像";
    case "component":
      return s.title ?? s.component.name;
    case "summary":
      return s.title;
    default:
      return s.title;
  }
}

/** Deck の画像の URL（src は Deck からの相対パスでもよい） */
export const assetUrl = (src: string) => (src.startsWith("data:") ? src : `/api/asset?p=${encodeURIComponent(src)}`);

/** アイコンのサムネイル URL。素材集のものはサーバから、Iconify のものは Iconify から */
export const iconThumb = (id: string, source: "local" | "iconify" = id.startsWith("local:") ? "local" : "iconify") =>
  // 記号（sym:）は Iconify のアイコンではないので、取りに行かない
  id.startsWith("sym:") ? "data:," : source === "local" ? `/api/icons/file?id=${encodeURIComponent(id)}` : `https://api.iconify.design/${id.replace(":", "/")}.svg`;
