import { readFile } from "node:fs/promises";
import path from "node:path";
import { normalizeOcrText, recognizeImage } from "../ocr";
import { extractTextFromFile } from "../pricing-table/parse";

export const SHIPMENT_DOCUMENT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".csv",
  ".xlsx",
  ".xls",
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".bmp",
]);

const TEXT_EXT = new Set([".txt", ".md", ".csv"]);
const SHEET_EXT = new Set([".xlsx", ".xls"]);
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp"]);

const PDF_TEXT_PAGE_LIMIT = 10;
const PDF_OCR_PAGE_LIMIT = 3;
const MIN_TEXT_LAYER_LENGTH = 20;

export class ShipmentFileError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "ShipmentFileError";
  }
}

export interface ExtractedDocument {
  text: string;
  ocrUsed: boolean;
  pages: number;
}

/** PDF 文本层是否足够可用（不足则按扫描件走 OCR） */
export function hasUsablePdfText(text: string): boolean {
  return text.replace(/\s/g, "").length >= MIN_TEXT_LAYER_LENGTH;
}

export async function extractShipmentDocument(
  filePath: string,
  originalName: string,
): Promise<ExtractedDocument> {
  const ext = path.extname(originalName || filePath).toLowerCase();

  if (TEXT_EXT.has(ext)) {
    const text = (await readFile(filePath, "utf8")).replace(/^\uFEFF/, "");
    return { text, ocrUsed: false, pages: 1 };
  }

  if (SHEET_EXT.has(ext)) {
    return { text: await extractTextFromFile(filePath, originalName), ocrUsed: false, pages: 1 };
  }

  if (ext === ".pdf") {
    return extractPdf(filePath);
  }

  if (IMAGE_EXT.has(ext)) {
    const text = await recognizeImage(await readFile(filePath));
    return { text, ocrUsed: true, pages: 1 };
  }

  throw new ShipmentFileError("UNSUPPORTED_FILE_TYPE", "仅支持 TXT / CSV / Excel / PDF / 图片");
}

async function extractPdf(filePath: string): Promise<ExtractedDocument> {
  const buffer = await readFile(filePath);
  const { text, pages } = await readPdfText(buffer);

  if (hasUsablePdfText(text)) {
    return { text, ocrUsed: false, pages };
  }

  return ocrPdf(filePath);
}

async function readPdfText(buffer: Buffer): Promise<{ text: string; pages: number }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let document: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]> | null = null;

  try {
    document = await pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      isEvalSupported: false,
    }).promise;

    const pageCount = Math.min(document.numPages, PDF_TEXT_PAGE_LIMIT);
    const parts: string[] = [];
    for (let pageNo = 1; pageNo <= pageCount; pageNo += 1) {
      const page = await document.getPage(pageNo);
      const content = await page.getTextContent();
      parts.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
    }
    return { text: normalizeOcrText(parts.join("\n")).trim(), pages: document.numPages };
  } catch (error) {
    if (error instanceof Error && /password/i.test(error.name + error.message)) {
      throw new ShipmentFileError("PDF_ENCRYPTED", "PDF 已加密，请上传未加密文件或直接上传截图");
    }
    throw new ShipmentFileError("PDF_PARSE_FAILED", "PDF 解析失败，请确认文件未损坏或改用图片上传");
  } finally {
    await document?.destroy().catch(() => undefined);
  }
}

async function ocrPdf(filePath: string): Promise<ExtractedDocument> {
  const { pdf } = await import("pdf-to-img");

  try {
    const document = await pdf(filePath, { scale: 2 });
    const pages: string[] = [];
    let index = 0;
    for await (const image of document) {
      index += 1;
      if (index > PDF_OCR_PAGE_LIMIT) break;
      pages.push(await recognizeImage(image));
    }
    return { text: pages.join("\n").trim(), ocrUsed: true, pages: index };
  } catch (error) {
    if (error instanceof ShipmentFileError) throw error;
    throw new ShipmentFileError("PDF_OCR_FAILED", "扫描件 PDF 识别失败，请尝试上传清晰的图片");
  }
}
