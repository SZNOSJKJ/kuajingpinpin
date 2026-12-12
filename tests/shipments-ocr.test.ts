import { describe, expect, it } from "vitest";
import { normalizeOcrText } from "@/lib/ocr";
import { hasUsablePdfText } from "@/lib/shipments/extract";

describe("normalizeOcrText（OCR 文本还原）", () => {
  it("去除中文单字之间的空格并保留英文单词间隔", () => {
    expect(normalizeOcrText("品 名 : 棉 质 家 居 服")).toBe("品名:棉质家居服");
    expect(normalizeOcrText("件数 : 12 gross weight : 150kg")).toBe("件数:12 gross weight:150kg");
  });

  it("去掉中文标点前后的多余空格，且不吞掉换行", () => {
    expect(normalizeOcrText("起运城市 ： 深圳\r\n目的港 ： 洛杉矶")).toBe("起运城市：深圳\n目的港：洛杉矶");
  });
});

describe("hasUsablePdfText（PDF 文本层判定）", () => {
  it("文本层内容过少时视为扫描件，需要 OCR", () => {
    expect(hasUsablePdfText("   \n  ")).toBe(false);
    expect(hasUsablePdfText("Page 1")).toBe(false);
  });

  it("文本层内容充足时直接使用，不触发 OCR", () => {
    expect(hasUsablePdfText("品名：棉质家居服 件数：12 毛重：150kg")).toBe(true);
  });
});
