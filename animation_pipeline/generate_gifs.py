#!/usr/bin/env python3
"""
Guha Fitness - Exercise Frame Animation Generator

Scans an exercise dataset directory (supporting SVG, JPG, JPEG, PNG, and WEBP),
detects chronological frame ordering across diverse naming conventions, renders
uniform aspect-preserved frames, and generates smoothly looping ping-pong GIFs
(Frame 1 -> Frame 2 -> Frame 3 -> Frame 2 -> [loop back to Frame 1]).
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import math
import os
import re
import sys
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

SUPPORTED_RASTER_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
SUPPORTED_VECTOR_EXTS = {".svg"}
SUPPORTED_EXTS = SUPPORTED_RASTER_EXTS | SUPPORTED_VECTOR_EXTS
IGNORED_FILES = {".ds_store", "thumbs.db", "desktop.ini"}

SEMANTIC_STAGE_RANK = {
    "start": 0,
    "begin": 0,
    "beginning": 0,
    "init": 0,
    "initial": 0,
    "ready": 0,
    "prep": 0,
    "setup": 0,
    "first": 0,
    "mid": 1,
    "middle": 1,
    "half": 1,
    "halfway": 1,
    "peak": 1,
    "hold": 1,
    "apex": 1,
    "second": 1,
    "end": 2,
    "finish": 2,
    "final": 2,
    "complete": 2,
    "third": 2,
    "last": 2,
}

SVG_TOKEN_RE = re.compile(
    r"[MmLlHhVvCcSsQqTtZz]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?"
)


def hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(c * 2 for c in cleaned)
    if len(cleaned) != 6:
        raise ValueError(f"Invalid hex color: {hex_color}")
    return int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16)


def natural_sort_key(path: Path) -> list[Any]:
    parts = re.split(r"(\d+)", path.stem.lower())
    return [int(p) if p.isdigit() else p for p in parts]


def semantic_sort_key(path: Path) -> tuple[int, list[Any]] | None:
    tokens = [t for t in re.split(r"[^a-z0-9]+", path.stem.lower()) if t]
    for tok in tokens:
        if tok in SEMANTIC_STAGE_RANK:
            return (SEMANTIC_STAGE_RANK[tok], natural_sort_key(path))
    return None


def sort_frames_chronologically(frame_paths: list[Path]) -> list[Path]:
    """
    Order 3 frames chronologically across numeric or semantic naming conventions.
    Numeric natural sorting takes precedence if stems contain differing numbers;
    otherwise semantic stage words (start/mid/end) are used, falling back to
    natural alphanumeric order.
    """
    has_numbers = [bool(re.search(r"\d+", p.stem)) for p in frame_paths]
    if all(has_numbers):
        return sorted(frame_paths, key=natural_sort_key)

    semantic_keys = [semantic_sort_key(p) for p in frame_paths]
    if all(k is not None for k in semantic_keys) and len({k[0] for k in semantic_keys}) == len(frame_paths):
        return [p for _, p in sorted(zip(semantic_keys, frame_paths), key=lambda pair: pair[0])]

    return sorted(frame_paths, key=natural_sort_key)


def _parse_svg_transform(transform_str: str) -> np.ndarray:
    mat = np.eye(3, dtype=np.float64)
    if not transform_str:
        return mat
    for kind, args_str in re.findall(r"(translate|scale|matrix|rotate)\s*\(([^)]*)\)", transform_str):
        nums = [
            float(x)
            for x in re.findall(r"[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?", args_str)
        ]
        m = np.eye(3, dtype=np.float64)
        if kind == "translate":
            tx = nums[0] if len(nums) > 0 else 0.0
            ty = nums[1] if len(nums) > 1 else 0.0
            m[0, 2], m[1, 2] = tx, ty
        elif kind == "scale":
            sx = nums[0] if len(nums) > 0 else 1.0
            sy = nums[1] if len(nums) > 1 else sx
            m[0, 0], m[1, 1] = sx, sy
        elif kind == "matrix" and len(nums) == 6:
            a, b, c, d, e, f = nums
            m = np.array([[a, c, e], [b, d, f], [0.0, 0.0, 1.0]], dtype=np.float64)
        elif kind == "rotate" and len(nums) >= 1:
            ang = math.radians(nums[0])
            ca, sa = math.cos(ang), math.sin(ang)
            if len(nums) == 3:
                cx, cy = nums[1], nums[2]
                t1 = np.array([[1, 0, cx], [0, 1, cy], [0, 0, 1]], dtype=np.float64)
                r = np.array([[ca, -sa, 0], [sa, ca, 0], [0, 0, 1]], dtype=np.float64)
                t2 = np.array([[1, 0, -cx], [0, 1, -cy], [0, 0, 1]], dtype=np.float64)
                m = t1 @ r @ t2
            else:
                m = np.array([[ca, -sa, 0], [sa, ca, 0], [0, 0, 1]], dtype=np.float64)
        mat = mat @ m
    return mat


def _cubic_bezier_points(p0: np.ndarray, p1: np.ndarray, p2: np.ndarray, p3: np.ndarray, steps: int = 8) -> np.ndarray:
    ts = np.linspace(0.0, 1.0, steps + 1)[1:]
    omt = 1.0 - ts
    return (
        (omt ** 3)[:, None] * p0
        + (3.0 * (omt ** 2) * ts)[:, None] * p1
        + (3.0 * omt * (ts ** 2))[:, None] * p2
        + (ts ** 3)[:, None] * p3
    )


def _quad_bezier_points(p0: np.ndarray, p1: np.ndarray, p2: np.ndarray, steps: int = 6) -> np.ndarray:
    ts = np.linspace(0.0, 1.0, steps + 1)[1:]
    omt = 1.0 - ts
    return (
        (omt ** 2)[:, None] * p0
        + (2.0 * omt * ts)[:, None] * p1
        + (ts ** 2)[:, None] * p2
    )


def _parse_svg_path(d: str) -> list[np.ndarray]:
    tokens = SVG_TOKEN_RE.findall(d)
    subpaths: list[np.ndarray] = []
    cur = np.array([0.0, 0.0])
    start = np.array([0.0, 0.0])
    current_poly: list[np.ndarray] = []
    i = 0
    cmd: str | None = None
    last_cubic_ctrl: np.ndarray | None = None
    last_quad_ctrl: np.ndarray | None = None

    while i < len(tokens):
        tok = tokens[i]
        if len(tok) == 1 and tok.isalpha():
            cmd = tok
            i += 1
            if cmd in ("Z", "z"):
                if current_poly:
                    subpaths.append(np.array(current_poly, dtype=np.float64))
                    current_poly = []
                cur = start.copy()
                last_cubic_ctrl = None
                last_quad_ctrl = None
                continue
        if cmd is None:
            break

        if cmd in ("M", "m"):
            if current_poly:
                subpaths.append(np.array(current_poly, dtype=np.float64))
                current_poly = []
            x, y = float(tokens[i]), float(tokens[i + 1])
            i += 2
            cur = np.array([x, y]) if cmd == "M" else cur + np.array([x, y])
            start = cur.copy()
            current_poly.append(cur.copy())
            cmd = "L" if cmd == "M" else "l"
            last_cubic_ctrl = None
            last_quad_ctrl = None
        elif cmd in ("L", "l"):
            x, y = float(tokens[i]), float(tokens[i + 1])
            i += 2
            cur = np.array([x, y]) if cmd == "L" else cur + np.array([x, y])
            current_poly.append(cur.copy())
            last_cubic_ctrl = None
            last_quad_ctrl = None
        elif cmd in ("H", "h"):
            x = float(tokens[i])
            i += 1
            cur = np.array([x, cur[1]]) if cmd == "H" else np.array([cur[0] + x, cur[1]])
            current_poly.append(cur.copy())
            last_cubic_ctrl = None
            last_quad_ctrl = None
        elif cmd in ("V", "v"):
            y = float(tokens[i])
            i += 1
            cur = np.array([cur[0], y]) if cmd == "V" else np.array([cur[0], cur[1] + y])
            current_poly.append(cur.copy())
            last_cubic_ctrl = None
            last_quad_ctrl = None
        elif cmd in ("C", "c"):
            x1, y1, x2, y2, x3, y3 = map(float, tokens[i : i + 6])
            i += 6
            p1 = np.array([x1, y1]) if cmd == "C" else cur + np.array([x1, y1])
            p2 = np.array([x2, y2]) if cmd == "C" else cur + np.array([x2, y2])
            p3 = np.array([x3, y3]) if cmd == "C" else cur + np.array([x3, y3])
            current_poly.extend(_cubic_bezier_points(cur, p1, p2, p3))
            cur = p3
            last_cubic_ctrl = p2
            last_quad_ctrl = None
        elif cmd in ("S", "s"):
            x2, y2, x3, y3 = map(float, tokens[i : i + 4])
            i += 4
            p1 = (2.0 * cur - last_cubic_ctrl) if last_cubic_ctrl is not None else cur.copy()
            p2 = np.array([x2, y2]) if cmd == "S" else cur + np.array([x2, y2])
            p3 = np.array([x3, y3]) if cmd == "S" else cur + np.array([x3, y3])
            current_poly.extend(_cubic_bezier_points(cur, p1, p2, p3))
            cur = p3
            last_cubic_ctrl = p2
            last_quad_ctrl = None
        elif cmd in ("Q", "q"):
            x1, y1, x2, y2 = map(float, tokens[i : i + 4])
            i += 4
            p1 = np.array([x1, y1]) if cmd == "Q" else cur + np.array([x1, y1])
            p2 = np.array([x2, y2]) if cmd == "Q" else cur + np.array([x2, y2])
            current_poly.extend(_quad_bezier_points(cur, p1, p2))
            cur = p2
            last_quad_ctrl = p1
            last_cubic_ctrl = None
        elif cmd in ("T", "t"):
            x2, y2 = map(float, tokens[i : i + 2])
            i += 2
            p1 = (2.0 * cur - last_quad_ctrl) if last_quad_ctrl is not None else cur.copy()
            p2 = np.array([x2, y2]) if cmd == "T" else cur + np.array([x2, y2])
            current_poly.extend(_quad_bezier_points(cur, p1, p2))
            cur = p2
            last_quad_ctrl = p1
            last_cubic_ctrl = None
        else:
            raise ValueError(f"Unsupported SVG path command: {cmd}")

    if current_poly:
        subpaths.append(np.array(current_poly, dtype=np.float64))
    return subpaths


def render_svg_frame(
    svg_path: Path,
    canvas_size: int = 480,
    bg_rgb: tuple[int, int, int] = (24, 27, 32),
    default_fg_rgb: tuple[int, int, int] = (244, 242, 237),
    supersample: int = 2,
) -> Image.Image:
    """Rasterize a vector SVG file onto a uniform square canvas preserving aspect ratio."""
    try:
        tree = ET.parse(svg_path)
    except ET.ParseError as exc:
        raise ValueError(f"Corrupted or invalid SVG '{svg_path.name}': {exc}") from exc

    root = tree.getroot()
    vb_str = root.attrib.get("viewBox")
    if vb_str:
        parts = [float(v) for v in vb_str.replace(",", " ").split()]
        if len(parts) != 4 or parts[2] <= 0 or parts[3] <= 0:
            raise ValueError(f"Invalid viewBox in '{svg_path.name}': {vb_str}")
        vx, vy, vw, vh = parts
    else:
        w_str = re.sub(r"[a-zA-Z]+$", "", root.attrib.get("width", "627"))
        h_str = re.sub(r"[a-zA-Z]+$", "", root.attrib.get("height", "627"))
        vx, vy, vw, vh = 0.0, 0.0, float(w_str), float(h_str)

    render_size = canvas_size * supersample
    scale = min(render_size / vw, render_size / vh)
    ox = (render_size - vw * scale) / 2.0 - vx * scale
    oy = (render_size - vh * scale) / 2.0 - vy * scale

    canvas = np.zeros((render_size, render_size, 3), dtype=np.float32)
    canvas[:, :] = np.array(bg_rgb, dtype=np.float32)
    has_paths = False

    def walk(node: ET.Element, parent_mat: np.ndarray, inherited_fill: str | None) -> None:
        nonlocal has_paths
        mat = parent_mat @ _parse_svg_transform(node.attrib.get("transform", ""))
        fill_attr = node.attrib.get("fill", inherited_fill)
        tag = node.tag.split("}")[-1]
        if tag == "path" and "d" in node.attrib and fill_attr != "none":
            has_paths = True
            fg = hex_to_rgb(fill_attr) if (fill_attr and fill_attr.startswith("#")) else default_fg_rgb
            polys: list[np.ndarray] = []
            for poly in _parse_svg_path(node.attrib["d"]):
                if len(poly) < 3:
                    continue
                ones = np.ones((len(poly), 1), dtype=np.float64)
                tr = (np.hstack([poly, ones]) @ mat.T)[:, :2]
                tr[:, 0] = tr[:, 0] * scale + ox
                tr[:, 1] = tr[:, 1] * scale + oy
                polys.append(np.round(tr).astype(np.int32))
            if polys:
                mask = np.zeros((render_size, render_size), dtype=np.uint8)
                cv2.fillPoly(mask, polys, 255)
                alpha = (mask.astype(np.float32) / 255.0)[:, :, None]
                fg_arr = np.array(fg, dtype=np.float32)
                canvas[:] = canvas * (1.0 - alpha) + fg_arr * alpha
        for child in node:
            walk(child, mat, fill_attr)

    walk(root, np.eye(3, dtype=np.float64), None)
    if not has_paths:
        raise ValueError(f"SVG '{svg_path.name}' contains no drawable path geometry.")

    if supersample > 1:
        resized = cv2.resize(canvas, (canvas_size, canvas_size), interpolation=cv2.INTER_AREA)
    else:
        resized = canvas
    return Image.fromarray(np.clip(resized, 0, 255).astype(np.uint8), mode="RGB")


def render_raster_frame(
    img_path: Path,
    canvas_size: int = 480,
    bg_rgb: tuple[int, int, int] = (24, 27, 32),
) -> Image.Image:
    """Load JPG/JPEG/PNG/WEBP safely, preserve aspect ratio with contain fit onto canvas."""
    try:
        with Image.open(img_path) as raw:
            raw.load()
            img = ImageOps.exif_transpose(raw)
            if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                rgba = img.convert("RGBA")
                bg = Image.new("RGBA", rgba.size, (*bg_rgb, 255))
                img = Image.alpha_composite(bg, rgba).convert("RGB")
            else:
                img = img.convert("RGB")
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ValueError(f"Corrupted or unreadable image '{img_path.name}': {exc}") from exc

    w, h = img.size
    if w <= 0 or h <= 0:
        raise ValueError(f"Invalid image dimensions for '{img_path.name}': {w}x{h}")

    scale = min(canvas_size / w, canvas_size / h)
    new_w = max(1, round(w * scale))
    new_h = max(1, round(h * scale))
    resized = img.resize((new_w, new_h), Image.Resampling.LANCZOS)

    canvas = Image.new("RGB", (canvas_size, canvas_size), bg_rgb)
    offset_x = (canvas_size - new_w) // 2
    offset_y = (canvas_size - new_h) // 2
    canvas.paste(resized, (offset_x, offset_y))
    return canvas


def load_frame(
    frame_path: Path,
    canvas_size: int,
    bg_rgb: tuple[int, int, int],
) -> Image.Image:
    ext = frame_path.suffix.lower()
    if ext in SUPPORTED_VECTOR_EXTS:
        return render_svg_frame(frame_path, canvas_size=canvas_size, bg_rgb=bg_rgb)
    if ext in SUPPORTED_RASTER_EXTS:
        return render_raster_frame(frame_path, canvas_size=canvas_size, bg_rgb=bg_rgb)
    raise ValueError(f"Unsupported frame format '{ext}' in '{frame_path.name}'")


@dataclass
class ExerciseResult:
    folder: str
    status: str  # "ok" | "skipped" | "error"
    source_frames: list[str]
    output_gif: str | None = None
    file_size_bytes: int = 0
    width: int = 0
    height: int = 0
    frame_duration_ms: int = 450
    sequence: list[int] | None = None
    error: str | None = None
    warnings: list[str] | None = None


def inspect_exercise_folder(folder_path: Path) -> tuple[list[Path], list[str], str | None]:
    """
    Scan a single exercise folder and validate its contents.
    Returns (ordered_valid_frames, warnings, error_message).
    """
    if not folder_path.is_dir():
        return [], [], "Not a directory"

    valid_frames: list[Path] = []
    unsupported_files: list[str] = []

    for entry in sorted(folder_path.iterdir()):
        if not entry.is_file():
            continue
        if entry.name.lower() in IGNORED_FILES or entry.name.startswith("."):
            continue
        ext = entry.suffix.lower()
        if ext in SUPPORTED_EXTS:
            valid_frames.append(entry)
        else:
            unsupported_files.append(entry.name)

    warnings: list[str] = []
    if unsupported_files:
        warnings.append(
            f"Unsupported file(s) ignored: {', '.join(unsupported_files)} "
            f"(supported: {', '.join(sorted(SUPPORTED_EXTS))})"
        )

    if len(valid_frames) == 0:
        if unsupported_files:
            return [], warnings, (
                f"No supported image frames found. Unsupported files: {', '.join(unsupported_files)}"
            )
        return [], warnings, "Folder is empty (expected 3 image frames)."

    if len(valid_frames) != 3:
        return [], warnings, (
            f"Expected exactly 3 image frames, found {len(valid_frames)}: "
            f"{[f.name for f in valid_frames]}"
        )

    ordered = sort_frames_chronologically(valid_frames)
    return ordered, warnings, None


def process_one_exercise(task: tuple[str, str, int, int, tuple[int, int, int], bool]) -> ExerciseResult:
    folder_str, out_root_str, canvas_size, duration_ms, bg_rgb, force = task
    folder_path = Path(folder_str)
    out_root = Path(out_root_str)
    folder_name = folder_path.name

    ordered_frames, warnings, inspect_err = inspect_exercise_folder(folder_path)
    if inspect_err:
        return ExerciseResult(
            folder=folder_name,
            status="error",
            source_frames=[p.name for p in ordered_frames],
            error=inspect_err,
            warnings=warnings or None,
        )

    out_dir = out_root / folder_name
    out_gif = out_dir / "animation.gif"
    sequence_indices = [0, 1, 2, 1]

    if out_gif.exists() and not force and out_gif.stat().st_size > 0:
        return ExerciseResult(
            folder=folder_name,
            status="ok",
            source_frames=[p.name for p in ordered_frames],
            output_gif=str(out_gif),
            file_size_bytes=out_gif.stat().st_size,
            width=canvas_size,
            height=canvas_size,
            frame_duration_ms=duration_ms,
            sequence=sequence_indices,
            warnings=warnings or None,
        )

    try:
        rendered = [
            load_frame(fp, canvas_size=canvas_size, bg_rgb=bg_rgb)
            for fp in ordered_frames
        ]
        # Ping-pong sequence: Frame 1 -> Frame 2 -> Frame 3 -> Frame 2 -> (loops to Frame 1)
        gif_frames = [rendered[idx] for idx in sequence_indices]
        quantized = [
            frame.quantize(colors=64, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
            for frame in gif_frames
        ]

        out_dir.mkdir(parents=True, exist_ok=True)
        tmp_gif = out_dir / ".animation.tmp.gif"
        quantized[0].save(
            tmp_gif,
            format="GIF",
            save_all=True,
            append_images=quantized[1:],
            duration=duration_ms,
            loop=0,
            optimize=True,
            disposal=2,
        )
        os.replace(tmp_gif, out_gif)

        return ExerciseResult(
            folder=folder_name,
            status="ok",
            source_frames=[p.name for p in ordered_frames],
            output_gif=str(out_gif),
            file_size_bytes=out_gif.stat().st_size,
            width=canvas_size,
            height=canvas_size,
            frame_duration_ms=duration_ms,
            sequence=sequence_indices,
            warnings=warnings or None,
        )
    except Exception as exc:
        return ExerciseResult(
            folder=folder_name,
            status="error",
            source_frames=[p.name for p in ordered_frames],
            error=str(exc),
            warnings=warnings or None,
        )


def derive_difficulty(exercise: dict[str, Any]) -> str:
    """
    Deterministically derive difficulty ('Beginner', 'Intermediate', 'Advanced')
    when the source catalog does not provide an explicit difficulty field.
    """
    if exercise.get("difficulty"):
        return str(exercise["difficulty"]).title()

    equipment = (exercise.get("equipment") or "").lower()
    pattern = (exercise.get("movementPattern") or "").lower()
    name = (exercise.get("name") or "").lower()

    if any(k in name for k in ("one arm", "single leg", "pistol", "muscle up", "handstand", "planche", "plyo", "olympic", "snatch", "clean")):
        return "Advanced"
    if equipment in ("barbell", "olympic barbell", "kettlebell", "weighted", "ez barbell", "tire", "rope", "sled machine"):
        return "Intermediate"
    if equipment in ("body weight", "band", "resistance band", "assisted", "stability ball", "roller") and pattern not in ("plyometric", "power"):
        return "Beginner"
    if equipment in ("leverage machine", "cable", "smith machine", "dumbbell"):
        return "Intermediate"
    return "Beginner"


def build_frontend_catalog(
    results: list[ExerciseResult],
    dataset_root: Path,
    output_root: Path,
    catalog_json_path: Path | None,
    manifest_out_path: Path,
    duration_ms: int,
) -> dict[str, Any]:
    """Combine generated GIF results with optional exercises.json metadata for the frontend."""
    by_folder = {r.folder: r for r in results}
    catalog_records: list[dict[str, Any]] = []
    matched_folders: set[str] = set()

    if catalog_json_path and catalog_json_path.exists():
        raw_catalog = json.loads(catalog_json_path.read_text(encoding="utf-8"))
        for ex in raw_catalog:
            ex_id = str(ex["id"])
            res = by_folder.get(ex_id)
            if res:
                matched_folders.add(ex_id)
            gif_rel = (
                f"../{output_root.as_posix().rstrip('/')}/{ex_id}/animation.gif"
                if (res and res.status == "ok")
                else None
            )
            source_frames_rel = (
                [f"../{dataset_root.as_posix().rstrip('/')}/{ex_id}/{fn}" for fn in res.source_frames]
                if res and res.source_frames
                else []
            )
            catalog_records.append({
                "id": ex_id,
                "name": ex.get("name", ex_id),
                "bodyPart": ex.get("bodyPart", "general"),
                "equipment": ex.get("equipment", "body weight"),
                "target": ex.get("target", "full body"),
                "secondaryMuscles": ex.get("secondaryMuscles", []),
                "movementPattern": ex.get("movementPattern", "general"),
                "difficulty": derive_difficulty(ex),
                "instructions": ex.get("instructions", []),
                "mediaStatus": "animated-gif" if gif_rel else ex.get("mediaStatus", "instructions-only"),
                "gifUrl": gif_rel,
                "sourceFrames": source_frames_rel,
                "frameDurationMs": duration_ms,
                "sequence": [0, 1, 2, 1],
                "error": res.error if (res and res.status == "error") else None,
            })

    # Include any dataset folders not present in exercises.json (custom datasets)
    for folder, res in sorted(by_folder.items()):
        if folder in matched_folders:
            continue
        gif_rel = (
            f"../{output_root.as_posix().rstrip('/')}/{folder}/animation.gif"
            if res.status == "ok"
            else None
        )
        source_frames_rel = [
            f"../{dataset_root.as_posix().rstrip('/')}/{folder}/{fn}"
            for fn in res.source_frames
        ]
        catalog_records.append({
            "id": folder,
            "name": folder.replace("_", " ").replace("-", " "),
            "bodyPart": "full body",
            "equipment": "body weight",
            "target": "general",
            "secondaryMuscles": [],
            "movementPattern": "general",
            "difficulty": "Beginner",
            "instructions": [
                "Start in controlled form at Frame 1.",
                "Transition smoothly through Frame 2 to peak extension/contraction at Frame 3.",
                "Return steadily through Frame 2 back to Frame 1.",
            ],
            "mediaStatus": "animated-gif" if gif_rel else "error",
            "gifUrl": gif_rel,
            "sourceFrames": source_frames_rel,
            "frameDurationMs": duration_ms,
            "sequence": [0, 1, 2, 1],
            "error": res.error if res.status == "error" else None,
        })

    ok_count = sum(1 for r in results if r.status == "ok")
    err_count = sum(1 for r in results if r.status == "error")
    total_bytes = sum(r.file_size_bytes for r in results if r.status == "ok")

    manifest = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "datasetDir": dataset_root.as_posix(),
        "outputDir": output_root.as_posix(),
        "frameDurationMs": duration_ms,
        "sequence": [0, 1, 2, 1],
        "stats": {
            "totalFoldersScanned": len(results),
            "generatedCount": ok_count,
            "errorCount": err_count,
            "catalogExerciseCount": len(catalog_records),
            "totalGifBytes": total_bytes,
        },
        "errors": [asdict(r) for r in results if r.status == "error"],
        "exercises": catalog_records,
    }

    manifest_out_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_out_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def run_batch(
    dataset_dir: Path,
    output_dir: Path,
    catalog_json: Path | None,
    manifest_path: Path,
    size: int = 480,
    duration_ms: int = 450,
    bg_color: str = "#181b20",
    workers: int | None = None,
    force: bool = False,
    limit: int | None = None,
    quiet: bool = False,
) -> dict[str, Any]:
    if not dataset_dir.exists() or not dataset_dir.is_dir():
        raise FileNotFoundError(f"Dataset directory not found: {dataset_dir}")

    bg_rgb = hex_to_rgb(bg_color)
    folders = sorted(p for p in dataset_dir.iterdir() if p.is_dir() and not p.name.startswith("."))
    if limit is not None:
        folders = folders[:limit]

    total = len(folders)
    if not quiet:
        print(f"Scanning {total} exercise folders in '{dataset_dir}' (duration={duration_ms}ms, size={size}x{size})...")

    tasks = [
        (str(folder), str(output_dir), size, duration_ms, bg_rgb, force)
        for folder in folders
    ]

    results: list[ExerciseResult] = []
    max_workers = workers or min(8, max(1, (os.cpu_count() or 4)))
    t0 = time.perf_counter()

    if max_workers <= 1 or total <= 4:
        for idx, task in enumerate(tasks, 1):
            res = process_one_exercise(task)
            results.append(res)
            if not quiet and (idx % 50 == 0 or idx == total or res.status == "error"):
                pct = (idx / total * 100.0) if total else 100.0
                print(f"  [{idx}/{total} | {pct:5.1f}%] {res.folder}: {res.status}" + (f" ({res.error})" if res.error else ""))
    else:
        with concurrent.futures.ProcessPoolExecutor(max_workers=max_workers) as pool:
            for idx, res in enumerate(pool.map(process_one_exercise, tasks, chunksize=8), 1):
                results.append(res)
                if not quiet and (idx % 100 == 0 or idx == total or res.status == "error"):
                    pct = (idx / total * 100.0) if total else 100.0
                    print(f"  [{idx}/{total} | {pct:5.1f}%] {res.folder}: {res.status}" + (f" ({res.error})" if res.error else ""))

    elapsed = time.perf_counter() - t0
    manifest = build_frontend_catalog(
        results=results,
        dataset_root=dataset_dir,
        output_root=output_dir,
        catalog_json_path=catalog_json,
        manifest_out_path=manifest_path,
        duration_ms=duration_ms,
    )

    if not quiet:
        stats = manifest["stats"]
        mb = stats["totalGifBytes"] / (1024 * 1024)
        print(
            f"\nDone in {elapsed:.2f}s: {stats['generatedCount']}/{stats['totalFoldersScanned']} GIFs generated, "
            f"{stats['errorCount']} errors, total size {mb:.2f} MB.\n"
            f"Manifest saved to '{manifest_path}'."
        )
    return manifest


def default_dataset_path() -> Path:
    root_assets = Path("assets")
    return root_assets if root_assets.is_dir() else Path("flow-exercise-dataset/assets")


def default_catalog_path() -> Path:
    root_catalog = Path("data/exercises.json")
    return root_catalog if root_catalog.is_file() else Path("flow-exercise-dataset/data/exercises.json")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Guha Fitness batch exercise GIF generator")
    parser.add_argument("--dataset", type=Path, default=default_dataset_path(), help="Path to exercise dataset folders")
    parser.add_argument("--output", type=Path, default=Path("generated"), help="Output directory for generated GIFs")
    parser.add_argument("--catalog", type=Path, default=default_catalog_path(), help="Optional exercise metadata JSON")
    parser.add_argument("--manifest", type=Path, default=Path("generated/manifest.json"), help="Output manifest JSON path")
    parser.add_argument("--size", type=int, default=480, help="Square GIF canvas size in pixels (default: 480)")
    parser.add_argument("--duration", type=int, default=450, help="Frame duration in milliseconds (default: 450)")
    parser.add_argument("--bg", type=str, default="#181b20", help="Canvas background hex color (default: #181b20)")
    parser.add_argument("--workers", type=int, default=None, help="Worker processes for batch generation")
    parser.add_argument("--force", action="store_true", help="Regenerate GIFs even if they already exist")
    parser.add_argument("--limit", type=int, default=None, help="Only process the first N folders (for testing)")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    run_batch(
        dataset_dir=args.dataset,
        output_dir=args.output,
        catalog_json=args.catalog if args.catalog.exists() else None,
        manifest_path=args.manifest,
        size=args.size,
        duration_ms=args.duration,
        bg_color=args.bg,
        workers=args.workers,
        force=args.force,
        limit=args.limit,
    )
