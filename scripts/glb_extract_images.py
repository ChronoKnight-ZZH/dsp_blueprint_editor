#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 GLB 内嵌的图片（bufferView / data URI）还原成独立文件。

用法：
    python scripts/glb_extract_images.py data/energy-exchanger/energy-exchanger-原版.glb
    python scripts/glb_extract_images.py xxx.glb -o out_dir

GLB 结构：12 字节头 + 若干 chunk（JSON / BIN）。glTF 的 images 有两种内嵌方式：
1. images[i].bufferView + images[i].mimeType —— 数据落在 BIN chunk 里（本项目 GLB 走这条，且多为 KTX2）；
2. images[i].uri = "data:image/png;base64,..." —— 直接内联在 JSON 里。
外链 uri（非 data:）不在本脚本职责内，只提示路径。
"""

from __future__ import annotations

import argparse
import base64
import json
import struct
import sys
from pathlib import Path

# GLB 头：magic / version / length，都是小端 uint32
GLB_MAGIC = 0x46546C67  # "glTF"
CHUNK_JSON = 0x4E4F534A  # "JSON"
CHUNK_BIN = 0x004E4942  # "BIN\0"

# glTF 允许的 mimeType 与扩展名映射；未知类型退回 .bin
MIME_EXT = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
    "image/avif": ".avif",
    "image/ktx2": ".ktx2",
    "image/vnd-ms.dds": ".dds",
    "image/vnd.ktx": ".ktx",
    "image/bmp": ".bmp",
    "image/gif": ".gif",
}


def read_glb(path: Path) -> tuple[dict, bytes]:
    """拆出 JSON 描述和 BIN chunk 数据。"""
    raw = path.read_bytes()
    if len(raw) < 12:
        raise ValueError("文件太小，不是 GLB")
    magic, version, total = struct.unpack_from("<III", raw, 0)
    if magic != GLB_MAGIC:
        raise ValueError("不是 GLB 文件（magic 不匹配）")
    if version != 2:
        raise ValueError(f"只支持 GLB v2，当前为 v{version}")
    if total > len(raw):
        raise ValueError("GLB 头声明长度大于实际文件长度")

    gltf: dict | None = None
    bin_chunk = b""
    offset = 12
    while offset + 8 <= total:
        chunk_len, chunk_type = struct.unpack_from("<II", raw, offset)
        start = offset + 8
        end = start + chunk_len
        if end > total:
            raise ValueError("chunk 越界，文件可能被截断")
        data = raw[start:end]
        if chunk_type == CHUNK_JSON:
            gltf = json.loads(data.decode("utf-8"))
        elif chunk_type == CHUNK_BIN:
            bin_chunk = data
        # 其它 chunk 类型按规范忽略
        # chunk 之间按 4 字节对齐，chunk_len 本身已包含填充
        offset = end

    if gltf is None:
        raise ValueError("没有找到 JSON chunk")
    return gltf, bin_chunk


def buffer_view_bytes(gltf: dict, bin_chunk: bytes, index: int) -> bytes:
    """按 bufferViews[index] 的 offset/length 从 BIN chunk 切数据。"""
    views = gltf.get("bufferViews") or []
    if not (0 <= index < len(views)):
        raise IndexError(f"bufferView 索引 {index} 越界")
    view = views[index]
    # buffer 0 就是 GLB 的 BIN chunk；多 buffer 的 GLB 不常见，直接报错更安全
    if view.get("buffer", 0) != 0:
        raise ValueError(f"bufferView {index} 指向外部 buffer，暂不支持")
    start = int(view.get("byteOffset", 0))
    length = int(view["byteLength"])
    if start + length > len(bin_chunk):
        raise ValueError(f"bufferView {index} 超出 BIN chunk 范围")
    return bin_chunk[start : start + length]


def ext_from_mime(mime: str | None, uri: str | None) -> str:
    if mime and mime in MIME_EXT:
        return MIME_EXT[mime]
    if uri and uri.startswith("data:"):
        head = uri[5:].split(",", 1)[0]  # image/png;base64
        data_mime = head.split(";", 1)[0]
        if data_mime in MIME_EXT:
            return MIME_EXT[data_mime]
    return ".bin"


def safe_name(text: str) -> str:
    """去掉 Windows 不允许的字符，避免文件名炸掉。"""
    bad = '<>:"/\\|?*\x00'
    cleaned = "".join("_" if c in bad else c for c in text).strip(" .")
    return cleaned or "image"


def strip_image_ext(name: str) -> str:
    """image.name 有时自带 .png 之类后缀（KTX2 版 GLB 里很常见），去掉以免变成 a.png.ktx2。"""
    known = set(MIME_EXT.values()) | {".jpeg"}
    suffix = Path(name).suffix.lower()
    if suffix in known:
        return Path(name).stem or name
    return name


def extract(glb_path: Path, out_dir: Path) -> list[Path]:
    gltf, bin_chunk = read_glb(glb_path)
    images = gltf.get("images") or []
    if not images:
        print("这个 GLB 没有内嵌图片。")
        return []

    out_dir.mkdir(parents=True, exist_ok=True)
    stem = glb_path.stem
    written: list[Path] = []

    for i, image in enumerate(images):
        name = safe_name(strip_image_ext(image.get("name") or f"{stem}_image{i}"))
        mime = image.get("mimeType")
        uri = image.get("uri")

        if "bufferView" in image:
            payload = buffer_view_bytes(gltf, bin_chunk, int(image["bufferView"]))
        elif uri and uri.startswith("data:"):
            # data URI: data:<mime>[;base64],<payload>
            head, _, body = uri.partition(",")
            payload = (
                base64.b64decode(body)
                if head.endswith(";base64")
                else __import__("urllib.parse").parse.unquote_to_bytes(body)
            )
        elif uri:
            print(f"[{i}] 跳过外部引用图片：{uri}")
            continue
        else:
            print(f"[{i}] 跳过：既没有 bufferView 也没有 uri")
            continue

        target = out_dir / f"{name}{ext_from_mime(mime, uri)}"
        # 同名文件不覆盖，追加序号
        counter = 1
        while target.exists():
            target = out_dir / f"{name}_{counter}{ext_from_mime(mime, uri)}"
            counter += 1
        target.write_bytes(payload)
        written.append(target)
        print(f"[{i}] {target}  ({len(payload)} 字节, mime={mime or '未知'})")

    return written


def main(argv: list[str] | None = None) -> int:
    # Windows 控制台默认 GBK，中文路径/名称会变成乱码；能改就改成 UTF-8
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(
        description="提取 GLB 内嵌图片（bufferView / data URI）并保存为独立文件"
    )
    parser.add_argument("glb", type=Path, help="输入的 .glb 文件")
    parser.add_argument(
        "-o",
        "--out",
        type=Path,
        default=None,
        help="输出目录（默认：GLB 同目录下的 <文件名>_images/）",
    )
    args = parser.parse_args(argv)

    if not args.glb.is_file():
        print(f"找不到文件：{args.glb}", file=sys.stderr)
        return 1

    out_dir = args.out or args.glb.parent / f"{args.glb.stem}_images"
    try:
        written = extract(args.glb, out_dir)
    except (ValueError, IndexError) as exc:
        print(f"解析失败：{exc}", file=sys.stderr)
        return 1

    print(f"完成，共导出 {len(written)} 张图片到 {out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
