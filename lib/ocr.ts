import { access, copyFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createWorker } from "tesseract.js";

const OCR_LANGS = ["chi_sim", "eng"] as const;
const LANG_VERSION = "4.0.0_best_int";

type OcrWorker = Awaited<ReturnType<typeof createWorker>>;

interface OcrState {
  worker: Promise<OcrWorker> | null;
  queue: Promise<unknown>;
}

// 开发环境热更新会重复加载模块，用 globalThis 复用 worker，避免反复初始化/泄漏
const globalState = globalThis as typeof globalThis & { __pinyunbaoOcr?: OcrState };
const state: OcrState = (globalState.__pinyunbaoOcr ??= { worker: null, queue: Promise.resolve() });

/** OCR 会把中文单字之间插入空格，这里还原成连续文本 */
export function normalizeOcrText(text: string): string {
  let value = text.replace(/\r\n?/g, "\n");
  for (let i = 0; i < 3; i += 1) {
    value = value.replace(/([\u3400-\u9fff])[ \t]+([\u3400-\u9fff])/g, "$1$2");
  }
  value = value.replace(/[ \t]+([：:，,。；;、）)])/g, "$1");
  value = value.replace(/([：:])[ \t]+/g, "$1");
  return value.replace(/[ \t]+\n/g, "\n");
}

function resolveLangDirOverride(): string | null {
  const override = process.env.TESSDATA_PATH?.trim();
  return override ? override : null;
}

/** 把随依赖安装的语言包复制到可写缓存目录，避免运行时联网下载 */
async function ensureLangDir(): Promise<string> {
  const override = resolveLangDirOverride();
  if (override) return override;

  const dir = process.env.TESSDATA_CACHE_DIR?.trim() || path.join(os.tmpdir(), "pinyunbao-tessdata");
  await mkdir(dir, { recursive: true });

  for (const lang of OCR_LANGS) {
    const target = path.join(dir, `${lang}.traineddata.gz`);
    try {
      await access(target);
      continue;
    } catch {
      // 缓存不存在，复制一份
    }
    const source = path.join(
      process.cwd(),
      "node_modules",
      "@tesseract.js-data",
      lang,
      LANG_VERSION,
      `${lang}.traineddata.gz`,
    );
    try {
      await copyFile(source, target);
    } catch {
      throw new Error(
        `缺少 OCR 语言包 ${lang}，请确认已安装 @tesseract.js-data/${lang}，或通过 TESSDATA_PATH 指定语言包目录`,
      );
    }
  }
  return dir;
}

async function getWorker(): Promise<OcrWorker> {
  if (!state.worker) {
    state.worker = (async () => {
      const langPath = await ensureLangDir();
      return createWorker("chi_sim+eng", 1, { langPath, cachePath: langPath, gzip: true });
    })();
    state.worker.catch(() => {
      state.worker = null;
    });
  }
  return state.worker;
}

async function resetWorker(): Promise<void> {
  const current = state.worker;
  state.worker = null;
  if (!current) return;
  await current.then((worker) => worker.terminate()).catch(() => undefined);
}

/** 串行执行 OCR，避免同一 worker 并发识别 */
export async function recognizeImage(image: Buffer): Promise<string> {
  const task = state.queue.then(async () => {
    const worker = await getWorker();
    const { data } = await worker.recognize(image);
    return normalizeOcrText(data.text);
  });
  state.queue = task.then(
    () => undefined,
    () => undefined,
  );

  try {
    return await task;
  } catch (error) {
    await resetWorker();
    throw error;
  }
}
