import { createHash, generateKeyPairSync, randomBytes, sign } from "crypto";

// A tiny software WebAuthn authenticator for tests. ES256, "none" attestation.
// It can be told to misbehave (wrong origin, wrong RP id, no user verification,
// odd counters) so the server's checks can be exercised.

const b64u = (buf: Buffer | Uint8Array) => Buffer.from(buf).toString("base64url");
const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest();

// Minimal CBOR: unsigned and negative ints, byte strings, text strings, maps.
function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  throw new Error("too big for this encoder");
}
type Cbor = number | string | Buffer | Map<Cbor, Cbor>;
function cbor(v: Cbor): Buffer {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  const parts: Buffer[] = [head(5, v.size)];
  for (const [k, val] of v) parts.push(cbor(k), cbor(val));
  return Buffer.concat(parts);
}

export interface Behaviour {
  origin?: string;
  rpId?: string;
  userVerified?: boolean;
  counter?: number;
  /** Replaces the challenge the browser would have signed. */
  challenge?: string;
}

export class SoftwareAuthenticator {
  readonly credentialId = randomBytes(32);
  private readonly keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  counter = 0;

  constructor(
    private readonly defaults: { origin: string; rpId: string } = { origin: "http://localhost:3000", rpId: "localhost" }
  ) {}

  get id(): string {
    return b64u(this.credentialId);
  }

  private cose(): Buffer {
    const jwk = this.keys.publicKey.export({ format: "jwk" }) as { x: string; y: string };
    const m = new Map<Cbor, Cbor>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x, "base64url")],
      [-3, Buffer.from(jwk.y, "base64url")],
    ]);
    return cbor(m);
  }

  private authData(rpId: string, flags: number, counter: number, attested: boolean): Buffer {
    const c = Buffer.alloc(4);
    c.writeUInt32BE(counter);
    const parts: Buffer[] = [sha256(rpId), Buffer.from([flags]), c];
    if (attested) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(this.credentialId.length);
      parts.push(Buffer.alloc(16), len, this.credentialId, this.cose());
    }
    return Buffer.concat(parts);
  }

  /** What navigator.credentials.create() would hand back, as JSON. */
  create(options: { challenge: string }, b: Behaviour = {}) {
    const rpId = b.rpId ?? this.defaults.rpId;
    const clientData = JSON.stringify({
      type: "webauthn.create",
      challenge: b.challenge ?? options.challenge,
      origin: b.origin ?? this.defaults.origin,
      crossOrigin: false,
    });
    const flags = 0x01 | 0x40 | (b.userVerified === false ? 0 : 0x04);
    const authData = this.authData(rpId, flags, b.counter ?? this.counter, true);
    const attestationObject = cbor(new Map<Cbor, Cbor>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key" as const,
      clientExtensionResults: {},
      response: { clientDataJSON: b64u(Buffer.from(clientData)), attestationObject: b64u(attestationObject), transports: ["internal"] },
    };
  }

  /** What navigator.credentials.get() would hand back, as JSON. */
  get(options: { challenge: string }, b: Behaviour = {}) {
    const rpId = b.rpId ?? this.defaults.rpId;
    if (b.counter === undefined) this.counter += 1;
    const counter = b.counter ?? this.counter;
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: "webauthn.get", challenge: b.challenge ?? options.challenge, origin: b.origin ?? this.defaults.origin, crossOrigin: false })
    );
    const flags = 0x01 | (b.userVerified === false ? 0 : 0x04);
    const authData = this.authData(rpId, flags, counter, false);
    const signature = sign("sha256", Buffer.concat([authData, sha256(clientDataJSON)]), this.keys.privateKey);
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key" as const,
      clientExtensionResults: {},
      response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authData), signature: b64u(signature) },
    };
  }
}
