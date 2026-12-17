// Cloudflare Workers caps Web Crypto PBKDF2 at 100,000 iterations, so every stored
// credential uses this count. (A former 120,000-iteration fallback was removed: the
// runtime rejects that count, so it could never verify anything and only added work.)
const PASSWORD_ITERATIONS = 100_000;
// Fixed dummy credential so unknown identifiers cost the same PBKDF2 work as real ones.
const DUMMY_SALT = "00000000000000000000000000000000";
const DUMMY_HASH = "0000000000000000000000000000000000000000000000000000000000000000";

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(value: string) {
  if (!/^[0-9a-f]+$/i.test(value) || value.length % 2 !== 0) return new Uint8Array();
  return new Uint8Array(value.match(/.{2}/g)?.map((item) => Number.parseInt(item, 16)) ?? []);
}

async function derivePassword(password: string, salt: Uint8Array, iterations = PASSWORD_ITERATIONS) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer, iterations },
    key,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

export async function createPasswordCredential(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { passwordHash: await derivePassword(password, salt), passwordSalt: bytesToHex(salt) };
}

export async function verifyPassword(password: string, passwordHash: string | null, passwordSalt: string | null) {
  // Accounts without a password (e.g. Google-only) still pay the hashing cost, so timing stays uniform.
  if (!passwordHash || !passwordSalt) return verifyPasswordAgainstNothing(password);
  const expected = hexToBytes(passwordHash);
  const salt = hexToBytes(passwordSalt);
  if (expected.length === 0 || salt.length === 0) return false;

  const actual = hexToBytes(await derivePassword(password, salt));
  if (expected.length !== actual.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) difference |= expected[index] ^ actual[index];
  return difference === 0;
}

/** Spend the same hashing time when no account matches, so response timing does not reveal which identifiers exist. */
export async function verifyPasswordAgainstNothing(password: string) {
  await verifyPassword(password, DUMMY_HASH, DUMMY_SALT);
  return false;
}


export async function hashOpaqueToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return bytesToHex(new Uint8Array(digest));
}
