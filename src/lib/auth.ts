import type { NextAuthOptions } from "next-auth";
import type { JWT } from "next-auth/jwt";
import CredentialsProvider from "next-auth/providers/credentials";
import { authorizeCredentials } from "@/lib/authorize";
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
      },
      async authorize(credentials) {
        return authorizeCredentials(credentials);
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.sv = (user as { sv?: number }).sv ?? 0;
        return token;
      }
      if (!token.id) return token;

      // A password reset or change moves the stored version forward. Any token
      // carrying an older one is dead. Tokens issued before this existed have no
      // version, which counts as 0, so they keep working until the first bump.
      const current = await getSessionVersion(token.id as string);
      const issued = (token.sv as number | undefined) ?? 0;
      if (issued !== current) return {} as JWT;
      return token;
    },
    async session({ session, token }) {
      if (session.user) (session.user as { id?: string }).id = token.id as string;
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
};
