import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const assets = new URL("../dist/assets/", import.meta.url);
const wasmFiles = readdirSync(assets).filter(name => /^ort-wasm-.*\.wasm$/.test(name));
if(wasmFiles.length !== 1) throw new Error("Expected one bundled ONNX WebAssembly file.");

const wasm = new URL(wasmFiles[0], assets);
const packed = gzipSync(readFileSync(wasm));
writeFileSync(new URL("onnx-runtime.wasm.gz", assets), packed);
unlinkSync(wasm);

const maxFileSize = 25 * 1024 * 1024;
for(const name of readdirSync(assets)) {
  if(statSync(new URL(name, assets)).size > maxFileSize) {
    throw new Error(`${name} exceeds Cloudflare Pages' 25 MiB asset limit.`);
  }
}
