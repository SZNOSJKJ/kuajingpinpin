"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!agreed) {
      setError("请先阅读并勾选同意《用户服务协议》和《隐私政策》");
      return;
    }
    setError(null);
    setLoading(true);
    const result = await signIn("credentials", { email, password, agreed: "true", redirect: false });
    setLoading(false);
    if (!result || result.error) {
      setError("邮箱或密码不正确");
      return;
    }
    router.push("/");
    router.refresh();
  }

  return (
    <div className="container flex min-h-[calc(100vh-3.5rem)] items-center justify-center py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-xl">登录</CardTitle>
          <CardDescription>使用注册邮箱登录跨境拼PIN</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={onSubmit}>
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <Field label="邮箱">
              <Input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@company.com"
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

          <div className="mt-5 space-y-2 text-sm text-muted-foreground">
            <p>
              还没有账号？
              <Link href="/register" className="ml-1 text-primary hover:underline">
                注册卖家
              </Link>
            </p>
            <div className="rounded-lg bg-muted/60 p-3 text-xs leading-relaxed">
              <p>演示账号已停用，请使用正式账号登录或注册卖家。</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
