/**
 * Guha Fitness — Interactive Anatomical Human Body Diagram (Front & Back Views)
 *
 * Renders an interactive, anatomically proportioned front/back grey human body SVG
 * with individually selectable muscle regions mapped to all 35 canonical muscle IDs
 * in generated/exercise_muscle_mapping.json.
 *
 * Colors:
 *  - Primary targeted muscles: #FF6500
 *  - Secondary targeted muscles: #FFA366
 *  - Other / inactive muscles: #7B8494 (neutral grey)
 */

(function (global) {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";

  // Maps canonical muscle identifiers (from exercise_muscle_mapping.json)
  // to one or more SVG region IDs on the front/back anatomical diagrams.
  const CANONICAL_TO_SVG_REGIONS = Object.freeze({
    pectoral_muscles: ["pec_upper", "pec_main"],
    pectoral_muscles_upper: ["pec_upper"],
    serratus_anterior: ["serratus_anterior"],
    rectus_abdominis: ["rectus_abdominis"],
    obliques: ["obliques"],
    core_muscles: ["rectus_abdominis", "obliques", "erector_spinae"],
    deltoids: ["delt_anterior", "delt_lateral", "delt_posterior"],
    anterior_deltoid: ["delt_anterior"],
    lateral_deltoid: ["delt_lateral"],
    posterior_deltoid: ["delt_posterior"],
    biceps_brachii: ["biceps_brachii"],
    brachialis: ["brachialis"],
    brachioradialis: ["brachioradialis"],
    triceps_brachii: ["triceps_brachii"],
    forearm_muscles: ["wrist_flexors", "wrist_extensors", "brachioradialis"],
    wrist_flexors: ["wrist_flexors"],
    wrist_extensors: ["wrist_extensors"],
    sternocleidomastoid: ["sternocleidomastoid"],
    levator_scapulae: ["levator_scapulae"],
    trapezius: ["trapezius"],
    rhomboids: ["rhomboids"],
    rotator_cuff: ["rotator_cuff"],
    latissimus_dorsi: ["latissimus_dorsi"],
    erector_spinae: ["erector_spinae"],
    upper_back_muscles: ["trapezius", "rhomboids", "delt_posterior", "rotator_cuff"],
    back_muscles: ["latissimus_dorsi", "trapezius", "rhomboids", "erector_spinae"],
    hip_flexors: ["hip_flexors"],
    hip_adductors: ["hip_adductors"],
    hip_abductors: ["hip_abductors"],
    quadriceps: ["quadriceps"],
    tibialis_anterior: ["tibialis_anterior"],
    gluteal_muscles: ["gluteal_muscles"],
    hamstrings: ["hamstrings"],
    calf_muscles: ["gastrocnemius", "soleus"],
    soleus: ["soleus"],
  });

  // Reverse lookup for interactive clicking: SVG region -> canonical filter muscle ID + friendly label
  const REGION_META = Object.freeze({
    sternocleidomastoid: { label: "Sternocleidomastoid", canonical: "sternocleidomastoid", view: "front" },
    levator_scapulae: { label: "Levator Scapulae", canonical: "levator_scapulae", view: "back" },
    trapezius: { label: "Trapezius", canonical: "trapezius", view: "both" },
    delt_anterior: { label: "Anterior Deltoid", canonical: "anterior_deltoid", view: "front" },
    delt_lateral: { label: "Lateral Deltoid", canonical: "lateral_deltoid", view: "both" },
    delt_posterior: { label: "Posterior Deltoid", canonical: "posterior_deltoid", view: "back" },
    pec_upper: { label: "Upper Pectoralis Major", canonical: "pectoral_muscles_upper", view: "front" },
    pec_main: { label: "Pectoralis Major", canonical: "pectoral_muscles", view: "front" },
    serratus_anterior: { label: "Serratus Anterior", canonical: "serratus_anterior", view: "front" },
    biceps_brachii: { label: "Biceps Brachii", canonical: "biceps_brachii", view: "front" },
    brachialis: { label: "Brachialis", canonical: "brachialis", view: "front" },
    brachioradialis: { label: "Brachioradialis", canonical: "brachioradialis", view: "both" },
    triceps_brachii: { label: "Triceps Brachii", canonical: "triceps_brachii", view: "back" },
    wrist_flexors: { label: "Wrist Flexors", canonical: "wrist_flexors", view: "front" },
    wrist_extensors: { label: "Wrist Extensors", canonical: "wrist_extensors", view: "back" },
    rectus_abdominis: { label: "Rectus Abdominis", canonical: "rectus_abdominis", view: "front" },
    obliques: { label: "Obliques", canonical: "obliques", view: "front" },
    rhomboids: { label: "Rhomboids", canonical: "rhomboids", view: "back" },
    rotator_cuff: { label: "Rotator Cuff", canonical: "rotator_cuff", view: "back" },
    latissimus_dorsi: { label: "Latissimus Dorsi", canonical: "latissimus_dorsi", view: "back" },
    erector_spinae: { label: "Erector Spinae", canonical: "erector_spinae", view: "back" },
    hip_flexors: { label: "Hip Flexors", canonical: "hip_flexors", view: "front" },
    hip_adductors: { label: "Hip Adductors", canonical: "hip_adductors", view: "front" },
    hip_abductors: { label: "Hip Abductors", canonical: "hip_abductors", view: "both" },
    quadriceps: { label: "Quadriceps", canonical: "quadriceps", view: "front" },
    tibialis_anterior: { label: "Tibialis Anterior", canonical: "tibialis_anterior", view: "front" },
    gluteal_muscles: { label: "Gluteal Muscles", canonical: "gluteal_muscles", view: "back" },
    hamstrings: { label: "Hamstrings", canonical: "hamstrings", view: "back" },
    gastrocnemius: { label: "Gastrocnemius (Calves)", canonical: "calf_muscles", view: "back" },
    soleus: { label: "Soleus (Lower Calf)", canonical: "soleus", view: "back" },
  });

  // Base non-muscle silhouette outline (head, hands, knees, ankles, feet, neutral body frame)
  const FRONT_BASE_PATHS = [
    // Head + ears + neck base
    "M130 18 C142 18 150 28 150 43 C150 56 142 68 130 68 C118 68 110 56 110 43 C110 28 118 18 130 18 Z",
    "M118 64 L116 88 L144 88 L142 64 Z",
    // Torso & pelvis base contour
    "M92 94 L168 94 L176 118 L170 182 L166 244 L174 278 L130 292 L86 278 L94 244 L90 182 L84 118 Z",
    // Left arm + hand base
    "M84 106 C72 110 64 124 62 146 L56 202 L48 262 L40 282 L47 294 L56 294 L62 276 L68 264 L76 204 L88 148 Z",
    // Right arm + hand base
    "M176 106 C188 110 196 124 198 146 L204 202 L212 262 L220 282 L213 294 L204 294 L198 276 L192 264 L184 204 L172 148 Z",
    // Left leg + knee + foot base
    "M86 276 L127 288 L124 382 L119 404 L117 478 L112 498 L94 504 L84 498 L90 478 L88 402 L84 378 Z",
    // Right leg + knee + foot base
    "M174 276 L133 288 L136 382 L141 404 L143 478 L148 498 L166 504 L176 498 L170 478 L172 402 L176 378 Z",
  ];

  const BACK_BASE_PATHS = [
    // Head + neck base
    "M130 18 C142 18 150 28 150 43 C150 56 142 68 130 68 C118 68 110 56 110 43 C110 28 118 18 130 18 Z",
    "M116 64 L114 88 L146 88 L144 64 Z",
    // Back torso & glute base contour
    "M88 94 L172 94 L178 122 L170 184 L166 242 L176 280 L130 296 L84 280 L94 242 L90 184 L82 122 Z",
    // Left arm + hand base
    "M84 106 C72 110 64 124 62 146 L56 202 L48 262 L40 282 L47 294 L56 294 L62 276 L68 264 L76 204 L88 148 Z",
    // Right arm + hand base
    "M176 106 C188 110 196 124 198 146 L204 202 L212 262 L220 282 L213 294 L204 294 L198 276 L192 264 L184 204 L172 148 Z",
    // Left leg + heel base
    "M84 278 L128 292 L125 384 L120 404 L117 480 L114 502 L94 504 L88 494 L91 476 L88 402 L83 378 Z",
    // Right leg + heel base
    "M176 278 L132 292 L135 384 L140 404 L143 480 L146 502 L166 504 L172 494 L169 476 L172 402 L177 378 Z",
  ];

  // Anatomically shaped bilateral muscle regions for Front View (cx = 130)
  const FRONT_REGIONS = [
    {
      id: "sternocleidomastoid",
      paths: [
        "M117 66 L123 68 L128 96 L120 96 Z",
        "M143 66 L137 68 L132 96 L140 96 Z",
      ],
    },
    {
      id: "trapezius",
      paths: [
        "M116 82 L90 100 L94 108 L119 95 Z",
        "M144 82 L170 100 L166 108 L141 95 Z",
      ],
    },
    {
      id: "delt_anterior",
      paths: [
        "M94 102 C82 104 75 114 75 130 C82 132 90 124 96 112 Z",
        "M166 102 C178 104 185 114 185 130 C178 132 170 124 164 112 Z",
      ],
    },
    {
      id: "delt_lateral",
      paths: [
        "M79 107 C68 112 63 125 65 142 C72 142 77 134 78 122 Z",
        "M181 107 C192 112 197 125 195 142 C188 142 183 134 182 122 Z",
      ],
    },
    {
      id: "pec_upper",
      paths: [
        "M128 110 C114 110 99 113 92 122 L95 132 C108 128 120 127 128 127 Z",
        "M132 110 C146 110 161 113 168 122 L165 132 C152 128 140 127 132 127 Z",
      ],
    },
    {
      id: "pec_main",
      paths: [
        "M128 128 C116 128 104 130 94 134 C91 147 95 162 112 164 C122 164 128 158 128 148 Z",
        "M132 128 C144 128 156 130 166 134 C169 147 165 162 148 164 C138 164 132 158 132 148 Z",
      ],
    },
    {
      id: "serratus_anterior",
      paths: [
        "M90 156 L99 162 L97 168 L88 162 Z M91 168 L101 174 L99 180 L89 174 Z M92 180 L102 186 L100 192 L91 186 Z",
        "M170 156 L161 162 L163 168 L172 162 Z M169 168 L159 174 L161 180 L171 174 Z M168 180 L158 186 L160 192 L169 186 Z",
      ],
    },
    {
      id: "biceps_brachii",
      paths: [
        "M74 140 C82 142 86 158 83 180 C80 192 75 198 69 196 C66 180 68 156 74 140 Z",
        "M186 140 C178 142 174 158 177 180 C180 192 185 198 191 196 C194 180 192 156 186 140 Z",
      ],
    },
    {
      id: "brachialis",
      paths: [
        "M66 164 C62 174 61 190 66 200 L71 197 C68 186 68 174 69 164 Z",
        "M194 164 C198 174 199 190 194 200 L189 197 C192 186 192 174 191 164 Z",
      ],
    },
    {
      id: "brachioradialis",
      paths: [
        "M63 200 C57 212 55 230 57 244 L63 242 C63 226 65 212 69 202 Z",
        "M197 200 C203 212 205 230 203 244 L197 242 C197 226 195 212 191 202 Z",
      ],
    },
    {
      id: "wrist_flexors",
      paths: [
        "M69 206 C74 216 72 242 64 264 L56 262 C59 242 62 222 65 208 Z",
        "M191 206 C186 216 188 242 196 264 L204 262 C201 242 198 222 195 208 Z",
      ],
    },
    {
      id: "rectus_abdominis",
      paths: [
        // 6-pack + lower abs
        "M113 166 L128 166 L128 184 L112 184 Z",
        "M132 166 L147 166 L148 184 L132 184 Z",
        "M112 187 L128 187 L128 205 L112 205 Z",
        "M132 187 L148 187 L148 205 L132 205 Z",
        "M113 208 L128 208 L128 226 L114 226 Z",
        "M132 208 L147 208 L146 226 L132 226 Z",
        "M115 229 L128 229 L128 256 L121 256 Z",
        "M132 229 L145 229 L139 256 L132 256 Z",
      ],
    },
    {
      id: "obliques",
      paths: [
        "M94 174 L109 178 L111 236 L96 244 C92 220 92 194 94 174 Z",
        "M166 174 L151 178 L149 236 L164 244 C168 220 168 194 166 174 Z",
      ],
    },
    {
      id: "hip_abductors",
      paths: [
        "M92 244 C85 256 84 270 86 282 L94 278 C94 266 95 254 98 246 Z",
        "M168 244 C175 256 176 270 174 282 L166 278 C166 266 165 254 162 246 Z",
      ],
    },
    {
      id: "hip_flexors",
      paths: [
        "M99 248 L116 258 L112 280 L96 272 Z",
        "M161 248 L144 258 L148 280 L164 272 Z",
      ],
    },
    {
      id: "hip_adductors",
      paths: [
        "M117 278 L128 288 L124 350 L114 342 Z",
        "M143 278 L132 288 L136 350 L146 342 Z",
      ],
    },
    {
      id: "quadriceps",
      paths: [
        "M92 278 C86 306 86 346 93 380 L118 380 C122 346 119 306 114 278 Z",
        "M168 278 C174 306 174 346 167 380 L142 380 C138 346 141 306 146 278 Z",
      ],
    },
    {
      id: "tibialis_anterior",
      paths: [
        "M92 406 C89 426 91 454 96 472 L105 470 C103 448 103 424 103 406 Z",
        "M168 406 C171 426 169 454 164 472 L155 470 C157 448 157 424 157 406 Z",
      ],
    },
  ];

  // Anatomically shaped bilateral muscle regions for Back View (cx = 130)
  const BACK_REGIONS = [
    {
      id: "levator_scapulae",
      paths: [
        "M116 68 L124 70 L118 92 L108 92 Z",
        "M144 68 L136 70 L142 92 L152 92 Z",
      ],
    },
    {
      id: "trapezius",
      paths: [
        "M120 76 L140 76 L168 106 L142 128 L130 176 L118 128 L92 106 Z",
      ],
    },
    {
      id: "delt_posterior",
      paths: [
        "M92 104 C82 108 77 120 79 134 C86 134 94 126 99 114 Z",
        "M168 104 C178 108 183 120 181 134 C174 134 166 126 161 114 Z",
      ],
    },
    {
      id: "delt_lateral",
      paths: [
        "M79 107 C68 112 63 125 65 142 C72 142 77 134 78 122 Z",
        "M181 107 C192 112 197 125 195 142 C188 142 183 134 182 122 Z",
      ],
    },
    {
      id: "rotator_cuff",
      paths: [
        "M95 122 L114 122 L110 148 L92 142 Z",
        "M165 122 L146 122 L150 148 L168 142 Z",
      ],
    },
    {
      id: "rhomboids",
      paths: [
        "M113 122 L128 124 L128 162 L110 154 Z",
        "M147 122 L132 124 L132 162 L150 154 Z",
      ],
    },
    {
      id: "latissimus_dorsi",
      paths: [
        "M92 146 L114 158 L128 180 L126 226 L100 218 C92 196 89 170 92 146 Z",
        "M168 146 L146 158 L132 180 L134 226 L160 218 C168 196 171 170 168 146 Z",
      ],
    },
    {
      id: "erector_spinae",
      paths: [
        "M114 176 L128 182 L128 242 L112 238 Z",
        "M146 176 L132 182 L132 242 L148 238 Z",
      ],
    },
    {
      id: "triceps_brachii",
      paths: [
        "M74 140 C65 150 63 174 67 198 L78 198 C83 176 84 152 79 140 Z",
        "M186 140 C195 150 197 174 193 198 L182 198 C177 176 176 152 181 140 Z",
      ],
    },
    {
      id: "brachioradialis",
      paths: [
        "M63 200 C57 212 55 230 57 244 L63 242 C63 226 65 212 69 202 Z",
        "M197 200 C203 212 205 230 203 244 L197 242 C197 226 195 212 191 202 Z",
      ],
    },
    {
      id: "wrist_extensors",
      paths: [
        "M69 206 C74 216 72 242 64 264 L56 262 C59 242 62 222 65 208 Z",
        "M191 206 C186 216 188 242 196 264 L204 262 C201 242 198 222 195 208 Z",
      ],
    },
    {
      id: "hip_abductors",
      paths: [
        "M94 226 C87 236 84 250 85 264 L96 254 C97 242 100 232 104 226 Z",
        "M166 226 C173 236 176 250 175 264 L164 254 C163 242 160 232 156 226 Z",
      ],
    },
    {
      id: "gluteal_muscles",
      paths: [
        "M95 244 C86 258 84 282 92 298 C108 302 124 294 128 278 L128 244 Z",
        "M165 244 C174 258 176 282 168 298 C152 302 136 294 132 278 L132 244 Z",
      ],
    },
    {
      id: "hamstrings",
      paths: [
        "M90 302 C86 326 88 358 94 382 L121 382 C124 354 124 326 122 302 Z",
        "M170 302 C174 326 172 358 166 382 L139 382 C136 354 136 326 138 302 Z",
      ],
    },
    {
      id: "gastrocnemius",
      paths: [
        "M90 404 C87 422 90 442 97 450 L116 450 C121 438 122 420 119 404 Z",
        "M170 404 C173 422 170 442 163 450 L144 450 C139 438 138 420 141 404 Z",
      ],
    },
    {
      id: "soleus",
      paths: [
        "M95 451 L116 451 L113 476 L97 476 Z",
        "M165 451 L144 451 L147 476 L163 476 Z",
      ],
    },
  ];

  function createSvgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    return el;
  }

  class AnatomicalBodyDiagram {
    /**
     * @param {HTMLElement} container
     * @param {{ onSelectMuscle?: (info: { regionId: string, canonical: string, label: string, role: string }) => void, interactive?: boolean }} options
     */
    constructor(container, options = {}) {
      this.container = container;
      this.onSelectMuscle = typeof options.onSelectMuscle === "function" ? options.onSelectMuscle : null;
      this.interactive = options.interactive !== false;
      this.regionElements = new Map(); // regionId -> SVGElement[]
      this.regionRoles = new Map(); // regionId -> 'primary' | 'secondary' | 'inactive'
      this.activeViewFilter = "both";
      this.selectedRegionId = null;

      this._render();
    }

    _render() {
      this.container.innerHTML = "";
      this.regionElements.clear();

      const wrapper = document.createElement("div");
      wrapper.className = "anatomy-diagram-root";

      const toolbar = document.createElement("div");
      toolbar.className = "anatomy-toolbar";

      const viewSwitch = document.createElement("div");
      viewSwitch.className = "anatomy-view-switch";
      viewSwitch.setAttribute("role", "group");
      viewSwitch.setAttribute("aria-label", "Body diagram view");

      for (const [key, text] of [
        ["both", "Front & Back"],
        ["front", "Front"],
        ["back", "Back"],
      ]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `anatomy-view-btn${key === "both" ? " active" : ""}`;
        btn.dataset.view = key;
        btn.textContent = text;
        btn.addEventListener("click", () => this.setViewMode(key));
        viewSwitch.appendChild(btn);
      }

      this.hoverReadout = document.createElement("div");
      this.hoverReadout.className = "anatomy-hover-readout";
      this.hoverReadout.textContent = "Hover or click a muscle group";

      toolbar.appendChild(viewSwitch);
      toolbar.appendChild(this.hoverReadout);

      const figuresRow = document.createElement("div");
      figuresRow.className = "anatomy-figures-row";

      this.frontPanel = this._buildFigurePanel("Front", "front", FRONT_BASE_PATHS, FRONT_REGIONS);
      this.backPanel = this._buildFigurePanel("Back", "back", BACK_BASE_PATHS, BACK_REGIONS);

      figuresRow.appendChild(this.frontPanel);
      figuresRow.appendChild(this.backPanel);

      const legend = document.createElement("div");
      legend.className = "mannequin-legend";
      legend.setAttribute("aria-label", "Muscle highlight legend");
      legend.innerHTML = `
        <span><i class="swatch swatch-primary"></i> Primary (#FF6500)</span>
        <span><i class="swatch swatch-secondary"></i> Secondary (#FFA366)</span>
        <span><i class="swatch swatch-inactive"></i> Other Muscles</span>
      `;

      wrapper.appendChild(toolbar);
      wrapper.appendChild(figuresRow);
      wrapper.appendChild(legend);
      this.container.appendChild(wrapper);

      this.toolbarEl = toolbar;
      this.figuresRowEl = figuresRow;
    }

    _buildFigurePanel(title, viewKey, basePaths, regions) {
      const panel = document.createElement("div");
      panel.className = "anatomy-figure-panel";
      panel.dataset.bodyView = viewKey;

      const caption = document.createElement("div");
      caption.className = "anatomy-figure-caption";
      caption.textContent = title;

      const svg = createSvgEl("svg", {
        viewBox: "0 0 260 520",
        class: "anatomy-svg",
        role: "img",
        "aria-label": `${title} anatomical muscle diagram`,
      });

      const baseGroup = createSvgEl("g", { class: "anatomy-body-base" });
      for (const d of basePaths) {
        baseGroup.appendChild(createSvgEl("path", { d }));
      }
      svg.appendChild(baseGroup);

      // Subtle anatomical centerline for proportion clarity
      svg.appendChild(
        createSvgEl("line", {
          x1: "130",
          y1: "88",
          x2: "130",
          y2: "258",
          class: "anatomy-centerline",
        })
      );

      for (const reg of regions) {
        const meta = REGION_META[reg.id] || { label: reg.id, canonical: reg.id };
        const group = createSvgEl("g", {
          class: "muscle-region",
          "data-region-id": reg.id,
          "data-canonical": meta.canonical,
          "data-label": meta.label,
          "data-role": "inactive",
          tabindex: this.interactive ? "0" : "-1",
          role: this.interactive ? "button" : "img",
          "aria-label": `${meta.label} (${title})`,
        });

        for (const d of reg.paths) {
          group.appendChild(createSvgEl("path", { d }));
        }

        if (this.interactive) {
          group.addEventListener("mouseenter", () => this._handleHover(reg.id));
          group.addEventListener("mouseleave", () => this._handleHoverOut());
          group.addEventListener("focus", () => this._handleHover(reg.id));
          group.addEventListener("blur", () => this._handleHoverOut());
          group.addEventListener("click", (e) => {
            e.stopPropagation();
            this._handleSelect(reg.id);
          });
          group.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              this._handleSelect(reg.id);
            }
          });
        }

        if (!this.regionElements.has(reg.id)) {
          this.regionElements.set(reg.id, []);
        }
        this.regionElements.get(reg.id).push(group);
        this.regionRoles.set(reg.id, "inactive");
        svg.appendChild(group);
      }

      panel.appendChild(caption);
      panel.appendChild(svg);
      return panel;
    }

    _handleHover(regionId) {
      const meta = REGION_META[regionId];
      if (!meta) return;
      const role = this.regionRoles.get(regionId) || "inactive";
      const roleTag =
        role === "primary"
          ? "Primary (#FF6500)"
          : role === "secondary"
          ? "Secondary (#FFA366)"
          : "Inactive";
      this.hoverReadout.textContent = `${meta.label} · ${roleTag}`;
      this.hoverReadout.dataset.role = role;
    }

    _handleHoverOut() {
      if (this.selectedRegionId && REGION_META[this.selectedRegionId]) {
        this._handleHover(this.selectedRegionId);
        return;
      }
      this.hoverReadout.textContent = "Hover or click a muscle group";
      delete this.hoverReadout.dataset.role;
    }

    _handleSelect(regionId) {
      const meta = REGION_META[regionId];
      if (!meta) return;
      this.selectedRegionId = this.selectedRegionId === regionId ? null : regionId;
      for (const [rid, els] of this.regionElements.entries()) {
        for (const el of els) {
          el.classList.toggle("is-selected", rid === this.selectedRegionId);
        }
      }
      this._handleHover(regionId);
      if (this.onSelectMuscle) {
        this.onSelectMuscle({
          regionId,
          canonical: meta.canonical,
          label: meta.label,
          role: this.regionRoles.get(regionId) || "inactive",
          selected: this.selectedRegionId === regionId,
        });
      }
    }

    clearSelectedRegion() {
      this.selectedRegionId = null;
      for (const els of this.regionElements.values()) {
        for (const el of els) {
          el.classList.remove("is-selected");
        }
      }
      this._handleHoverOut();
    }

    setViewMode(mode) {
      this.activeViewFilter = mode;
      this.toolbarEl.querySelectorAll(".anatomy-view-btn").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.view === mode);
      });
      this.frontPanel.classList.toggle("hidden", mode === "back");
      this.backPanel.classList.toggle("hidden", mode === "front");
      this.figuresRowEl.classList.toggle("single-view", mode !== "both");
    }

    highlightByBodyViews(bodyViews) {
      const hasFront = Array.isArray(bodyViews) && bodyViews.includes("front");
      const hasBack = Array.isArray(bodyViews) && bodyViews.includes("back");
      this.frontPanel.classList.toggle("is-dimmed", hasBack && !hasFront);
      this.backPanel.classList.toggle("is-dimmed", hasFront && !hasBack);
    }

    /**
     * Paint an individual SVG region ID with exact color & role ('primary' | 'secondary' | 'reset').
     */
    paintRegion(regionId, color, role) {
      const els = this.regionElements.get(regionId);
      if (!els || els.length === 0) return false;
      const effectiveRole = role === "reset" ? "inactive" : role;
      this.regionRoles.set(regionId, effectiveRole);

      for (const el of els) {
        el.setAttribute("data-role", effectiveRole);
        if (role === "reset" || !color) {
          el.style.removeProperty("--muscle-fill");
        } else {
          el.style.setProperty("--muscle-fill", color);
        }
      }
      return true;
    }

    /**
     * Highlight a single canonical muscle directly (useful for interactive explorer filter selection).
     */
    highlightCanonicalSelection(canonicalId) {
      for (const regionId of this.regionElements.keys()) {
        this.paintRegion(regionId, null, "reset");
      }
      if (!canonicalId) return;
      const regions = CANONICAL_TO_SVG_REGIONS[canonicalId] || [];
      for (const rid of regions) {
        this.paintRegion(rid, "#FF6500", "primary");
      }
    }
  }

  global.AnatomicalBodyDiagram = AnatomicalBodyDiagram;
  global.CANONICAL_TO_SVG_REGIONS = CANONICAL_TO_SVG_REGIONS;
  global.ANATOMY_REGION_META = REGION_META;
})(window);
