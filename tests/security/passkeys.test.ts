import { TEST_DB_AVAILABLE } from "./helpers/testEnv";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { authorizeCredentials } from "@/lib/authorize";
import { hasSecondFactor } from "@/lib/security/factors";
import { issueResetToken, resetPasswordWithToken } from "@/lib/security/passwordReset";
import {
  beginPasskeyAuthentication,
  beginPasskeyRegistration,
  finishPasskeyRegistration,
  verifyPasskeyForUser,
} from "@/lib/security/passkeys";
import { generateRecoveryCodes } from "@/lib/security/recovery";
import { POST as loginOptionsPost } from "@/app/api/login/passkey/options/route";
import { POST as methodsPost } from "@/app/api/login/methods/route";
import { POST as verifyPost } from "@/app/api/login/verify/route";
import { GET as statusGet } from "@/app/api/security/status/route";
import { POST as removePost } from "@/app/api/security/factors/remove/route";
import { POST as registerOptionsPost } from "@/app/api/security/passkey/register/options/route";
import { POST as registerVerifyPost } from "@/app/api/security/passkey/register/verify/route";
import { POST as stepUpOptionsPost } from "@/app/api/security/passkey/stepup/options/route";
import { POST as stepUpPost } from "@/app/api/security/stepup/route";
import { cleanupTestRows, createTestUser, freshIp } from "./helpers/db";
import { SoftwareAuthenticator } from "./helpers/softwareAuthenticator";

const mocks = vi.hoisted(() => ({
  session: { user: null as null | { id: string; email: string; username: string } },
  jar: {} as Record<string, string>,
}));

vi.mock("@/lib/security/sessionUser", () => ({ getSessionUser: async () => mocks.session.user }));
vi.mock("next/headers", () => ({
  cookies: () => ({ get: (name: string) => (mocks.jar[name] ? { name, value: mocks.jar[name] } : undefined) }),
}));

function post(handler: (req: Request) => Promise<Response>, body: unknown = {}, ip = freshIp()) {
  return handler(
    new Request("http://x/api", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    })
  );
}

function signInAs(user: { id: string; email: string; username: string }) {
  mocks.session.user = { id: user.id, email: user.email, username: user.username };
  for (const k of Object.keys(mocks.jar)) delete mocks.jar[k];
}

/** A user with one enrolled passkey (added through the library, no routes). */
async function userWithPasskey() {
  const made = await createTestUser();
  const authn = new SoftwareAuthenticator();
  const options = await beginPasskeyRegistration(made.user);
  expect(await finishPasskeyRegistration(made.user.id, authn.create(options) as never, "Test key")).toBe("ok");
  return { ...made, authn };
}

async function expireChallenges(userId: string, purpose: string) {
  await prisma.authChallenge.updateMany({ where: { userId, purpose }, data: { expiresAt: new Date(Date.now() - 1000) } });
}

describe.skipIf(!TEST_DB_AVAILABLE)("passkey registration (database)", () => {
  afterAll(cleanupTestRows);

  it("saves a passkey and stores only public material", async () => {
    const { user, authn } = await userWithPasskey();
    const row = await prisma.passkeyCredential.findFirstOrThrow({ where: { userId: user.id } });
    expect(row.credentialId).toBe(authn.id);
    expect(row.counter).toBe(BigInt(0));
    expect(row.name).toBe("Test key");
    expect(await hasSecondFactor(user.id)).toBe(true);
  });

  it("rejects a response for the wrong origin", async () => {
    const { user } = await createTestUser();
    const authn = new SoftwareAuthenticator();
    const options = await beginPasskeyRegistration(user);
    expect(await finishPasskeyRegistration(user.id, authn.create(options, { origin: "https://evil.example" }) as never, "x")).toBe("invalid");
    expect(await prisma.passkeyCredential.count({ where: { userId: user.id } })).toBe(0);
  });

  it("rejects a response for the wrong RP id", async () => {
    const { user } = await createTestUser();
    const authn = new SoftwareAuthenticator();
    const options = await beginPasskeyRegistration(user);
    expect(await finishPasskeyRegistration(user.id, authn.create(options, { rpId: "evil.example" }) as never, "x")).toBe("invalid");
  });

  it("rejects a response where user verification was not performed", async () => {
    const { user } = await createTestUser();
    const authn = new SoftwareAuthenticator();
    const options = await beginPasskeyRegistration(user);
    expect(await finishPasskeyRegistration(user.id, authn.create(options, { userVerified: false }) as never, "x")).toBe("invalid");
  });

  it("rejects an expired, a reused and a made up challenge", async () => {
    const { user } = await createTestUser();
    const authn = new SoftwareAuthenticator();

    const expired = await beginPasskeyRegistration(user);
    await expireChallenges(user.id, "PASSKEY_REGISTER");
    expect(await finishPasskeyRegistration(user.id, authn.create(expired) as never, "x")).toBe("invalid");

    const good = await beginPasskeyRegistration(user);
    expect(await finishPasskeyRegistration(user.id, authn.create(good) as never, "x")).toBe("ok");
    const other = new SoftwareAuthenticator();
    expect(await finishPasskeyRegistration(user.id, other.create(good) as never, "x")).toBe("invalid"); // same challenge again

    const fresh = await beginPasskeyRegistration(user);
    expect(await finishPasskeyRegistration(user.id, other.create(fresh, { challenge: "bWFkZS11cA" }) as never, "x")).toBe("invalid");
  });

  it("a challenge issued to user A cannot be used by user B", async () => {
    const a = await createTestUser();
    const b = await createTestUser();
    const optionsA = await beginPasskeyRegistration(a.user);
    const authn = new SoftwareAuthenticator();
    expect(await finishPasskeyRegistration(b.user.id, authn.create(optionsA) as never, "x")).toBe("invalid");
    expect(await prisma.passkeyCredential.count({ where: { userId: b.user.id } })).toBe(0);
  });

  it("will not register the same credential twice", async () => {
    const { user, authn } = await userWithPasskey();
    const options = await beginPasskeyRegistration(user);
    expect(await finishPasskeyRegistration(user.id, authn.create(options) as never, "again")).toBe("duplicate");
  });
});

describe.skipIf(!TEST_DB_AVAILABLE)("passkey sign in (database)", () => {
  afterAll(cleanupTestRows);

  it("accepts a valid assertion once and only once", async () => {
    const { user, authn } = await userWithPasskey();
    const options = (await beginPasskeyAuthentication(user.id, "PASSKEY_LOGIN"))!;
    const assertion = authn.get(options) as never;
    expect(await verifyPasskeyForUser(user.id, "PASSKEY_LOGIN", assertion)).toBe(true);
    expect(await verifyPasskeyForUser(user.id, "PASSKEY_LOGIN", assertion)).toBe(false); // replay
    const row = await prisma.passkeyCredential.findFirstOrThrow({ where: { userId: user.id } });
    expect(row.counter).toBe(BigInt(1));
    expect(row.lastUsedAt).not.toBeNull();
  });

  it("user A's passkey cannot sign in as user B", async () => {
    const a = await userWithPasskey();
    const b = await userWithPasskey();
    const optionsB = (await beginPasskeyAuthentication(b.user.id, "PASSKEY_LOGIN"))!;
    expect(await verifyPasskeyForUser(b.user.id, "PASSKEY_LOGIN", a.authn.get(optionsB) as never)).toBe(false);
    // and a challenge issued for A does not work for B either
    const optionsA = (await beginPasskeyAuthentication(a.user.id, "PASSKEY_LOGIN"))!;
    expect(await verifyPasskeyForUser(b.user.id, "PASSKEY_LOGIN", b.authn.get(optionsA) as never)).toBe(false);
  });

  it("a login challenge cannot be used for step-up and the other way round", async () => {
    const { user, authn } = await userWithPasskey();
    const login = (await beginPasskeyAuthentication(user.id, "PASSKEY_LOGIN"))!;
    expect(await verifyPasskeyForUser(user.id, "PASSKEY_STEPUP", authn.get(login) as never)).toBe(false);
  });

  it("rejects the wrong origin, the wrong RP id and missing user verification", async () => {
    const { user, authn } = await userWithPasskey();
    for (const behaviour of [{ origin: "https://evil.example" }, { rpId: "evil.example" }, { userVerified: false }]) {
      const options = (await beginPasskeyAuthentication(user.id, "PASSKEY_LOGIN"))!;
      expect(await verifyPasskeyForUser(user.id, "PASSKEY_LOGIN", authn.get(options, behaviour) as never)).toBe(false);
    }
  });

  it("rejects an expired challenge and a made up one", async () => {
    const { user, authn } = await userWithPasskey();
    const expired = (await beginPasskeyAuthentication(user.id, "PASSKEY_LOGIN"))!;
    await expireChallenges(user.id, "PASSKEY_LOGIN");
    expect(await verifyPasskeyForUser(user.id, "PASSKEY_LOGIN", authn.get(expired) as never)).toBe(false);
    const fresh = (await beginPasskeyAuthentication(user.id, "PASSKEY_LOGIN"))!;
    expect(await verifyPasskeyForUser(user.id, "PASSKEY_LOGIN", authn.get(fresh, { challenge: "bWFkZS11cA" }) as never)).toBe(false);
  });

  it("rejects a counter that does not go up", async () => {
    const { user, authn } = await userWithPasskey();
    const first = (await beginPasskeyAuthentication(user.id, "PASSKEY_LOGIN"))!;
    expect(await verifyPasskeyForUser(user.id, "PASSKEY_LOGIN", authn.get(first, { counter: 5 }) as never)).toBe(true);
    const second = (await beginPasskeyAuthentication(user.id, "PASSKEY_LOGIN"))!;
    expect(await verifyPasskeyForUser(user.id, "PASSKEY_LOGIN", authn.get(second, { counter: 5 }) as never)).toBe(false);
    const third = (await beginPasskeyAuthentication(user.id, "PASSKEY_LOGIN"))!;
    expect(await verifyPasskeyForUser(user.id, "PASSKEY_LOGIN", authn.get(third, { counter: 2 }) as never)).toBe(false);
    const fourth = (await beginPasskeyAuthentication(user.id, "PASSKEY_LOGIN"))!;
    expect(await verifyPasskeyForUser(user.id, "PASSKEY_LOGIN", authn.get(fourth, { counter: 6 }) as never)).toBe(true);
  });

  it("accepts a counter that is always zero, as many authenticators send", async () => {
    const { user, authn } = await userWithPasskey();
    for (let i = 0; i < 3; i++) {
      const options = (await beginPasskeyAuthentication(user.id, "PASSKEY_LOGIN"))!;
      expect(await verifyPasskeyForUser(user.id, "PASSKEY_LOGIN", authn.get(options, { counter: 0 }) as never)).toBe(true);
    }
  });

  it("gives options only to an account that has a passkey", async () => {
    const { user } = await createTestUser();
    expect(await beginPasskeyAuthentication(user.id, "PASSKEY_LOGIN")).toBeNull();
  });
});

describe.skipIf(!TEST_DB_AVAILABLE)("passkey routes (database)", () => {
  beforeEach(() => {
    mocks.session.user = null;
    for (const k of Object.keys(mocks.jar)) delete mocks.jar[k];
    process.env.PASSKEYS_ENABLED = "true";
  });
  afterAll(() => {
    process.env.PASSKEYS_ENABLED = "true";
    return cleanupTestRows();
  });

  it("sign in: password, then passkey, then a ticket that works once", async () => {
    const { user, password, authn } = await userWithPasskey();
    const ip = freshIp();
    const credentials = { emailOrUsername: user.username, password };

    // no ticket: second step required
    await expect(authorizeCredentials(credentials, { ip })).rejects.toThrow("SECOND_STEP_REQUIRED");

    const methods = await post(methodsPost, credentials, ip);
    expect((await methods.json()).methods).toEqual(["passkey", "recovery"]);

    const optionsRes = await post(loginOptionsPost, credentials, ip);
    expect(optionsRes.status).toBe(200);
    const { options } = await optionsRes.json();
    expect(options.userVerification).toBe("required");
    expect(options.allowCredentials.map((c: { id: string }) => c.id)).toEqual([authn.id]);

    const verify = await post(verifyPost, { ...credentials, method: "passkey", response: authn.get(options) }, ip);
    expect(verify.status).toBe(200);
    const { ticket } = await verify.json();
    expect((await authorizeCredentials({ ...credentials, ticket }, { ip }))?.id).toBe(user.id);
    await expect(authorizeCredentials({ ...credentials, ticket }, { ip })).rejects.toThrow("SECOND_STEP_REQUIRED");
  });

  it("a wrong password gets no passkey options and the same generic message", async () => {
    const { user, authn } = await userWithPasskey();
    const res = await post(loginOptionsPost, { emailOrUsername: user.username, password: "wrong wrong wrong" });
    expect(res.status).toBe(401);
    const bad = await post(verifyPost, { emailOrUsername: user.username, password: "wrong wrong wrong", method: "passkey", response: authn.get({ challenge: "AAAA" }) });
    expect(bad.status).toBe(401);
    expect(await bad.json()).toEqual(await res.json());
  });

  it("user A's passkey cannot sign in as user B, even with B's password", async () => {
    const a = await userWithPasskey();
    const b = await userWithPasskey();
    const ip = freshIp();
    const { options } = await (await post(loginOptionsPost, { emailOrUsername: b.user.username, password: b.password }, ip)).json();
    const res = await post(verifyPost, { emailOrUsername: b.user.username, password: b.password, method: "passkey", response: a.authn.get(options) }, ip);
    expect(res.status).toBe(401);
  });

  it("a password reset does not skip the passkey and does not touch it", async () => {
    const { user } = await userWithPasskey();
    const before = await prisma.passkeyCredential.findFirstOrThrow({ where: { userId: user.id } });
    const raw = await issueResetToken(user.id);
    expect(await resetPasswordWithToken(raw, "a new passphrase here")).not.toBeNull();
    await expect(authorizeCredentials({ emailOrUsername: user.username, password: "a new passphrase here" }, { ip: freshIp() })).rejects.toThrow("SECOND_STEP_REQUIRED");
    const after = await prisma.passkeyCredential.findFirstOrThrow({ where: { userId: user.id } });
    expect(Buffer.from(after.publicKey).equals(Buffer.from(before.publicKey))).toBe(true);
    expect(after.counter).toBe(before.counter);
  });

  it("with the flag off every passkey route is a 404 and the UI gets nothing", async () => {
    const { user, password, authn } = await userWithPasskey();
    signInAs(user);
    process.env.PASSKEYS_ENABLED = "false";
    for (const handler of [loginOptionsPost, registerOptionsPost, registerVerifyPost, stepUpOptionsPost]) {
      expect((await post(handler, { emailOrUsername: user.username, password, response: authn.get({ challenge: "AAAA" }) })).status).toBe(404);
    }
    expect((await post(verifyPost, { emailOrUsername: user.username, password, method: "passkey", response: authn.get({ challenge: "AAAA" }) })).status).toBe(404);
    expect((await post(stepUpPost, { method: "passkey", response: authn.get({ challenge: "AAAA" }) })).status).toBe(404);
    const status = await (await statusGet()).json();
    expect(status.passkeysAvailable).toBe(false);
    expect(status.passkeys).toEqual([]);
    // Enrolled passkeys still count as a second step, so the flag cannot drop an account to password only.
    expect(await hasSecondFactor(user.id)).toBe(true);
    await expect(authorizeCredentials({ emailOrUsername: user.username, password }, { ip: freshIp() })).rejects.toThrow("SECOND_STEP_REQUIRED");
    // and recovery codes still get a passkey-only account in
    const methods = await post(methodsPost, { emailOrUsername: user.username, password });
    expect((await methods.json()).methods).toEqual(["recovery"]);
  });

  it("adding the first passkey makes recovery codes, a permit, and works through the routes", async () => {
    const { user } = await createTestUser();
    signInAs(user);
    const authn = new SoftwareAuthenticator();
    const { options } = await (await post(registerOptionsPost)).json();
    const res = await post(registerVerifyPost, { response: authn.create(options), name: "Laptop" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.recoveryCodes).toHaveLength(10);
    expect(typeof body.permit).toBe("string");
    expect(await prisma.passkeyCredential.count({ where: { userId: user.id } })).toBe(1);

    const status = await (await statusGet()).json();
    expect(status.passkeysAvailable).toBe(true);
    expect(status.passkeys.map((p: { name: string }) => p.name)).toEqual(["Laptop"]);
    expect(status.twoFactorEnabled).toBe(true);
  });

  it("an account that already has a second step must step up before adding another", async () => {
    const { user, authn } = await userWithPasskey();
    await generateRecoveryCodes(user.id);
    signInAs(user);
    expect((await post(registerOptionsPost)).status).toBe(403);
    const second = new SoftwareAuthenticator();
    const options = await beginPasskeyRegistration(user);
    expect((await post(registerVerifyPost, { response: second.create(options), name: "x" })).status).toBe(403);

    // step up with the passkey itself
    const stepOptions = (await (await post(stepUpOptionsPost)).json()).options;
    const stepRes = await post(stepUpPost, { method: "passkey", response: authn.get(stepOptions) });
    expect(stepRes.status).toBe(200);
    const cookie = (stepRes as unknown as { cookies: { get: (n: string) => { value: string } | undefined } }).cookies.get("wl_stepup");
    mocks.jar["wl_stepup"] = cookie!.value;

    const { options: regOptions } = await (await post(registerOptionsPost)).json();
    const added = await post(registerVerifyPost, { response: second.create(regOptions), name: "Phone" });
    expect(added.status).toBe(200);
    expect((await added.json()).recoveryCodes).toBeNull(); // codes already exist
    expect(await prisma.passkeyCredential.count({ where: { userId: user.id } })).toBe(2);
  });

  it("a passkey step-up needs the passkey of the signed in user", async () => {
    const a = await userWithPasskey();
    const b = await userWithPasskey();
    signInAs(b.user);
    const { options } = await (await post(stepUpOptionsPost)).json();
    const res = await post(stepUpPost, { method: "passkey", response: a.authn.get(options) });
    expect(res.status).toBe(401);
  });

  it("user A cannot remove user B's passkey", async () => {
    const a = await userWithPasskey();
    const b = await userWithPasskey();
    await generateRecoveryCodes(a.user.id);
    signInAs(a.user);
    // fresh step-up for A with a recovery code
    const codes = await generateRecoveryCodes(a.user.id);
    const step = await post(stepUpPost, { method: "recovery", code: codes[0] });
    mocks.jar["wl_stepup"] = (step as unknown as { cookies: { get: (n: string) => { value: string } } }).cookies.get("wl_stepup").value;

    const bRow = await prisma.passkeyCredential.findFirstOrThrow({ where: { userId: b.user.id } });
    const res = await post(removePost, { type: "passkey", id: bRow.id, password: a.password });
    expect(res.status).toBe(400);
    expect(await prisma.passkeyCredential.count({ where: { userId: b.user.id } })).toBe(1);
  });

  it("removing needs the password and a fresh step, and removing the last factor turns two-factor off", async () => {
    const { user, password } = await userWithPasskey();
    const codes = await generateRecoveryCodes(user.id);
    signInAs(user);
    const row = await prisma.passkeyCredential.findFirstOrThrow({ where: { userId: user.id } });

    expect((await post(removePost, { type: "passkey", id: row.id, password })).status).toBe(403); // no step-up
    const step = await post(stepUpPost, { method: "recovery", code: codes[0] });
    mocks.jar["wl_stepup"] = (step as unknown as { cookies: { get: (n: string) => { value: string } } }).cookies.get("wl_stepup").value;

    expect((await post(removePost, { type: "passkey", id: row.id, password: "wrong wrong wrong" })).status).toBe(400);
    expect(await prisma.passkeyCredential.count({ where: { userId: user.id } })).toBe(1);

    const res = await post(removePost, { type: "passkey", id: row.id, password });
    expect(res.status).toBe(200);
    expect((await res.json()).twoFactorEnabled).toBe(false);
    expect(await prisma.passkeyCredential.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.recoveryCode.count({ where: { userId: user.id } })).toBe(0);
    expect((await authorizeCredentials({ emailOrUsername: user.username, password }, { ip: freshIp() }))?.id).toBe(user.id);
  });
});
