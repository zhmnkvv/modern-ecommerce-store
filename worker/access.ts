/*
 * Проверка Cloudflare Access на сервере. Фотостудия открыта только тем, кого
 * пропустил Access: он ставит перед Worker страницу входа и добавляет к запросу
 * подписанный токен в заголовке Cf-Access-Jwt-Assertion.
 *
 * Токен проверяется здесь, а не только на краю сети: подпись по открытым ключам
 * команды, издатель (iss), приложение (aud) и срок действия. Без настроек Access
 * фотостудия закрыта целиком.
 *
 * ctx.access у Worker со статическими файлами в продакшене не заполняется
 * (см. документацию «ctx.access limitations»), поэтому главная проверка — токен.
 * ctx.access принимается, только если его выставила сама платформа: так работает
 * имитация входа при `npm run dev` (access.dev в cloudflare.config.ts).
 */

export interface AccessEnv {
  /** https://<команда>.cloudflareaccess.com */
  ACCESS_TEAM_DOMAIN?: string;
  /** Application Audience (AUD) Tag приложения Access. */
  ACCESS_AUD?: string;
}

/** То, что платформа кладёт в ctx, когда запрос прошёл Access. */
export interface WorkerContext {
  access?: { aud?: string };
}

export interface AccessDeps {
  fetchCerts(url: string): Promise<Response>;
  now(): number;
}

export type AccessResult =
  | { ok: true; via: "jwt" | "platform" }
  | { ok: false; status: 401 | 403 | 503; error: string };

const defaultDeps: AccessDeps = { fetchCerts: (url) => fetch(url), now: () => Date.now() };

const TEAM_DOMAIN = /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/;
const CLOCK_SKEW = 60;
const CERTS_TTL = 5 * 60 * 1000;

interface Jwk {
  kid?: string;
  kty?: string;
  n?: string;
  e?: string;
}

const keyCache = new Map<string, { keys: Jwk[]; fetchedAt: number }>();

const deny = (status: 401 | 403 | 503, error: string): AccessResult => ({ ok: false, status, error });

function base64UrlBytes(part: string): Uint8Array<ArrayBuffer> {
  const base64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function base64UrlJson(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlBytes(part)));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function signingKeys(team: string, deps: AccessDeps, refresh: boolean): Promise<Jwk[]> {
  const cached = keyCache.get(team);
  if (cached && !refresh && deps.now() - cached.fetchedAt < CERTS_TTL) return cached.keys;
  const res = await deps.fetchCerts(`${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`certs ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  keyCache.set(team, { keys, fetchedAt: deps.now() });
  return keys;
}

/** Только для тестов: ключи из другого «аккаунта» не должны жить между тестами. */
export const clearAccessKeyCache = () => keyCache.clear();

async function verifyJwt(token: string, team: string, aud: string, deps: AccessDeps): Promise<string | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return "Токен Access повреждён";
  const [rawHeader, rawPayload, rawSignature] = parts;
  const header = base64UrlJson(rawHeader);
  const payload = base64UrlJson(rawPayload);
  if (!header || !payload) return "Токен Access повреждён";
  // Только RS256: алгоритм «none» и симметричные подписи не принимаются.
  if (header.alg !== "RS256" || typeof header.kid !== "string") return "Неподдерживаемая подпись токена";

  let keys = await signingKeys(team, deps, false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    // Ключи Access меняются раз в шесть недель: незнакомый kid — повод перечитать их.
    keys = await signingKeys(team, deps, true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk || jwk.kty !== "RSA" || !jwk.n || !jwk.e) return "Токен подписан неизвестным ключом";

  let valid = false;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      base64UrlBytes(rawSignature),
      new TextEncoder().encode(`${rawHeader}.${rawPayload}`),
    );
  } catch {
    valid = false;
  }
  if (!valid) return "Подпись токена Access неверна";

  const now = Math.floor(deps.now() / 1000);
  if (payload.iss !== team) return "Токен выдан другой командой Access";
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(aud)) return "Токен выдан для другого приложения Access";
  if (typeof payload.exp !== "number" || payload.exp <= now - CLOCK_SKEW) return "Сеанс Access истёк, войдите снова";
  if (typeof payload.nbf === "number" && payload.nbf > now + CLOCK_SKEW) return "Токен Access ещё не действует";
  return null;
}

export async function verifyAccess(
  request: Request,
  env: AccessEnv,
  ctx: WorkerContext | undefined,
  deps: AccessDeps = defaultDeps,
): Promise<AccessResult> {
  const team = env.ACCESS_TEAM_DOMAIN?.replace(/\/+$/, "");
  const aud = env.ACCESS_AUD;
  if (!team || !aud || !TEAM_DOMAIN.test(team)) {
    return deny(503, "Фотостудия закрыта: на сервере не настроен Cloudflare Access");
  }

  // ctx.access нельзя подделать из браузера: его выставляет платформа.
  if (ctx?.access) {
    return ctx.access.aud === aud ? { ok: true, via: "platform" } : deny(403, "Вход выполнен для другого приложения Access");
  }

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) return deny(401, "Фотостудия доступна только после входа через Cloudflare Access");

  try {
    const problem = await verifyJwt(token, team, aud, deps);
    return problem ? deny(403, problem) : { ok: true, via: "jwt" };
  } catch {
    return deny(503, "Не удалось проверить вход: ключи Cloudflare Access недоступны");
  }
}
