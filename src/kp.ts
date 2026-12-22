/*
 * Copyright 2018-2024 The NATS Authors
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

import { Codec } from "./codec.ts";
import { type KeyPair, NKeysError, NKeysErrorCode, Prefix } from "./nkeys.ts";
import {
  ed25519PublicKey,
  ed25519SecretKey,
  ed25519Sign,
  ed25519Verify,
} from "./crypto.ts";

/**
 * @ignore
 */
export class KP implements KeyPair {
  seed?: Uint8Array;
  constructor(seed: Uint8Array) {
    this.seed = seed;
  }

  getRawSeed(): Uint8Array {
    if (!this.seed) {
      throw new NKeysError(NKeysErrorCode.ClearedPair);
    }
    const sd = Codec.decodeSeed(this.seed);
    return sd.buf;
  }

  getSeed(): Uint8Array {
    if (!this.seed) {
      throw new NKeysError(NKeysErrorCode.ClearedPair);
    }
    return this.seed;
  }

  getPublicKey(): string {
    if (!this.seed) {
      throw new NKeysError(NKeysErrorCode.ClearedPair);
    }
    const sd = Codec.decodeSeed(this.seed);
    const buf = Codec.encode(sd.prefix, ed25519PublicKey(sd.buf));
    return new TextDecoder().decode(buf);
  }

  getPrivateKey(): Uint8Array {
    return Codec.encode(Prefix.Private, ed25519SecretKey(this.getRawSeed()));
  }

  sign(input: Uint8Array): Uint8Array {
    return ed25519Sign(input, this.getRawSeed());
  }

  verify(input: Uint8Array, sig: Uint8Array): boolean {
    return ed25519Verify(input, sig, ed25519PublicKey(this.getRawSeed()));
  }

  clear(): void {
    if (!this.seed) {
      return;
    }
    this.seed.fill(0);
    this.seed = undefined;
  }

  seal(_: Uint8Array, _recipient: string, _nonce?: Uint8Array): Uint8Array {
    throw new NKeysError(NKeysErrorCode.InvalidNKeyOperation);
  }

  open(_: Uint8Array, _sender: string): Uint8Array | null {
    throw new NKeysError(NKeysErrorCode.InvalidNKeyOperation);
  }
}
