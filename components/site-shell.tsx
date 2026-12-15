"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { signOut, useSession } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type NavItem = { href: string; label: string; exact?: boolean };

/** 拼单类目：主导航第一组 */
const sellerCategoryNav: NavItem[] = [
  { href: "/market", label: "拼单广场（可选代理）", exact: true },
  { href: "/market/no-forwarder", label: "拼单广场（不可选代理）" },
  { href: "/market/express-first-mile", label: "快递派头程拼（不可选代理）" },
  { href: "/market/us-local", label: "美国同城卡派拼单" },
  { href: "/market/amazon", label: "亚马逊快拼" },
];

/** 账户与工具入口：主导航第二组，与类目用分隔线区分 */
const sellerOtherNav: NavItem[] = [
  { href: "/orders", label: "我的拼单" },
  { href: "/shipments", label: "我的货件" },
  { href: "/my-forwarders", label: "我的货代" },
  { href: "/dashboard", label: "数据看板" },
  { href: "/chat", label: "在线客服" },
  { href: "/penalties", label: "处罚申诉" },
  { href: "/invite", label: "邀请有礼" },
  { href: "/help/sensitive", label: "禁运清单" },
];

const adminNav: NavItem[] = [
  { href: "/admin", label: "后台首页" },
  { href: "/admin/users", label: "用户管理" },
  { href: "/admin/payments", label: "支付核销" },
  { href: "/admin/dashboard", label: "数据看板" },
  { href: "/admin/base-data", label: "基础数据" },
  { href: "/admin/price-lists", label: "价格表审核" },
  { href: "/admin/price-audits", label: "价格审核" },
  { href: "/admin/channel-drafts", label: "渠道草案" },
  { href: "/admin/sensitive-goods", label: "敏感货" },
  { href: "/admin/tracking", label: "轨迹对接" },
  { href: "/admin/chat", label: "客服工作台" },
];

const csNav: NavItem[] = [{ href: "/cs", label: "客服工作台" }];

function Brand() {
  return (
    <Link href="/" className="flex shrink-0 items-center gap-2 font-semibold">
      <Image
        src="/logo.png?v=202611301"
        alt="跨境拼PIN"
        width={982}
        height={562}
        priority
        className="h-12 w-auto"
      />
      跨境拼PIN
    </Link>
  );
}

export function SiteShell({ children }: { children: ReactNode }) {
  const { data: session, status } = useSession();
  const pathname = usePathname();
  const role = session?.user?.role ?? null;
  const primaryNav = role === "ADMIN" ? adminNav : role === "CS" ? csNav : sellerCategoryNav;
  const secondaryNav = role === "SELLER" ? sellerOtherNav : [];
  const nav = [...primaryNav, ...secondaryNav];
  const authenticated = status === "authenticated";
  const roleLabel = role === "SELLER" ? "卖家" : role === "ADMIN" ? "管理员" : role === "CS" ? "客服" : "";
  const isActive = (item: NavItem) =>
    item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur">
        <div className="container flex h-16 items-center gap-4">
          <Brand />

          <div className="ml-auto flex shrink-0 items-center gap-3 text-sm">
            {authenticated ? (
              <>
                <div className="hidden text-right sm:block">
                  <p className="text-xs text-muted-foreground">
                    {session.user.email}
                    {role ? ` · ${roleLabel}` : ""}
                  </p>
                  {role === "SELLER" && !session.user.verified ? (
                    <p className="text-xs text-amber-600">未认证，仅可浏览</p>
                  ) : null}
                </div>
                <Button variant="outline" size="sm" onClick={() => signOut({ callbackUrl: "/login" })}>
                  退出
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/login">登录</Link>
                </Button>
                <Button size="sm" asChild>
                  <Link href="/register">注册</Link>
                </Button>
              </>
            )}
          </div>
        </div>

        {authenticated ? (
          <div className="border-t">
            <nav className="container hidden flex-wrap items-center gap-1 py-1.5 md:flex">
              {primaryNav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition-colors",
                    isActive(item)
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.label}
                </Link>
              ))}
              {secondaryNav.length > 0 ? <span aria-hidden className="mx-1 h-4 w-px bg-border" /> : null}
              {secondaryNav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "whitespace-nowrap rounded-md px-2 py-1 text-xs transition-colors",
                    isActive(item)
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
            <nav className="container flex flex-wrap gap-1 py-2 md:hidden">
              {nav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "whitespace-nowrap rounded-md px-2.5 py-1 text-xs",
                    isActive(item) ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground",
                  )}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
        ) : null}
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t py-4 text-center text-xs text-muted-foreground">
        <a
          href="https://beian.miit.gov.cn/"
          target="_blank"
          rel="noreferrer"
          className="transition-colors hover:text-foreground hover:underline"
        >
          粤ICP备2021147054号-2
        </a>
      </footer>
    </div>
  );
}
