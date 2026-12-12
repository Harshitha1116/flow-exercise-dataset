/**
 * Guha Fitness — Exercise Frame Animation Frontend
 *
 * - Lazy-loads GIF previews on exercise cards using IntersectionObserver + native lazy loading.
 * - Paginates large datasets (24 per batch) so hundreds/thousands of GIFs never load at once.
 * - Exercise details modal auto-plays the ping-pong loop (1 -> 2 -> 3 -> 2 -> 1) on <canvas>
 *   by decoding the generated GIF via ImageDecoder (or preloading source frames as fallback),
 *   providing Play, Pause, Replay, and Slow / Normal / Fast speed controls.
 */

const PAGE_SIZE = 24;
const SPEED_MULTIPLIERS = {
  slow: 1.6,   // ~720 ms at 450ms base
  normal: 1.0, // 450 ms
  fast: 0.5,   // ~225 ms
};
const SEQUENCE = [0, 1, 2, 1];

const state = {
  manifest: null,
  exercises: [],
  muscleMapById: new Map(),
  canonicalMuscles: {},
  selectedMuscleFilter: null, // { canonical, label }
  filtered: [],
  renderedCount: 0,
  cardObserver: null,
  activeExercise: null,
};

const els = {
  headerStats: document.getElementById("headerStats"),
  searchInput: document.getElementById("searchInput"),
  bodyPartFilter: document.getElementById("bodyPartFilter"),
  targetFilter: document.getElementById("targetFilter"),
  equipmentFilter: document.getElementById("equipmentFilter"),
  difficultyFilter: document.getElementById("difficultyFilter"),
  mediaFilter: document.getElementById("mediaFilter"),
  clearFiltersBtn: document.getElementById("clearFiltersBtn"),
  resultsCount: document.getElementById("resultsCount"),
  activeMuscleChip: document.getElementById("activeMuscleChip"),
  toggleExplorerMapBtn: document.getElementById("toggleExplorerMapBtn"),
  explorerAnatomyPanel: document.getElementById("explorerAnatomyPanel"),
  explorerAnatomyContainer: document.getElementById("explorerAnatomyContainer"),
  clearMuscleSelectionBtn: document.getElementById("clearMuscleSelectionBtn"),
  statusBanner: document.getElementById("statusBanner"),
  exerciseGrid: document.getElementById("exerciseGrid"),
  paginationBar: document.getElementById("paginationBar"),
  loadMoreBtn: document.getElementById("loadMoreBtn"),
  modal: document.getElementById("exerciseModal"),
  closeModalBtn: document.getElementById("closeModalBtn"),
  detailCanvas: document.getElementById("detailCanvas"),
  detailGifFallback: document.getElementById("detailGifFallback"),
  detailNoMedia: document.getElementById("detailNoMedia"),
  phaseTrack: document.getElementById("phaseTrack"),
  playerControls: document.getElementById("playerControls"),
  playPauseBtn: document.getElementById("playPauseBtn"),
  playPauseIcon: document.getElementById("playPauseIcon"),
  playPauseLabel: document.getElementById("playPauseLabel"),
  replayBtn: document.getElementById("replayBtn"),
  timingReadout: document.getElementById("timingReadout"),
  modalBadges: document.getElementById("modalBadges"),
  modalTitle: document.getElementById("modalTitle"),
  modalMeta: document.getElementById("modalMeta"),
  modalAnatomyContainer: document.getElementById("modalAnatomyContainer"),
  modalFilterMuscleBtn: document.getElementById("modalFilterMuscleBtn"),
  modalInstructions: document.getElementById("modalInstructions"),
};

const muscleAdapter = new window.MuscleHighlightAdapter();
window.guhaMuscleAdapter = muscleAdapter;

const explorerDiagram = new window.AnatomicalBodyDiagram(els.explorerAnatomyContainer, {
  interactive: true,
  onSelectMuscle: ({ canonical, label, selected }) => {
    if (!selected) {
      clearDiagramMuscleFilter();
      return;
    }
    setDiagramMuscleFilter(canonical, label);
  },
});

const modalDiagram = new window.AnatomicalBodyDiagram(els.modalAnatomyContainer, {
  interactive: true,
  onSelectMuscle: ({ canonical, label, selected }) => {
    if (!selected) {
      els.modalFilterMuscleBtn.classList.add("hidden");
      return;
    }
    els.modalFilterMuscleBtn.textContent = `Filter: ${label}`;
    els.modalFilterMuscleBtn.dataset.canonical = canonical;
    els.modalFilterMuscleBtn.dataset.label = label;
    els.modalFilterMuscleBtn.classList.remove("hidden");
  },
});

muscleAdapter.bindMannequin(
  window.CANONICAL_TO_SVG_REGIONS,
  (regionId, color, role) => modalDiagram.paintRegion(regionId, color, role)
);

class GifAnimationPlayer {
  constructor(canvas, fallbackImg, noMediaEl, phaseTrackEl, timingReadoutEl) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.fallbackImg = fallbackImg;
    this.noMediaEl = noMediaEl;
    this.phaseTrackEl = phaseTrackEl;
    this.timingReadoutEl = timingReadoutEl;

    this.frames = [];
    this.isPlaying = false;
    this.speedKey = "normal";
    this.baseDurationMs = 450;
    this.stepIndex = 0;
    this.timerId = null;
    this.loadToken = 0;
    this.usingFallbackImg = false;
  }

  get currentDurationMs() {
    return Math.max(80, Math.round(this.baseDurationMs * SPEED_MULTIPLIERS[this.speedKey]));
  }

  async loadExercise(exercise) {
    this.stop();
    this.cleanupFrames();
    const token = ++this.loadToken;

    this.baseDurationMs = exercise.frameDurationMs || 450;
    this.stepIndex = 0;
    this.usingFallbackImg = false;

    this.canvas.classList.remove("hidden");
    this.fallbackImg.classList.add("hidden");
    this.noMediaEl.classList.add("hidden");
    els.playerControls.classList.remove("hidden");
    this.phaseTrackEl.classList.remove("hidden");

    if (!exercise.gifUrl && (!exercise.sourceFrames || exercise.sourceFrames.length === 0)) {
      this.canvas.classList.add("hidden");
      this.noMediaEl.classList.remove("hidden");
      els.playerControls.classList.add("hidden");
      this.phaseTrackEl.classList.add("hidden");
      this.timingReadoutEl.textContent = "No animation frames available";
      return;
    }

    this.drawLoadingState();

    let decodedFrames = null;

    // 1. Prefer decoding the generated GIF directly using ImageDecoder
    if (exercise.gifUrl && typeof window.ImageDecoder === "function") {
      try {
        decodedFrames = await this.decodeGifFrames(exercise.gifUrl);
      } catch (err) {
        console.warn("ImageDecoder GIF load failed, falling back to source frames:", err);
      }
    }

    if (token !== this.loadToken) {
      if (decodedFrames) {
        decodedFrames.forEach((f) => typeof f.close === "function" && f.close());
      }
      return;
    }

    // 2. Fallback: load the 3 source frames and arrange in [0, 1, 2, 1] ping-pong order
    if (!decodedFrames && exercise.sourceFrames && exercise.sourceFrames.length === 3) {
      try {
        const imgs = await Promise.all(exercise.sourceFrames.map((src) => this.loadImage(src)));
        if (token !== this.loadToken) return;
        decodedFrames = SEQUENCE.map((idx) => imgs[idx]);
      } catch (err) {
        console.warn("Source frame fallback failed:", err);
      }
    }

    if (token !== this.loadToken) return;

    // 3. Final fallback: display native animated GIF <img>
    if (!decodedFrames) {
      this.usingFallbackImg = true;
      this.canvas.classList.add("hidden");
      this.fallbackImg.src = exercise.gifUrl;
      this.fallbackImg.alt = `${exercise.name} animated demonstration`;
      this.fallbackImg.classList.remove("hidden");
      this.updateControlsUI();
      return;
    }

    this.frames = decodedFrames;
    this.renderCurrentFrame();
    this.play();
  }

  async decodeGifFrames(gifUrl) {
    const resp = await fetch(gifUrl);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const buf = await resp.arrayBuffer();
    const decoder = new ImageDecoder({ data: buf, type: "image/gif" });
    await decoder.tracks.ready;
    const count = decoder.tracks.selectedTrack.frameCount;
    const frames = [];
    for (let i = 0; i < count; i++) {
      const result = await decoder.decode({ frameIndex: i });
      frames.push(result.image);
    }
    decoder.close();
    return frames;
  }

  loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load ${src}`));
      img.src = src;
    });
  }

  drawLoadingState() {
    const { width, height } = this.canvas;
    this.ctx.fillStyle = "#181b20";
    this.ctx.fillRect(0, 0, width, height);
    this.ctx.fillStyle = "#9aa5b5";
    this.ctx.font = "16px Inter, sans-serif";
    this.ctx.textAlign = "center";
    this.ctx.fillText("Loading animation...", width / 2, height / 2);
  }

  renderCurrentFrame() {
    if (!this.frames.length || this.usingFallbackImg) return;
    const frame = this.frames[this.stepIndex % this.frames.length];
    const cw = this.canvas.width;
    const ch = this.canvas.height;

    this.ctx.fillStyle = "#181b20";
    this.ctx.fillRect(0, 0, cw, ch);

    const fw = frame.displayWidth || frame.naturalWidth || frame.width || cw;
    const fh = frame.displayHeight || frame.naturalHeight || frame.height || ch;
    const scale = Math.min(cw / fw, ch / fh);
    const dw = fw * scale;
    const dh = fh * scale;
    const dx = (cw - dw) / 2;
    const dy = (ch - dh) / 2;
    this.ctx.drawImage(frame, dx, dy, dw, dh);

    const pills = this.phaseTrackEl.querySelectorAll(".phase-pill");
    pills.forEach((pill, idx) => {
      pill.classList.toggle("active", idx === (this.stepIndex % 4));
    });
  }

  play() {
    if (this.usingFallbackImg) {
      this.isPlaying = true;
      this.updateControlsUI();
      return;
    }
    if (!this.frames.length) return;
    this.clearTimer();
    this.isPlaying = true;
    this.updateControlsUI();
    this.scheduleNextTick();
  }

  pause() {
    this.clearTimer();
    this.isPlaying = false;
    this.updateControlsUI();
  }

  togglePlayPause() {
    if (this.usingFallbackImg) {
      // Native <img> GIF fallback cannot freeze mid-frame; toggle src reload if paused
      if (this.isPlaying) {
        this.pause();
      } else {
        this.replay();
      }
      return;
    }
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  replay() {
    this.stepIndex = 0;
    if (this.usingFallbackImg && state.activeExercise?.gifUrl) {
      this.fallbackImg.src = "";
      this.fallbackImg.src = state.activeExercise.gifUrl;
      this.isPlaying = true;
      this.updateControlsUI();
      return;
    }
    this.renderCurrentFrame();
    this.play();
  }

  setSpeed(speedKey) {
    if (!SPEED_MULTIPLIERS[speedKey]) return;
    this.speedKey = speedKey;
    document.querySelectorAll(".speed-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.speed === speedKey);
    });
    if (this.isPlaying && !this.usingFallbackImg) {
      this.clearTimer();
      this.scheduleNextTick();
    }
    this.updateControlsUI();
  }

  scheduleNextTick() {
    this.timerId = window.setTimeout(() => {
      if (!this.isPlaying || !this.frames.length) return;
      this.stepIndex = (this.stepIndex + 1) % this.frames.length;
      this.renderCurrentFrame();
      this.scheduleNextTick();
    }, this.currentDurationMs);
  }

  clearTimer() {
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  updateControlsUI() {
    els.playPauseIcon.textContent = this.isPlaying ? "❚❚" : "▶";
    els.playPauseLabel.textContent = this.isPlaying ? "Pause" : "Play";
    const statusText = this.isPlaying ? "Continuous Loop" : "Paused";
    this.timingReadoutEl.textContent = `${this.currentDurationMs} ms / frame · ${statusText}`;
  }

  cleanupFrames() {
    for (const f of this.frames) {
      if (f && typeof f.close === "function") {
        try {
          f.close();
        } catch (_) {
          // ignore already closed
        }
      }
    }
    this.frames = [];
  }

  stop() {
    this.clearTimer();
    this.isPlaying = false;
  }
}

const player = new GifAnimationPlayer(
  els.detailCanvas,
  els.detailGifFallback,
  els.detailNoMedia,
  els.phaseTrack,
  els.timingReadout
);

function setupLazyObserver() {
  if (state.cardObserver) state.cardObserver.disconnect();
  state.cardObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const img = entry.target;
        const src = img.dataset.src;
        if (src && !img.getAttribute("src")) {
          img.src = src;
        }
        state.cardObserver.unobserve(img);
      }
    },
    { rootMargin: "220px 0px" }
  );
}

function populateSelect(selectEl, values, defaultLabel) {
  const unique = Array.from(new Set(values.filter(Boolean))).sort((a, b) => a.localeCompare(b));
  selectEl.innerHTML = `<option value="">${defaultLabel}</option>`;
  for (const val of unique) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = val.replace(/\b\w/g, (c) => c.toUpperCase());
    selectEl.appendChild(opt);
  }
}

function createExerciseCard(ex) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "exercise-card";
  card.setAttribute("aria-label", `View ${ex.name} details`);

  const media = document.createElement("div");
  media.className = "card-media";

  if (ex.gifUrl) {
    const img = document.createElement("img");
    img.className = "card-gif";
    img.dataset.src = ex.gifUrl;
    img.alt = `${ex.name} animation`;
    img.loading = "lazy";
    img.decoding = "async";
    img.onerror = () => {
      img.remove();
      const errBox = document.createElement("div");
      errBox.className = "card-placeholder";
      errBox.textContent = "Preview unavailable";
      media.appendChild(errBox);
    };
    media.appendChild(img);
    state.cardObserver.observe(img);
  } else {
    const placeholder = document.createElement("div");
    placeholder.className = "card-placeholder";
    placeholder.textContent = ex.error ? `Unavailable: ${ex.error}` : "Instructions only";
    media.appendChild(placeholder);
  }

  const diffPill = document.createElement("span");
  diffPill.className = `difficulty-pill difficulty-${ex.difficulty}`;
  diffPill.textContent = ex.difficulty;
  media.appendChild(diffPill);

  const content = document.createElement("div");
  content.className = "card-content";

  const title = document.createElement("h2");
  title.className = "card-title";
  title.textContent = ex.name;

  const tags = document.createElement("div");
  tags.className = "card-tags";
  tags.innerHTML = `
    <span class="tag"><strong>Target:</strong> ${escapeHtml(ex.target)}</span>
    <span class="tag"><strong>Part:</strong> ${escapeHtml(ex.bodyPart)}</span>
    <span class="tag"><strong>Equip:</strong> ${escapeHtml(ex.equipment)}</span>
  `;

  content.appendChild(title);
  content.appendChild(tags);
  card.appendChild(media);
  card.appendChild(content);

  card.addEventListener("click", () => openExerciseModal(ex));
  return card;
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = String(text ?? "");
  return div.innerHTML;
}

function setDiagramMuscleFilter(canonical, label) {
  state.selectedMuscleFilter = { canonical, label };
  explorerDiagram.highlightCanonicalSelection(canonical);
  els.activeMuscleChip.textContent = `Muscle: ${label} ×`;
  els.activeMuscleChip.classList.remove("hidden");
  els.clearMuscleSelectionBtn.classList.remove("hidden");
  applyFilters();
}

function clearDiagramMuscleFilter() {
  state.selectedMuscleFilter = null;
  explorerDiagram.clearSelectedRegion();
  explorerDiagram.highlightCanonicalSelection(null);
  els.activeMuscleChip.classList.add("hidden");
  els.clearMuscleSelectionBtn.classList.add("hidden");
  applyFilters();
}

function exerciseMatchesMuscleFilter(ex, selectedCanonical) {
  const mapping = state.muscleMapById.get(ex.id);
  if (!mapping) return false;
  const all = [...(mapping.primaryMuscles || []), ...(mapping.secondaryMuscles || [])];
  if (all.includes(selectedCanonical)) return true;

  // Match broad group equivalents (e.g. clicking Upper Pec also matches general Pectoralis,
  // clicking Anterior Deltoid also matches Deltoids, clicking Soleus matches Calf Muscles)
  const regionIds = window.CANONICAL_TO_SVG_REGIONS[selectedCanonical] || [];
  for (const m of all) {
    const mRegions = window.CANONICAL_TO_SVG_REGIONS[m] || [];
    if (regionIds.some((r) => mRegions.includes(r))) {
      return true;
    }
  }
  return false;
}

function applyFilters() {
  const q = els.searchInput.value.trim().toLowerCase();
  const bodyPart = els.bodyPartFilter.value;
  const target = els.targetFilter.value;
  const equipment = els.equipmentFilter.value;
  const difficulty = els.difficultyFilter.value;
  const mediaMode = els.mediaFilter.value;
  const muscleFilter = state.selectedMuscleFilter?.canonical || "";

  state.filtered = state.exercises.filter((ex) => {
    if (mediaMode === "animated" && !ex.gifUrl) return false;
    if (bodyPart && ex.bodyPart !== bodyPart) return false;
    if (target && ex.target !== target) return false;
    if (equipment && ex.equipment !== equipment) return false;
    if (difficulty && ex.difficulty !== difficulty) return false;
    if (muscleFilter && !exerciseMatchesMuscleFilter(ex, muscleFilter)) return false;
    if (q) {
      const hay = `${ex.name} ${ex.target} ${ex.bodyPart} ${ex.equipment} ${ex.difficulty}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  state.renderedCount = 0;
  els.exerciseGrid.innerHTML = "";
  setupLazyObserver();
  renderNextBatch();
}

function renderNextBatch() {
  const total = state.filtered.length;
  const nextEnd = Math.min(total, state.renderedCount + PAGE_SIZE);
  const frag = document.createDocumentFragment();

  for (let i = state.renderedCount; i < nextEnd; i++) {
    frag.appendChild(createExerciseCard(state.filtered[i]));
  }
  els.exerciseGrid.appendChild(frag);
  state.renderedCount = nextEnd;

  els.resultsCount.textContent = `Showing ${state.renderedCount} of ${total} matching exercises`;
  els.paginationBar.classList.toggle("hidden", state.renderedCount >= total);

  if (total === 0) {
    els.exerciseGrid.innerHTML = `<div class="card-placeholder">No exercises match your current filters.</div>`;
  }
}

function openExerciseModal(ex) {
  state.activeExercise = ex;
  els.modalTitle.textContent = ex.name;

  const mapping = state.muscleMapById.get(ex.id) || null;
  modalDiagram.clearSelectedRegion();
  els.modalFilterMuscleBtn.classList.add("hidden");
  muscleAdapter.setExerciseMuscles(mapping);
  modalDiagram.highlightByBodyViews(mapping?.bodyView || []);

  els.modalBadges.innerHTML = `
    <span class="badge difficulty-${escapeHtml(ex.difficulty)}">${escapeHtml(ex.difficulty)}</span>
    <span class="badge">${escapeHtml(ex.movementPattern || "general")}</span>
    <span class="badge">${ex.gifUrl ? "Animated GIF" : "Instructions Only"}</span>
  `;

  const secondary = mapping?.secondaryMuscleLabels?.length
    ? mapping.secondaryMuscleLabels.join(", ")
    : (ex.secondaryMuscles?.length ? ex.secondaryMuscles.join(", ") : "None listed");
  const primaryDisplay = mapping?.primaryMuscleLabels?.length
    ? mapping.primaryMuscleLabels.join(", ")
    : ex.target;

  els.modalMeta.innerHTML = `
    <div class="meta-item"><dt>Target Muscle</dt><dd>${escapeHtml(primaryDisplay)}</dd></div>
    <div class="meta-item"><dt>Body Part</dt><dd>${escapeHtml(ex.bodyPart)}</dd></div>
    <div class="meta-item"><dt>Equipment</dt><dd>${escapeHtml(ex.equipment)}</dd></div>
    <div class="meta-item"><dt>Secondary Muscles</dt><dd>${escapeHtml(secondary)}</dd></div>
  `;

  els.modalInstructions.innerHTML = "";
  const steps = ex.instructions?.length ? ex.instructions : ["No written instructions provided."];
  for (const step of steps) {
    const li = document.createElement("li");
    li.textContent = step;
    els.modalInstructions.appendChild(li);
  }

  els.modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  player.loadExercise(ex);
}

function closeExerciseModal() {
  player.stop();
  player.cleanupFrames();
  muscleAdapter.resetMuscleHighlights();
  state.activeExercise = null;
  els.modal.classList.add("hidden");
  document.body.style.overflow = "";
}

function showBanner(msg) {
  els.statusBanner.textContent = msg;
  els.statusBanner.classList.remove("hidden");
}

async function init() {
  try {
    const [manifestResp, mappingResp] = await Promise.all([
      fetch("../generated/manifest.json"),
      fetch("../generated/exercise_muscle_mapping.json").catch(() => null),
    ]);
    if (!manifestResp.ok) {
      throw new Error(`Could not load ../generated/manifest.json (HTTP ${manifestResp.status})`);
    }
    const manifest = await manifestResp.json();
    state.manifest = manifest;
    state.exercises = manifest.exercises || [];

    if (mappingResp && mappingResp.ok) {
      const mappingData = await mappingResp.json();
      state.canonicalMuscles = mappingData.canonicalMuscles || {};
      state.muscleMapById = new Map(
        (mappingData.mappings || []).map((m) => [String(m.exerciseId), m])
      );
    }

    const stats = manifest.stats || {};
    els.headerStats.textContent = `${stats.generatedCount || 0} Animated GIFs · ${state.exercises.length} Total Exercises`;

    if (stats.errorCount > 0) {
      showBanner(`${stats.errorCount} dataset folder(s) had validation errors and were skipped safely without interrupting the library.`);
    }

    populateSelect(els.bodyPartFilter, state.exercises.map((e) => e.bodyPart), "All Body Parts");
    populateSelect(els.targetFilter, state.exercises.map((e) => e.target), "All Target Muscles");
    populateSelect(els.equipmentFilter, state.exercises.map((e) => e.equipment), "All Equipment");

    applyFilters();
  } catch (err) {
    console.error(err);
    els.headerStats.textContent = "Manifest load failed";
    showBanner(
      `Unable to load exercise manifest (${err.message}). Make sure you generated GIFs first and serve GUHAFIT over a local HTTP server (e.g. python -m http.server 8000).`
    );
  }
}

// Event Listeners
let searchTimer = null;
els.searchInput.addEventListener("input", () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(applyFilters, 140);
});

[
  els.bodyPartFilter,
  els.targetFilter,
  els.equipmentFilter,
  els.difficultyFilter,
  els.mediaFilter,
].forEach((sel) => sel.addEventListener("change", applyFilters));

els.clearFiltersBtn.addEventListener("click", () => {
  els.searchInput.value = "";
  els.bodyPartFilter.value = "";
  els.targetFilter.value = "";
  els.equipmentFilter.value = "";
  els.difficultyFilter.value = "";
  els.mediaFilter.value = "animated";
  clearDiagramMuscleFilter();
});

els.activeMuscleChip.addEventListener("click", clearDiagramMuscleFilter);
els.clearMuscleSelectionBtn.addEventListener("click", clearDiagramMuscleFilter);

els.toggleExplorerMapBtn.addEventListener("click", () => {
  const isHidden = els.explorerAnatomyPanel.classList.toggle("hidden");
  els.toggleExplorerMapBtn.textContent = isHidden ? "Show Muscle Map" : "Hide Muscle Map";
  els.toggleExplorerMapBtn.setAttribute("aria-expanded", String(!isHidden));
});

els.modalFilterMuscleBtn.addEventListener("click", () => {
  const canonical = els.modalFilterMuscleBtn.dataset.canonical;
  const label = els.modalFilterMuscleBtn.dataset.label;
  if (!canonical) return;
  closeExerciseModal();
  setDiagramMuscleFilter(canonical, label);
});

els.loadMoreBtn.addEventListener("click", renderNextBatch);
els.closeModalBtn.addEventListener("click", closeExerciseModal);
els.modal.addEventListener("click", (e) => {
  if (e.target.dataset.closeModal === "true") closeExerciseModal();
});

els.playPauseBtn.addEventListener("click", () => player.togglePlayPause());
els.replayBtn.addEventListener("click", () => player.replay());

document.querySelectorAll(".speed-btn").forEach((btn) => {
  btn.addEventListener("click", () => player.setSpeed(btn.dataset.speed));
});

document.addEventListener("keydown", (e) => {
  if (els.modal.classList.contains("hidden")) return;
  if (e.key === "Escape") closeExerciseModal();
  if (e.key === " " && document.activeElement?.tagName !== "BUTTON") {
    e.preventDefault();
    player.togglePlayPause();
  }
});

let wasPlayingBeforeHide = false;
document.addEventListener("visibilitychange", () => {
  if (els.modal.classList.contains("hidden")) return;
  if (document.hidden) {
    wasPlayingBeforeHide = player.isPlaying;
    if (player.isPlaying) player.pause();
  } else if (wasPlayingBeforeHide) {
    player.play();
    wasPlayingBeforeHide = false;
  }
});

init();
