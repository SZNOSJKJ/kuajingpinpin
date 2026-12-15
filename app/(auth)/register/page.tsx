"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { apiFetch, errorMessage } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Alert, Select } from "@/components/ui/misc";

type CompanyType = "SELLER" | "FORWARDER";

export default function RegisterPage() {
  const router = useRouter();
  const [companyType, setCompanyType] = useState<CompanyType>("SELLER");
  const [company, setCompany] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [license, setLicense] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const isForwarder = companyType === "FORWARDER";

  // 邀请链接形如 /register?ref=ABCD1234，自动带入并允许手动修改
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get("ref");
    if (ref) setInviteCode(ref.trim().toUpperCase());
  }, []);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (isForwarder) {
      setError("货代/物流公司不能注册为平台卖家，请联系平台商务合作");
      return;
    }
    if (!license) {
      setError("请上传企业营业执照");
      return;
    }
    setLoading(true);
    try {
      const form = new FormData();
      form.append("companyType", companyType);
      form.append("company", company);
      form.append("email", email);
      form.append("phone", phone);
      form.append("password", password);
      if (inviteCode.trim()) form.append("inviteCode", inviteCode.trim());
      form.append("license", license);

      await apiFetch("/api/register", { method: "POST", body: form });
      const result = await signIn("credentials", { account: email, password, agreed: "true", redirect: false });
      if (!result || result.error) {
        router.push("/login");
        return;
      }
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="container flex min-h-full items-center justify-center py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-xl">注册卖家账号</CardTitle>
          <CardDescription>仅限贸易/电商卖家注册，注册时须提交营业执照，平台审核通过后方可发布货件与拼单</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={onSubmit}>
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <Field label="企业类型" hint="货代/物流公司不开放注册">
              <Select
                required
                value={companyType}
                onChange={(event) => setCompanyType(event.target.value as CompanyType)}
              >
                <option value="SELLER">贸易 / 电商卖家</option>
                <option value="FORWARDER">货代 / 物流公司</option>
              </Select>
            </Field>
            {isForwarder ? (
              <Alert tone="warning">
                货代/物流公司不能注册为平台卖家。如为货代企业，请联系平台商务合作，无需在此注册。
              </Alert>
            ) : null}
            <Field label="企业名称">
              <Input
                required
                minLength={2}
                value={company}
                onChange={(event) => setCompany(event.target.value)}
                placeholder="深圳市某某贸易有限公司"
              />
            </Field>
            <Field label="营业执照" hint="JPG / PNG / WEBP / PDF，不超过 10MB，用于企业实名审核">
              <input
                type="file"
                required
                accept=".jpg,.jpeg,.png,.webp,.pdf"
                className="block w-full text-sm"
                onChange={(event) => setLicense(event.target.files?.[0] ?? null)}
              />
              {license ? <p className="hint mt-1">已选择：{license.name}</p> : null}
            </Field>
            <Field label="邮箱">
              <Input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <Field label="手机号" hint="用于手机号登录，注册后可在登录页选择手机号登录">
              <Input
                type="tel"
                required
                inputMode="numeric"
                pattern="1[3-9][0-9]{9}"
                maxLength={11}
                autoComplete="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value.replace(/\D/g, ""))}
                placeholder="13800138000"
              />
            </Field>
            <Field label="密码" hint="至少 8 位，必须同时包含字母和数字">
              <Input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
            <Field label="邀请码" hint="选填，填写后邀请人可获得抵用券奖励">
              <Input
                value={inviteCode}
                onChange={(event) => setInviteCode(event.target.value.toUpperCase())}
                placeholder="例如 ABCD2345"
                autoComplete="off"
              />
            </Field>
            <Button className="w-full" type="submit" disabled={loading || isForwarder}>
              {loading ? "提交中…" : isForwarder ? "货代公司不可注册" : "注册并提交审核"}
            </Button>
          </form>
          <p className="mt-5 text-sm text-muted-foreground">
            已有账号？
            <Link href="/login" className="ml-1 text-primary hover:underline">
              直接登录
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
