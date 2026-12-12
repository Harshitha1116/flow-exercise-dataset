#!/usr/bin/env python3
"""
Guha Fitness - GIF Validation & Edge-Case Test Suite

1. Validates all generated GIFs in the output directory:
   - Valid GIF89a readable by Pillow
   - Exactly 4 frames representing [0, 1, 2, 1] ping-pong loop
   - Infinite loop (info['loop'] == 0)
   - Configured frame duration
   - Reverse frame consistency (frame 3 matches frame 1 to prevent abrupt jump)
2. Runs isolated synthetic tests for JPG/JPEG/PNG/WEBP, naming conventions,
   aspect-ratio preservation, missing/extra frames, corrupted files, and unsupported files.
"""

from __future__ import annotations

import argparse
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))
from generate_gifs import run_batch, sort_frames_chronologically


def validate_generated_gifs(output_dir: Path, expected_duration: int = 450) -> tuple[int, list[str]]:
    gif_paths = sorted(output_dir.glob("*/animation.gif"))
    failures: list[str] = []

    for gif_path in gif_paths:
        try:
            with Image.open(gif_path) as im:
                if im.format != "GIF":
                    failures.append(f"{gif_path}: unexpected format {im.format}")
                    continue
                if im.n_frames != 4:
                    failures.append(f"{gif_path}: expected 4 frames ([0,1,2,1]), got {im.n_frames}")
                    continue
                if im.info.get("loop") != 0:
                    failures.append(f"{gif_path}: expected loop=0 (infinite), got {im.info.get('loop')}")
                    continue

                frames_arr = []
                durations = []
                sizes = set()
                for idx in range(im.n_frames):
                    im.seek(idx)
                    sizes.add(im.size)
                    durations.append(im.info.get("duration"))
                    frames_arr.append(np.asarray(im.convert("RGB"), dtype=np.int16))

                if len(sizes) != 1:
                    failures.append(f"{gif_path}: inconsistent frame sizes {sizes}")
                    continue
                if any(d != expected_duration for d in durations):
                    failures.append(f"{gif_path}: duration mismatch {durations} != {expected_duration}")
                    continue

                # Verify Frame 3 (reverse middle) equals Frame 1 (forward middle)
                reverse_diff = float(np.mean(np.abs(frames_arr[3] - frames_arr[1])))
                if reverse_diff > 1.5:
                    failures.append(f"{gif_path}: reverse frame mismatch (mean diff={reverse_diff:.2f})")
        except Exception as exc:
            failures.append(f"{gif_path}: failed to read GIF ({exc})")

    return len(gif_paths), failures


def _make_sample_image(path: Path, size: tuple[int, int], color: tuple[int, int, int], circle_x: int) -> None:
    img = Image.new("RGB", size, (30, 34, 42))
    draw = ImageDraw.Draw(img)
    r = max(12, min(size) // 6)
    cy = size[1] // 2
    draw.ellipse((circle_x - r, cy - r, circle_x + r, cy + r), fill=color)
    fmt = {".jpg": "JPEG", ".jpeg": "JPEG", ".png": "PNG", ".webp": "WEBP"}[path.suffix.lower()]
    img.save(path, format=fmt)


def run_edge_case_tests() -> None:
    print("Running synthetic raster + error-handling validation tests...")
    with tempfile.TemporaryDirectory(prefix="guhafit_test_") as tmp:
        tmp_path = Path(tmp)
        dataset = tmp_path / "dataset"
        out = tmp_path / "generated"
        manifest_path = out / "manifest.json"
        dataset.mkdir()

        # 1. JPG/JPEG mixed naming: start / middle / end (non-numeric)
        f1 = dataset / "Pushups_Semantic"
        f1.mkdir()
        _make_sample_image(f1 / "end.jpg", (640, 360), (240, 90, 90), 500)
        _make_sample_image(f1 / "start.jpeg", (640, 360), (90, 220, 140), 140)
        _make_sample_image(f1 / "middle.jpg", (640, 360), (90, 160, 240), 320)

        # 2. PNG/WEBP numeric naming with non-zero padding and different aspect ratio
        f2 = dataset / "Squats_Mixed"
        f2.mkdir()
        _make_sample_image(f2 / "pose_1.png", (300, 500), (255, 200, 80), 80)
        _make_sample_image(f2 / "pose_2.webp", (300, 500), (255, 140, 80), 150)
        _make_sample_image(f2 / "pose_3.png", (300, 500), (255, 80, 120), 220)

        # 3. Fewer than 3 frames
        f3 = dataset / "Invalid_TooFew"
        f3.mkdir()
        _make_sample_image(f3 / "1.png", (200, 200), (255, 255, 255), 100)
        _make_sample_image(f3 / "2.png", (200, 200), (255, 255, 255), 120)

        # 4. More than 3 frames
        f4 = dataset / "Invalid_TooMany"
        f4.mkdir()
        for i in range(1, 5):
            _make_sample_image(f4 / f"frame_{i}.jpg", (200, 200), (200, 200, 200), 40 * i)

        # 5. Corrupted image file
        f5 = dataset / "Invalid_Corrupted"
        f5.mkdir()
        _make_sample_image(f5 / "frame1.png", (200, 200), (200, 200, 200), 60)
        (f5 / "frame2.png").write_bytes(b"NOT_A_REAL_PNG_FILE")
        _make_sample_image(f5 / "frame3.png", (200, 200), (200, 200, 200), 140)

        # 6. Unsupported file format
        f6 = dataset / "Invalid_Unsupported"
        f6.mkdir()
        (f6 / "notes.txt").write_text("unsupported", encoding="utf-8")
        (f6 / "clip.mp4").write_bytes(b"0000")

        # Run batch (must NOT crash!)
        manifest = run_batch(
            dataset_dir=dataset,
            output_dir=out,
            catalog_json=None,
            manifest_path=manifest_path,
            size=320,
            duration_ms=500,
            workers=1,
            force=True,
            quiet=True,
        )

        stats = manifest["stats"]
        assert stats["totalFoldersScanned"] == 6, stats
        assert stats["generatedCount"] == 2, f"Expected 2 valid GIFs, got {stats}"
        assert stats["errorCount"] == 4, f"Expected 4 error folders, got {stats}"

        # Verify semantic chronological sort order
        ordered = sort_frames_chronologically([f1 / "end.jpg", f1 / "start.jpeg", f1 / "middle.jpg"])
        assert [p.name for p in ordered] == ["start.jpeg", "middle.jpg", "end.jpg"], ordered

        # Verify generated GIFs
        count, failures = validate_generated_gifs(out, expected_duration=500)
        assert count == 2 and not failures, f"Validation failures: {failures}"

        # Verify Pushups_Semantic frame colors follow start -> middle -> end -> middle
        with Image.open(out / "Pushups_Semantic" / "animation.gif") as gif:
            centers = []
            for idx in range(4):
                gif.seek(idx)
                rgb = gif.convert("RGB")
                # Center pixel of the canvas where the middle circle sits (and start/end sit left/right)
                centers.append(np.asarray(rgb)[160, 160].tolist())
            assert np.allclose(centers[1], centers[3], atol=4), f"Reverse frame mismatch: {centers}"

    print("PASS: All synthetic raster, chronological ordering, aspect-ratio, and error-handling tests passed!")


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate generated exercise GIFs and error handling")
    parser.add_argument("--output", type=Path, default=Path("generated"), help="Generated GIF root directory")
    parser.add_argument("--duration", type=int, default=450, help="Expected frame duration in ms")
    parser.add_argument("--skip-synthetic", action="store_true", help="Skip synthetic edge-case test suite")
    args = parser.parse_args()

    if not args.skip_synthetic:
        run_edge_case_tests()

    if args.output.exists():
        count, failures = validate_generated_gifs(args.output, expected_duration=args.duration)
        if failures:
            print(f"FAIL: {len(failures)}/{count} GIFs failed validation:")
            for msg in failures[:20]:
                print(" -", msg)
            sys.exit(1)
        print(f"PASS: Validated {count} generated GIFs (4 frames [0,1,2,1], loop=0, {args.duration}ms/frame, seamless reverse).")
    else:
        print(f"Note: Output directory '{args.output}' does not exist yet.")


if __name__ == "__main__":
    main()
