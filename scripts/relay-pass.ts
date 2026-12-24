/**
 * Makes a pass for trying bigger rooms on a local relay (`docs/multiplayer.md`, "Passes"):
 * `npx tsx scripts/relay-pass.ts [--seats 10] [--hours 24]`.
 *
 * It prints the public key for the relay's `PASS_KEYS` and a pass signed with its private key. `PASS_SIGNING_KEY`, printed with
 * a new key pair, signs further passes with the same pair. Nothing is written to a file, so no key ends up in the repository.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { pathToFileURL } from 'node:url';

/** What the signature covers ahead of the payload (`server/src/pass.rs`). */
const SIGNED_PREFIX = 'slingshot-pass-v1.';

/** The key as the relay's `PASS_KEYS` takes it: the 32 raw bytes, base64url without padding. */
export function publicKeyText(privateKey: KeyObject): string {
  return createPublicKey(privateKey).export({ format: 'jwk' }).x!;
}

export function signPass(privateKey: KeyObject, payload: { v: number; exp: number; maxSeats: number }): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encoded}.${sign(null, Buffer.from(SIGNED_PREFIX + encoded), privateKey).toString('base64url')}`;
}

function main(): void {
  const option = (name: string, fallback: number): number => {
    const at = process.argv.indexOf(`--${name}`);
    const value = at < 0 ? fallback : Number(process.argv[at + 1]);
    if (!Number.isFinite(value)) throw new Error(`--${name} needs a number.`);
    return value;
  };
  const kept = process.env.PASS_SIGNING_KEY;
  const privateKey = kept ? createPrivateKey({ key: Buffer.from(kept, 'base64url'), format: 'der', type: 'pkcs8' }) : generateKeyPairSync('ed25519').privateKey;
  const exp = Math.floor(Date.now() / 1000 + option('hours', 24) * 3600);
  console.log(`PASS_KEYS=${publicKeyText(privateKey)}`);
  if (!kept) console.log(`PASS_SIGNING_KEY=${privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url')}`);
  console.log(`pass: ${signPass(privateKey, { v: 1, exp, maxSeats: option('seats', 10) })}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
