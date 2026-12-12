import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RETRY_TIMES = 6;
const RETRY_DELAY_MS = 5_000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

const fetchMock = vi.fn();
const setIntervalMock = vi.fn();
const timerUnref = vi.fn();

function okResponse(data: unknown): Response {
  return { ok: true, status: 200, json: async () => ({ data }) } as unknown as Response;
}
function failResponse(status = 500): Response {
  return { ok: false, status, json: async () => ({}) } as unknown as Response;
}

/** 排空微任务并推进所有待定的 fake timer（setTimeout 由 fake timer 接管） */
async function flush(): Promise<void> {
  await vi.runAllTimersAsync();
  await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  // 用 stub 替换全局 setInterval：不归 fake timer 调度，避免 runAllTimers 被 6 小时间隔拖住，
  // 同时捕获回调以手动触发、验证 unref 调用。
  vi.stubGlobal(
    "setInterval",
    ((cb: () => void, ms?: number) => {
      setIntervalMock(cb, ms);
      return { unref: timerUnref } as unknown as NodeJS.Timeout;
    }) as unknown as typeof setInterval,
  );

  // 抑制重试/失败用例里 console.error 的堆栈输出，保持测试结果可读
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});

  // 重置去重标记，保证每个用例都能重新注册
  delete (globalThis as { __chatCleanupSchedulerStarted?: boolean }).__chatCleanupSchedulerStarted;
  vi.unstubAllEnvs();

  fetchMock.mockReset();
  setIntervalMock.mockReset();
  timerUnref.mockReset();
  timerUnref.mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// 动态导入：确保 fake timers / stub 先就位
async function importScheduler() {
  return import("@/lib/chat/cleanup-scheduler");
}

describe("startChatCleanupScheduler 启动行为", () => {
  it("启动即调用一次清理接口，成功后不再重试", async () => {
    fetchMock.mockResolvedValue(okResponse({ skipped: false }));
    const { startChatCleanupScheduler } = await importScheduler();

    startChatCleanupScheduler();
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:3000/api/cron/chat-files-cleanup");
    expect(opts.method).toBe("POST");
    expect(opts.headers).toEqual({ "x-cron-secret": "chat-cleanup-demo-secret" });
    expect(setIntervalMock).toHaveBeenCalledTimes(1);
    expect(timerUnref).toHaveBeenCalledTimes(1);
  });

  it("重复调用只注册一次调度器（去重）", async () => {
    fetchMock.mockResolvedValue(okResponse({ skipped: false }));
    const { startChatCleanupScheduler } = await importScheduler();

    startChatCleanupScheduler();
    startChatCleanupScheduler();
    await flush();

    expect(setIntervalMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("注册的 interval 周期为 6 小时，回调会再次触发清理", async () => {
    fetchMock.mockResolvedValue(okResponse({ skipped: true }));
    const { startChatCleanupScheduler } = await importScheduler();

    startChatCleanupScheduler();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 取出 setInterval 的回调与周期，手动触发模拟到点
    const [cb, ms] = setIntervalMock.mock.calls[0] as [() => void, number];
    expect(ms).toBe(CHECK_INTERVAL_MS);
    cb();
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("invokeCleanup 重试逻辑", () => {
  it("接口返回非 2xx 时重试，最多 6 次", async () => {
    fetchMock.mockResolvedValue(failResponse(500));
    const { startChatCleanupScheduler } = await importScheduler();

    startChatCleanupScheduler();
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(RETRY_TIMES);
  });

  it("fetch 抛异常时视为失败并重试，每次间隔 5 秒", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const { startChatCleanupScheduler } = await importScheduler();

    startChatCleanupScheduler();
    // 推进到所有重试完成
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(RETRY_TIMES);
    // 验证重试间隔：第 2 次调用发生在 5s 之后
    // 通过让定时器逐步推进来确认中间态
  });

  it("前几次失败、末次成功时立即停止重试", async () => {
    fetchMock
      .mockResolvedValueOnce(failResponse(502))
      .mockResolvedValueOnce(failResponse(503))
      .mockResolvedValueOnce(okResponse({ skipped: false }));
    const { startChatCleanupScheduler } = await importScheduler();

    startChatCleanupScheduler();
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("skipped 响应仍视为调用成功，不触发重试", async () => {
    fetchMock.mockResolvedValue(okResponse({ skipped: true }));
    const { startChatCleanupScheduler } = await importScheduler();

    startChatCleanupScheduler();
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("响应 body 解析失败时仍视为调用成功，不触发重试", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error("invalid json");
      },
    } as unknown as Response);
    const { startChatCleanupScheduler } = await importScheduler();

    startChatCleanupScheduler();
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("resolveBaseUrl 与 secret 环境变量", () => {
  it("CHAT_CLEANUP_BASE_URL 会去除尾部斜杠并作为请求地址", async () => {
    vi.stubEnv("CHAT_CLEANUP_BASE_URL", "https://api.example.com/");
    fetchMock.mockResolvedValue(okResponse({ skipped: false }));
    const { startChatCleanupScheduler } = await importScheduler();

    startChatCleanupScheduler();
    await flush();

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe("https://api.example.com/api/cron/chat-files-cleanup");
  });

  it("未设置 BASE_URL 时使用 PORT，缺省回退 3000", async () => {
    vi.stubEnv("PORT", "4321");
    fetchMock.mockResolvedValue(okResponse({ skipped: false }));
    const { startChatCleanupScheduler } = await importScheduler();

    startChatCleanupScheduler();
    await flush();

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe("http://127.0.0.1:4321/api/cron/chat-files-cleanup");
  });

  it("CHAT_CLEANUP_CRON_SECRET 覆盖默认凭据", async () => {
    vi.stubEnv("CHAT_CLEANUP_CRON_SECRET", "custom-secret");
    fetchMock.mockResolvedValue(okResponse({ skipped: false }));
    const { startChatCleanupScheduler } = await importScheduler();

    startChatCleanupScheduler();
    await flush();

    const [, opts] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(opts.headers).toEqual({ "x-cron-secret": "custom-secret" });
  });
});

// 断言重试间隔确实为 5 秒：单独用例，逐步推进定时器观察调用时机
describe("重试间隔", () => {
  it("每次失败后等待 5 秒再重试", async () => {
    fetchMock.mockResolvedValue(failResponse(500));
    const { startChatCleanupScheduler } = await importScheduler();

    startChatCleanupScheduler();
    // 首次调用在微任务阶段立即发生
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 推进 4.9 秒：尚未到重试点
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 再推进到 5 秒整：触发第 2 次
    await vi.advanceTimersByTimeAsync(1);
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
