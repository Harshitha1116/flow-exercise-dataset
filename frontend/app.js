/**
 * Flow Exercise Dataset & Guha Fitness — Local Viewer Frontend
 *
 * - Dynamically consumes `/api/catalog` discovered from `data/`, `assets/`, `generated/`, and `previews/`.
 * - Displays all exercises with ID + name, original SVG animations, generated GIFs, and preview media.
 * - Preserves interactive Front/Back anatomical muscle map filtering and detail highlighting.
 */

const PAGE_SIZE = 24;
const SPEED_MULTIPLIERS = {
  slow: 1.6,
  normal: 1.0,
  fast: 0.5,
};
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');

const state = {
  catalog: null,
  exercises: [],
  datasetPreviews: { gifs: [], pngs: [], mp4s: [] },
  muscleMapById: new Map(),
  canonicalMuscles: {},
  selectedMuscleFilter: null,
  filtered: [],
  renderedCount: 0,
  cardObserver: null,
  activeExercise: null,
  activeMediaMode: 'svg',
};

const els = {
  headerStats: document.getElementById('headerStats'),
  toggleShowcaseBtn: document.getElementById('toggleShowcaseBtn'),
  showcasePanel: document.getElementById('showcasePanel'),
  closeShowcaseBtn: document.getElementById('closeShowcaseBtn'),
  showcaseGrid: document.getElementById('showcaseGrid'),
  searchInput: document.getElementById('searchInput'),
  bodyPartFilter: document.getElementById('bodyPartFilter'),
  targetFilter: document.getElementById('targetFilter'),
  equipmentFilter: document.getElementById('equipmentFilter'),
  difficultyFilter: document.getElementById('difficultyFilter'),
  mediaFilter: document.getElementById('mediaFilter'),
  clearFiltersBtn: document.getElementById('clearFiltersBtn'),
  resultsCount: document.getElementById('resultsCount'),
  activeMuscleChip: document.getElementById('activeMuscleChip'),
  toggleExplorerMapBtn: document.getElementById('toggleExplorerMapBtn'),
  explorerAnatomyPanel: document.getElementById('explorerAnatomyPanel'),
  explorerAnatomyContainer: document.getElementById('explorerAnatomyContainer'),
  clearMuscleSelectionBtn: document.getElementById('clearMuscleSelectionBtn'),
  statusBanner: document.getElementById('statusBanner'),
  exerciseGrid: document.getElementById('exerciseGrid'),
  paginationBar: document.getElementById('paginationBar'),
  loadMoreBtn: document.getElementById('loadMoreBtn'),
  modal: document.getElementById('exerciseModal'),
  closeModalBtn: document.getElementById('closeModalBtn'),
  mediaModeTabs: document.getElementById('mediaModeTabs'),
  detailSvgStage: document.getElementById('detailSvgStage'),
  detailGifStage: document.getElementById('detailGifStage'),
  detailPreviewGallery: document.getElementById('detailPreviewGallery'),
  detailNoMedia: document.getElementById('detailNoMedia'),
  detailNoMediaText: document.getElementById('detailNoMediaText'),
  svgFrameStrip: document.getElementById('svgFrameStrip'),
  phaseTrack: document.getElementById('phaseTrack'),
  playerControls: document.getElementById('playerControls'),
  playPauseBtn: document.getElementById('playPauseBtn'),
  playPauseIcon: document.getElementById('playPauseIcon'),
  playPauseLabel: document.getElementById('playPauseLabel'),
  replayBtn: document.getElementById('replayBtn'),
  timingReadout: document.getElementById('timingReadout'),
  modalBadges: document.getElementById('modalBadges'),
  modalTitle: document.getElementById('modalTitle'),
  modalMeta: document.getElementById('modalMeta'),
  modalAnatomyContainer: document.getElementById('modalAnatomyContainer'),
  modalFilterMuscleBtn: document.getElementById('modalFilterMuscleBtn'),
  modalInstructions: document.getElementById('modalInstructions'),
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
      els.modalFilterMuscleBtn.classList.add('hidden');
      return;
    }
    els.modalFilterMuscleBtn.textContent = `Filter: ${label}`;
    els.modalFilterMuscleBtn.dataset.canonical = canonical;
    els.modalFilterMuscleBtn.dataset.label = label;
    els.modalFilterMuscleBtn.classList.remove('hidden');
  },
});

muscleAdapter.bindMannequin(
  window.CANONICAL_TO_SVG_REGIONS,
  (regionId, color, role) => modalDiagram.paintRegion(regionId, color, role)
);

class SvgSequencePlayer {
  constructor() {
    this.frames = [];
    this.sequence = [0, 1, 2, 1];
    this.baseDurationMs = 450;
    this.speedKey = 'normal';
    this.stepIndex = 0;
    this.isPlaying = false;
    this.timerId = null;
    this.loadToken = 0;
  }

  get currentDurationMs() {
    return Math.max(80, Math.round(this.baseDurationMs * SPEED_MULTIPLIERS[this.speedKey]));
  }

  async load(exercise) {
    this.stop();
    const token = ++this.loadToken;
    this.frames = exercise.svgFrames || [];
    this.sequence = exercise.sequence?.length ? exercise.sequence : [0, 1, 2, 1];
    this.baseDurationMs = exercise.frameDurationMs || 450;
    this.stepIndex = 0;

    if (!this.frames.length) return false;

    // Preload all SVG frames so swapping src never flickers
    await Promise.all(
      this.frames.map((src) => new Promise((resolve) => {
        const img = new Image();
        img.onload = resolve;
        img.onerror = resolve;
        img.src = src;
      }))
    );
    if (token !== this.loadToken) return false;

    this.renderCurrentFrame();
    if (!REDUCED_MOTION.matches && this.frames.length > 1) {
      this.play();
    } else {
      this.updateControlsUI();
    }
    return true;
  }

  renderCurrentFrame() {
    if (!this.frames.length) return;
    const frameIndex = this.sequence[this.stepIndex % this.sequence.length] ?? 0;
    const src = this.frames[frameIndex] || this.frames[0];
    els.detailSvgStage.src = src;
    els.detailSvgStage.alt = `${state.activeExercise?.name || 'Exercise'} frame ${frameIndex + 1}`;

    els.phaseTrack.querySelectorAll('.phase-pill').forEach((pill, idx) => {
      pill.classList.toggle('active', idx === (this.stepIndex % this.sequence.length));
    });
    els.svgFrameStrip.querySelectorAll('.svg-thumb-btn').forEach((btn, idx) => {
      btn.classList.toggle('active', idx === frameIndex);
    });
  }

  jumpToFrame(frameIndex) {
    this.pause();
    const seqIdx = this.sequence.indexOf(frameIndex);
    this.stepIndex = seqIdx >= 0 ? seqIdx : 0;
    this.renderCurrentFrame();
  }

  play() {
    if (this.frames.length <= 1) return;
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
    if (this.isPlaying) this.pause();
    else this.play();
  }

  replay() {
    this.stepIndex = 0;
    this.renderCurrentFrame();
    this.play();
  }

  setSpeed(speedKey) {
    if (!SPEED_MULTIPLIERS[speedKey]) return;
    this.speedKey = speedKey;
    document.querySelectorAll('.speed-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.speed === speedKey);
    });
    if (this.isPlaying) {
      this.clearTimer();
      this.scheduleNextTick();
    }
    this.updateControlsUI();
  }

  scheduleNextTick() {
    this.timerId = window.setTimeout(() => {
      if (!this.isPlaying || !this.frames.length) return;
      this.stepIndex = (this.stepIndex + 1) % this.sequence.length;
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
    els.playPauseIcon.textContent = this.isPlaying ? '❚❚' : '▶';
    els.playPauseLabel.textContent = this.isPlaying ? 'Pause' : 'Play';
    const statusText = this.isPlaying ? 'Original SVG Loop' : 'Paused';
    els.timingReadout.textContent = `${this.currentDurationMs} ms / frame · ${statusText}`;
  }

  stop() {
    this.clearTimer();
    this.isPlaying = false;
  }
}

const svgPlayer = new SvgSequencePlayer();

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = String(text ?? '');
  return div.innerHTML;
}

function setupLazyObserver() {
  if (state.cardObserver) state.cardObserver.disconnect();
  state.cardObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const img = entry.target;
        const src = img.dataset.src;
        if (src && !img.getAttribute('src')) {
          img.src = src;
        }
        state.cardObserver.unobserve(img);
      }
    },
    { rootMargin: '220px 0px' }
  );
}

function populateSelect(selectEl, values, defaultLabel) {
  const unique = Array.from(new Set(values.filter(Boolean))).sort((a, b) => a.localeCompare(b));
  selectEl.innerHTML = `<option value="">${defaultLabel}</option>`;
  for (const val of unique) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = val.replace(/\b\w/g, (c) => c.toUpperCase());
    selectEl.appendChild(opt);
  }
}

function renderShowcasePreviews() {
  const { gifs, pngs, mp4s } = state.datasetPreviews;
  const items = [
    ...gifs.map((item) => ({ ...item, type: 'GIF' })),
    ...pngs.map((item) => ({ ...item, type: 'PNG' })),
    ...mp4s.map((item) => ({ ...item, type: 'MP4' })),
  ];

  els.showcaseGrid.innerHTML = '';
  if (!items.length) {
    els.showcaseGrid.innerHTML = '<div class="card-placeholder">No dataset-wide showcase previews found in previews/.</div>';
    return;
  }

  for (const item of items) {
    const card = document.createElement('div');
    card.className = 'showcase-card';

    if (item.type === 'MP4') {
      const video = document.createElement('video');
      video.src = item.url;
      video.controls = true;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.preload = 'metadata';
      card.appendChild(video);
    } else {
      const img = document.createElement('img');
      img.src = item.url;
      img.alt = `${item.name} dataset preview`;
      img.loading = 'lazy';
      card.appendChild(img);
    }

    const cap = document.createElement('div');
    cap.className = 'showcase-caption';
    cap.innerHTML = `<span>${escapeHtml(item.name)}</span><span>${item.type}</span>`;
    card.appendChild(cap);
    els.showcaseGrid.appendChild(card);
  }
}

function createCardPreviewElement(ex, mediaEl) {
  const primaryThumb = ex.svgFrames?.[0] || ex.gifUrl || ex.previews?.gifs?.[0] || ex.previews?.pngs?.[0] || null;
  if (!primaryThumb) {
    const placeholder = document.createElement('div');
    placeholder.className = 'card-placeholder';
    placeholder.textContent = 'No visual preview (Instructions only)';
    mediaEl.appendChild(placeholder);
    return null;
  }

  const img = document.createElement('img');
  img.className = 'card-gif';
  img.dataset.src = primaryThumb;
  img.alt = `${ex.name} (${ex.id}) preview`;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.onerror = () => {
    img.remove();
    const errBox = document.createElement('div');
    errBox.className = 'card-placeholder';
    errBox.textContent = 'Preview unavailable';
    mediaEl.appendChild(errBox);
  };
  mediaEl.appendChild(img);
  state.cardObserver.observe(img);
  return img;
}

function attachCardHoverAnimation(card, img, ex) {
  if (!img || !ex.svgFrames || ex.svgFrames.length <= 1 || REDUCED_MOTION.matches) return;
  const seq = ex.sequence?.length ? ex.sequence : [0, 1, 2, 1];
  let timer = null;
  let step = 0;

  const start = () => {
    if (timer) return;
    for (const src of ex.svgFrames) {
      const preload = new Image();
      preload.src = src;
    }
    timer = window.setInterval(() => {
      step = (step + 1) % seq.length;
      const idx = seq[step] ?? 0;
      img.src = ex.svgFrames[idx] || ex.svgFrames[0];
    }, ex.frameDurationMs || 450);
  };

  const stop = () => {
    if (timer) {
      window.clearInterval(timer);
      timer = null;
    }
    step = 0;
    img.src = ex.svgFrames[0];
  };

  card.addEventListener('mouseenter', start);
  card.addEventListener('mouseleave', stop);
  card.addEventListener('focus', start);
  card.addEventListener('blur', stop);
}

function createExerciseCard(ex) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'exercise-card';
  card.setAttribute('aria-label', `View ${ex.name} (#${ex.id}) details`);

  const media = document.createElement('div');
  media.className = 'card-media';

  const img = createCardPreviewElement(ex, media);

  const idPill = document.createElement('span');
  idPill.className = 'card-id-pill';
  idPill.textContent = `#${ex.id}`;
  media.appendChild(idPill);

  const diffPill = document.createElement('span');
  diffPill.className = `difficulty-pill difficulty-${ex.difficulty}`;
  diffPill.textContent = ex.difficulty;
  media.appendChild(diffPill);

  const badges = document.createElement('div');
  badges.className = 'card-media-badges';
  if (ex.hasSvg) {
    badges.innerHTML += `<span class="media-chip media-chip-svg">SVG · ${ex.svgFrames.length}f</span>`;
  }
  if (ex.hasGif) {
    badges.innerHTML += '<span class="media-chip">GIF</span>';
  }
  if (ex.hasPreviewMedia) {
    badges.innerHTML += '<span class="media-chip media-chip-preview">Preview</span>';
  }
  if (!ex.hasSvg && !ex.hasGif && !ex.hasPreviewMedia) {
    badges.innerHTML += '<span class="media-chip">Text Only</span>';
  }
  media.appendChild(badges);

  const content = document.createElement('div');
  content.className = 'card-content';

  const title = document.createElement('h2');
  title.className = 'card-title';
  title.textContent = ex.name;

  const tags = document.createElement('div');
  tags.className = 'card-tags';
  tags.innerHTML = `
    <span class="tag"><strong>Target:</strong> ${escapeHtml(ex.target)}</span>
    <span class="tag"><strong>Part:</strong> ${escapeHtml(ex.bodyPart)}</span>
    <span class="tag"><strong>Equip:</strong> ${escapeHtml(ex.equipment)}</span>
  `;

  content.appendChild(title);
  content.appendChild(tags);
  card.appendChild(media);
  card.appendChild(content);

  attachCardHoverAnimation(card, img, ex);
  card.addEventListener('click', () => openExerciseModal(ex));
  return card;
}

function setDiagramMuscleFilter(canonical, label) {
  state.selectedMuscleFilter = { canonical, label };
  explorerDiagram.highlightCanonicalSelection(canonical);
  els.activeMuscleChip.textContent = `Muscle: ${label} ×`;
  els.activeMuscleChip.classList.remove('hidden');
  els.clearMuscleSelectionBtn.classList.remove('hidden');
  applyFilters();
}

function clearDiagramMuscleFilter() {
  state.selectedMuscleFilter = null;
  explorerDiagram.clearSelectedRegion();
  explorerDiagram.highlightCanonicalSelection(null);
  els.activeMuscleChip.classList.add('hidden');
  els.clearMuscleSelectionBtn.classList.add('hidden');
  applyFilters();
}

function exerciseMatchesMuscleFilter(ex, selectedCanonical) {
  const mapping = state.muscleMapById.get(ex.id);
  if (!mapping) return false;
  const all = [...(mapping.primaryMuscles || []), ...(mapping.secondaryMuscles || [])];
  if (all.includes(selectedCanonical)) return true;

  const regionIds = window.CANONICAL_TO_SVG_REGIONS[selectedCanonical] || [];
  for (const m of all) {
    const mRegions = window.CANONICAL_TO_SVG_REGIONS[m] || [];
    if (regionIds.some((r) => mRegions.includes(r))) return true;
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
  const muscleFilter = state.selectedMuscleFilter?.canonical || '';

  state.filtered = state.exercises.filter((ex) => {
    if (mediaMode === 'svg' && !ex.hasSvg) return false;
    if (mediaMode === 'gif' && !ex.hasGif) return false;
    if (mediaMode === 'preview' && !ex.hasPreviewMedia) return false;
    if (mediaMode === 'instructions-only' && (ex.hasSvg || ex.hasGif || ex.hasPreviewMedia)) return false;

    if (bodyPart && ex.bodyPart !== bodyPart) return false;
    if (target && ex.target !== target) return false;
    if (equipment && ex.equipment !== equipment) return false;
    if (difficulty && ex.difficulty !== difficulty) return false;
    if (muscleFilter && !exerciseMatchesMuscleFilter(ex, muscleFilter)) return false;

    if (q) {
      const hay = `${ex.id} #${ex.id} ${ex.name} ${ex.target} ${ex.bodyPart} ${ex.equipment} ${ex.movementPattern} ${ex.difficulty}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  state.renderedCount = 0;
  els.exerciseGrid.innerHTML = '';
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
  els.paginationBar.classList.toggle('hidden', state.renderedCount >= total);

  if (total === 0) {
    els.exerciseGrid.innerHTML = '<div class="card-placeholder">No exercises match your current filters.</div>';
  }
}

function renderSvgStrip(ex) {
  els.svgFrameStrip.innerHTML = '';
  if (!ex.svgFrames?.length) {
    els.svgFrameStrip.classList.add('hidden');
    return;
  }

  ex.svgFrames.forEach((src, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'svg-thumb-btn';
    btn.innerHTML = `<img src="${escapeHtml(src)}" alt="Frame ${index + 1}" /><span>Frame ${index + 1}</span>`;
    btn.addEventListener('click', () => svgPlayer.jumpToFrame(index));
    els.svgFrameStrip.appendChild(btn);
  });
  els.svgFrameStrip.classList.remove('hidden');
}

function renderPreviewGallery(ex) {
  const gifs = ex.previews?.gifs || [];
  const pngs = ex.previews?.pngs || [];
  const mp4s = ex.previews?.mp4s || [];
  const total = gifs.length + pngs.length + mp4s.length;

  els.detailPreviewGallery.innerHTML = '';
  if (!total) return false;

  for (const url of gifs) {
    const item = document.createElement('div');
    item.className = 'detail-preview-item';
    item.innerHTML = `<img src="${escapeHtml(url)}" alt="${escapeHtml(ex.name)} preview GIF" /><span class="detail-preview-label">Preview GIF (${escapeHtml(url)})</span>`;
    els.detailPreviewGallery.appendChild(item);
  }
  for (const url of pngs) {
    const item = document.createElement('div');
    item.className = 'detail-preview-item';
    item.innerHTML = `<img src="${escapeHtml(url)}" alt="${escapeHtml(ex.name)} preview PNG" /><span class="detail-preview-label">Preview PNG (${escapeHtml(url)})</span>`;
    els.detailPreviewGallery.appendChild(item);
  }
  for (const url of mp4s) {
    const item = document.createElement('div');
    item.className = 'detail-preview-item';
    item.innerHTML = `<video src="${escapeHtml(url)}" controls loop muted playsinline></video><span class="detail-preview-label">Preview MP4 (${escapeHtml(url)})</span>`;
    els.detailPreviewGallery.appendChild(item);
  }
  return true;
}

function hideAllModalStages() {
  svgPlayer.stop();
  els.detailSvgStage.classList.add('hidden');
  els.detailGifStage.classList.add('hidden');
  els.detailPreviewGallery.classList.add('hidden');
  els.detailNoMedia.classList.add('hidden');
  els.svgFrameStrip.classList.add('hidden');
  els.phaseTrack.classList.add('hidden');
  els.playerControls.classList.add('hidden');
}

function setModalMediaMode(mode) {
  const ex = state.activeExercise;
  if (!ex) return;
  state.activeMediaMode = mode;

  els.mediaModeTabs.querySelectorAll('.media-tab').forEach((tab) => {
    const active = tab.dataset.mode === mode;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });

  hideAllModalStages();

  if (mode === 'svg') {
    if (!ex.hasSvg) {
      els.detailNoMediaText.textContent = 'No original SVG frames exist for this exercise (instructions-only record).';
      els.detailNoMedia.classList.remove('hidden');
      els.timingReadout.textContent = 'SVG animation unavailable';
      return;
    }
    els.detailSvgStage.classList.remove('hidden');
    els.phaseTrack.classList.remove('hidden');
    els.playerControls.classList.remove('hidden');
    renderSvgStrip(ex);
    svgPlayer.load(ex);
    return;
  }

  if (mode === 'gif') {
    if (!ex.gifUrl) {
      els.detailNoMediaText.textContent = 'No generated GIF exists for this exercise.';
      els.detailNoMedia.classList.remove('hidden');
      els.timingReadout.textContent = 'Generated GIF unavailable';
      return;
    }
    els.detailGifStage.src = ex.gifUrl;
    els.detailGifStage.alt = `${ex.name} generated looping GIF`;
    els.detailGifStage.classList.remove('hidden');
    els.timingReadout.textContent = `${ex.frameDurationMs || 450} ms / frame · Generated Looping GIF`;
    return;
  }

  if (mode === 'preview') {
    const hasItems = renderPreviewGallery(ex);
    if (!hasItems) {
      els.detailNoMediaText.textContent = 'No standalone GIF, PNG, or MP4 preview exists in previews/ for this exercise. Open "Dataset Previews" in the header for the dataset showcase.';
      els.detailNoMedia.classList.remove('hidden');
      els.timingReadout.textContent = 'No standalone preview media';
      return;
    }
    els.detailPreviewGallery.classList.remove('hidden');
    els.timingReadout.textContent = 'Standalone preview media from repository';
  }
}

function openExerciseModal(ex) {
  state.activeExercise = ex;
  els.modalTitle.textContent = `${ex.name} (#${ex.id})`;

  const mapping = state.muscleMapById.get(ex.id) || null;
  modalDiagram.clearSelectedRegion();
  els.modalFilterMuscleBtn.classList.add('hidden');
  muscleAdapter.setExerciseMuscles(mapping);
  modalDiagram.highlightByBodyViews(mapping?.bodyView || []);

  els.modalBadges.innerHTML = `
    <span class="badge">#${escapeHtml(ex.id)}</span>
    <span class="badge difficulty-${escapeHtml(ex.difficulty)}">${escapeHtml(ex.difficulty)}</span>
    <span class="badge">${escapeHtml(ex.movementPattern || 'general')}</span>
    <span class="badge">${ex.hasSvg ? 'Original SVG' : 'Instructions Only'}</span>
    ${ex.hasGif ? '<span class="badge">Generated GIF</span>' : ''}
    ${ex.hasPreviewMedia ? '<span class="badge">Preview Media</span>' : ''}
  `;

  const secondary = mapping?.secondaryMuscleLabels?.length
    ? mapping.secondaryMuscleLabels.join(', ')
    : (ex.secondaryMuscles?.length ? ex.secondaryMuscles.join(', ') : 'None listed');
  const primaryDisplay = mapping?.primaryMuscleLabels?.length
    ? mapping.primaryMuscleLabels.join(', ')
    : ex.target;

  els.modalMeta.innerHTML = `
    <div class="meta-item"><dt>Exercise ID</dt><dd>#${escapeHtml(ex.id)}</dd></div>
    <div class="meta-item"><dt>Target Muscle</dt><dd>${escapeHtml(primaryDisplay)}</dd></div>
    <div class="meta-item"><dt>Body Part</dt><dd>${escapeHtml(ex.bodyPart)}</dd></div>
    <div class="meta-item"><dt>Equipment</dt><dd>${escapeHtml(ex.equipment)}</dd></div>
    <div class="meta-item"><dt>Secondary Muscles</dt><dd>${escapeHtml(secondary)}</dd></div>
    <div class="meta-item"><dt>Licenses</dt><dd>${escapeHtml(ex.dataLicense)}${ex.animationLicense ? ` / ${escapeHtml(ex.animationLicense)}` : ''}</dd></div>
  `;

  els.modalInstructions.innerHTML = '';
  const steps = ex.instructions?.length ? ex.instructions : ['No written instructions provided.'];
  for (const step of steps) {
    const li = document.createElement('li');
    li.textContent = step;
    els.modalInstructions.appendChild(li);
  }

  els.modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  const defaultMode = ex.hasSvg ? 'svg' : (ex.hasGif ? 'gif' : 'preview');
  setModalMediaMode(defaultMode);
}

function closeExerciseModal() {
  hideAllModalStages();
  muscleAdapter.resetMuscleHighlights();
  state.activeExercise = null;
  els.modal.classList.add('hidden');
  document.body.style.overflow = '';
}

function showBanner(msg) {
  els.statusBanner.textContent = msg;
  els.statusBanner.classList.remove('hidden');
}

async function init() {
  try {
    const resp = await fetch('/api/catalog');
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const catalog = await resp.json();
    state.catalog = catalog;
    state.exercises = catalog.exercises || [];
    state.datasetPreviews = catalog.datasetPreviews || { gifs: [], pngs: [], mp4s: [] };

    if (catalog.muscleMapping) {
      state.canonicalMuscles = catalog.muscleMapping.canonicalMuscles || {};
      state.muscleMapById = new Map(
        (catalog.muscleMapping.mappings || []).map((m) => [String(m.exerciseId), m])
      );
    }

    const stats = catalog.stats || {};
    els.headerStats.textContent = `${stats.totalExercises || 0} Exercises · ${stats.svgAnimatedCount || 0} SVG Animations · ${stats.generatedGifCount || 0} GIFs`;

    renderShowcasePreviews();
    populateSelect(els.bodyPartFilter, state.exercises.map((e) => e.bodyPart), 'All Body Parts');
    populateSelect(els.targetFilter, state.exercises.map((e) => e.target), 'All Target Muscles');
    populateSelect(els.equipmentFilter, state.exercises.map((e) => e.equipment), 'All Equipment');

    applyFilters();
  } catch (err) {
    console.error(err);
    els.headerStats.textContent = 'Dataset load failed';
    showBanner(`Unable to load /api/catalog (${err.message}). Start the local server with "npm start".`);
  }
}

let searchTimer = null;
els.searchInput.addEventListener('input', () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(applyFilters, 140);
});

[
  els.bodyPartFilter,
  els.targetFilter,
  els.equipmentFilter,
  els.difficultyFilter,
  els.mediaFilter,
].forEach((sel) => sel.addEventListener('change', applyFilters));

els.clearFiltersBtn.addEventListener('click', () => {
  els.searchInput.value = '';
  els.bodyPartFilter.value = '';
  els.targetFilter.value = '';
  els.equipmentFilter.value = '';
  els.difficultyFilter.value = '';
  els.mediaFilter.value = 'all';
  clearDiagramMuscleFilter();
});

els.activeMuscleChip.addEventListener('click', clearDiagramMuscleFilter);
els.clearMuscleSelectionBtn.addEventListener('click', clearDiagramMuscleFilter);

els.toggleExplorerMapBtn.addEventListener('click', () => {
  const isHidden = els.explorerAnatomyPanel.classList.toggle('hidden');
  els.toggleExplorerMapBtn.textContent = isHidden ? 'Show Muscle Map' : 'Hide Muscle Map';
  els.toggleExplorerMapBtn.setAttribute('aria-expanded', String(!isHidden));
});

els.toggleShowcaseBtn.addEventListener('click', () => {
  const isHidden = els.showcasePanel.classList.toggle('hidden');
  els.toggleShowcaseBtn.setAttribute('aria-expanded', String(!isHidden));
});

els.closeShowcaseBtn.addEventListener('click', () => {
  els.showcasePanel.classList.add('hidden');
  els.toggleShowcaseBtn.setAttribute('aria-expanded', 'false');
});

els.modalFilterMuscleBtn.addEventListener('click', () => {
  const canonical = els.modalFilterMuscleBtn.dataset.canonical;
  const label = els.modalFilterMuscleBtn.dataset.label;
  if (!canonical) return;
  closeExerciseModal();
  setDiagramMuscleFilter(canonical, label);
});

els.mediaModeTabs.addEventListener('click', (e) => {
  const tab = e.target.closest('.media-tab');
  if (!tab) return;
  setModalMediaMode(tab.dataset.mode);
});

els.loadMoreBtn.addEventListener('click', renderNextBatch);
els.closeModalBtn.addEventListener('click', closeExerciseModal);
els.modal.addEventListener('click', (e) => {
  if (e.target.dataset.closeModal === 'true') closeExerciseModal();
});

els.playPauseBtn.addEventListener('click', () => svgPlayer.togglePlayPause());
els.replayBtn.addEventListener('click', () => svgPlayer.replay());

document.querySelectorAll('.speed-btn').forEach((btn) => {
  btn.addEventListener('click', () => svgPlayer.setSpeed(btn.dataset.speed));
});

document.addEventListener('keydown', (e) => {
  if (els.modal.classList.contains('hidden')) return;
  if (e.key === 'Escape') closeExerciseModal();
  if (e.key === ' ' && state.activeMediaMode === 'svg' && document.activeElement?.tagName !== 'BUTTON') {
    e.preventDefault();
    svgPlayer.togglePlayPause();
  }
});

let wasPlayingBeforeHide = false;
document.addEventListener('visibilitychange', () => {
  if (els.modal.classList.contains('hidden') || state.activeMediaMode !== 'svg') return;
  if (document.hidden) {
    wasPlayingBeforeHide = svgPlayer.isPlaying;
    if (svgPlayer.isPlaying) svgPlayer.pause();
  } else if (wasPlayingBeforeHide) {
    svgPlayer.play();
    wasPlayingBeforeHide = false;
  }
});

init();
