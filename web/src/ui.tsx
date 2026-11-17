// ボタンの通信中表示。押したら回転、成功したら少しだけ ✓ を出す（押せたかが分かるように）
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes } from "react";
import { inflight } from "./api.js";

export type ActionState = "idle" | "pending" | "done";

const doneMs = 1500;

/**
 * 通信を伴う操作の状態（キーごと）。run の中の Promise が失敗したら onError に渡し、✓ は出さない。
 * 同じキーの操作が通信中なら、二重に送らない
 */
export function useAction(onError: (e: unknown) => void) {
  const [states, setStates] = useState<Record<string, ActionState>>({});
  const alive = useRef(true);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pending = useRef(new Set<string>());
  useEffect(() => {
    alive.current = true;
    const t = timers.current;
    return () => {
      alive.current = false;
      Object.values(t).forEach(clearTimeout);
    };
  }, []);
  const set = (key: string, s: ActionState) => alive.current && setStates((x) => ({ ...x, [key]: s }));
  const run = useCallback(
    async <T,>(key: string, f: () => Promise<T>, ok?: (v: T) => void): Promise<void> => {
      if (pending.current.has(key)) return;
      pending.current.add(key);
      clearTimeout(timers.current[key]);
      set(key, "pending");
      try {
        const v = await f();
        ok?.(v);
        set(key, "done");
        timers.current[key] = setTimeout(() => set(key, "idle"), doneMs);
      } catch (e) {
        set(key, "idle");
        onError(e);
      } finally {
        pending.current.delete(key);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onError],
  );
  const is = (key: string): ActionState => states[key] ?? "idle";
  const any = Object.values(states).includes("pending");
  return { run, is, any };
}

export function Spinner() {
  return <span className="spin" aria-hidden="true" />;
}

/** state が pending なら回転して押せなくなる。done なら ✓ */
export function Btn({ state = "idle", children, disabled, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { state?: ActionState }) {
  const busy = state === "pending";
  return (
    <button {...rest} className={[className, busy ? "is-busy" : "", state === "done" ? "is-done" : ""].filter(Boolean).join(" ") || undefined} disabled={disabled || busy} aria-busy={busy}>
      {busy && <Spinner />}
      {children}
      {state === "done" && <span className="done-mark" aria-label="完了">✓</span>}
    </button>
  );
}

/** 書き込みの通信（GET 以外）が何件あるか。ヘッダの「通信中…」用 */
export function useInflight(): { count: number; justDone: boolean } {
  const count = useSyncExternalStore(inflight.subscribe, inflight.get);
  const [justDone, setJustDone] = useState(false);
  const prev = useRef(count);
  useEffect(() => {
    if (prev.current > 0 && count === 0 && inflight.lastOk()) {
      setJustDone(true);
      const t = setTimeout(() => setJustDone(false), doneMs);
      prev.current = count;
      return () => clearTimeout(t);
    }
    if (count > 0) setJustDone(false);
    prev.current = count;
  }, [count]);
  return { count, justDone };
}
