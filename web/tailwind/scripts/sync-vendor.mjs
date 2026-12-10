import { copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "..");
const targetRoot = path.resolve(projectRoot, "../public/assets/js");

const assets = [
  ["node_modules/jquery/dist/jquery.min.js", "jquery.min.js"],
  ["node_modules/apexcharts/dist/apexcharts.min.js", "apexcharts.min.js"],
  ["node_modules/apexcharts/dist/apexcharts.css", "apexcharts.css"],
];

await mkdir(targetRoot, { recursive: true });
for (const [source, target] of assets) {
  const sourcePath = path.resolve(projectRoot, source);
  const targetPath = path.join(targetRoot, target);
  await copyFile(sourcePath, targetPath);
  const { size } = await stat(targetPath);
  console.log(`copied ${target} (${size} bytes)`);
}
