#!/usr/bin/env python3
"""
Guha Fitness - Automated Validation for Exercise-to-Muscle Mapping

Validates all 1,324 records in generated/exercise_muscle_mapping.json against
flow-exercise-dataset/data/exercises.json, verifies coverage report consistency,
ensures non-muscle structures are excluded, and tests the 9 benchmark exercises.
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

NON_MUSCLES = {
    "cardiovascular system",
    "ankles",
    "ankle stabilizers",
    "feet",
    "wrists",
    "hands",
}

BENCHMARKS = {
    "0025": {
        "name_substr": "barbell bench press",
        "primary": ["pectoral_muscles"],
        "secondary": ["triceps_brachii", "deltoids"],
        "views": ["front", "back"],
    },
    "1634": {
        "name_substr": "cable lying bicep curl",
        "primary": ["biceps_brachii"],
        "secondary": ["forearm_muscles"],
        "views": ["front", "back"],
    },
    "0997": {
        "name_substr": "band shoulder press",
        "primary": ["deltoids"],
        "secondary": ["triceps_brachii", "upper_back_muscles"],
        "views": ["front", "back"],
    },
    "2330": {
        "name_substr": "cable lat pulldown",
        "primary": ["latissimus_dorsi"],
        "secondary": ["biceps_brachii", "rhomboids", "posterior_deltoid"],
        "views": ["front", "back"],
    },
    "1001": {
        "name_substr": "band single leg split squat",
        "primary": ["quadriceps"],
        "secondary": ["gluteal_muscles", "hamstrings"],
        "views": ["front", "back"],
    },
    "1009": {
        "name_substr": "band stiff leg deadlift",
        "primary": ["gluteal_muscles"],
        "secondary": ["hamstrings", "erector_spinae"],
        "views": ["back"],
    },
    "0054": {
        "name_substr": "barbell lunge",
        "primary": ["gluteal_muscles"],
        "secondary": ["quadriceps", "hamstrings", "calf_muscles"],
        "views": ["front", "back"],
    },
    "3544": {
        "name_substr": "bodyweight incline side plank",
        "primary": ["rectus_abdominis"],
        "secondary": ["obliques", "deltoids"],
        "views": ["front", "back"],
    },
    "0972": {
        "name_substr": "band bicycle crunch",
        "primary": ["rectus_abdominis"],
        "secondary": ["hip_flexors", "obliques"],
        "views": ["front"],
    },
}


def main() -> None:
    root_catalog = Path("data/exercises.json")
    exercises_path = root_catalog if root_catalog.is_file() else Path("flow-exercise-dataset/data/exercises.json")
    mapping_path = Path("generated/exercise_muscle_mapping.json")
    report_path = Path("generated/mapping_coverage_report.json")

    raw_exercises = json.loads(exercises_path.read_text(encoding="utf-8"))
    mapping_data = json.loads(mapping_path.read_text(encoding="utf-8"))
    report_data = json.loads(report_path.read_text(encoding="utf-8"))

    mappings = mapping_data["mappings"]
    canonical_dict = mapping_data["canonicalMuscles"]

    assert len(raw_exercises) == 1324, f"Expected 1324 raw exercises, got {len(raw_exercises)}"
    assert len(mappings) == len(raw_exercises), f"Mapping count {len(mappings)} != {len(raw_exercises)}"

    raw_ids = [str(e["id"]) for e in raw_exercises]
    map_ids = [str(m["exerciseId"]) for m in mappings]
    assert raw_ids == map_ids, "Exercise IDs or ordering mismatch (leading zeros must be preserved)"

    by_id = {m["exerciseId"]: m for m in mappings}

    valid_statuses = {"mapped", "partially_mapped", "unmapped", "requires_review"}
    for m in mappings:
        assert m["mappingStatus"] in valid_statuses, f"Invalid status {m['mappingStatus']} on {m['exerciseId']}"
        prim = m["primaryMuscles"]
        sec = m["secondaryMuscles"]
        assert len(prim) == len(set(prim)), f"Duplicate primary muscles in {m['exerciseId']}: {prim}"
        assert len(sec) == len(set(sec)), f"Duplicate secondary muscles in {m['exerciseId']}: {sec}"
        assert set(prim).isdisjoint(set(sec)), f"Overlap between primary and secondary in {m['exerciseId']}"

        for mu in prim + sec:
            assert mu in canonical_dict, f"Unknown canonical muscle '{mu}' in {m['exerciseId']}"
            assert mu not in NON_MUSCLES, f"Non-muscle '{mu}' leaked into mapped muscles in {m['exerciseId']}"

        if prim or sec:
            assert m["bodyView"] in (["front"], ["back"], ["front", "back"]), (
                f"Invalid bodyView {m['bodyView']} on {m['exerciseId']}"
            )
        else:
            assert m["bodyView"] == [], f"Unmapped record {m['exerciseId']} should not have bodyView"

    status_counts = Counter(m["mappingStatus"] for m in mappings)
    assert report_data["totalExercises"] == len(mappings)
    assert report_data["successfullyMappedExercises"] == status_counts["mapped"]
    assert report_data["partiallyMappedExercises"] == status_counts["partially_mapped"]
    assert report_data["unmappedExercises"] == status_counts["unmapped"]
    assert report_data["exercisesRequiringManualReview"] == status_counts["requires_review"]

    print("Benchmark exercise checks:")
    for ex_id, expected in BENCHMARKS.items():
        m = by_id[ex_id]
        assert expected["name_substr"] in m["exerciseName"].lower(), f"{ex_id} name mismatch: {m['exerciseName']}"
        assert m["primaryMuscles"] == expected["primary"], f"{ex_id} primary {m['primaryMuscles']} != {expected['primary']}"
        assert m["secondaryMuscles"] == expected["secondary"], f"{ex_id} secondary {m['secondaryMuscles']} != {expected['secondary']}"
        assert m["bodyView"] == expected["views"], f"{ex_id} views {m['bodyView']} != {expected['views']}"
        print(
            f"  PASS [{ex_id}] {m['exerciseName']}: "
            f"primary={m['primaryMuscleLabels']}, secondary={m['secondaryMuscleLabels']}, view={m['bodyView']}"
        )

    print(
        f"\nPASS: Validated all {len(mappings)} records "
        f"(mapped={status_counts['mapped']}, partially_mapped={status_counts['partially_mapped']}, "
        f"requires_review={status_counts['requires_review']}, unmapped={status_counts['unmapped']})."
    )


if __name__ == "__main__":
    main()
