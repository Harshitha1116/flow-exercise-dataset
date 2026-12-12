# Guha Fitness — Exercise Frame Animation System

Converts 3-frame exercise datasets (`.svg`, `.jpg`, `.jpeg`, `.png`, `.webp`) into smoothly looping ping-pong GIFs (`Frame 1 → Frame 2 → Frame 3 → Frame 2 → Frame 1`) and integrates them into a responsive vanilla HTML/CSS/JS frontend.

## Project Structure

- `flow-exercise-dataset/` — Original dataset (untouched: 1,257 SVG exercise folders, 1,324 exercise records).
- `animation_pipeline/`
  - `generate_gifs.py` — Batch GIF generator & manifest builder (configurable frame duration, canvas size, background color, multi-format + chronological sorting + error resilience).
  - `validate_gifs.py` — Validates every generated GIF (`n_frames == 4`, `loop == 0`, timing, reverse-frame symmetry) and runs synthetic raster + error-handling tests.
  - `build_muscle_mapping.py` — Normalizes all 1,324 dataset exercises into canonical anatomical muscles, separates non-muscle structures, and builds coverage reports.
  - `validate_muscle_mapping.py` — Validates all 1,324 mappings, coverage report invariants, and benchmark exercises.
- `generated/`
  - `<exercise_id>/animation.gif` — Generated looping GIF per exercise folder.
  - `manifest.json` — Metadata + animation index used by the frontend.
  - `exercise_muscle_mapping.json` — Centralized anatomical muscle mapping for all 1,324 exercises.
  - `mapping_coverage_report.json` & `MUSCLE_MAPPING_REPORT.md` — Mapping coverage and exclusion reports.
- `frontend/`
  - `index.html`, `styles.css`, `app.js`, `js/muscle-highlight-adapter.js` — Responsive Guha Fitness web app with lazy-loaded card previews, filtering, interactive modal player, muscle information display, and mannequin highlighting adapter.

## Usage

### 1. Generate or Regenerate GIFs

```bash
python animation_pipeline/generate_gifs.py --duration 450 --size 480 --force
```

Works with custom JPG/JPEG/PNG/WEBP datasets too:

```bash
python animation_pipeline/generate_gifs.py --dataset path/to/Dataset --output generated --duration 500
```

### 2. Validate GIFs and Edge-Case Handling

```bash
python animation_pipeline/validate_gifs.py --duration 450
```

### 3. Generate & Validate Muscle Mappings

```bash
python animation_pipeline/build_muscle_mapping.py
python animation_pipeline/validate_muscle_mapping.py
```

### 4. Run the Guha Fitness Frontend

Serve the workspace root over HTTP so the browser can load `generated/manifest.json` and decode `animation.gif` frames cleanly:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000/frontend/` in your browser.
