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

// the switch from tweetnacl to noble must not change any output: keys,
// signatures and xkv1 payloads are compared byte for byte with tweetnacl.
import nacl from "tweetnacl";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { ed25519 } from "@noble/curves/ed25519.js";
import { bytesToNumberLE, numberToBytesLE } from "@noble/curves/utils.js";
import { assertThrowsErrorCode } from "./util.ts";
import {
  createCurve,
  createUser,
  fromCurveSeed,
  fromPublic,
  fromSeed,
  NKeysErrorCode,
} from "../src/mod.ts";
import { Codec } from "../src/codec.ts";
import { Prefix } from "../src/nkeys.ts";
import type { KP } from "../src/kp.ts";
import type { CurveKP } from "../src/curve.ts";

const rounds = 100;
const te = new TextEncoder();

const rand = nacl.randomBytes;

function rawPublic(prefix: Prefix, kp: { getPublicKey(): string }): Uint8Array {
  return Codec.decode(prefix, te.encode(kp.getPublicKey()));
}

Deno.test("crypto - ed25519 keys and signatures match tweetnacl", () => {
  for (let i = 0; i < rounds; i++) {
    const raw = rand(32);
    const kp = fromSeed(Codec.encodeSeed(Prefix.User, raw)) as KP;
    const ref = nacl.sign.keyPair.fromSeed(raw);

    assertEquals(rawPublic(Prefix.User, kp), ref.publicKey, "public key");
    const priv = Codec._decode(kp.getPrivateKey());
    assertEquals(priv.slice(1), ref.secretKey, "private key");

    const msg = rand(i * 7);
    const sig = kp.sign(msg);
    assertEquals(sig, nacl.sign.detached(msg, ref.secretKey), "signature");

    // each side verifies the other's signatures
    assert(nacl.sign.detached.verify(msg, sig, ref.publicKey));
    assert(fromPublic(kp.getPublicKey()).verify(msg, sig));
    assert(kp.verify(msg, nacl.sign.detached(msg, ref.secretKey)));

    // and both reject a changed message
    const bad = new Uint8Array([...msg, 1]);
    assertEquals(kp.verify(bad, sig), false);
    assertEquals(nacl.sign.detached.verify(bad, sig, ref.publicKey), false);
  }
});

Deno.test("crypto - verify keeps tweetnacl's errors for bad lengths", () => {
  const kp = createUser();
  const pk = fromPublic(kp.getPublicKey());
  const msg = te.encode("hello");
  assertThrows(() => kp.verify(msg, new Uint8Array(10)));
  assertThrows(() => pk.verify(msg, new Uint8Array(10)));
  assertEquals(pk.verify(msg, new Uint8Array(64)), false);
});

Deno.test("crypto - verify rejects a non-canonical s, as go does", () => {
  // s + L verifies the same equation; tweetnacl accepts it, go's
  // crypto/ed25519 and noble with zip215 off do not
  let checked = 0;
  for (let i = 0; i < 20; i++) {
    const kp = createUser();
    const msg = rand(32);
    const sig = kp.sign(msg);
    const s2 = bytesToNumberLE(sig.slice(32)) + ed25519.Point.Fn.ORDER;
    if (s2 >= 2n ** 253n) {
      // s + L does not fit the 253 bits ed25519 leaves for s
      continue;
    }
    const mal = sig.slice();
    mal.set(numberToBytesLE(s2, 32), 32);
    const pub = rawPublic(Prefix.User, kp);
    assert(nacl.sign.detached.verify(msg, mal, pub), "tweetnacl accepts");
    assertEquals(kp.verify(msg, mal), false);
    assertEquals(fromPublic(kp.getPublicKey()).verify(msg, mal), false);
    checked++;
  }
  assert(checked > 0);
});

function curveFromRaw(raw: Uint8Array): CurveKP {
  return fromCurveSeed(Codec.encodeSeed(Prefix.Curve, raw)) as CurveKP;
}

Deno.test("crypto - curve keys and xkv1 match tweetnacl", () => {
  for (let i = 0; i < rounds; i++) {
    const aRaw = rand(32), bRaw = rand(32);
    const a = curveFromRaw(aRaw), b = curveFromRaw(bRaw);
    const aPub = nacl.scalarMult.base(aRaw), bPub = nacl.scalarMult.base(bRaw);
    assertEquals(rawPublic(Prefix.Curve, a), aPub, "public key");

    const msg = rand(i * 13);
    const nonce = rand(24);
    const sealed = a.seal(msg, b.getPublicKey(), nonce);
    const ref = nacl.box(msg, nonce, bPub, aRaw);
    assertEquals(sealed.slice(0, 4), te.encode("xkv1"));
    assertEquals(sealed.slice(4, 28), nonce);
    assertEquals(sealed.slice(28), ref, "box payload");

    // tweetnacl opens ours, we open tweetnacl's
    assertEquals(nacl.box.open(sealed.slice(28), nonce, aPub, bRaw), msg);
    assertEquals(b.open(sealed, a.getPublicKey()), msg);

    // a changed payload does not open
    sealed[sealed.length - 1] ^= 1;
    assertEquals(b.open(sealed, a.getPublicKey()), null);
  }
});

// a curve public key for a low order point: the x25519 shared secret is zero
const lowOrderCurveKey = new TextDecoder().decode(
  Codec.encode(Prefix.Curve, new Uint8Array(32)),
);

Deno.test("crypto - low order curve keys are refused", () => {
  const a = createCurve();
  assertThrowsErrorCode(
    () => a.seal(te.encode("hello"), lowOrderCurveKey),
    NKeysErrorCode.InvalidRecipient,
  );

  const b = createCurve();
  const sealed = b.seal(te.encode("hello"), a.getPublicKey());
  assertEquals(a.open(sealed, lowOrderCurveKey), null);
});
