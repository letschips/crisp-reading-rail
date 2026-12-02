import { t } from "./i18n";
import { requestUrl } from "obsidian";

export interface LicensePayload {
  product: string;
  licenseId: string;
  userName?: string;
  expiresAt?: string;
  maxDevices?: number;
  features: string[];
  issuedAt?: string;
}

export interface LicenseVerifyResult {
  valid: boolean;
  reason?: string;
  payload?: LicensePayload;
  message?: string;
}

export interface LicenseVerificationCache {
  verify(
    licenseCode: string,
    targetPluginId: string,
    verifier: () => Promise<LicenseVerifyResult>,
  ): Promise<LicenseVerifyResult>;
  clear(): void;
}

const WORKER_VERIFY_URL = "https://license.letschips.xyz/api/verify-device";
const LICENSE_CACHE_TTL_MS = 15 * 60 * 1000;

// Crisp 5合1全家桶通用 Ed25519 嵌入公钥
export const CRISP_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAiz41HIDpD59SH3DjKnovUO+EEhTJXjvmiug/ev9t4ZQ=
-----END PUBLIC KEY-----`;

export const CRISP_LICENSE_PRODUCTS = [
  "Crisp Suite",
  "Crisp Organize",
  "Crisp ASR",
  "Crisp Annotations",
  "Crisp File Explorer",
  "Crisp Focus",
  "Crisp Reading Rail",
  "Crisp Base",
] as const;

/**
 * Chat apps mangle long codes when they are copied: line breaks, spaces (incl. full-width/NBSP),
 * zero-width characters, and surrounding text such as "卡密：…。". Returns the bare code.
 */
export function normalizeLicenseCode(input: unknown): string {
  if (typeof input !== "string") return "";
  const compact = input.replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, "");
  const match = compact.match(/[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/);
  return match ? match[0] : compact;
}

export function createLicenseVerificationCache(
  ttlMs: number,
  now: () => number = Date.now,
): LicenseVerificationCache {
  const resolved = new Map<string, {
    expiresAt: number;
    result: LicenseVerifyResult;
  }>();
  const inFlight = new Map<string, Promise<LicenseVerifyResult>>();

  return {
    verify(licenseCode, targetPluginId, verifier) {
      const key = `${targetPluginId}\u0000${licenseCode}`;
      const cached = resolved.get(key);
      if (cached && cached.expiresAt >= now()) {
        return Promise.resolve(cached.result);
      }
      const pending = inFlight.get(key);
      if (pending) {
        return pending;
      }
      const operation = verifier().then((result) => {
        resolved.set(key, {
          expiresAt: now() + Math.max(0, ttlMs),
          result,
        });
        return result;
      }).finally(() => {
        inFlight.delete(key);
      });
      inFlight.set(key, operation);
      return operation;
    },
    clear() {
      resolved.clear();
      inFlight.clear();
    },
  };
}

const verificationCache = createLicenseVerificationCache(LICENSE_CACHE_TTL_MS);

export function describeLicenseStatus(result: LicenseVerifyResult | null | undefined): string {
  if (!result?.valid || !result.payload) {
    return `❌ ${t("未激活", "Not activated")}${t("（", " (")}${result?.reason || t("授权码无效", "Invalid license key")}${t("）", ")")}`;
  }
  const { userName, expiresAt } = result.payload;
  const details: string[] = [];
  if (userName) {
    details.push(t(`授权给: ${userName}`, `Licensed to: ${userName}`));
  }
  details.push(t(`到期时间: ${typeof expiresAt === "string" && expiresAt ? expiresAt.split("T")[0] : "长期有效"}`, `Expires: ${typeof expiresAt === "string" && expiresAt ? expiresAt.split("T")[0] : "no expiry"}`));
  return `✅ ${t("已激活", "Activated")}${t("（", " (")}${details.join(t("，", ", "))}${t("）", ")")}`;
}

export function clearLicenseVerificationCache(): void {
  verificationCache.clear();
}


type CapturedSubtle = Pick<SubtleCrypto, "importKey" | "verify">;

// WebCrypto is taken once at load: replacing crypto.subtle later does not reach the license check.
const SUBTLE: CapturedSubtle | null = (() => {
  try {
    const subtle = (globalThis.crypto ?? (typeof window !== "undefined" ? window.crypto : undefined))?.subtle;
    return subtle ? Object.freeze({ importKey: subtle.importKey.bind(subtle), verify: subtle.verify.bind(subtle) }) : null;
  } catch {
    return null;
  }
})();

let subtleCheck: Promise<boolean> | null = null;

// A verifier that accepts an all-zero signature is not a real verifier; no license is trusted then.
function subtleTrusted(): Promise<boolean> {
  subtleCheck ??= (async () => {
    if (!SUBTLE) return false;
    try {
      const key = await importEd25519PublicKey(CRISP_PUBLIC_KEY_PEM);
      const accepted = await SUBTLE.verify("Ed25519", key, new Uint8Array(64), new TextEncoder().encode("crisp-reading-rail/self-test"));
      return accepted === false;
    } catch {
      return false;
    }
  })();
  return subtleCheck;
}

export function base64UrlToUint8Array(base64url: string): Uint8Array {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const pad = base64.length % 4;
  const padded = pad ? base64 + "=".repeat(4 - pad) : base64;
  const raw = atob(padded);
  const buffer = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    buffer[i] = raw.charCodeAt(i);
  }
  return buffer;
}

export async function importEd25519PublicKey(pem: string): Promise<CryptoKey> {
  const pemContents = pem
    .replace("-----BEGIN PUBLIC KEY-----", "")
    .replace("-----END PUBLIC KEY-----", "")
    .replace(/\s/g, "");
  const der = base64UrlToUint8Array(pemContents);
  const derArrayBuffer = der.buffer.slice(der.byteOffset, der.byteOffset + der.byteLength) as ArrayBuffer;
  if (!SUBTLE) throw new Error(t("当前环境无法验证签名", "Cannot verify the signature in this environment"));
  return await SUBTLE.importKey(
    "spki",
    derArrayBuffer,
    { name: "Ed25519" },
    true,
    ["verify"]
  );
}

function getDeviceId(): string {
  const app = (window as unknown as { app?: { appId?: string; vault?: { getName(): string } } }).app;
  if (app?.appId) return app.appId;
  if (app?.vault?.getName) return `vault-${encodeURIComponent(app.vault.getName())}`;
  return "device-default";
}

/**
 * 本地 Ed25519 解密验签 + Cloudflare 在线设备数限制校验
 */
export async function verifyLicenseCode(
  licenseCode: string,
  targetPluginId: string = "crisp-reading-rail",
  skipOnline: boolean = false,
): Promise<LicenseVerifyResult> {
  const trimmed = normalizeLicenseCode(licenseCode);
  if (skipOnline) {
    return verifyLicenseCodeUncached(trimmed, targetPluginId, true);
  }
  return verificationCache.verify(trimmed, targetPluginId, () => (
    verifyLicenseCodeUncached(trimmed, targetPluginId, false)
  ));
}

async function verifyLicenseCodeUncached(
  licenseCode: string,
  targetPluginId: string,
  skipOnline: boolean = false,
): Promise<LicenseVerifyResult> {
  const trimmed = normalizeLicenseCode(licenseCode);
  if (!trimmed) {
    return { valid: false, reason: t("授权码为空", "License key is empty") };
  }

  const parts = trimmed.split(".");
  if (parts.length !== 2) {
    return { valid: false, reason: t("授权码格式无效（必须包含 payload 与签名）", "Invalid license key format (must contain a payload and a signature)") };
  }

  const [payloadBase64, signatureBase64] = parts;

  try {
    const payloadJson = new TextDecoder().decode(base64UrlToUint8Array(payloadBase64));
    const payload = JSON.parse(payloadJson) as LicensePayload;

    if (!(CRISP_LICENSE_PRODUCTS as readonly string[]).includes(payload.product)) {
      return { valid: false, reason: t("授权码不属于 Crisp 系列插件", "This license key is not for a Crisp plugin") };
    }

    const features = Array.isArray(payload.features) ? payload.features : [];
    const hasFeaturePermission = features.includes("all") || features.includes(targetPluginId);
    if (!hasFeaturePermission) {
      return { valid: false, reason: t(`该授权码未包含 ${targetPluginId} 权限`, `This license key does not include ${targetPluginId}`) };
    }

    if (payload.expiresAt) {
      const expireTime = new Date(payload.expiresAt).getTime();
      if (Number.isFinite(expireTime) && Date.now() > expireTime) {
        const formattedDate = payload.expiresAt.split("T")[0];
        return { valid: false, reason: t(`授权已于 ${formattedDate} 到期`, `License expired on ${formattedDate}`) };
      }
    }

    const signature = base64UrlToUint8Array(signatureBase64);
    const signatureArrayBuffer = signature.buffer.slice(signature.byteOffset, signature.byteOffset + signature.byteLength) as ArrayBuffer;
    const dataBytes = new TextEncoder().encode(payloadBase64);
    const dataArrayBuffer = dataBytes.buffer.slice(dataBytes.byteOffset, dataBytes.byteOffset + dataBytes.byteLength) as ArrayBuffer;

    if (!SUBTLE || !(await subtleTrusted())) {
      return { valid: false, reason: t("当前环境无法验证签名", "Cannot verify the signature in this environment") };
    }
    const publicKey = await importEd25519PublicKey(CRISP_PUBLIC_KEY_PEM);
    const isSignatureValid = await SUBTLE.verify(
      "Ed25519",
      publicKey,
      signatureArrayBuffer,
      dataArrayBuffer
    );

    if (isSignatureValid !== true) {
      return { valid: false, reason: t("授权签名无效或伪造", "Invalid or forged license signature") };
    }

    if (skipOnline) {
      return { valid: true, payload };
    }

    try {
      const deviceId = getDeviceId();
      const res = await Promise.race([
        requestUrl({
          url: WORKER_VERIFY_URL,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            licenseCode: trimmed,
            deviceId: deviceId,
            action: "activate",
            pluginId: targetPluginId
          }),
          throw: false
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Crisp license check timeout")), 2500)
        )
      ]);

      let cloudResult: { valid?: boolean; reason?: string; reasonEn?: string; message?: string; messageEn?: string } | null = null;
      try {
        cloudResult = res.json as { valid?: boolean; reason?: string; reasonEn?: string; message?: string; messageEn?: string };
      } catch {
        cloudResult = null;
      }

      // 1. 明确的服务端业务拒绝（200/400/401/403 且带有明确的 valid: false）
      const isAuthDenial =
        (res.status === 200 || res.status === 400 || res.status === 401 || res.status === 403) &&
        cloudResult !== null &&
        cloudResult.valid === false;

      if (isAuthDenial) {
        return {
          valid: false,
          reason: t(cloudResult?.reason ?? "", cloudResult?.reasonEn ?? cloudResult?.reason ?? "") || t("授权已被服务端拒绝或设备数已达上限", "License rejected by the server or device limit reached")
        };
      }

      // 2. 服务端明确批准（200 OK 且 valid: true）
      if (res.status === 200 && cloudResult && cloudResult.valid === true) {
        return {
          valid: true,
          payload,
          message: (t(cloudResult.message ?? "", cloudResult.messageEn ?? cloudResult.message ?? "") || cloudResult.message)
        };
      }

      // 其余情况（404/408/429/5xx、网关 HTML 报错、JSON 异常等）均视为服务不可用，降级离线可用
      if (res.status >= 400) {
        console.warn(`[Crisp Reading Rail] License server unavailable (status ${res.status}), offline fallback`);
      }
    } catch {
      // 离线时降级为本地验签（授权码已通过本地 Ed25519 校验）
      console.debug("Crisp Reading Rail license online check offline fallback");
    }

    return { valid: true, payload };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return { valid: false, reason: t(`解析授权码失败: ${msg}`, `Failed to parse license key: ${msg}`) };
  }
}

// Every paid Crisp plugin; a module constant so nothing on a plugin instance can widen the scan.
const CRISP_SIBLING_PLUGIN_IDS = [
  "crisp-annotations", "crisp-asr", "crisp-base", "crisp-file-explorer", "crisp-focus", "crisp-mind",
  "crisp-pets", "crisp-pulse", "crisp-reading-rail", "crisp-recall", "crisp-ripple", "crisp-search",
  "crisp-tempo", "crisp-visual",
] as const;

interface VaultLike {
  plugins?: { plugins?: Record<string, { settings?: Record<string, unknown>; data?: Record<string, unknown>; options?: Record<string, unknown>; licenseKey?: unknown } | undefined> };
  vault?: {
    configDir?: string;
    adapter?: {
      exists(path: string): Promise<boolean>;
      list?(path: string): Promise<{ folders?: string[] }>;
      read(path: string): Promise<string>;
    };
  };
}

/** Codes saved by sibling Crisp plugins in this vault that pass the local signature check (read-only scan). */
export async function discoverVaultCrispLicenses(
  app: VaultLike | null | undefined,
  targetPluginId: string = "crisp-reading-rail",
  limit = 5,
): Promise<string[]> {
  if (!app) return [];
  const candidates: string[] = [];
  const seen = new Set<string>();
  const add = (code: unknown): void => {
    const clean = normalizeLicenseCode(code);
    if (!clean.includes(".") || seen.has(clean)) return;
    seen.add(clean);
    candidates.push(clean);
  };
  for (const pid of CRISP_SIBLING_PLUGIN_IDS) {
    if (pid === targetPluginId) continue;
    const p = app.plugins?.plugins?.[pid];
    add(p?.settings?.licenseCode);
    add(p?.settings?.licenseKey);
    add(p?.data?.licenseCode);
    add(p?.data?.licenseKey);
    add(p?.options?.licenseCode);
    add(p?.licenseKey);
  }
  try {
    const adapter = app.vault?.adapter;
    if (adapter && typeof adapter.list === "function") {
      const pluginsDir = `${app.vault?.configDir || ".obsidian"}/plugins`;
      if (await adapter.exists(pluginsDir)) {
        const listing = await adapter.list(pluginsDir);
        for (const folder of listing.folders || []) {
          const name = folder.split("/").pop() || "";
          if (!name.startsWith("crisp-") || name === targetPluginId) continue;
          const dataPath = `${folder}/data.json`;
          if (!(await adapter.exists(dataPath))) continue;
          try {
            const data = JSON.parse(await adapter.read(dataPath)) as Record<string, unknown> | null;
            add(data?.licenseCode || data?.licenseKey || data?.license);
            // Crisp Pulse keeps its settings nested under `settings`.
            const nested = data?.settings as Record<string, unknown> | undefined;
            add(nested?.licenseCode || nested?.licenseKey);
          } catch {
            // a damaged data.json of another plugin is skipped
          }
        }
      }
    }
  } catch (error) {
    console.debug("Crisp Reading Rail license scan error:", error);
  }
  const valid: string[] = [];
  for (const code of candidates) {
    if (valid.length >= limit) break;
    if ((await verifyLicenseCode(code, targetPluginId, true)).valid) valid.push(code);
  }
  return valid;
}

export interface AdoptSiblingLicenseDeps {
  app: VaultLike | null | undefined;
  targetPluginId?: string;
  getCode: () => string;
  persistCode: (code: string) => Promise<void>;
  isStale: () => boolean;
}

/**
 * Startup, once: when the stored code is empty or no longer passes the online check, take the first
 * sibling code that passes online and hand it to `persistCode`. Returns the adopted code or null.
 * It only saves; the caller re-runs the normal license check, which is what actually grants access.
 */
export async function adoptSiblingLicense(deps: AdoptSiblingLicenseDeps): Promise<string | null> {
  const targetPluginId = deps.targetPluginId ?? "crisp-reading-rail";
  const own = deps.getCode();
  if (own && (await verifyLicenseCode(own, targetPluginId)).valid) return null;
  const ownClean = normalizeLicenseCode(own);
  for (const candidate of await discoverVaultCrispLicenses(deps.app, targetPluginId)) {
    if (deps.isStale()) return null;
    if (candidate === ownClean) continue;
    const result = await verifyLicenseCode(candidate, targetPluginId);
    if (deps.isStale()) return null;
    if (!result.valid) continue;
    if (deps.getCode() !== own) return null;
    await deps.persistCode(candidate);
    return candidate;
  }
  return null;
}
