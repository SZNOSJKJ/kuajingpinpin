import "next-auth";
import type { Role } from "@prisma/client";

declare module "next-auth" {
  interface User {
    role: Role;
    verified: boolean;
    disabled: boolean;
    company: string | null;
  }

  interface Session {
    user: {
      id: string;
      email: string;
      role: Role;
      verified: boolean;
      disabled: boolean;
      company: string | null;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    uid?: string;
    role?: Role;
    verified?: boolean;
    disabled?: boolean;
    company?: string | null;
  }
}
