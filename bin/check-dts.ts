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

// fails the build if a published declaration references a noble type, or if
// the commonjs build (lib/*.js outside lib/esm) requires a noble (esm-only)
// module instead of bundling it.
const dir = Deno.args[0] ?? "lib";
const errs: string[] = [];

function walk(d: string, cjs: boolean) {
  for (const e of Deno.readDirSync(d)) {
    const p = `${d}/${e.name}`;
    if (e.isDirectory) {
      walk(p, cjs && e.name !== "esm");
    } else if (e.name.endsWith(".d.ts")) {
      Deno.readTextFileSync(p).split("\n").forEach((line, i) => {
        if (line.includes("@noble")) {
          errs.push(`${p}:${i + 1}: ${line.trim()}`);
        }
      });
    } else if (cjs && e.name.endsWith(".js")) {
      const m = Deno.readTextFileSync(p).match(
        /require\(["']@noble[^"']*["']\)/g,
      );
      if (m) {
        errs.push(`${p}: requires esm-only ${m.join(", ")}`);
      }
    }
  }
}
walk(dir, true);

if (errs.length) {
  console.error(`[ERROR] noble leaked into published artifacts:`);
  errs.forEach((e) => console.error(`  ${e}`));
  Deno.exit(1);
}
console.log(`[OK] no @noble in ${dir} declarations or commonjs requires`);
