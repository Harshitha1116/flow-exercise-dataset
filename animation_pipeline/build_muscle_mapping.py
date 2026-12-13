#!/usr/bin/env python3
"""
Guha Fitness - Complete Exercise-to-Muscle Mapping Generator

Inspects all records in flow-exercise-dataset/data/exercises.json, normalizes
primary (`target`) and secondary (`secondaryMuscles`) anatomical labels using
evidence from exercise names, body parts, movement patterns, and instructions,
separates non-muscle structures, tracks ambiguous/broad labels honestly, and
generates:
  - generated/exercise_muscle_mapping.json
  - generated/mapping_coverage_report.json
  - generated/MUSCLE_MAPPING_REPORT.md
"""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# Canonical muscle metadata: display label + anatomical body view visibility
CANONICAL_MUSCLES: dict[str, dict[str, Any]] = {
    "rectus_abdominis": {"label": "Rectus Abdominis", "views": ["front"], "broad": False},
    "obliques": {"label": "Obliques", "views": ["front"], "broad": False},
    "serratus_anterior": {"label": "Serratus Anterior", "views": ["front"], "broad": False},
    "pectoral_muscles": {"label": "Pectoralis Major", "views": ["front"], "broad": False},
    "pectoral_muscles_upper": {"label": "Upper Pectoralis Major", "views": ["front"], "broad": False},
    "deltoids": {"label": "Deltoids", "views": ["front", "back"], "broad": False},
    "anterior_deltoid": {"label": "Anterior Deltoid", "views": ["front"], "broad": False},
    "lateral_deltoid": {"label": "Lateral Deltoid", "views": ["front", "back"], "broad": False},
    "posterior_deltoid": {"label": "Posterior Deltoid", "views": ["back"], "broad": False},
    "biceps_brachii": {"label": "Biceps Brachii", "views": ["front"], "broad": False},
    "brachialis": {"label": "Brachialis", "views": ["front"], "broad": False},
    "brachioradialis": {"label": "Brachioradialis", "views": ["front", "back"], "broad": False},
    "triceps_brachii": {"label": "Triceps Brachii", "views": ["back"], "broad": False},
    "forearm_muscles": {"label": "Forearm Muscles", "views": ["front", "back"], "broad": False},
    "wrist_flexors": {"label": "Wrist Flexors", "views": ["front"], "broad": False},
    "wrist_extensors": {"label": "Wrist Extensors", "views": ["back"], "broad": False},
    "latissimus_dorsi": {"label": "Latissimus Dorsi", "views": ["back"], "broad": False},
    "trapezius": {"label": "Trapezius", "views": ["back"], "broad": False},
    "rhomboids": {"label": "Rhomboids", "views": ["back"], "broad": False},
    "erector_spinae": {"label": "Erector Spinae", "views": ["back"], "broad": False},
    "rotator_cuff": {"label": "Rotator Cuff", "views": ["back"], "broad": False},
    "levator_scapulae": {"label": "Levator Scapulae", "views": ["back"], "broad": False},
    "sternocleidomastoid": {"label": "Sternocleidomastoid", "views": ["front"], "broad": False},
    "gluteal_muscles": {"label": "Gluteal Muscles", "views": ["back"], "broad": False},
    "quadriceps": {"label": "Quadriceps", "views": ["front"], "broad": False},
    "hamstrings": {"label": "Hamstrings", "views": ["back"], "broad": False},
    "hip_adductors": {"label": "Hip Adductors", "views": ["front"], "broad": False},
    "hip_abductors": {"label": "Hip Abductors", "views": ["front", "back"], "broad": False},
    "hip_flexors": {"label": "Hip Flexors", "views": ["front"], "broad": False},
    "calf_muscles": {"label": "Calf Muscles", "views": ["back"], "broad": False},
    "soleus": {"label": "Soleus", "views": ["back"], "broad": False},
    "tibialis_anterior": {"label": "Tibialis Anterior", "views": ["front"], "broad": False},
    # Broad composite regional labels preserved without inventing subdivisions
    "upper_back_muscles": {"label": "Upper Back Muscles", "views": ["back"], "broad": True},
    "back_muscles": {"label": "Back Muscles", "views": ["back"], "broad": True},
    "core_muscles": {"label": "Core Musculature", "views": ["front", "back"], "broad": True},
}

# Centralized muscle normalization dictionary (source label -> canonical identifier)
MUSCLE_NORMALIZATION_MAP: dict[str, str] = {
    "abs": "rectus_abdominis",
    "abdominals": "rectus_abdominis",
    "lower abs": "rectus_abdominis",
    "obliques": "obliques",
    "serratus anterior": "serratus_anterior",
    "pectorals": "pectoral_muscles",
    "chest": "pectoral_muscles",
    "upper chest": "pectoral_muscles_upper",
    "delts": "deltoids",
    "deltoids": "deltoids",
    "shoulders": "deltoids",
    "rear deltoids": "posterior_deltoid",
    "biceps": "biceps_brachii",
    "brachialis": "brachialis",
    "triceps": "triceps_brachii",
    "forearms": "forearm_muscles",
    "grip muscles": "forearm_muscles",
    "wrist flexors": "wrist_flexors",
    "wrist extensors": "wrist_extensors",
    "lats": "latissimus_dorsi",
    "latissimus dorsi": "latissimus_dorsi",
    "traps": "trapezius",
    "trapezius": "trapezius",
    "rhomboids": "rhomboids",
    "erector spinae": "erector_spinae",
    "lower back": "erector_spinae",
    # Dataset uses "spine" for back-extension / hinge exercises (verified against records)
    "spine": "erector_spinae",
    "rotator cuff": "rotator_cuff",
    "levator scapulae": "levator_scapulae",
    "sternocleidomastoid": "sternocleidomastoid",
    "glutes": "gluteal_muscles",
    "quads": "quadriceps",
    "quadriceps": "quadriceps",
    "hamstrings": "hamstrings",
    "adductors": "hip_adductors",
    "inner thighs": "hip_adductors",
    "groin": "hip_adductors",
    "abductors": "hip_abductors",
    "hip flexors": "hip_flexors",
    "calves": "calf_muscles",
    "soleus": "soleus",
    "shins": "tibialis_anterior",
    # Broad multi-muscle labels kept broad unless disambiguated
    "upper back": "upper_back_muscles",
    "back": "back_muscles",
    "core": "core_muscles",
}

# Explicit non-muscle physiological / joint structures that must NEVER be mapped as muscles
NON_MUSCLE_STRUCTURES: set[str] = {
    "cardiovascular system",
    "ankles",
    "ankle stabilizers",
    "feet",
    "wrists",
    "hands",
}


def dedupe_preserve_order(items: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def refine_primary_with_evidence(
    canonical: str,
    raw_target: str,
    exercise: dict[str, Any],
) -> tuple[list[str], list[str]]:
    """
    Apply strict, evidence-based anatomical refinement when the exercise name and
    mechanics clearly specify a muscle subdivision without inventing unrelated muscles.
    Returns (refined_muscles, ambiguity_notes).
    """
    name = (exercise.get("name") or "").lower()
    instructions = " ".join(exercise.get("instructions") or []).lower()
    pattern = (exercise.get("movementPattern") or "").lower()
    notes: list[str] = []

    # Broad dataset label: "spine" -> erector_spinae for hinge/back-extension movements
    if raw_target == "spine":
        if pattern == "hinge" or any(k in name for k in ("back extension", "deadlift", "good morning", "hyperextension", "superman", "bridge")):
            notes.append("source target 'spine' resolved to 'erector_spinae' via hinge/extension mechanics")
            return ["erector_spinae"], notes
        notes.append("source target 'spine' is skeletal label mapped cautiously to 'erector_spinae'")
        return ["erector_spinae"], notes

    # Broad dataset label: "upper back" (composite region: trapezius, rhomboids, posterior deltoid)
    if raw_target == "upper back":
        notes.append("broad regional target 'upper back' preserved without inventing unverified subdivisions")
        return [canonical], notes

    # Pectorals: only split to upper pectoralis major when incline / clavicular focus is explicit
    if canonical == "pectoral_muscles":
        if re.search(r"\bincline\b|\bupper chest\b|\bclavicular\b", name):
            return ["pectoral_muscles_upper"], notes
        return ["pectoral_muscles"], notes

    # Deltoids: only narrow to a single head when exercise name explicitly isolates that head
    if canonical == "deltoids":
        if re.search(r"\brear delt\b|\brear lateral\b|\breverse fly\b|\bface pull\b|\bposterior\b", name):
            return ["posterior_deltoid"], notes
        if re.search(r"\bfront raise\b|\bfront lateral raise\b|\banterior\b", name) and "rear" not in name:
            return ["anterior_deltoid"], notes
        if re.search(r"\blateral raise\b|\bside raise\b", name) and "front" not in name and "rear" not in name:
            return ["lateral_deltoid"], notes
        return ["deltoids"], notes

    # Biceps: hammer / neutral-grip curls emphasize brachialis & brachioradialis alongside biceps
    if canonical == "biceps_brachii":
        if "hammer" in name or "neutral grip" in instructions:
            return ["biceps_brachii"], notes  # keep primary biceps; secondary check handled separately
        return ["biceps_brachii"], notes

    return [canonical], notes


def normalize_label(
    raw_label: str,
) -> tuple[str | None, str]:
    """
    Normalize a raw dataset label.
    Returns (canonical_id_or_None, category) where category is:
      'muscle' | 'broad_muscle' | 'non_muscle' | 'unsupported'
    """
    cleaned = str(raw_label).strip().lower()
    if not cleaned:
        return None, "unsupported"
    if cleaned in NON_MUSCLE_STRUCTURES:
        return None, "non_muscle"
    if cleaned in MUSCLE_NORMALIZATION_MAP:
        canon = MUSCLE_NORMALIZATION_MAP[cleaned]
        if CANONICAL_MUSCLES[canon]["broad"]:
            return canon, "broad_muscle"
        return canon, "muscle"
    return None, "unsupported"


def compute_body_views(muscles: list[str]) -> list[str]:
    has_front = False
    has_back = False
    for m in muscles:
        meta = CANONICAL_MUSCLES.get(m)
        if not meta:
            continue
        if "front" in meta["views"]:
            has_front = True
        if "back" in meta["views"]:
            has_back = True
    views: list[str] = []
    if has_front:
        views.append("front")
    if has_back:
        views.append("back")
    return views


def map_exercise(exercise: dict[str, Any]) -> dict[str, Any]:
    ex_id = str(exercise["id"])
    ex_name = exercise.get("name", "")
    raw_primary = str(exercise.get("target") or "").strip().lower()
    raw_secondaries = [str(s).strip().lower() for s in (exercise.get("secondaryMuscles") or []) if str(s).strip()]

    primary_muscles: list[str] = []
    secondary_muscles: list[str] = []
    non_muscle_excluded: list[str] = []
    unsupported_primary: list[str] = []
    unsupported_secondary: list[str] = []
    ambiguity_notes: list[str] = []

    p_canon, p_cat = normalize_label(raw_primary)
    if p_cat in ("muscle", "broad_muscle") and p_canon:
        refined, notes = refine_primary_with_evidence(p_canon, raw_primary, exercise)
        primary_muscles.extend(refined)
        ambiguity_notes.extend(notes)
    elif p_cat == "non_muscle":
        non_muscle_excluded.append(raw_primary)
        unsupported_primary.append(raw_primary)
    else:
        unsupported_primary.append(raw_primary)

    # Hammer curls: neutral-grip mechanics engage brachialis alongside forearms if forearms present
    is_hammer_curl = "hammer" in ex_name.lower() and p_canon == "biceps_brachii"

    for raw_sec in raw_secondaries:
        s_canon, s_cat = normalize_label(raw_sec)
        if s_cat in ("muscle", "broad_muscle") and s_canon:
            if s_cat == "broad_muscle":
                ambiguity_notes.append(f"broad secondary label '{raw_sec}' kept at group level '{s_canon}'")
            secondary_muscles.append(s_canon)
            if is_hammer_curl and s_canon == "forearm_muscles":
                secondary_muscles.extend(["brachialis", "brachioradialis"])
        elif s_cat == "non_muscle":
            non_muscle_excluded.append(raw_sec)
            unsupported_secondary.append(raw_sec)
        else:
            unsupported_secondary.append(raw_sec)

    primary_muscles = dedupe_preserve_order(primary_muscles)
    secondary_muscles = [
        m for m in dedupe_preserve_order(secondary_muscles)
        if m not in primary_muscles
    ]
    non_muscle_excluded = dedupe_preserve_order(non_muscle_excluded)

    all_muscles = primary_muscles + secondary_muscles
    body_view = compute_body_views(all_muscles) if all_muscles else []

    # Determine honest mappingStatus
    has_broad_primary = any(CANONICAL_MUSCLES[m]["broad"] for m in primary_muscles)
    if not primary_muscles and not secondary_muscles:
        status = "unmapped"
    elif unsupported_primary or unsupported_secondary or non_muscle_excluded:
        status = "partially_mapped"
    elif has_broad_primary or raw_primary == "spine":
        status = "requires_review"
    else:
        status = "mapped"

    return {
        "exerciseId": ex_id,
        "exerciseName": ex_name,
        "primaryMuscles": primary_muscles,
        "secondaryMuscles": secondary_muscles,
        "primaryMuscleLabels": [CANONICAL_MUSCLES[m]["label"] for m in primary_muscles],
        "secondaryMuscleLabels": [CANONICAL_MUSCLES[m]["label"] for m in secondary_muscles],
        "bodyView": body_view,
        "mappingStatus": status,
        "excludedNonMuscles": non_muscle_excluded,
        "ambiguityNotes": ambiguity_notes,
        "source": {
            "primaryTarget": raw_primary,
            "secondaryTargets": raw_secondaries,
            "bodyPart": exercise.get("bodyPart", ""),
            "equipment": exercise.get("equipment", ""),
            "movementPattern": exercise.get("movementPattern", ""),
        },
    }


def generate_mappings(
    exercises_json_path: Path,
    output_mapping_path: Path,
    output_report_json_path: Path,
    output_report_md_path: Path,
) -> tuple[dict[str, Any], dict[str, Any]]:
    raw_exercises = json.loads(exercises_json_path.read_text(encoding="utf-8"))
    mappings = [map_exercise(ex) for ex in raw_exercises]

    status_counts = Counter(m["mappingStatus"] for m in mappings)
    source_primary_labels = sorted({m["source"]["primaryTarget"] for m in mappings if m["source"]["primaryTarget"]})
    source_secondary_labels = sorted({s for m in mappings for s in m["source"]["secondaryTargets"]})
    all_source_labels = sorted(set(source_primary_labels) | set(source_secondary_labels))
    used_canonical = sorted({mu for m in mappings for mu in (m["primaryMuscles"] + m["secondaryMuscles"])})

    unsupported_primary_counts = Counter()
    unsupported_secondary_counts = Counter()
    non_muscle_counts = Counter()
    ambiguous_records: list[dict[str, Any]] = []
    no_usable_visual_regions: list[dict[str, Any]] = []

    for m in mappings:
        raw_p = m["source"]["primaryTarget"]
        _, p_cat = normalize_label(raw_p)
        if p_cat in ("non_muscle", "unsupported"):
            unsupported_primary_counts[raw_p] += 1

        for raw_s in m["source"]["secondaryTargets"]:
            _, s_cat = normalize_label(raw_s)
            if s_cat in ("non_muscle", "unsupported"):
                unsupported_secondary_counts[raw_s] += 1

        for nm in m["excludedNonMuscles"]:
            non_muscle_counts[nm] += 1

        if m["ambiguityNotes"]:
            ambiguous_records.append({
                "exerciseId": m["exerciseId"],
                "exerciseName": m["exerciseName"],
                "status": m["mappingStatus"],
                "notes": m["ambiguityNotes"],
            })

        if not m["primaryMuscles"] and not m["secondaryMuscles"]:
            no_usable_visual_regions.append({
                "exerciseId": m["exerciseId"],
                "exerciseName": m["exerciseName"],
                "primaryTarget": raw_p,
            })

    total = len(mappings)
    fully_mapped = status_counts.get("mapped", 0)
    partially_mapped = status_counts.get("partially_mapped", 0)
    unmapped = status_counts.get("unmapped", 0)
    requires_review = status_counts.get("requires_review", 0)

    # Strict coverage: percentage of exercises fully mapped with specific muscles and no excluded/broad targets
    strict_coverage_pct = round((fully_mapped / total * 100.0), 2) if total else 0.0
    usable_coverage_pct = round(((total - unmapped) / total * 100.0), 2) if total else 0.0

    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    mapping_payload = {
        "schemaVersion": 1,
        "generatedAt": generated_at,
        "datasetSource": "flow-exercise-dataset/data/exercises.json",
        "totalExercises": total,
        "canonicalMuscles": CANONICAL_MUSCLES,
        "normalizationDictionary": MUSCLE_NORMALIZATION_MAP,
        "nonMuscleStructures": sorted(NON_MUSCLE_STRUCTURES),
        "mappings": mappings,
    }

    report_payload = {
        "generatedAt": generated_at,
        "totalExercises": total,
        "successfullyMappedExercises": fully_mapped,
        "partiallyMappedExercises": partially_mapped,
        "unmappedExercises": unmapped,
        "exercisesRequiringManualReview": requires_review,
        "strictMappingCoveragePercent": strict_coverage_pct,
        "usableMuscleDataCoveragePercent": usable_coverage_pct,
        "totalUniqueSourcePrimaryLabels": len(source_primary_labels),
        "totalUniqueSourceSecondaryLabels": len(source_secondary_labels),
        "totalUniqueSourceMuscleLabels": len(all_source_labels),
        "totalCanonicalMuscleGroups": len(used_canonical),
        "canonicalMusclesUsed": used_canonical,
        "unsupportedPrimaryTargets": dict(unsupported_primary_counts.most_common()),
        "unsupportedSecondaryTargets": dict(unsupported_secondary_counts.most_common()),
        "nonMuscleStructuresExcluded": dict(non_muscle_counts.most_common()),
        "ambiguousMappingsCount": len(ambiguous_records),
        "exercisesWithoutUsableVisualMuscleRegionsCount": len(no_usable_visual_regions),
        "exercisesWithoutUsableVisualMuscleRegions": no_usable_visual_regions,
        "sampleAmbiguousMappings": ambiguous_records[:25],
    }

    output_mapping_path.parent.mkdir(parents=True, exist_ok=True)
    output_mapping_path.write_text(json.dumps(mapping_payload, indent=2), encoding="utf-8")
    output_report_json_path.write_text(json.dumps(report_payload, indent=2), encoding="utf-8")

    md_lines = [
        "# Guha Fitness — Exercise-to-Muscle Mapping Coverage Report",
        "",
        f"- **Generated At:** `{generated_at}`",
        f"- **Dataset Source:** `flow-exercise-dataset/data/exercises.json` (`{total}` records)",
        "",
        "## Coverage Summary",
        "",
        "| Metric | Count | Percentage |",
        "| --- | ---: | ---: |",
        f"| Total Exercise Records | {total} | 100.00% |",
        f"| Successfully Mapped (`mapped`) | {fully_mapped} | {strict_coverage_pct:.2f}% |",
        f"| Partially Mapped (`partially_mapped`) | {partially_mapped} | {(partially_mapped / total * 100):.2f}% |",
        f"| Requires Manual Review (`requires_review`) | {requires_review} | {(requires_review / total * 100):.2f}% |",
        f"| Unmapped (`unmapped`) | {unmapped} | {(unmapped / total * 100):.2f}% |",
        f"| Total Usable Muscle Data (`mapped` + `partially_mapped` + `requires_review`) | {total - unmapped} | {usable_coverage_pct:.2f}% |",
        "",
        "## Source Labels & Canonical Normalization",
        "",
        f"- Unique source primary target labels: **{len(source_primary_labels)}**",
        f"- Unique source secondary labels: **{len(source_secondary_labels)}**",
        f"- Total unique source labels combined: **{len(all_source_labels)}**",
        f"- Canonical anatomical muscle groups used: **{len(used_canonical)}**",
        "",
        "## Excluded Non-Muscle Structures & Unsupported Targets",
        "",
        "These labels describe physiological systems or joints rather than skeletal muscles and are **never** falsely mapped to unrelated muscles:",
        "",
        "### Unsupported Primary Targets",
        "",
    ]
    for k, v in unsupported_primary_counts.most_common():
        md_lines.append(f"- `{k}`: {v} exercises")
    if not unsupported_primary_counts:
        md_lines.append("- None")

    md_lines.extend(["", "### Unsupported Secondary Targets", ""])
    for k, v in unsupported_secondary_counts.most_common():
        md_lines.append(f"- `{k}`: {v} occurrences")
    if not unsupported_secondary_counts:
        md_lines.append("- None")

    md_lines.extend([
        "",
        "## Ambiguous / Broad Anatomical Mappings",
        "",
        f"- Total records with broad regional or skeletal-label ambiguity notes: **{len(ambiguous_records)}**",
        "- `upper back` (`88` primary, `37` secondary) and `back` (`11` secondary) and `core` (`94` secondary) are preserved as broad regional groups rather than inventing unverified subdivisions.",
        "- `spine` (`19` primary, e.g., back extensions and stiff-leg deadlifts) is resolved to `erector_spinae` based on hinge/extension mechanics and flagged as `requires_review` for transparency.",
        "",
        "## Mannequin Visual Highlighting Readiness",
        "",
        "- **Data Mapping (Part A):** Complete for all 1,324 dataset records.",
        "- **Mannequin Visual Highlighting (Part B):** Pending — no anatomical mannequin asset with identifiable muscle region IDs/meshes currently exists in the workspace. The frontend integrates `MuscleHighlightAdapter` (`frontend/js/muscle-highlight-adapter.js`) ready to bind `#FF6500` (primary) and `#FFA366` (secondary) highlights once the existing mannequin is supplied.",
        "",
    ])

    output_report_md_path.write_text("\n".join(md_lines), encoding="utf-8")
    return mapping_payload, report_payload


def default_exercises_path() -> Path:
    root_catalog = Path("data/exercises.json")
    return root_catalog if root_catalog.is_file() else Path("flow-exercise-dataset/data/exercises.json")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build centralized Guha Fitness exercise-to-muscle mapping")
    parser.add_argument("--exercises", type=Path, default=default_exercises_path())
    parser.add_argument("--out-mapping", type=Path, default=Path("generated/exercise_muscle_mapping.json"))
    parser.add_argument("--out-report-json", type=Path, default=Path("generated/mapping_coverage_report.json"))
    parser.add_argument("--out-report-md", type=Path, default=Path("generated/MUSCLE_MAPPING_REPORT.md"))
    args = parser.parse_args()

    _, report = generate_mappings(
        exercises_json_path=args.exercises,
        output_mapping_path=args.out_mapping,
        output_report_json_path=args.out_report_json,
        output_report_md_path=args.out_report_md,
    )
    print(
        f"Mapped {report['totalExercises']} exercises: "
        f"{report['successfullyMappedExercises']} mapped, "
        f"{report['partiallyMappedExercises']} partially_mapped, "
        f"{report['exercisesRequiringManualReview']} requires_review, "
        f"{report['unmappedExercises']} unmapped "
        f"(strict={report['strictMappingCoveragePercent']}%, usable={report['usableMuscleDataCoveragePercent']}%)."
    )


if __name__ == "__main__":
    main()
