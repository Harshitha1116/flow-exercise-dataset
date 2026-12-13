# Guha Fitness — Exercise-to-Muscle Mapping Coverage Report

- **Generated At:** `2026-12-11T10:43:09Z`
- **Dataset Source:** `flow-exercise-dataset/data/exercises.json` (`1324` records)

## Coverage Summary

| Metric | Count | Percentage |
| --- | ---: | ---: |
| Total Exercise Records | 1324 | 100.00% |
| Successfully Mapped (`mapped`) | 1170 | 88.37% |
| Partially Mapped (`partially_mapped`) | 47 | 3.55% |
| Requires Manual Review (`requires_review`) | 107 | 8.08% |
| Unmapped (`unmapped`) | 0 | 0.00% |
| Total Usable Muscle Data (`mapped` + `partially_mapped` + `requires_review`) | 1324 | 100.00% |

## Source Labels & Canonical Normalization

- Unique source primary target labels: **19**
- Unique source secondary labels: **40**
- Total unique source labels combined: **50**
- Canonical anatomical muscle groups used: **35**

## Excluded Non-Muscle Structures & Unsupported Targets

These labels describe physiological systems or joints rather than skeletal muscles and are **never** falsely mapped to unrelated muscles:

### Unsupported Primary Targets

- `cardiovascular system`: 29 exercises

### Unsupported Secondary Targets

- `ankles`: 11 occurrences
- `feet`: 8 occurrences
- `ankle stabilizers`: 4 occurrences
- `wrists`: 3 occurrences
- `hands`: 2 occurrences

## Ambiguous / Broad Anatomical Mappings

- Total records with broad regional or skeletal-label ambiguity notes: **243**
- `upper back` (`88` primary, `37` secondary) and `back` (`11` secondary) and `core` (`94` secondary) are preserved as broad regional groups rather than inventing unverified subdivisions.
- `spine` (`19` primary, e.g., back extensions and stiff-leg deadlifts) is resolved to `erector_spinae` based on hinge/extension mechanics and flagged as `requires_review` for transparency.

## Mannequin Visual Highlighting Readiness

- **Data Mapping (Part A):** Complete for all 1,324 dataset records.
- **Mannequin Visual Highlighting (Part B):** Pending — no anatomical mannequin asset with identifiable muscle region IDs/meshes currently exists in the workspace. The frontend integrates `MuscleHighlightAdapter` (`frontend/js/muscle-highlight-adapter.js`) ready to bind `#FF6500` (primary) and `#FFA366` (secondary) highlights once the existing mannequin is supplied.
