#!/usr/bin/env node
/**
 * 把**外置 PNG** 按槽位内嵌进一个 GLB（产物仍是 PNG 内嵌），供 KTX2 编码使用。
 *
 * 与 01-embed-textures.mjs 的分工：01 走 `src/assets/icons/models` 的命名约定 +
 * texture-mapping.json 清单，属于全量流水线；本脚本只面向单个 GLB，用来给
 * **丢了材质的 LOD 模型**（energy-exchanger-mcl-*）补回原版贴图，然后交给
 * `gltf-transform etc1s/uastc` 压缩。
 *
 * 用法：
 *   node scripts/glb-ktx2/embed-external-textures.mjs in.glb -o out.glb \
 *     --base-color a.png [--normal n.png] [--emissive e.png] [--orm s.png] \
 *     [--material 名称或索引]
 *
 * 槽位语义与 README 一致：
 *   baseColor → sRGB；normal/orm → linear（由 02 阶段按槽位推导，这里只管挂对）
 *   emissive  会同时把 emissiveFactor 置为 [1,1,1]，否则 glTF 默认 [0,0,0] 不发光。
 *   orm       挂到 metallicRoughnessTexture（G=粗糙度、B=金属度）。
 */

import { readFile, mkdir } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";

import { NodeIO } from "@gltf-transform/core";
import { KHRONOS_EXTENSIONS } from "@gltf-transform/extensions";

const io = new NodeIO().registerExtensions(KHRONOS_EXTENSIONS);

const argv = process.argv.slice(2);

let input = null;
let outPath = null;
let materialKey = null;
const slots = { "base-color": null, normal: null, emissive: null, orm: null };

for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-o" || a === "--out") outPath = argv[++i];
    else if (a === "--base-color") slots["base-color"] = argv[++i];
    else if (a === "--normal") slots.normal = argv[++i];
    else if (a === "--emissive") slots.emissive = argv[++i];
    else if (a === "--orm") slots.orm = argv[++i];
    else if (a === "--material") materialKey = argv[++i];
    else if (!a.startsWith("-")) input = a;
}

if (!input || !outPath) {
    console.error("用法: node embed-external-textures.mjs in.glb -o out.glb --base-color a.png [...]");
    process.exit(1);
}

const doc = await io.read(resolve(input));
const root = doc.getRoot();
const materials = root.listMaterials();
if (!materials.length) {
    console.error("目标 GLB 没有材质");
    process.exit(1);
}

let material = materials[0];
if (materialKey !== null) {
    material =
        materials[Number(materialKey)] ??
        materials.find((m) => m.getName() === materialKey) ??
        null;
    if (!material) {
        console.error(`找不到材质 ${materialKey}，可用：${materials.map((m, i) => `${i}:${m.getName()}`).join(", ")}`);
        process.exit(1);
    }
}

/** 同一张图只建一个 Texture，避免重复内嵌 */
const cache = new Map();
async function textureFor(path) {
    if (cache.has(path)) return cache.get(path);
    const bytes = await readFile(path);
    const tex = doc
        .createTexture(basename(path))
        .setImage(new Uint8Array(bytes))
        .setMimeType("image/png");
    cache.set(path, tex);
    return tex;
}

if (slots["base-color"]) material.setBaseColorTexture(await textureFor(slots["base-color"]));
if (slots.normal) material.setNormalTexture(await textureFor(slots.normal));
if (slots.emissive) {
    material.setEmissiveTexture(await textureFor(slots.emissive));
    material.setEmissiveFactor([1, 1, 1]);
}
if (slots.orm) {
    material.getPBRMetallicRoughness().setMetallicRoughnessTexture(await textureFor(slots.orm));
}

const outAbs = resolve(outPath);
await mkdir(dirname(outAbs), { recursive: true });
await io.write(outAbs, doc);

console.log(
    `完成: ${outPath}\n  材质: ${material.getName() || "(未命名)"}\n` +
        Object.entries(slots)
            .filter(([, v]) => v)
            .map(([k, v]) => `  ${k}: ${v}`)
            .join("\n")
);
