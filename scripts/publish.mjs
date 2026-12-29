/**
 * Copies the build from dist/ to the repository root, which is what GitHub
 * Pages serves from `main`. index.html, assets/ and images/ at the root are
 * generated: edit src/ and public/ instead.
 */
import { cp, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const name of ["index.html", "assets", "images"]) {
  await rm(path.join(root, name), { recursive: true, force: true });
  await cp(path.join(root, "dist", name), path.join(root, name), { recursive: true });
}
console.log("published dist/ to the repository root");
