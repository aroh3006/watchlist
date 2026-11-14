import type { NextAuthOptions } from "next-auth";
import type { JWT } from "next-auth/jwt";
import CredentialsProvider from "next-auth/providers/credentials";
import { authorizeCredentials } from "@/lib/authorize";
import { consumeSessionPermit } from "@/lib/security/grants";
import { clientIp } from "@/lib/security/rateLimit";
import { getSessionVersion } from "@/lib/security/sessionVersion";

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt" },
  pages: {
    signIn: "/login",
  },
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        emailOrUsername: { label: "Email or username", type: "text" },
        password: { label: "Password", type: "password" },
        ticket: { label: "Login ticket", type: "text" },
      },
      async authorize(credentials, req) {
        return authorizeCredentials(credentials, { ip: clientIp((req?.headers ?? {}) as Record<string, string>) });
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        token.id = user.id;
        token.sv = (user as { sv?: number }).sv ?? 0;
        return token;
      }
      if (!token.id) return token;

      // A password change or a change to a second step moves the stored version
      // forward. Any token carrying an older one is dead. Tokens issued before
      // this existed have no version, which counts as 0, so they keep working
      // until the first change.
      const current = await getSessionVersion(token.id as string);
      const issued = (token.sv as number | undefined) ?? 0;
      if (issued === current) return token;

      // The one way back in for a stale token: a permit that only the response to the
      // change itself carried. Single use, short lived, tied to this user.
      const permit = (session as { permit?: unknown } | undefined)?.permit;
      if (trigger === "update" && typeof permit === "string" && (await consumeSessionPermit(token.id as string, permit))) {
        token.sv = current;
        return token;
      }
      return {} as JWT;
    },
    async session({ session, token }) {
      if (session.user) (session.user as { id?: string }).id = token.id as string;
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
};
