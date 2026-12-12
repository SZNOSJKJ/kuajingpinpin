import { NextResponse } from "next/server";
import { ZodError } from "zod";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail?: unknown;

  constructor(status: number, code: string, message: string, detail?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export type ApiEnvelope<T> =
  | { ok: true; data: T; error: null }
  | { ok: false; data: null; error: { code: string; message: string; detail?: unknown } };

export function ok<T>(data: T, init?: ResponseInit): NextResponse<ApiEnvelope<T>> {
  return NextResponse.json({ ok: true, data, error: null }, init);
}

export function fail(status: number, code: string, message: string, detail?: unknown) {
  return NextResponse.json(
    { ok: false, data: null, error: { code, message, ...(detail === undefined ? {} : { detail }) } },
    { status },
  );
}

export function toErrorResponse(error: unknown) {
  if (error instanceof ApiError) {
    return fail(error.status, error.code, error.message, error.detail);
  }
  if (error instanceof ZodError) {
    return fail(400, "VALIDATION_ERROR", "入参校验失败", error.issues);
  }
  console.error("[api] unhandled error", error instanceof Error ? error.message : "unknown");
  return fail(500, "INTERNAL_ERROR", "服务异常，请稍后重试");
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/** 路由统一包装：ApiError / zod / 未知异常都走统一 { ok, data, error } 结构 */
export function handle<C>(fn: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (error) {
      return toErrorResponse(error);
    }
  };
}

export function parseJson<T>(req: Request): Promise<T> {
  return req.json().catch(() => {
    throw new ApiError(400, "INVALID_JSON", "请求体不是合法 JSON");
  }) as Promise<T>;
}

export function searchParam(req: Request, key: string): string | null {
  const value = new URL(req.url).searchParams.get(key);
  return value && value.trim() !== "" ? value.trim() : null;
}
