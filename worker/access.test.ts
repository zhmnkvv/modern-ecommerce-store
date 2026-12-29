import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { products } from "../src/data/products";
import { clearAccessKeyCache, verifyAccess, type AccessDeps } from "./access";
import worker, { type Env } from "./index";

/*
 * Ключи RSA создаются здесь же: тесты подписывают токены так же, как Cloudflare
 * Access, и проверяют, что сервер пропускает только правильные.
 */

const TEAM = "https://zerno.cloudflareaccess.com";
const AUD = "a".repeat(64);
const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);

let keys: CryptoKeyPair;
let otherKeys: CryptoKeyPair;
let jwks: { keys: JsonWebKey[] };

const rsa = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
const b64url = (bytes: Uint8Array | string) =>
  Buffer.from(typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes).toString("base64url");

beforeAll(async () => {
  keys = (await crypto.subtle.generateKey(rsa, true, ["sign", "verify"])) as CryptoKeyPair;
  otherKeys = (await crypto.subtle.generateKey(rsa, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  jwks = { keys: [{ kid: "key-1", kty: "RSA", n: jwk.n, e: jwk.e } as JsonWebKey] };
});

async function token(
  claims: Record<string, unknown> = {},
  header: Record<string, unknown> = {},
  signer: CryptoKey = keys.privateKey,
): Promise<string> {
  const now = Math.floor(NOW / 1000);
  const h = b64url(JSON.stringify({ alg: "RS256", kid: "key-1", typ: "JWT", ...header }));
  const p = b64url(JSON.stringify({ iss: TEAM, aud: [AUD], exp: now + 3600, nbf: now - 10, iat: now - 10, email: "staff@zerno.test", ...claims }));
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signer, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64url(new Uint8Array(signature))}`;
}

const certRequests: string[] = [];
const deps: AccessDeps = {
  async fetchCerts(url) {
    certRequests.push(url);
    return Response.json(jwks);
  },
  now: () => NOW,
};
const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };
const withToken = (t?: string) =>
  new Request("https://shop.test/api/studio/x", { headers: t ? { "cf-access-jwt-assertion": t } : {} });

beforeEach(() => {
  clearAccessKeyCache();
  certRequests.length = 0;
});

describe("проверка входа через Cloudflare Access", () => {
  it("пропускает токен, подписанный ключом команды, и берёт ключи с адреса команды", async () => {
    expect(await verifyAccess(withToken(await token()), env, undefined, deps)).toEqual({ ok: true, via: "jwt" });
    expect(certRequests).toEqual([`${TEAM}/cdn-cgi/access/certs`]);
  });

  it("без настроек Access фотостудия закрыта целиком", async () => {
    for (const broken of [{}, { ACCESS_TEAM_DOMAIN: TEAM }, { ACCESS_AUD: AUD }, { ACCESS_TEAM_DOMAIN: "https://evil.test", ACCESS_AUD: AUD }]) {
      expect(await verifyAccess(withToken(await token()), broken, undefined, deps)).toMatchObject({ ok: false, status: 503 });
    }
  });

  it("без токена — 401", async () => {
    expect(await verifyAccess(withToken(), env, undefined, deps)).toMatchObject({ ok: false, status: 401 });
  });

  it.each([
    ["чужая подпись", () => token({}, {}, otherKeys.privateKey)],
    ["другое приложение (aud)", () => token({ aud: ["другой"] })],
    ["другая команда (iss)", () => token({ iss: "https://evil.cloudflareaccess.com" })],
    ["истёк", () => token({ exp: Math.floor(NOW / 1000) - 3600 })],
    ["ещё не действует", () => token({ nbf: Math.floor(NOW / 1000) + 3600 })],
    ["без срока действия", () => token({ exp: undefined })],
    ["неизвестный ключ", () => token({}, { kid: "key-2" })],
    ["алгоритм none", async () => (await token({}, { alg: "none" })).replace(/\.[^.]+$/, ".")],
    ["алгоритм HS256", () => token({}, { alg: "HS256" })],
    ["подменённые данные", async () => {
      const [h, , s] = (await token()).split(".");
      return `${h}.${b64url(JSON.stringify({ iss: TEAM, aud: [AUD], exp: Math.floor(NOW / 1000) + 3600 }))}.${s}`;
    }],
    ["мусор", async () => "not.a.jwt"],
  ])("отклоняет токен: %s — 403", async (_, make) => {
    expect(await verifyAccess(withToken(await make()), env, undefined, deps)).toMatchObject({ ok: false, status: 403 });
  });

  it("незнакомый kid — повод один раз перечитать ключи (они меняются раз в 6 недель)", async () => {
    await verifyAccess(withToken(await token()), env, undefined, deps);
    await verifyAccess(withToken(await token({}, { kid: "key-2" })), env, undefined, deps);
    expect(certRequests).toHaveLength(2);
  });

  it("ключи команды недоступны — 503, а не пропуск", async () => {
    const down: AccessDeps = { fetchCerts: async () => new Response("", { status: 500 }), now: () => NOW };
    expect(await verifyAccess(withToken(await token()), env, undefined, down)).toMatchObject({ ok: false, status: 503 });
  });

  it("ctx.access от платформы принимается, только если это наше приложение", async () => {
    expect(await verifyAccess(withToken(), env, { access: { aud: AUD } }, deps)).toEqual({ ok: true, via: "platform" });
    expect(await verifyAccess(withToken(), env, { access: { aud: "другое" } }, deps)).toMatchObject({ ok: false, status: 403 });
  });
});

describe("API фотостудии без входа", () => {
  const product = products[0].id;
  const routes: [string, string, unknown?][] = [
    ["POST", "/api/studio/translate", { product_id: product, prompt: "Окно" }],
    ["POST", "/api/studio/generate", { product_id: product, translation_id: crypto.randomUUID() }],
    ["GET", `/api/studio/products/${product}/versions`],
    ["POST", `/api/studio/products/${product}/main`, { version_id: "original" }],
    ["GET", "/api/studio/images/0my1nzomnbcd5cc"],
    ["GET", `/api/studio/download/${product}/original`],
    ["GET", "/api/studio"],
    ["GET", "/api/studio/tournaments"],
    ["POST", "/api/studio/tournaments", { product_id: product, prompt: "Окно" }],
    ["GET", "/api/studio/tournaments/t0my1nzomnbcd5cc"],
    ["POST", "/api/studio/tournaments/t0my1nzomnbcd5cc/step", {}],
  ];

  const ai = { run: vi.fn() };
  const kv = { get: vi.fn(), getWithMetadata: vi.fn(), put: vi.fn(), delete: vi.fn(), list: vi.fn() };
  const fullEnv = {
    AI: ai,
    PHOTOS: kv,
    CONSULTANT_LIMIT: { limit: async () => ({ success: true }) },
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
  } as unknown as Env;

  const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    worker.fetch(
      new Request(`https://shop.test${path}`, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      fullEnv,
    );

  afterEach(() => vi.restoreAllMocks());

  it.each(routes)("%s %s без токена — 401, ни модель, ни KV не трогаются", async (method, path, body) => {
    const res = await send(method, path, body);
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: string }).error).toContain("Cloudflare Access");
    expect(ai.run).not.toHaveBeenCalled();
    for (const fn of Object.values(kv)) expect(fn).not.toHaveBeenCalled();
  });

  it.each(routes)("%s %s с поддельным токеном — 403", async (method, path, body) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(jwks));
    const forged = await token({}, {}, otherKeys.privateKey);
    expect((await send(method, path, body, { "cf-access-jwt-assertion": forged })).status).toBe(403);
    expect(ai.run).not.toHaveBeenCalled();
  });

  it("с настоящим токеном запрос доходит до фотостудии", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(jwks));
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    kv.list.mockResolvedValue({ keys: [] });
    kv.get.mockResolvedValue(null);
    const res = await send("GET", `/api/studio/products/${product}/versions`, undefined, { "cf-access-jwt-assertion": await token() });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ product_id: product, versions: [] });
  });

  it("на сайте без настроек Access фотостудия отвечает 503", async () => {
    const res = await worker.fetch(new Request(`https://shop.test/api/studio/products/${product}/versions`), { ...fullEnv, ACCESS_AUD: undefined });
    expect(res.status).toBe(503);
  });

  it("магазин, консультант и заказы работают без входа", async () => {
    kv.list.mockResolvedValue({ keys: [] });
    expect((await send("GET", "/api/photos/main")).status).toBe(200);
    const order = await send("POST", "/api/orders/confirm", {
      draft_id: "11111111-2222-4333-8444-555555555555",
      items: [{ name: products[0].name, quantity: 1 }],
    });
    expect(await order.json()).toMatchObject({ status: "accepted" });
    ai.run.mockResolvedValue({ choices: [{ message: { content: "Здравствуйте!" } }] });
    expect(await (await send("POST", "/api/consultant", { question: "Привет" })).json()).toMatchObject({ answer: "Здравствуйте!" });
  });
});
