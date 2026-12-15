import type { NextAuthOptions, Session } from "next-auth";
import { getServerSession } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import type { Role } from "@prisma/client";
import { prisma } from "./db";
import { ApiError } from "./api";

export interface SessionUser {
  id: string;
  email: string;
  role: Role;
  verified: boolean;
  disabled: boolean;
  company: string | null;
}

// 本地模拟微信登录使用的演示账号（真实微信扫码需开放平台 AppID 与公网回调域名）
const WECHAT_DEMO_EMAIL = "seller1@pinyunbao.com";

/** 把数据库用户映射为 NextAuth 授权结果 */
function toAuthorizedUser(user: {
  id: string;
  email: string;
  company: string | null;
  role: Role;
  verified: boolean;
  disabled: boolean;
}) {
  return {
    id: user.id,
    email: user.email,
    name: user.company ?? user.email,
    role: user.role,
    verified: user.verified,
    disabled: user.disabled,
    company: user.company,
  };
}

export const authOptions: NextAuthOptions = {
  session: {
    strategy: "jwt",
    // 登录状态保留 30 天，并每小时滑动续期（updateAge 必须小于 maxAge，否则永不续期）
    maxAge: 30 * 24 * 60 * 60,
    updateAge: 60 * 60,
  },
  pages: { signIn: "/login" },
  cookies: {
    sessionToken: {
      name: `${process.env.NEXTAUTH_URL?.startsWith("https://") ? "__Secure-" : ""}kuajingpin.session-token`,
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.NEXTAUTH_URL?.startsWith("https://") ?? false,
      },
    },
    callbackUrl: {
      name: `${process.env.NEXTAUTH_URL?.startsWith("https://") ? "__Secure-" : ""}kuajingpin.callback-url`,
      options: {
        sameSite: "lax",
        path: "/",
        secure: process.env.NEXTAUTH_URL?.startsWith("https://") ?? false,
      },
    },
    csrfToken: {
      name: `${process.env.NEXTAUTH_URL?.startsWith("https://") ? "__Host-" : ""}kuajingpin.csrf-token`,
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.NEXTAUTH_URL?.startsWith("https://") ?? false,
      },
    },
  },
  providers: [
    CredentialsProvider({
      name: "邮箱密码",
      credentials: {
        account: { label: "邮箱或手机号", type: "text" },
        email: { label: "邮箱", type: "email" },
        password: { label: "密码", type: "password" },
        agreed: { label: "同意协议", type: "text" },
        mode: { label: "登录方式", type: "text" },
      },
      async authorize(credentials) {
        if (!credentials) return null;
        // 登录前必须勾选同意用户服务协议与隐私政策
        if (credentials.agreed !== "true") return null;

        // 微信登录：本地模拟，直接使用演示卖家账号，无需密码
        if (credentials.mode === "wechat") {
          const demo = await prisma.user.findUnique({ where: { email: WECHAT_DEMO_EMAIL } });
          if (!demo || demo.disabled) return null;
          return toAuthorizedUser(demo);
        }

        // 同一个输入框兼容邮箱与手机号：含 @ 按邮箱查，否则按手机号查
        const account = (credentials.account ?? credentials.email ?? "").trim();
        if (!account || !credentials.password) return null;

        const user = account.includes("@")
          ? await prisma.user.findUnique({ where: { email: account.toLowerCase() } })
          : await prisma.user.findUnique({ where: { phone: account } });

        if (!user) return null;
        if (user.disabled) return null;
        const matched = await bcrypt.compare(credentials.password, user.password);
        if (!matched) return null;
        return toAuthorizedUser(user);
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.uid = (user as { id: string }).id;
        token.role = (user as { role: Role }).role;
        token.verified = (user as { verified: boolean }).verified;
        token.disabled = (user as { disabled: boolean }).disabled;
        token.company = (user as { company: string | null }).company ?? null;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = String(token.uid ?? "");
        session.user.role = (token.role as Role) ?? "SELLER";
        session.user.verified = Boolean(token.verified);
        session.user.disabled = Boolean(token.disabled);
        session.user.company = (token.company as string | null) ?? null;
      }
      return session;
    },
  },
};

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = (await getServerSession(authOptions)) as Session | null;
  if (!session?.user?.id) return null;
  return {
    id: session.user.id,
    email: session.user.email ?? "",
    role: session.user.role,
    verified: session.user.verified,
    disabled: session.user.disabled,
    company: session.user.company,
  };
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new ApiError(401, "UNAUTHENTICATED", "请先登录");
  return user;
}

export async function requireRole(
  roles: Role[],
  opts?: { allowUnverified?: boolean },
): Promise<SessionUser> {
  const user = await requireUser();
  if (!roles.includes(user.role)) {
    throw new ApiError(403, "FORBIDDEN", "没有访问权限");
  }
  if (user.role === "SELLER" && !user.verified && !opts?.allowUnverified) {
    throw new ApiError(403, "SELLER_NOT_VERIFIED", "请先完成企业实名认证");
  }
  return user;
}

export function isAdmin(user: SessionUser | null): boolean {
  return user?.role === "ADMIN";
}
