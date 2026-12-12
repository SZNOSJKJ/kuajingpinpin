import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import * as XLSX from "xlsx";
import { normalizeText } from "../sensitive";

export type Confidence = "HIGH" | "MEDIUM" | "LOW";

export interface ParseContext {
  countries: { id: string; code: string; nameCn: string; nameEn: string }[];
  forwarders: { id: string; name: string }[];
  sensitiveTerms: string[];
}

export interface ParsedPriceTier {
  minKg: string;
  maxKg: string | null;
  unitPrice: string;
  surcharges: { name: string; amount: string }[];
}

export interface ParsedDraft {
  forwarderName: { raw: string | null; matchedId: string | null; confidence: Confidence };
  name: string | null;
  countryName: { raw: string | null; matchedId: string | null; confidence: Confidence };
  divisor: string | null;
  transitDays: string | null;
  priceTiers: ParsedPriceTier[] | null;
  validFrom: Date | null;
  validTo: Date | null;
  fieldConfidence: Record<string, Confidence>;
  sourceRefs: { page: number; snippet: string; line?: number }[];
  fingerprint: string;
  sensitiveAllowed: boolean;
  riskFlag: string | null;
  needsReview: boolean;
}

export class PriceListParseError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "PriceListParseError";
  }
}

export async function extractTextFromFile(filePath: string, originalName: string): Promise<string> {
  const ext = path.extname(originalName || filePath).toLowerCase();
  if ([".txt", ".md", ".csv"].includes(ext)) {
    const text = await readFile(filePath, "utf8");
    return text.replace(/^\uFEFF/, "");
  }
  if ([".xlsx", ".xls"].includes(ext)) {
    const workbook = XLSX.readFile(filePath);
    const sheets = workbook.SheetNames.slice(0, 3);
    return sheets
      .map((sheet) => {
        const csv = XLSX.utils.sheet_to_csv(workbook.Sheets[sheet]);
        return `## sheet: ${sheet}\n${csv}`;
      })
      .join("\n");
  }
  if (ext === ".pdf") {
    throw new PriceListParseError(
      "PDF_TEXT_LAYER_UNSUPPORTED",
      "当前解析器仅支持 TXT / CSV / Excel；PDF 与扫描件请运营手工录入或转存为 CSV 后重传",
    );
  }
  throw new PriceListParseError("UNSUPPORTED_FILE_TYPE", "仅支持 TXT / CSV / XLSX / XLS 价格表");
}

function matchCountry(
  text: string,
  countries: ParseContext["countries"],
): { raw: string | null; matchedId: string | null; confidence: Confidence } {
  for (const country of countries) {
    if (text.includes(country.nameCn) || text.toUpperCase().includes(country.code)) {
      return { raw: country.nameCn, matchedId: country.id, confidence: "HIGH" };
    }
  }
  const explicit = text.match(/目的国\s*[:：]\s*([^\s,，;；|]+)/);
  if (explicit) return { raw: explicit[1], matchedId: null, confidence: "LOW" };
  return { raw: null, matchedId: null, confidence: "LOW" };
}

function matchForwarder(
  text: string,
  forwarders: ParseContext["forwarders"],
): { raw: string | null; matchedId: string | null; confidence: Confidence } {
  for (const forwarder of forwarders) {
    if (forwarder.name && text.includes(forwarder.name)) {
      return { raw: forwarder.name, matchedId: forwarder.id, confidence: "HIGH" };
    }
  }
  const explicit = text.match(/(?:货代|代理|Forwarder)\s*[:：]\s*([^\s,，;；|]+)/i);
  if (explicit) return { raw: explicit[1], matchedId: null, confidence: "MEDIUM" };
  return { raw: null, matchedId: null, confidence: "LOW" };
}

function parseDivisor(text: string): { value: string | null; confidence: Confidence } {
  const patterns = [
    /计抛(?:系数|比)?\s*[:：]?\s*(\d{3,5})/,
    /材积比\s*[:：]?\s*1\s*[:：]\s*(\d{3,5})/,
    /1\s*[:：]\s*(\d{3,5})/,
    /(\d{3,5})\s*(?:cm3|CM3|立方厘米)/,
  ];
  for (const pattern of patterns) {
    const hit = text.match(pattern);
    if (hit) return { value: hit[1], confidence: "HIGH" };
  }
  return { value: null, confidence: "LOW" };
}

function parseTransitDays(text: string): { value: string | null; confidence: Confidence } {
  const hit = text.match(/(?:时效|transit)\s*[:：]?\s*([0-9]{1,2}\s*[-~至]\s*[0-9]{1,2}\s*(?:天|日|个工作日))/i);
  if (hit) return { value: hit[1].replace(/\s+/g, ""), confidence: "HIGH" };
  return { value: null, confidence: "LOW" };
}

function parseValidity(text: string): { from: Date | null; to: Date | null; confidence: Confidence } {
  const hit = text.match(
    /有效期\s*[:：]?\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\s*(?:[-~至到]+)\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/,
  );
  if (!hit) return { from: null, to: null, confidence: "LOW" };
  const from = new Date(hit[1].replace(/[/.]/g, "-"));
  const to = new Date(hit[2].replace(/[/.]/g, "-"));
  return {
    from: Number.isNaN(from.getTime()) ? null : from,
    to: Number.isNaN(to.getTime()) ? null : to,
    confidence: "HIGH",
  };
}

function toTier(line: string): ParsedPriceTier | null {
  if (!/(kg|KG|公斤|千克)/.test(line) || !/(元|CNY|RMB|¥)/.test(line)) return null;

  const surcharges: { name: string; amount: string }[] = [];
  const surchargeMatch = line.match(/(报关|燃油|偏远|附加)\D{0,4}(\d+(?:\.\d+)?)/g);
  if (surchargeMatch) {
    for (const item of surchargeMatch) {
      const m = item.match(/(报关|燃油|偏远|附加)\D{0,4}(\d+(?:\.\d+)?)/);
      if (m) surcharges.push({ name: m[1], amount: m[2] });
    }
  }

  const stripped = line.replace(/(报关|燃油|偏远|附加)\D{0,4}\d+(?:\.\d+)?/g, " ");
  const numbers = (stripped.match(/\d+(?:\.\d+)?/g) ?? []).map((n) => Number(n));
  if (numbers.length < 2) return null;

  const unitPriceCandidate = numbers[numbers.length - 1];
  const minKg = numbers[0];
  const maxKg = numbers.length >= 3 ? numbers[1] : null;
  if (!Number.isFinite(minKg) || !Number.isFinite(unitPriceCandidate)) return null;
  if (unitPriceCandidate <= 0 || unitPriceCandidate > 10000) return null;

  return {
    minKg: String(minKg),
    maxKg: maxKg === null ? null : String(maxKg),
    unitPrice: String(unitPriceCandidate),
    surcharges,
  };
}

function buildFingerprint(forwarder: string, name: string, country: string): string {
  return createHash("sha256")
    .update(`${normalizeText(forwarder)}|${normalizeText(name)}|${normalizeText(country)}`)
    .digest("hex");
}

function detectSensitiveDeclaration(text: string, terms: string[]): boolean {
  const normalized = normalizeText(text);
  return terms.some((term) => {
    const needle = normalizeText(term);
    if (!needle) return false;
    return normalized.includes(`可接${needle}`) || normalized.includes(`支持${needle}`);
  });
}

/**
 * 「章节标题 + 表头 + 数值列」三段式解析，一个文件含多渠道时逐段切分。
 * 只产出草案，绝不自动激活。
 */
export function parseChannelsFromText(text: string, ctx: ParseContext): ParsedDraft[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

  const segments: { title: string; body: string[] }[] = [];
  const headingPattern = /^(?:渠道|产品|服务|专线|线路|channel)\s*[:：]?\s*(.+)$/i;

  for (const line of lines) {
    const heading = line.match(headingPattern);
    if (heading && heading[1].trim() !== "") {
      segments.push({ title: heading[1].trim(), body: [line] });
    } else if (segments.length === 0) {
      segments.push({ title: "", body: [line] });
    } else {
      segments[segments.length - 1].body.push(line);
    }
  }

  if (segments.length === 0) {
    throw new PriceListParseError("EMPTY_CONTENT", "价格表内容为空，无法识别");
  }

  const draftSegments =
    segments.filter((s) => s.title !== "").length > 0
      ? segments.filter((s) => s.title !== "")
      : [segments[0]];

  return draftSegments.map((segment, index) => {
    const bodyText = segment.body.join("\n");
    const name = segment.title || lines[index] || `未命名渠道${index + 1}`;
    const country = matchCountry(bodyText, ctx.countries);
    const forwarder = matchForwarder(bodyText, ctx.forwarders);
    const divisor = parseDivisor(bodyText);
    const transit = parseTransitDays(bodyText);
    const validity = parseValidity(bodyText);

    const tiers: ParsedPriceTier[] = [];
    for (const line of segment.body) {
      const tier = toTier(line);
      if (tier) tiers.push(tier);
    }

    const sensitiveAllowed = detectSensitiveDeclaration(bodyText, ctx.sensitiveTerms);

    const fieldConfidence: Record<string, Confidence> = {
      forwarderId: forwarder.confidence,
      name: name ? "MEDIUM" : "LOW",
      countryId: country.confidence,
      divisor: divisor.confidence,
      transitDays: transit.confidence,
      priceTiers: tiers.length > 0 ? "MEDIUM" : "LOW",
      validity: validity.confidence,
    };

    const requiredMissing =
      !name ||
      !country.matchedId ||
      !divisor.value ||
      tiers.length === 0;
    const anyLow = Object.values(fieldConfidence).includes("LOW");

    return {
      forwarderName: forwarder,
      name: name || null,
      countryName: country,
      divisor: divisor.value,
      transitDays: transit.value,
      priceTiers: tiers.length > 0 ? tiers : null,
      validFrom: validity.from,
      validTo: validity.to,
      fieldConfidence,
      sourceRefs: segment.body.slice(0, 6).map((snippet, lineIndex) => ({ page: 1, snippet: snippet.slice(0, 160), line: lineIndex })),
      fingerprint: buildFingerprint(forwarder.raw ?? "", name, country.raw ?? ""),
      sensitiveAllowed,
      riskFlag: sensitiveAllowed ? "SENSITIVE_GOODS" : null,
      needsReview: requiredMissing || anyLow,
    };
  });
}
