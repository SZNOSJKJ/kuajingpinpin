import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const PREFIX = "v1";

function loadKey(): Buffer {
  const raw = process.env.CREDENTIAL_ENC_KEY;
  if (!raw) throw new Error("CREDENTIAL_ENC_KEY_MISSING");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("CREDENTIAL_ENC_KEY_INVALID");
  return key;
}

/** 凭据加密：AES-256-GCM，输出 v1:iv:tag:ciphertext（全部 hex） */
export function encryptCredential(plain: string): string {
  const key = loadKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString("hex"), tag.toString("hex"), encrypted.toString("hex")].join(":");
}

/** 凭据解密：格式或密钥不匹配时抛错，禁止把内容写进错误信息 */
export function decryptCredential(payload: string): string {
  const [prefix, ivHex, tagHex, dataHex] = payload.split(":");
  if (prefix !== PREFIX || !ivHex || !tagHex || dataHex === undefined) {
    throw new Error("CREDENTIAL_FORMAT_INVALID");
  }
  const key = loadKey();
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    return Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("CREDENTIAL_DECRYPT_FAILED");
  }
}

/** 对外只展示末 4 位 */
export function maskCredential(plain: string | null | undefined): string {
  if (!plain) return "";
  const tail = plain.slice(-4);
  return `****${tail}`;
}
