"use client";

import { useState, Suspense } from "react";
import { signIn } from "next-auth/react";
import { startAuthentication } from "@simplewebauthn/browser";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { AuthHero } from "@/components/AuthHero";

const FAILED = "Invalid email/username or password.";
const TOO_MANY = "Too many attempts. Try again in a few minutes.";

type Stage = "password" | "second";
type Method = "totp" | "passkey" | "recovery";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [emailOrUsername, setEmailOrUsername] = useState("");
  // The password only ever lives here in component state. It is never put in a
  // URL, in storage or in a log. The second step needs it again because the
  // server re-checks it on every call instead of keeping a half signed-in state.
  const [password, setPassword] = useState("");
  const [stage, setStage] = useState<Stage>("password");
  const [methods, setMethods] = useState<Method[]>([]);
  const [method, setMethod] = useState<Method>("totp");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function finish() {
    setPassword("");
    router.push(params.get("callbackUrl") ?? "/");
    router.refresh();
  }

  async function onSubmitPassword(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await signIn("credentials", { emailOrUsername, password, redirect: false });
    if (!res?.error) {
      setLoading(false);
      finish();
      return;
    }
    if (res.error === "RATE_LIMITED") {
      setLoading(false);
      setError(TOO_MANY);
      return;
    }
    if (res.error === "SECOND_STEP_REQUIRED") {
      const methodsRes = await fetch("/api/login/methods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emailOrUsername, password }),
      });
      setLoading(false);
      if (!methodsRes.ok) {
        setError(methodsRes.status === 429 ? TOO_MANY : FAILED);
        return;
      }
      const data = (await methodsRes.json()) as { methods: Method[] };
      setMethods(data.methods);
      setMethod(data.methods[0]);
      setCode("");
      setStage("second");
      return;
    }
    setLoading(false);
    setError(FAILED);
  }

  async function completeWithTicket(verifyRes: Response) {
    if (!verifyRes.ok) {
      setLoading(false);
      setError(verifyRes.status === 429 ? TOO_MANY : FAILED);
      return;
    }
    const { ticket } = (await verifyRes.json()) as { ticket: string };
    const res = await signIn("credentials", { emailOrUsername, password, ticket, redirect: false });
    setLoading(false);
    if (res?.error) {
      setError(res.error === "RATE_LIMITED" ? TOO_MANY : FAILED);
      return;
    }
    finish();
  }

  async function onSubmitSecond(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const verifyRes = await fetch("/api/login/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emailOrUsername, password, method, code }),
    });
    await completeWithTicket(verifyRes);
  }

  async function onUsePasskey() {
    setLoading(true);
    setError(null);
    try {
      const optionsRes = await fetch("/api/login/passkey/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emailOrUsername, password }),
      });
      if (!optionsRes.ok) {
        setLoading(false);
        setError(optionsRes.status === 429 ? TOO_MANY : FAILED);
        return;
      }
      const { options } = await optionsRes.json();
      const response = await startAuthentication({ optionsJSON: options });
      const verifyRes = await fetch("/api/login/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emailOrUsername, password, method: "passkey", response }),
      });
      await completeWithTicket(verifyRes);
    } catch {
      setLoading(false);
      setError("The passkey was cancelled or did not work. Try again or use another method.");
    }
  }

  function backToPassword() {
    setStage("password");
    setCode("");
    setError(null);
  }

  if (stage === "second") {
    return (
      <AuthHero windowTitle="Watchlist">
        <p className="eyebrow text-[11px] text-brand-400 mb-2">Second step</p>
        <h1 className="font-display text-3xl font-semibold mb-1">Confirm it is you</h1>
        <p className="text-sm text-ink-muted mb-6">
          {method === "totp" && "Enter the 6 digit code from your authenticator app."}
          {method === "passkey" && "Use a passkey on this device or your phone."}
          {method === "recovery" && "Enter one of your recovery codes. Each one works once."}
        </p>
        <form onSubmit={onSubmitSecond} className="space-y-4">
          {method !== "passkey" && (
          <div>
            <label htmlFor="code" className="block text-sm text-ink-muted mb-1">
              {method === "totp" ? "Authenticator code" : "Recovery code"}
            </label>
            <input
              id="code"
              required
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode={method === "totp" ? "numeric" : "text"}
              autoComplete="one-time-code"
              maxLength={method === "totp" ? 7 : 24}
              className="w-full rounded-lg bg-bg border border-border px-3 py-2 text-sm tracking-widest focus-ring"
            />
          </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          {method === "passkey" ? (
            <button
              type="button"
              onClick={onUsePasskey}
              disabled={loading}
              className="w-full rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white font-medium py-2 text-sm transition-colors focus-ring"
            >
              {loading ? "Waiting for your passkey..." : "Use passkey"}
            </button>
          ) : (
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white font-medium py-2 text-sm transition-colors focus-ring"
            >
              {loading ? "Checking..." : "Continue"}
            </button>
          )}
        </form>
        <div className="mt-4 flex flex-col items-center gap-1.5 text-sm">
          {methods
            .filter((m) => m !== method)
            .map((m) => (
              <button key={m} type="button" onClick={() => { setMethod(m); setCode(""); setError(null); }}
                className="text-brand-300 hover:underline focus-ring rounded">
                {m === "totp" ? "Use the authenticator app instead" : m === "passkey" ? "Use a passkey instead" : "Use a recovery code instead"}
              </button>
            ))}
          <button type="button" onClick={backToPassword} className="text-ink-muted hover:text-ink focus-ring rounded">
            Back
          </button>
        </div>
      </AuthHero>
    );
  }

  return (
    <AuthHero windowTitle="Watchlist">
      <p className="eyebrow text-[11px] text-brand-400 mb-2">Sign in</p>
      <h1 className="font-display text-3xl font-semibold mb-1">Welcome back</h1>
      <p className="text-sm text-ink-muted mb-6">Sign in to continue tracking.</p>
      {params.get("reset") === "1" && (
        <p role="status" className="text-sm text-ink mb-4">
          Your password was changed. Sign in with the new one.
        </p>
      )}
      <form onSubmit={onSubmitPassword} className="space-y-4">
        <div>
          <label htmlFor="emailOrUsername" className="block text-sm text-ink-muted mb-1">
            Email or username
          </label>
          <input
            id="emailOrUsername"
            required
            value={emailOrUsername}
            onChange={(e) => setEmailOrUsername(e.target.value)}
            className="w-full rounded-lg bg-bg border border-border px-3 py-2 text-sm focus-ring"
            autoComplete="username"
          />
        </div>
        <div>
          <label htmlFor="password" className="block text-sm text-ink-muted mb-1">
            Password
          </label>
          <input
            id="password"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-lg bg-bg border border-border px-3 py-2 text-sm focus-ring"
            autoComplete="current-password"
          />
          <p className="mt-1.5 text-right">
            <Link href="/forgot-password" className="text-xs text-brand-300 hover:underline focus-ring rounded">
              Forgot password?
            </Link>
          </p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white font-medium py-2 text-sm transition-colors focus-ring"
        >
          {loading ? "Signing in..." : "Sign in"}
        </button>
      </form>
      <p className="text-center text-sm text-ink-muted mt-4">
        New here?{" "}
        <Link href="/register" className="text-brand-300 hover:underline focus-ring rounded">
          Create an account
        </Link>
      </p>
    </AuthHero>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
