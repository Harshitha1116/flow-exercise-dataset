/**
 * Guha Fitness — Mannequin Muscle Highlight Adapter
 *
 * Bridges canonical exercise-to-muscle mappings (from generated/exercise_muscle_mapping.json)
 * to an existing anatomical mannequin (SVG paths/groups or 3D mesh materials) without
 * modifying mannequin geometry, proportions, pose, or camera configuration.
 *
 * When no existing mannequin asset is registered, this adapter safely tracks the active
 * exercise's primary/secondary muscles and reports visual highlighting as pending.
 */

(function (global) {
  "use strict";

  const COLORS = Object.freeze({
    primary: "#FF6500",
    secondary: "#FFA366",
    inactive: "#8A94A6",
  });

  class MuscleHighlightAdapter {
    constructor(options = {}) {
      this.colors = { ...COLORS, ...(options.colors || {}) };
      this.regionMap = options.regionMap || {};
      this.regionPainter = typeof options.regionPainter === "function" ? options.regionPainter : null;
      this.activeMapping = null;
      this.activePrimary = [];
      this.activeSecondary = [];
      this.unsupportedRegions = [];
      this.paintedPrimaryRegions = new Set();
    }

    /**
     * Attach an existing mannequin's region mapping and painter callback without
     * altering the mannequin itself.
     * @param {Record<string, string[]>} regionMap Canonical muscle ID -> mannequin region IDs/mesh names
     * @param {(regionId: string, color: string | null, role: "primary"|"secondary"|"reset") => boolean} painter
     */
    bindMannequin(regionMap, painter) {
      this.regionMap = regionMap || {};
      this.regionPainter = typeof painter === "function" ? painter : null;
      if (this.activeMapping) {
        this.setExerciseMuscles(this.activeMapping);
      }
    }

    isMannequinAvailable() {
      return Boolean(this.regionPainter && Object.keys(this.regionMap).length > 0);
    }

    /**
     * Apply a complete exercise mapping record, clearing all previous highlights first.
     */
    setExerciseMuscles(mapping) {
      this.resetMuscleHighlights();
      this.activeMapping = mapping || null;
      if (!mapping) {
        return this.getState();
      }

      const primary = Array.isArray(mapping.primaryMuscles) ? mapping.primaryMuscles : [];
      const secondary = Array.isArray(mapping.secondaryMuscles) ? mapping.secondaryMuscles : [];

      this.highlightPrimaryMuscles(primary);
      this.highlightSecondaryMuscles(secondary);
      return this.getState();
    }

    highlightPrimaryMuscles(muscles) {
      this.activePrimary = Array.isArray(muscles) ? [...muscles] : [];
      this._applyRoleHighlights(this.activePrimary, "primary", this.colors.primary);
    }

    highlightSecondaryMuscles(muscles) {
      const primarySet = new Set(this.activePrimary);
      this.activeSecondary = (Array.isArray(muscles) ? muscles : []).filter((m) => !primarySet.has(m));
      this._applyRoleHighlights(this.activeSecondary, "secondary", this.colors.secondary);
    }

    resetMuscleHighlights() {
      if (this.regionPainter) {
        const allRegions = new Set(Object.values(this.regionMap).flat());
        for (const regionId of allRegions) {
          this.regionPainter(regionId, null, "reset");
        }
      }
      this.activePrimary = [];
      this.activeSecondary = [];
      this.unsupportedRegions = [];
      this.paintedPrimaryRegions = new Set();
    }

    getUnsupportedRegions() {
      return [...this.unsupportedRegions];
    }

    getState() {
      return {
        mannequinAvailable: this.isMannequinAvailable(),
        exerciseId: this.activeMapping ? this.activeMapping.exerciseId : null,
        primaryMuscles: [...this.activePrimary],
        secondaryMuscles: [...this.activeSecondary],
        bodyView: this.activeMapping ? [...(this.activeMapping.bodyView || [])] : [],
        unsupportedRegions: this.getUnsupportedRegions(),
        colors: { ...this.colors },
      };
    }

    _applyRoleHighlights(canonicalMuscles, role, color) {
      for (const muscleId of canonicalMuscles) {
        const mappedRegions = this.regionMap[muscleId];
        if (!this.isMannequinAvailable() || !Array.isArray(mappedRegions) || mappedRegions.length === 0) {
          if (!this.unsupportedRegions.includes(muscleId)) {
            this.unsupportedRegions.push(muscleId);
          }
          continue;
        }
        for (const regionId of mappedRegions) {
          if (role === "secondary" && this.paintedPrimaryRegions.has(regionId)) {
            continue;
          }
          const ok = this.regionPainter(regionId, color, role);
          if (ok && role === "primary") {
            this.paintedPrimaryRegions.add(regionId);
          }
          if (!ok && !this.unsupportedRegions.includes(muscleId)) {
            this.unsupportedRegions.push(muscleId);
          }
        }
      }
    }
  }

  global.MuscleHighlightAdapter = MuscleHighlightAdapter;
})(window);
