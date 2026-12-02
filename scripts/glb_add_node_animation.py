#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""给 GLB 追加节点动画（刚体铰链），不需要蒙皮，也不需要重新导出。

为什么不是“骨骼动画”：这个模型没有 skins / JOINTS_0 / WEIGHTS_0，所有零件都是
独立 node+mesh。所以做法是直接写 node 的 rotation 轨道——效果上等价于“每根骨头
只绑一个刚体零件”的骨骼动画，只是没有蒙皮权重。

两种模式：
  pose  三形态循环（对应游戏里机翼收起 / 展开 / 上扬三种形态），见 POSE_STATES
  loop  呼吸式循环（e 组弧形臂 + f 组大臂轻微摆动），见 SWING_GROUPS

用法：
    python scripts/glb_add_node_animation.py in.glb -o out.glb            # 默认 pose
    python scripts/glb_add_node_animation.py in.glb -o out.glb --mode loop
"""

from __future__ import annotations

import argparse
import json
import math
import re
import struct
import sys
from array import array
from pathlib import Path

GLB_MAGIC = 0x46546C67
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942

ANIMATION_NAME = "EnergyExchangerStates"

# ---- pose 模式：三种形态 + 每段停留/过渡秒数 ------------------------------
# h = 四块机翼面板（pivot 在顶部轮毂），f = 四根支撑臂。角度单位：度，正 = 抬高。
# 数值按渲染预览调出来的，想改形态直接改这里。
POSE_STATES = [
    {"name": "closed", "hold": 1.4, "h": -42.0, "f": 42.0},
    {"name": "open", "hold": 1.4, "h": 0.0, "f": 0.0},
    {"name": "raised", "hold": 1.4, "h": 55.0, "f": -55.0},
]
POSE_TRANSITION = 0.9
POSE_FPS = 30.0

# ---- loop 模式：呼吸式摆动 -------------------------------------------------
SPIN_GROUPS = []
SWING_GROUPS = [
    (r"^energy-exchanger-e\d-1$", 14.0, "Z", 90.0),
    (r"^energy-exchanger-f\d$", 6.0, "Z", 0.0),
]
LOOP_DURATION = 2.0


def read_glb(path: Path) -> tuple[dict, bytes]:
    raw = path.read_bytes()
    magic, version, total = struct.unpack_from("<III", raw, 0)
    if magic != GLB_MAGIC:
        raise ValueError("不是 GLB 文件")
    if version != 2:
        raise ValueError(f"只支持 GLB v2，当前 v{version}")

    gltf = None
    bin_chunk = b""
    offset = 12
    while offset + 8 <= total:
        chunk_len, chunk_type = struct.unpack_from("<II", raw, offset)
        start = offset + 8
        end = start + chunk_len
        if end > total:
            raise ValueError("chunk 越界，文件被截断")
        if chunk_type == CHUNK_JSON:
            gltf = json.loads(raw[start:end].decode("utf-8"))
        elif chunk_type == CHUNK_BIN:
            bin_chunk = raw[start:end]
        offset = end

    if gltf is None:
        raise ValueError("没有 JSON chunk")
    return gltf, bin_chunk


def q_axis(axis: str | tuple, angle: float):
    """绕坐标轴/任意轴旋转 angle 弧度。axis 可以是 'X'/'Y'/'Z' 或单位向量。"""
    s, c = math.sin(angle / 2.0), math.cos(angle / 2.0)
    if axis == "X":
        return (s, 0.0, 0.0, c)
    if axis == "Y":
        return (0.0, s, 0.0, c)
    if axis == "Z":
        return (0.0, 0.0, s, c)
    ax, ay, az = axis
    return (ax * s, ay * s, az * s, c)


def q_mul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return (
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    )


def q_norm(q):
    x, y, z, w = q
    n = math.sqrt(x * x + y * y + z * z + w * w) or 1.0
    return (x / n, y / n, z / n, w / n)


def q_inv(q):
    x, y, z, w = q
    return (-x, -y, -z, w)


def q_rotate(q, v):
    """用四元数旋转向量。"""
    x, y, z, w = q
    ux, uy, uz = x, y, z
    # v' = v + 2u×(u×v + wv)
    cx = uy * v[2] - uz * v[1]
    cy = uz * v[0] - ux * v[2]
    cz = ux * v[1] - uy * v[0]
    cx += w * v[0]
    cy += w * v[1]
    cz += w * v[2]
    return (
        v[0] + 2 * (uy * cz - uz * cy),
        v[1] + 2 * (uz * cx - ux * cz),
        v[2] + 2 * (ux * cy - uy * cx),
    )


def add_accessor(gltf: dict, blob: bytearray, data: array, count: int, type_: str, minmax=None) -> int:
    while len(blob) % 4:
        blob.append(0)
    offset = len(blob)
    raw = data.tobytes()
    blob.extend(raw)
    gltf.setdefault("bufferViews", []).append(
        {"buffer": 0, "byteOffset": offset, "byteLength": len(raw)}
    )
    accessor = {
        "bufferView": len(gltf["bufferViews"]) - 1,
        "componentType": 5126,
        "count": count,
        "type": type_,
    }
    if minmax:
        accessor["min"], accessor["max"] = minmax
    gltf.setdefault("accessors", []).append(accessor)
    return len(gltf["accessors"]) - 1


# ---- 世界变换（用于把“世界切向铰链轴”换算到节点局部空间） -----------------

def mat_identity():
    return [[1.0 if i == j else 0.0 for j in range(4)] for i in range(4)]


def mat_mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]


def quat_to_mat(q):
    x, y, z, w = q
    xx, yy, zz = x * x, y * y, z * z
    xy, xz, yz = x * y, x * z, y * z
    wx, wy, wz = w * x, w * y, w * z
    return [
        [1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy), 0.0],
        [2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx), 0.0],
        [2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy), 0.0],
        [0.0, 0.0, 0.0, 1.0],
    ]


def local_mat(n: dict):
    if "matrix" in n:
        m = n["matrix"]
        return [[m[0], m[4], m[8], m[12]],
                [m[1], m[5], m[9], m[13]],
                [m[2], m[6], m[10], m[14]],
                [m[3], m[7], m[11], m[15]]]
    t = n.get("translation", [0.0, 0.0, 0.0])
    r = quat_to_mat(n.get("rotation", [0.0, 0.0, 0.0, 1.0]))
    s = n.get("scale", [1.0, 1.0, 1.0])
    for i in range(3):
        for j in range(3):
            r[i][j] *= s[j]
    r[0][3], r[1][3], r[2][3] = t
    return r


class SceneGraph:
    def __init__(self, gltf: dict):
        self.nodes = gltf["nodes"]
        self.parents = {}
        for i, n in enumerate(self.nodes):
            for c in n.get("children", []):
                self.parents[c] = i

    def world_mat(self, i: int):
        m = local_mat(self.nodes[i])
        while i in self.parents:
            i = self.parents[i]
            m = mat_mul(local_mat(self.nodes[i]), m)
        return m

    def world_rotation(self, i: int):
        """世界矩阵里的旋转部分（列向量归一化，去掉缩放）。"""
        m = self.world_mat(i)
        cols = []
        for j in range(3):
            v = (m[0][j], m[1][j], m[2][j])
            n = math.sqrt(sum(c * c for c in v)) or 1.0
            cols.append(tuple(c / n for c in v))
        # 转成四元数
        (m00, m10, m20), (m01, m11, m21), (m02, m12, m22) = cols
        tr = m00 + m11 + m22
        if tr > 0:
            s = math.sqrt(tr + 1.0) * 2
            w = 0.25 * s
            x = (m21 - m12) / s
            y = (m02 - m20) / s
            z = (m10 - m01) / s
        elif m00 > m11 and m00 > m22:
            s = math.sqrt(1.0 + m00 - m11 - m22) * 2
            w = (m21 - m12) / s
            x = 0.25 * s
            y = (m01 + m10) / s
            z = (m02 + m20) / s
        elif m11 > m22:
            s = math.sqrt(1.0 + m11 - m00 - m22) * 2
            w = (m02 - m20) / s
            x = (m01 + m10) / s
            y = 0.25 * s
            z = (m12 + m21) / s
        else:
            s = math.sqrt(1.0 + m22 - m00 - m11) * 2
            w = (m10 - m01) / s
            x = (m02 + m20) / s
            y = (m12 + m21) / s
            z = 0.25 * s
        return q_norm((x, y, z, w))


def mesh_world_center(gltf: dict, bin_chunk: bytes, node_index: int, sg: SceneGraph):
    """节点自带 mesh 的包围盒中心（世界坐标）。"""
    node = gltf["nodes"][node_index]
    if "mesh" not in node:
        return None
    prim = gltf["meshes"][node["mesh"]]["primitives"][0]
    a = gltf["accessors"][prim["attributes"]["POSITION"]]
    v = gltf["bufferViews"][a["bufferView"]]
    start = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = v.get("byteStride") or 12
    m = sg.world_mat(node_index)
    mn = [1e30] * 3
    mx = [-1e30] * 3
    for k in range(a["count"]):
        x, y, z = struct.unpack_from("<fff", bin_chunk, start + k * stride)
        for r in range(3):
            val = m[r][0] * x + m[r][1] * y + m[r][2] * z + m[r][3]
            mn[r] = min(mn[r], val)
            mx[r] = max(mx[r], val)
    return tuple((mn[i] + mx[i]) / 2 for i in range(3))


# ---- 目标节点与铰链轴 ------------------------------------------------------

def find_node(gltf, name_pattern, parent_name=None):
    rx = re.compile(name_pattern)
    parents = {c: i for i, n in enumerate(gltf["nodes"]) for c in n.get("children", [])}
    for i, n in enumerate(gltf["nodes"]):
        if not rx.match(n.get("name") or ""):
            continue
        if parent_name is not None:
            p = parents.get(i)
            if p is None or gltf["nodes"][p].get("name") != parent_name:
                continue
        return i
    return None


def pose_targets(gltf, bin_chunk):
    """(节点索引, 角色, 局部铰链轴) —— 面板 h 用包围盒中心定径向，支撑臂 f 用自身位置。"""
    sg = SceneGraph(gltf)
    targets = []
    for i in range(1, 5):
        outer = find_node(gltf, rf"^energy-exchanger-h{i}$", "energy-exchanger")
        if outer is None:
            continue
        hinge = (gltf["nodes"][outer].get("children") or [None])[0]
        if hinge is None:
            continue
        center = mesh_world_center(gltf, bin_chunk, gltf["nodes"][hinge]["children"][0], sg)
        pivot = (sg.world_mat(hinge)[0][3], sg.world_mat(hinge)[1][3], sg.world_mat(hinge)[2][3])
        radial = (center[0] - 0, 0.0, center[2] - 0)
        n = math.hypot(radial[0], radial[2]) or 1.0
        radial = (radial[0] / n, 0.0, radial[2] / n)
        axis_world = (radial[2], 0.0, -radial[0])  # up × radial
        rw = sg.world_rotation(hinge)
        axis_local = q_rotate(q_inv(rw), axis_world)
        targets.append((hinge, "h", axis_local))

        f = find_node(gltf, rf"^energy-exchanger-f{i}$")
        if f is not None:
            m = sg.world_mat(f)
            p = (m[0][3], m[1][3], m[2][3])
            n = math.hypot(p[0], p[2]) or 1.0
            radial = (p[0] / n, 0.0, p[2] / n)
            axis_world = (radial[2], 0.0, -radial[0])
            rw = sg.world_rotation(f)
            axis_local = q_rotate(q_inv(rw), axis_world)
            targets.append((f, "f", axis_local))
    return targets


# ---- 时间轴 ----------------------------------------------------------------

def smoothstep(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def build_pose_segments():
    """hold / transition 交替的片段表。"""
    segs = []
    n = len(POSE_STATES)
    for i, st in enumerate(POSE_STATES):
        segs.append(("hold", i, st["hold"], i))
        nxt = (i + 1) % n
        segs.append(("move", i, POSE_TRANSITION, nxt))
    return segs


def sample_pose_angles(segments_times, t: float):
    """t 时刻各角色的角度（在片段间用 smoothstep 插值）。"""
    for (start, kind, dur, a, b) in segments_times:
        if t <= start + dur + 1e-9:
            if kind == "hold":
                return POSE_STATES[a]
            k = smoothstep((t - start) / dur)
            sa, sb = POSE_STATES[a], POSE_STATES[b]
            return {
                "h": sa["h"] + (sb["h"] - sa["h"]) * k,
                "f": sa["f"] + (sb["f"] - sa["f"]) * k,
            }
    return POSE_STATES[-1]


def build_pose(gltf, bin_chunk, fps: float):
    targets = pose_targets(gltf, bin_chunk)
    if not targets:
        raise SystemExit("没找到可动的节点（h/f 组），检查模型命名")

    segments = build_pose_segments()
    segments_times = []
    clock = 0.0
    for kind, a, dur, b in segments:
        segments_times.append((clock, kind, dur, a, b))
        clock += dur
    duration = clock

    frames = int(round(duration * fps)) + 1
    times = [duration * i / (frames - 1) for i in range(frames)]

    blob = bytearray(bin_chunk)
    time_acc = add_accessor(gltf, blob, array("f", times), frames, "SCALAR", minmax=([0.0], [duration]))

    samplers = []
    channels = []
    for node_index, role, axis_local in targets:
        base = tuple(gltf["nodes"][node_index].get("rotation", (0.0, 0.0, 0.0, 1.0)))
        quats = array("f")
        prev = None
        for t in times:
            state = sample_pose_angles(segments_times, t)
            q = q_norm(q_mul(base, q_axis(axis_local, math.radians(state[role]))))
            if prev is not None and sum(x * y for x, y in zip(prev, q)) < 0:
                q = tuple(-v for v in q)
            prev = q
            quats.extend(q)

        out_acc = add_accessor(gltf, blob, quats, frames, "VEC4")
        samplers.append({"input": time_acc, "output": out_acc, "interpolation": "LINEAR"})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": node_index, "path": "rotation"}})

    gltf.setdefault("animations", []).append(
        {"name": ANIMATION_NAME, "samplers": samplers, "channels": channels}
    )
    gltf["buffers"][0]["byteLength"] = len(blob)
    print(f"pose: {len(targets)} 条轨道, {duration:.1f}s, 状态 {[s['name'] for s in POSE_STATES]}")
    return bytes(blob)


# ---- loop 模式（保留原来那套） ---------------------------------------------

def build_loop(gltf, bin_chunk, duration: float, fps: float):
    matched = []
    names = [(i, n.get("name") or "") for i, n in enumerate(gltf.get("nodes", []))]
    for pattern, turns in SPIN_GROUPS:
        rx = re.compile(pattern)
        for i, name in names:
            if rx.match(name):
                matched.append((i, "spin", {"turns": turns}))
    for pattern, amp, axis, phase_step in SWING_GROUPS:
        rx = re.compile(pattern)
        hits = [i for i, name in names if rx.match(name)]
        for order, i in enumerate(hits):
            matched.append((i, "swing", {"amp": amp, "axis": axis, "phase": math.radians(phase_step * order)}))

    frames = int(round(duration * fps)) + 1
    times = [duration * i / (frames - 1) for i in range(frames)]
    blob = bytearray(bin_chunk)
    time_acc = add_accessor(gltf, blob, array("f", times), frames, "SCALAR", minmax=([0.0], [duration]))

    samplers = []
    channels = []
    for node_index, kind, params in matched:
        base = tuple(gltf["nodes"][node_index].get("rotation", (0.0, 0.0, 0.0, 1.0)))
        quats = array("f")
        prev = None
        for t in times:
            if kind == "spin":
                delta = q_axis("Y", 2.0 * math.pi * params["turns"] * (t / duration))
            else:
                angle = math.radians(params["amp"]) * math.sin(2.0 * math.pi * t / duration + params["phase"])
                delta = q_axis(params["axis"], angle)
            q = q_norm(q_mul(base, delta))
            if prev is not None and sum(x * y for x, y in zip(prev, q)) < 0:
                q = tuple(-v for v in q)
            prev = q
            quats.extend(q)
        out_acc = add_accessor(gltf, blob, quats, frames, "VEC4")
        samplers.append({"input": time_acc, "output": out_acc, "interpolation": "LINEAR"})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": node_index, "path": "rotation"}})

    gltf.setdefault("animations", []).append(
        {"name": "EnergyExchangerIdle", "samplers": samplers, "channels": channels}
    )
    gltf["buffers"][0]["byteLength"] = len(blob)
    return bytes(blob)


def write_glb(path: Path, gltf: dict, bin_chunk: bytes) -> None:
    json_bytes = json.dumps(gltf, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    json_bytes += b" " * ((4 - len(json_bytes) % 4) % 4)
    bin_bytes = bin_chunk + b"\x00" * ((4 - len(bin_chunk) % 4) % 4)
    total = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    out = bytearray()
    out += struct.pack("<III", GLB_MAGIC, 2, total)
    out += struct.pack("<II", len(json_bytes), CHUNK_JSON)
    out += json_bytes
    out += struct.pack("<II", len(bin_bytes), CHUNK_BIN)
    out += bin_bytes
    path.write_bytes(out)


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(description="给 GLB 追加节点动画（刚体铰链，三形态或呼吸循环）")
    parser.add_argument("glb", type=Path, help="输入的 .glb")
    parser.add_argument("-o", "--out", type=Path, default=None, help="输出 .glb")
    parser.add_argument("--mode", choices=["pose", "loop"], default="pose", help="pose=三形态，loop=呼吸摆动")
    parser.add_argument("--fps", type=float, default=POSE_FPS, help="关键帧密度")
    args = parser.parse_args(argv)

    if not args.glb.is_file():
        print(f"找不到文件：{args.glb}", file=sys.stderr)
        return 1

    out_path = args.out or args.glb.with_name(args.glb.stem + "-animated.glb")
    gltf, bin_chunk = read_glb(args.glb)
    if args.mode == "pose":
        new_bin = build_pose(gltf, bin_chunk, args.fps)
    else:
        new_bin = build_loop(gltf, bin_chunk, LOOP_DURATION, args.fps)
    write_glb(out_path, gltf, new_bin)

    anim = gltf["animations"][-1]
    print(f"完成：{out_path}  ({anim['name']!r}, {len(anim['channels'])} 条轨道)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
