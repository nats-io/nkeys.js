/*
 * Copyright 2026 The NATS Authors
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// crypto.ts is the only module in nkeys that touches a crypto library. every
// primitive here comes from noble (@noble/curves, @noble/ciphers,
// @noble/hashes); nothing in this file implements cryptography itself.
//
// it exists for three reasons:
//
// 1. compatibility. nkeys used tweetnacl until 2.x, and its outputs are part
//    of the nkeys format: public keys, the 64 byte private key layout,
//    ed25519 signatures and the xkv1 payload. the functions here keep those
//    shapes, so switching to noble changed no bytes. test/crypto_test.ts
//    compares every function against tweetnacl.
//
// 2. nacl box. xkv1 is nacl's crypto_box on the wire. tweetnacl shipped it,
//    noble does not, so box/boxOpen assemble it from noble's parts the way
//    nacl defines it: x25519 shared secret, hsalsa20 to derive the key, then
//    xsalsa20poly1305. this is composition of standard pieces, not a new
//    construction.
//
// 3. one seam. noble is esm-only and an implementation detail: no noble type
//    may appear in a published declaration, and the commonjs build bundles it
//    (bin/check-dts.ts enforces both). keeping every noble import here makes
//    that easy to hold, and is where post-quantum algorithms (ml-dsa, xkv2)
//    are added.
//
// differences from tweetnacl, both matching go's nkeys:
// - verify rejects non-canonical signatures (s >= L); tweetnacl accepted them
// - box/boxOpen refuse a low order peer key (zero shared secret); tweetnacl
//   used the all zero key
import { ed25519, x25519 } from "@noble/curves/ed25519.js";
import { hsalsa, xsalsa20poly1305 } from "@noble/ciphers/salsa.js";
import { randomBytes as nobleRandomBytes } from "@noble/hashes/utils.js";

// cryptographically secure random bytes (crypto.getRandomValues; react
// native needs a polyfill for it)
export function randomBytes(n: number): Uint8Array {
  return nobleRandomBytes(n);
}

// the 32 byte ed25519 public key for a 32 byte seed
export function ed25519PublicKey(seed: Uint8Array): Uint8Array {
  return ed25519.getPublicKey(seed);
}

// the 64 byte secret key in the nacl layout: seed followed by public key.
// getPrivateKey() encodes this, and go's private key uses the same layout
export function ed25519SecretKey(seed: Uint8Array): Uint8Array {
  const sk = new Uint8Array(64);
  sk.set(seed, 0);
  sk.set(ed25519.getPublicKey(seed), 32);
  return sk;
}

// a deterministic ed25519 signature (rfc 8032): the same seed and message
// always give the same 64 bytes, identical to tweetnacl's and go's
export function ed25519Sign(message: Uint8Array, seed: Uint8Array): Uint8Array {
  return ed25519.sign(message, seed);
}

// throws on a signature or public key of the wrong length, as tweetnacl did;
// zip215 is off so non-canonical encodings are rejected
export function ed25519Verify(
  message: Uint8Array,
  sig: Uint8Array,
  publicKey: Uint8Array,
): boolean {
  return ed25519.verify(sig, message, publicKey, { zip215: false });
}

// the 32 byte x25519 public key for a 32 byte curve seed
export function x25519PublicKey(seed: Uint8Array): Uint8Array {
  return x25519.getPublicKey(seed);
}

// "expand 32-byte k", the salsa20 constant, as little endian words
const sigma = new Uint32Array([
  0x61707865,
  0x3320646e,
  0x79622d32,
  0x6b206574,
]);

// nacl box's beforenm: hsalsa20 of the x25519 shared secret with a zero
// nonce. null if the peer key gives a zero shared secret (low order point).
function boxKey(peer: Uint8Array, seed: Uint8Array): Uint8Array | null {
  let shared: Uint8Array;
  try {
    shared = x25519.getSharedSecret(seed, peer);
  } catch {
    return null;
  }
  const k = new Uint32Array(8);
  new Uint8Array(k.buffer).set(shared);
  shared.fill(0);
  const out = new Uint32Array(8);
  hsalsa(sigma, k, new Uint32Array(4), out);
  k.fill(0);
  return new Uint8Array(out.buffer);
}

// runs fn with the box key, which is wiped afterwards; null for a low order
// peer key
function withBoxKey<T>(
  peer: Uint8Array,
  seed: Uint8Array,
  fn: (k: Uint8Array) => T,
): T | null {
  const k = boxKey(peer, seed);
  if (!k) {
    return null;
  }
  try {
    return fn(k);
  } finally {
    k.fill(0);
  }
}

// nacl.box: tag followed by ciphertext; null for a low order peer key
export function box(
  message: Uint8Array,
  nonce: Uint8Array,
  peer: Uint8Array,
  seed: Uint8Array,
): Uint8Array | null {
  return withBoxKey(
    peer,
    seed,
    (k) => xsalsa20poly1305(k, nonce).encrypt(message),
  );
}

// nacl.box.open: null for a low order peer key or a payload that does not
// authenticate
export function boxOpen(
  message: Uint8Array,
  nonce: Uint8Array,
  peer: Uint8Array,
  seed: Uint8Array,
): Uint8Array | null {
  return withBoxKey(peer, seed, (k) => {
    try {
      return xsalsa20poly1305(k, nonce).decrypt(message);
    } catch {
      return null;
    }
  });
}
