// Google OAuth 2.0（デスクトップアプリ、loopback リダイレクト + PKCE）。
// クライアント JSON とトークンは ~/.config/mzslide/google/ に置く（リポジトリには置かない）。
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { google } from "googleapis";
import { configDir } from "../../core/deck/load.js";

export const SCOPES = ["https://www.googleapis.com/auth/presentations", "https://www.googleapis.com/auth/drive.file"];

const dir = () => path.join(configDir(), "google");
const clientFile = () => path.join(dir(), "client_secret.json");
const tokenFile = () => path.join(dir(), "token.json");

type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;

async function loadClient(redirectUri?: string): Promise<OAuth2Client> {
  if (!existsSync(clientFile())) {
    throw new Error(`OAuth クライアント JSON がない: ${clientFile()}\nGoogle Cloud Console で「デスクトップ アプリ」の OAuth クライアントを作り、JSON を置く（README 参照）`);
  }
  const json = JSON.parse(await readFile(clientFile(), "utf8"));
  const c = json.installed ?? json.web;
  if (!c?.client_id) throw new Error(`${clientFile()} の形式が違う（"installed" キーが必要）`);
  return new google.auth.OAuth2({ clientId: c.client_id, clientSecret: c.client_secret, redirectUri });
}

/** 保存済みトークンでクライアントを返す。なければ（interactive なら）ブラウザで認可する */
export async function authorize(opts: { interactive?: boolean } = {}): Promise<OAuth2Client> {
  if (existsSync(tokenFile()) && !opts.interactive) {
    const client = await loadClient();
    client.setCredentials(JSON.parse(await readFile(tokenFile(), "utf8")));
    client.on("tokens", (t) => void saveToken({ ...client.credentials, ...t }));
    return client;
  }
  return interactiveAuth();
}

async function saveToken(t: object) {
  await mkdir(dir(), { recursive: true });
  await writeFile(tokenFile(), JSON.stringify(t, null, 2));
  await chmod(tokenFile(), 0o600);
}

async function interactiveAuth(): Promise<OAuth2Client> {
  const server = http.createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  const redirectUri = `http://127.0.0.1:${port}`;
  const client = await loadClient(redirectUri);
  const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
  const state = crypto.randomUUID();
  const url = client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256" as never,
  });
  console.error(`ブラウザで認可する:\n${url}\n`);
  openBrowser(url);
  const code = await new Promise<string>((resolve, reject) => {
    server.on("request", (req, res) => {
      const u = new URL(req.url ?? "/", redirectUri);
      if (u.pathname !== "/") return void res.writeHead(404).end();
      const err = u.searchParams.get("error");
      const c = u.searchParams.get("code");
      if (err || !c || u.searchParams.get("state") !== state) {
        res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("認可に失敗した。ターミナルを確認して。");
        return reject(new Error(`OAuth エラー: ${err ?? "code/state 不正"}`));
      }
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end("mzslide: 認可できた。このタブは閉じてよい。");
      resolve(c);
    });
  }).finally(() => server.close());
  const { tokens } = await client.getToken({ code, codeVerifier, redirect_uri: redirectUri });
  client.setCredentials(tokens);
  await saveToken(tokens);
  return client;
}

function openBrowser(url: string) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : existsSync("/usr/bin/wslview") ? "wslview" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  } catch {
    // URL は表示済み
  }
}
