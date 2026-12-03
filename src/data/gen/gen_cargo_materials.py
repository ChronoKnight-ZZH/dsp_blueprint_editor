"""根据 data/item_recipe_colors.xlsx 生成 src/data/cargoMaterialsData.ts。

表格只有「图标文件名 + 主色 + Material」三列，物品 ID 从 itemsData.ts
的 icon 字段反查：`icon` 是图标的文件名（不含扩展名），与表格 D 列一致。

表格里还有少量 itemsData.ts 未登记图标的条目（升级物品、科技图标等），
它们没有货物 ID，无法参与按 ID 查询，脚本会跳过并把数量打到 stderr。

用法：
    python src/data/gen/gen_cargo_materials.py -o src/data/cargoMaterialsData.ts
"""
import argparse
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Dict, List

MAIN_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

ROOT = Path(__file__).resolve().parents[3]
ITEMS_DATA = ROOT / "src" / "data" / "itemsData.ts"
XLSX_PATH = ROOT / "data" / "item_recipe_colors.xlsx"

MATERIAL_TYPES = {"gas", "liquid", "metal", "solid", "other"}


def read_shared_strings(z: zipfile.ZipFile) -> List[str]:
    root = ET.fromstring(z.read("xl/sharedStrings.xml"))
    return [
        "".join(t.text or "" for t in si.iter(MAIN_NS + "t"))
        for si in root.findall(MAIN_NS + "si")
    ]


def read_color_rows(path: Path) -> List[Dict[str, str]]:
    """读取第一个工作表；按表头取列，避免依赖固定列序。"""
    z = zipfile.ZipFile(path)
    shared = read_shared_strings(z)
    sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))

    rows: List[Dict[str, str]] = []
    for row in sheet.iter(MAIN_NS + "row"):
        cells: Dict[str, str] = {}
        for c in row.findall(MAIN_NS + "c"):
            col = re.match(r"[A-Z]+", c.get("r", "")).group()
            v = c.find(MAIN_NS + "v")
            if c.get("t") == "s" and v is not None:
                cells[col] = shared[int(v.text)]
            else:
                cells[col] = v.text if v is not None else ""
        rows.append(cells)

    if not rows:
        return []

    header = rows[0]
    key_col = next(k for k, v in header.items() if v == "物品标识")
    color_col = next(k for k, v in header.items() if "HEX" in v)
    material_col = next(k for k, v in header.items() if v == "Material")

    result = []
    for cells in rows[1:]:
        key = cells.get(key_col)
        if not key:
            continue
        result.append(
            {
                "key": key,
                "color": cells.get(color_col, ""),
                "material": cells.get(material_col, ""),
            }
        )
    return result


def read_items(path: Path) -> List[Dict[str, Any]]:
    """从生成的 itemsData.ts 里取 id / name / icon（格式固定，正则足够）。"""
    text = path.read_text(encoding="utf-8")
    pattern = re.compile(
        r'\{\s*id:\s*(\d+),\s*models:\s*\[[^\]]*\],\s*'
        r'grid:\s*\[[^\]]*\],\s*name:\s*"([^"]*)",\s*icon:\s*"([^"]*)"',
        re.S,
    )
    return [
        {"id": int(m.group(1)), "name": m.group(2), "icon": m.group(3)}
        for m in pattern.finditer(text)
    ]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "-o",
        "--output",
        help="输出文件；省略时写 stdout",
    )
    args = parser.parse_args()

    rows = {row["key"]: row for row in read_color_rows(XLSX_PATH)}
    items = read_items(ITEMS_DATA)

    entries = []
    skipped = 0
    for item in items:
        row = rows.get(item["icon"])
        if row is None:
            continue
        material = row["material"].strip().lower()
        if material not in MATERIAL_TYPES:
            raise SystemExit(
                f"未知 Material：{row['material']!r}（{item['icon']}）"
            )
        color = row["color"].lstrip("#")
        if not re.fullmatch(r"[0-9a-fA-F]{6}", color):
            raise SystemExit(f"非法颜色：{row['color']!r}（{item['icon']}）")
        entries.append(
            {
                "id": int(item["id"]),
                "name": item["name"],
                "icon": item["icon"],
                "color": int(color, 16),
                "material": material,
            }
        )

    skipped = sum(1 for key in rows if key not in {i["icon"] for i in items})
    if skipped:
        print(
            f"跳过 {skipped} 条 itemsData.ts 未登记的图标",
            file=sys.stderr,
        )

    entries.sort(key=lambda e: e["id"])

    lines = [
        'import type { CargoMaterialData } from "./types";',
        "",
        "/**",
        " * 货物材质表：货物 ID → 主色 + 渲染材质。",
        " *",
        " * 数据来源：data/item_recipe_colors.xlsx（图鉴颜色表）。",
        " * 生成脚本：src/data/gen/gen_cargo_materials.py；不要手改本文件。",
        " *",
        " * 只收录 itemsData.ts 里登记过图标的物品；表格中未登记图标的条目",
        " * （部分升级物品 / 科技图标）没有货物 ID，不在这里。",
        " *",
        " * 本表只描述「长什么样」：颜色与材质。堆叠层数、箭头数量属于渲染参数，",
        " * 由调用方在 appearance 里覆盖（见 src/Animation/cargo-config.ts）。",
        " */",
        "export const CARGO_MATERIAL_MAP: Readonly<",
        "    Record<number, CargoMaterialData>",
        "> = {",
    ]
    for e in entries:
        name = e["name"].replace("\n", " ")
        lines.append(
            f'    {e["id"]}: {{ color: 0x{e["color"]:06x}, '
            f'material: "{e["material"]}" }}, // {name}'
        )
    lines.append("};")
    lines.append("")

    output = "\n".join(lines)
    if args.output:
        Path(args.output).write_text(output, encoding="utf-8")
    else:
        sys.stdout.write(output)


if __name__ == "__main__":
    main()
