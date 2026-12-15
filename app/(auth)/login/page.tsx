"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { cn } from "@/lib/utils";

type LoginMode = "email" | "phone";

const MODE_TEXT: Record<LoginMode, { label: string; placeholder: string; hint: string; error: string }> = {
  email: {
    label: "邮箱",
    placeholder: "you@company.com",
    hint: "使用注册邮箱登录",
    error: "邮箱或密码不正确",
  },
  phone: {
    label: "手机号",
    placeholder: "13800138000",
    hint: "使用注册手机号登录",
    error: "手机号或密码不正确",
  },
};

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<LoginMode>("email");
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [wechatLoading, setWechatLoading] = useState(false);

  const text = MODE_TEXT[mode];

  function switchMode(next: LoginMode) {
    if (next === mode) return;
    setMode(next);
    setAccount("");
    setError(null);
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!agreed) {
      setError("请先阅读并勾选同意《用户服务协议》和《隐私政策》");
      return;
    }
    setError(null);
    setLoading(true);
    const result = await signIn("credentials", { account: account.trim(), password, agreed: "true", redirect: false });
    setLoading(false);
    if (!result || result.error) {
      setError(text.error);
      return;
    }
    router.push("/");
    router.refresh();
  }

  // 微信登录：本地模拟，直接登录演示卖家账号
  async function onWechatLogin() {
    if (!agreed) {
      setError("请先阅读并勾选同意《用户服务协议》和《隐私政策》");
      return;
    }
    setError(null);
    setWechatLoading(true);
    const result = await signIn("credentials", { mode: "wechat", agreed: "true", redirect: false });
    setWechatLoading(false);
    if (!result || result.error) {
      setError("微信登录失败，请稍后重试");
      return;
    }
    router.push("/");
    router.refresh();
  }

  return (
    <div className="container flex min-h-full items-center justify-center py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-xl">登录</CardTitle>
          <CardDescription>使用邮箱、手机号或微信登录跨境拼PIN</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={onSubmit}>
            {error ? <Alert tone="danger">{error}</Alert> : null}

            <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
              {(Object.keys(MODE_TEXT) as LoginMode[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => switchMode(item)}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-sm font-medium transition-all",
                    mode === item ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
                  )}
                >
                  {MODE_TEXT[item].label}登录
                </button>
              ))}
            </div>

            <Field label={text.label} hint={text.hint}>
              <Input
                key={mode}
                type={mode === "email" ? "email" : "tel"}
                required
                inputMode={mode === "phone" ? "numeric" : undefined}
                autoComplete={mode === "email" ? "email" : "tel"}
                value={account}
                onChange={(event) => setAccount(event.target.value)}
                placeholder={text.placeholder}
              />
            </Field>
            <Field label="密码">
              <Input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="至少 8 位，含字母和数字"
              />
            </Field>
            <label className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={agreed}
                onChange={(event) => setAgreed(event.target.checked)}
              />
              <span className="text-muted-foreground">
                我已阅读并同意
                <Link href="/terms" target="_blank" className="mx-1 text-primary hover:underline">
                  《用户服务协议》
                </Link>
                和
                <Link href="/privacy" target="_blank" className="mx-1 text-primary hover:underline">
                  《隐私政策》
                </Link>
              </span>
            </label>
            <Button className="w-full" type="submit" disabled={loading || !agreed}>
              {loading ? "登录中…" : "登录"}
            </Button>
          </form>

          <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            其他登录方式
            <span className="h-px flex-1 bg-border" />
          </div>
          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={wechatLoading}
            onClick={onWechatLogin}
          >
            <QrCode className="mr-2 h-4 w-4 text-[#07C160]" />
            {wechatLoading ? "微信登录中…" : "微信登录"}
          </Button>

          <div className="mt-5 space-y-2 text-sm text-muted-foreground">
            <p>
              还没有账号？
              <Link href="/register" className="ml-1 text-primary hover:underline">
                注册卖家
              </Link>
            </p>
            <div className="rounded-lg bg-muted/60 p-3 text-xs leading-relaxed">
              <p>演示账号已停用，请使用正式账号登录或注册卖家。微信登录为本地演示，将进入演示卖家账号。</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
