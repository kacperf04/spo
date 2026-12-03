// Edytor SPO: produkcja L → R i graf G na jednej stronie, historia zastosowań,
// odtwarzanie kroków transformacji oraz śladu wyszukiwania dopasowań.

const STORAGE_KEY = "spo-studio-project";
const LAYOUT_KEY = "spo-studio-layout";
const DEFAULT_EXAMPLE = "01-podstawowa-zamiana";
const PANES = ["left", "right", "graph"];
const PANE_NAMES = { left: "L", right: "R", graph: "G" };

const $ = (selector) => document.querySelector(selector);

const state = {
  project: null,
  focus: "graph",
  tool: "select",
  selection: null, // { pane, type: "node" | "edge", id }
  edgeSource: null, // { pane, id }
  dragging: null, // { pane, id, pointerId }
  matches: [],
  selectedMatch: null,
  matchesSearched: false,
  matchesTruncated: false,
  noMatchReason: "",
  player: null, // { kind, label, steps, index, payload }
  playTimer: null,
  preparedScenarioStep: null,
  layout: localStorage.getItem(LAYOUT_KEY) || "split",
  viewBoxes: {},
  refit: new Set(PANES),
  examples: null,
};

const canvases = {
  left: $("#canvas-left"),
  right: $("#canvas-right"),
  graph: $("#canvas-graph"),
};

const el = {
  stage: $("#stage"),
  projectTitle: $("#project-title"),
  undo: $("#undo-button"),
  redo: $("#redo-button"),
  historyPosition: $("#history-position"),
  toolHint: $("#tool-hint"),
  productionList: $("#production-list"),
  productionName: $("#production-name"),
  productionDescription: $("#production-description"),
  productionArrowLabel: $("#production-arrow-label"),
  productionRelabel: $("#production-relabel"),
  deleteProduction: $("#delete-production"),
  scenarioSection: $("#scenario-section"),
  scenarioDetails: $("#scenario-details"),
  scenarioProgress: $("#scenario-progress"),
  scenarioDescription: $("#scenario-description"),
  scenarioSteps: $("#scenario-steps"),
  scenarioNext: $("#scenario-next"),
  historyList: $("#history-list"),
  graphSubtitle: $("#graph-subtitle"),
  previewBadge: $("#preview-badge"),
  findButton: $("#find-button"),
  traceButton: $("#trace-button"),
  runAllButton: $("#run-all-button"),
  matchTray: $("#match-tray"),
  matchSummary: $("#match-summary"),
  matchList: $("#match-list"),
  stepButton: $("#step-button"),
  applyButton: $("#apply-button"),
  player: $("#player"),
  playerKind: $("#player-kind"),
  playerCounter: $("#player-counter"),
  playerTitle: $("#player-title"),
  playerText: $("#player-text"),
  playerProgress: $("#player-progress-bar"),
  playerPlay: $("#player-play"),
  playerSpeed: $("#player-speed"),
  playerCommit: $("#player-commit"),
  selectionCaption: $("#selection-caption"),
  deleteSelected: $("#delete-selected"),
  emptyProperty: $("#empty-property"),
  propertyForm: $("#property-form"),
  propertyId: $("#property-id"),
  propertyLabel: $("#property-label"),
  propertyAttributes: $("#property-attributes"),
  edgeEndpoints: $("#edge-endpoints"),
  propertySource: $("#property-source"),
  propertyTarget: $("#property-target"),
  mappingList: $("#mapping-list"),
  jsonDialog: $("#json-dialog"),
  jsonEditor: $("#json-editor"),
  jsonError: $("#json-error"),
  examplesDialog: $("#examples-dialog"),
  examplesList: $("#examples-list"),
  testsSummary: $("#tests-summary"),
  toastRegion: $("#toast-region"),
};

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const clone = (value) => structuredClone(value);

function escapeMarkup(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function toast(message, type = "success") {
  const item = document.createElement("div");
  item.className = `toast ${type === "error" ? "error" : ""}`;
  item.textContent = message;
  el.toastRegion.replaceChildren(item);
  window.setTimeout(() => item.remove(), 4200);
}

async function api(path, payload, responseType = "json") {
  const options = payload === undefined
    ? { method: "GET" }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) };
  const response = await fetch(path, options);
  if (!response.ok) {
    let message = `Błąd HTTP ${response.status}`;
    try {
      message = (await response.json()).error || message;
    } catch {
      // Keep the generic status message.
    }
    throw new Error(message);
  }
  return responseType === "blob" ? response.blob() : response.json();
}

function nextId(prefix, values) {
  const occupied = new Set(values);
  let index = 1;
  while (occupied.has(`${prefix}${index}`)) index += 1;
  return `${prefix}${index}`;
}

const listOrNone = (items) => (items.length ? items.join(", ") : "brak");
const nodeById = (graph, id) => graph.nodes.find((node) => node.id === id);
const edgeById = (graph, id) => graph.edges.find((edge) => edge.id === id);
const pairs = (mapping) => Object.entries(mapping).map(([left, graph]) => `${left} → ${graph}`).join(", ");
const plural = (count, one, few, many) => {
  if (count === 1) return one;
  const lastTwo = count % 100;
  const last = count % 10;
  return last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many;
};
const countText = (graph) =>
  `${graph.nodes.length} ${plural(graph.nodes.length, "węzeł", "węzły", "węzłów")}, ${graph.edges.length} ${plural(graph.edges.length, "krawędź", "krawędzie", "krawędzi")}`;

/* ------------------------------------------------------------------ */
/* Project model                                                       */
/* ------------------------------------------------------------------ */

const emptyGraph = () => ({ nodes: [], edges: [] });
const emptyProduction = (id, name = id) => ({
  id,
  name,
  description: "",
  left: emptyGraph(),
  right: emptyGraph(),
  mapping: { nodes: {}, edges: {} },
  relabel: false,
});

function emptyProject() {
  return migrateProject({ graph: emptyGraph(), productions: [emptyProduction("P1")] });
}

/** Accepts both the current format and the legacy one with a single "rule". */
function migrateProject(raw) {
  if (!raw || typeof raw !== "object") return null;
  const project = clone(raw);
  if (!Array.isArray(project.productions)) {
    const rule = project.rule || {};
    project.productions = [{ ...emptyProduction("P1"), ...rule }];
    delete project.rule;
  }
  if (!project.productions.length) project.productions.push(emptyProduction("P1"));
  project.productions.forEach((production, index) => {
    production.id ||= `P${index + 1}`;
    production.name ||= production.id;
    production.description ||= "";
    production.left ||= emptyGraph();
    production.right ||= emptyGraph();
    production.mapping ||= {};
    production.mapping.nodes ||= {};
    production.mapping.edges ||= {};
    production.relabel = Boolean(production.relabel);
  });
  project.graph ||= emptyGraph();
  if (!project.productions.some((production) => production.id === project.activeProduction)) {
    project.activeProduction = project.productions[0].id;
  }
  if (!Array.isArray(project.history)) project.history = [];
  if (!Number.isInteger(project.historyIndex)) project.historyIndex = project.history.length;
  project.historyIndex = Math.max(0, Math.min(project.historyIndex, project.history.length));
  project.title ||= "";
  project.description ||= "";
  if (!Number.isInteger(project.scenarioPos)) project.scenarioPos = 0;
  return project;
}

function production() {
  const { productions, activeProduction } = state.project;
  return productions.find((item) => item.id === activeProduction) || productions[0];
}

function graphFor(pane) {
  return pane === "graph" ? state.project.graph : production()[pane];
}

function loadSavedProject() {
  try {
    return migrateProject(JSON.parse(localStorage.getItem(STORAGE_KEY)));
  } catch {
    return null;
  }
}

function saveProject() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.project));
  } catch {
    // The editor keeps working without storage.
  }
}

function setProject(project) {
  stopPlayer(false);
  state.project = migrateProject(project);
  state.selection = null;
  state.edgeSource = null;
  state.preparedScenarioStep = null;
  invalidateMatches();
  refitAll();
  render();
}

/* ------------------------------------------------------------------ */
/* Matches and history                                                 */
/* ------------------------------------------------------------------ */

function selectedMatch() {
  return state.matches.find((match) => match.id === state.selectedMatch) || null;
}

function invalidateMatches() {
  state.matches = [];
  state.selectedMatch = null;
  state.matchesSearched = false;
  state.matchesTruncated = false;
  state.noMatchReason = "";
}

/** Explains, from the search trace, why L has no match in G. */
function explainNoMatch(result, prod) {
  const events = result.trace || [];
  const describeNode = (id) => {
    const node = nodeById(prod.left, id);
    if (!node) return id;
    const attrs = Object.keys(node.attributes || {}).length ? `, atrybuty ${JSON.stringify(node.attributes)}` : "";
    return `${id} (etykieta „${node.label}”${attrs})`;
  };
  const noCandidates = events.find((event) => event.type === "no-candidates");
  if (noCandidates) {
    return `węzeł ${describeNode(noCandidates.left)} nie ma w G żadnego węzła o tej samej etykiecie i atrybutach. ` +
      "Sprawdź wielkość liter i spacje w etykiecie.";
  }
  const rejectedEdges = {};
  events.filter((event) => event.type === "reject").forEach((event) => {
    rejectedEdges[event.edge] = (rejectedEdges[event.edge] || 0) + 1;
  });
  const [edgeId] = Object.entries(rejectedEdges).sort((a, b) => b[1] - a[1])[0] || [];
  if (edgeId) {
    const edge = edgeById(prod.left, edgeId);
    return `w G nie ma krawędzi pasującej do ${edgeId}${edge ? ` (${edge.source} → ${edge.target}, etykieta „${edge.label}”)` : ""}. ` +
      "Sprawdź kierunek krawędzi, jej etykietę i atrybuty.";
  }
  if (events.some((event) => event.type === "used")) {
    return "węzły L musiałyby trafić na te same węzły G, a dopasowanie musi być iniektywne.";
  }
  return "";
}

/** A manual edit of G makes the "redo" part of the history meaningless. */
function graphEdited() {
  const project = state.project;
  if (project.historyIndex < project.history.length) {
    project.history = project.history.slice(0, project.historyIndex);
  }
  invalidateMatches();
}

function commitApplication({ prod, match, result, before }) {
  const project = state.project;
  project.history = project.history.slice(0, project.historyIndex);
  const entry = {
    id: `h${Date.now()}-${project.history.length}`,
    productionId: prod.id,
    productionName: prod.name,
    match: { nodeMapping: clone(match.nodeMapping), edgeMapping: clone(match.edgeMapping) },
    before,
    after: clone(result.graph),
    changes: result.changes,
  };
  const scenarioStep = project.scenario?.steps?.[project.scenarioPos];
  if (state.preparedScenarioStep === project.scenarioPos && scenarioStep?.production === prod.id) {
    entry.scenarioStep = project.scenarioPos;
    project.scenarioPos += 1;
  }
  state.preparedScenarioStep = null;
  project.history.push(entry);
  project.historyIndex = project.history.length;
  project.graph = clone(result.graph);
  invalidateMatches();
  state.selection = null;
  state.refit.add("graph");
}

function syncScenarioWithHistory() {
  const project = state.project;
  let position = 0;
  project.history.slice(0, project.historyIndex).forEach((entry) => {
    if (Number.isInteger(entry.scenarioStep)) position = entry.scenarioStep + 1;
  });
  project.scenarioPos = position;
  state.preparedScenarioStep = null;
}

function jumpToHistory(index) {
  const project = state.project;
  if (index < 0 || index > project.history.length || !project.history.length) return;
  stopPlayer(false);
  project.graph = clone(index === 0 ? project.history[0].before : project.history[index - 1].after);
  project.historyIndex = index;
  syncScenarioWithHistory();
  invalidateMatches();
  if (state.selection?.pane === "graph") state.selection = null;
  state.refit.add("graph");
  render();
}

function undo() {
  if (state.project.historyIndex > 0) {
    jumpToHistory(state.project.historyIndex - 1);
    toast("Cofnięto ostatnią produkcję.");
  }
}

function redo() {
  if (state.project.historyIndex < state.project.history.length) {
    jumpToHistory(state.project.historyIndex + 1);
    toast("Ponowiono produkcję.");
  }
}

/* ------------------------------------------------------------------ */
/* Decorations (colours and badges per pane)                           */
/* ------------------------------------------------------------------ */

const emptyDeco = () => ({ nodes: {}, edges: {}, badges: {} });

function productionDeco(pane) {
  const prod = production();
  const graph = prod[pane];
  const deco = emptyDeco();
  const nodeMap = prod.mapping.nodes;
  const edgeMap = prod.mapping.edges;
  const preservedNodes = pane === "left" ? new Set(Object.keys(nodeMap)) : new Set(Object.values(nodeMap));
  const preservedEdges = pane === "left" ? new Set(Object.keys(edgeMap)) : new Set(Object.values(edgeMap));
  Object.entries(nodeMap).forEach(([leftId, rightId], index) => {
    deco.badges[pane === "left" ? leftId : rightId] = String(index + 1);
  });
  const other = pane === "left" ? "is-removed" : "is-added";
  graph.nodes.forEach((node) => {
    deco.nodes[node.id] = preservedNodes.has(node.id) ? "is-preserved" : other;
  });
  graph.edges.forEach((edge) => {
    deco.edges[edge.id] = preservedEdges.has(edge.id) ? "is-preserved" : other;
  });
  return deco;
}

function graphDeco() {
  const deco = emptyDeco();
  const match = selectedMatch();
  if (!match) return deco;
  Object.entries(match.nodeMapping).forEach(([leftId, graphId]) => {
    deco.nodes[graphId] = "is-match";
    deco.badges[graphId] = leftId;
  });
  Object.values(match.edgeMapping).forEach((graphId) => {
    deco.edges[graphId] = "is-match";
  });
  return deco;
}

function currentStep() {
  return state.player ? state.player.steps[state.player.index] : null;
}

function decoFor(pane) {
  const step = currentStep();
  if (step?.deco?.[pane]) return step.deco[pane];
  return pane === "graph" ? graphDeco() : productionDeco(pane);
}

function displayedGraph(pane) {
  const step = currentStep();
  if (pane === "graph" && step?.graph) return step.graph;
  return graphFor(pane);
}

/* ------------------------------------------------------------------ */
/* Canvas rendering                                                    */
/* ------------------------------------------------------------------ */

function refitAll() {
  PANES.forEach((pane) => state.refit.add(pane));
}

function viewBoxFor(pane, graph) {
  const svg = canvases[pane];
  const width = svg.clientWidth || 800;
  const height = svg.clientHeight || 500;
  const aspect = width / height;
  const current = state.viewBoxes[pane];

  if (current && state.dragging?.pane === pane) return current;
  const fits = (box) =>
    graph.nodes.every(
      (node) =>
        node.position.x - 40 >= box.x &&
        node.position.x + 40 <= box.x + box.w &&
        node.position.y - 40 >= box.y &&
        node.position.y + 60 <= box.y + box.h,
    );
  if (current && !state.refit.has(pane) && Math.abs(current.w / current.h - aspect) < 0.02 && fits(current)) {
    return current;
  }

  state.refit.delete(pane);
  const xs = graph.nodes.map((node) => node.position.x);
  const ys = graph.nodes.map((node) => node.position.y);
  const minX = xs.length ? Math.min(...xs) : 500;
  const maxX = xs.length ? Math.max(...xs) : 500;
  const hasLoop = graph.edges.some((edge) => edge.source === edge.target);
  const minY = ys.length ? Math.min(...ys) - (hasLoop ? 115 : 55) : 320;
  const maxY = ys.length ? Math.max(...ys) + 70 : 320;
  let w = Math.max(maxX - minX + 190, width / 1.1, 320);
  let h = Math.max(maxY - minY + 20, height / 1.1, 220);
  if (w / h < aspect) w = h * aspect;
  else h = w / aspect;
  const box = { x: (minX + maxX) / 2 - w / 2, y: (minY + maxY) / 2 - h / 2, w, h };
  state.viewBoxes[pane] = box;
  return box;
}

function edgeGeometry(edge, graph) {
  const source = nodeById(graph, edge.source);
  const target = nodeById(graph, edge.target);
  if (!source || !target) return null;
  const sx = source.position.x;
  const sy = source.position.y;
  const tx = target.position.x;
  const ty = target.position.y;

  if (edge.source === edge.target) {
    const loops = graph.edges.filter((item) => item.source === edge.source && item.target === edge.source);
    const grow = loops.findIndex((item) => item.id === edge.id) * 26;
    const path = `M ${sx - 18} ${sy - 27} C ${sx - 72 - grow} ${sy - 95 - grow}, ${sx + 72 + grow} ${sy - 95 - grow}, ${sx + 18} ${sy - 27}`;
    return { path, labelX: sx, labelY: sy - 80 - grow * 0.75 };
  }

  const dx = tx - sx;
  const dy = ty - sy;
  const length = Math.max(Math.hypot(dx, dy), 1);
  const ux = dx / length;
  const uy = dy / length;
  const startX = sx + ux * 37;
  const startY = sy + uy * 37;
  const endX = tx - ux * 43;
  const endY = ty - uy * 43;

  const sameDirection = graph.edges.filter(
    (candidate) => candidate.source === edge.source && candidate.target === edge.target,
  );
  const reverseExists = graph.edges.some(
    (candidate) => candidate.source === edge.target && candidate.target === edge.source,
  );
  const index = sameDirection.findIndex((candidate) => candidate.id === edge.id);
  let offset = (index - (sameDirection.length - 1) / 2) * 56;
  if (reverseExists) offset += edge.source.localeCompare(edge.target) < 0 ? 24 : -24;
  const controlX = (startX + endX) / 2 - uy * offset;
  const controlY = (startY + endY) / 2 + ux * offset;
  return {
    path: `M ${startX} ${startY} Q ${controlX} ${controlY} ${endX} ${endY}`,
    labelX: 0.25 * startX + 0.5 * controlX + 0.25 * endX,
    labelY: 0.25 * startY + 0.5 * controlY + 0.25 * endY - 9,
  };
}

function attributeSummary(attributes) {
  const entries = Object.entries(attributes || {});
  if (!entries.length) return "";
  const text = entries.map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`).join(" ");
  return text.length > 30 ? `${text.slice(0, 29)}…` : text;
}

function renderCanvas(pane) {
  const svg = canvases[pane];
  const graph = displayedGraph(pane);
  const deco = decoFor(pane);
  const box = viewBoxFor(pane, graph);
  svg.setAttribute("viewBox", `${box.x} ${box.y} ${box.w} ${box.h}`);
  const editable = !state.player;

  const edges = graph.edges
    .map((edge) => {
      const geometry = edgeGeometry(edge, graph);
      if (!geometry) return "";
      const selected = editable && state.selection?.pane === pane && state.selection.type === "edge" && state.selection.id === edge.id;
      const className = ["edge", deco.edges[edge.id], selected ? "is-selected" : ""].filter(Boolean).join(" ");
      const label = edge.label || edge.id;
      const labelWidth = Math.max(30, Math.min(170, label.length * 7 + 14));
      return `<g class="${className}" data-edge-id="${escapeMarkup(edge.id)}">
          <path class="edge-hitbox" d="${geometry.path}"></path>
          <path class="edge-path" d="${geometry.path}"></path>
          <rect class="edge-label-bg" x="${geometry.labelX - labelWidth / 2}" y="${geometry.labelY - 14}" width="${labelWidth}" height="20" rx="5"></rect>
          <text class="edge-label" x="${geometry.labelX}" y="${geometry.labelY}">${escapeMarkup(label)}</text>
        </g>`;
    })
    .join("");

  const nodes = graph.nodes
    .map((node) => {
      const selected = editable && state.selection?.pane === pane && state.selection.type === "node" && state.selection.id === node.id;
      const source = state.edgeSource?.pane === pane && state.edgeSource.id === node.id;
      const className = ["node", deco.nodes[node.id], selected ? "is-selected" : "", source ? "is-edge-source" : ""]
        .filter(Boolean)
        .join(" ");
      const label = node.label || node.id;
      const showId = node.label && node.label !== node.id;
      const attrs = attributeSummary(node.attributes);
      const badge = deco.badges[node.id];
      const badgeWidth = badge ? Math.max(22, String(badge).length * 7.5 + 12) : 0;
      return `<g class="${className}" data-node-id="${escapeMarkup(node.id)}" transform="translate(${node.position.x} ${node.position.y})">
          <circle class="node-circle" r="34"></circle>
          <text class="node-label" y="${showId ? -2 : 5}" style="font-size:${label.length <= 6 ? 14 : label.length <= 9 ? 12 : 10}px">${escapeMarkup(label.length > 12 ? `${label.slice(0, 11)}…` : label)}</text>
          ${showId ? `<text class="node-id" y="15">${escapeMarkup(node.id.slice(0, 16))}</text>` : ""}
          ${attrs ? `<text class="node-attrs" y="53">${escapeMarkup(attrs)}</text>` : ""}
          ${badge ? `<g class="node-badge" transform="translate(28 -28)"><rect x="${-badgeWidth / 2}" y="-11" width="${badgeWidth}" height="22" rx="11"></rect><text y="4">${escapeMarkup(badge)}</text></g>` : ""}
        </g>`;
    })
    .join("");

  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const emptyCopy = {
    left: ["L jest puste", "Pusta lewa strona pasuje zawsze i tylko dodaje elementy."],
    right: ["R jest puste", "Pusta prawa strona usuwa całe dopasowanie."],
    graph: ["Graf G jest pusty", "Wybierz narzędzie „Węzeł” i kliknij na płótnie."],
  }[pane];
  const empty = graph.nodes.length
    ? ""
    : `<text class="empty-graph-copy strong" x="${cx}" y="${cy - 6}">${emptyCopy[0]}</text>
       <text class="empty-graph-copy" x="${cx}" y="${cy + 18}">${emptyCopy[1]}</text>`;

  svg.innerHTML = `<rect class="canvas-background" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="url(#major-grid)"></rect>${edges}${nodes}${empty}`;
  svg.classList.toggle("is-focused", state.focus === pane && editable);
  svg.classList.toggle("is-readonly", !editable);
  svg.dataset.tool = state.tool;
}

function renderCanvases() {
  PANES.forEach(renderCanvas);
}

/* ------------------------------------------------------------------ */
/* Panels                                                              */
/* ------------------------------------------------------------------ */

function renderHeader() {
  const project = state.project;
  el.projectTitle.textContent = project.title || "Single pushout";
  el.undo.disabled = project.historyIndex === 0 || Boolean(state.player);
  el.redo.disabled = project.historyIndex >= project.history.length || Boolean(state.player);
  el.historyPosition.textContent = `krok ${project.historyIndex} / ${project.history.length}`;
  document.querySelectorAll("[data-layout]").forEach((button) => {
    const active = button.dataset.layout === state.layout;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-checked", String(active));
  });
  el.stage.dataset.layout = state.layout;
}

function renderTools() {
  document.querySelectorAll("[data-tool]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.tool === state.tool);
    button.disabled = Boolean(state.player);
  });
  const hints = {
    select: "Kliknij element w L, R lub G, aby go edytować. Przeciągnij węzeł, aby go przesunąć.",
    node: "Kliknij puste miejsce na dowolnym płótnie, aby dodać węzeł.",
    edge: state.edgeSource
      ? `Początek: ${state.edgeSource.id} (${PANE_NAMES[state.edgeSource.pane]}). Kliknij węzeł docelowy w tym samym grafie.`
      : "Kliknij węzeł początkowy, a potem docelowy.",
    delete: "Kliknij węzeł lub krawędź, aby go usunąć.",
  };
  el.toolHint.textContent = state.player ? "Tryb podglądu: edycja jest wyłączona do zamknięcia odtwarzacza." : `${hints[state.tool]} Aktywny graf: ${PANE_NAMES[state.focus]}.`;
}

function renderProductions() {
  const project = state.project;
  const prod = production();
  el.productionList.innerHTML = project.productions
    .map((item) => {
      const active = item.id === prod.id;
      const preserved = Object.keys(item.mapping.nodes).length;
      return `<li>
        <button class="production-item ${active ? "is-active" : ""}" data-production-id="${escapeMarkup(item.id)}" type="button" ${state.player ? "disabled" : ""}>
          <span class="production-id">${escapeMarkup(item.id)}</span>
          <span class="production-copy">
            <strong>${escapeMarkup(item.name)}</strong>
            <small>L: ${item.left.nodes.length}/${item.left.edges.length} · R: ${item.right.nodes.length}/${item.right.edges.length} · zach. ${preserved}</small>
          </span>
        </button>
      </li>`;
    })
    .join("");
  el.deleteProduction.disabled = project.productions.length < 2 || Boolean(state.player);
  if (document.activeElement !== el.productionName) el.productionName.value = prod.name;
  if (document.activeElement !== el.productionDescription) el.productionDescription.value = prod.description;
  el.productionName.disabled = Boolean(state.player);
  el.productionDescription.disabled = Boolean(state.player);
  el.productionRelabel.checked = Boolean(prod.relabel);
  el.productionRelabel.disabled = Boolean(state.player);
  el.productionArrowLabel.textContent = prod.id;
  document.querySelectorAll("[data-count-for]").forEach((item) => {
    item.textContent = countText(graphFor(item.dataset.countFor));
  });
}

function expectationText(step) {
  const expect = step.expect || {};
  const parts = [];
  if ("matches" in expect) parts.push(`${expect.matches} ${plural(expect.matches, "dopasowanie", "dopasowania", "dopasowań")}`);
  if (expect.nodes) parts.push(`${expect.nodes.length} węzł. w H`);
  if (expect.edges) parts.push(`${expect.edges.length} kraw. w H`);
  return parts.join(" · ");
}

function renderScenario() {
  const project = state.project;
  const steps = project.scenario?.steps || [];
  el.scenarioSection.hidden = !steps.length && !project.description;
  el.scenarioDescription.textContent = project.description;
  el.scenarioProgress.textContent = steps.length ? `${Math.min(project.scenarioPos, steps.length)}/${steps.length}` : "";
  const productions = Object.fromEntries(project.productions.map((item) => [item.id, item]));
  el.scenarioSteps.innerHTML = steps
    .map((step, index) => {
      const status = index < project.scenarioPos ? "is-done" : index === project.scenarioPos ? "is-next" : "";
      const name = productions[step.production]?.name || step.production;
      const target = step.apply === false ? "bez zastosowania" : `dopasowanie ${step.match + 1}`;
      return `<li class="${status}">
        <strong>${escapeMarkup(step.production)} · ${escapeMarkup(name)}</strong>
        <span>${escapeMarkup(target)}${step.note ? ` — ${escapeMarkup(step.note)}` : ""}</span>
        ${expectationText(step) ? `<small>oczekiwane: ${escapeMarkup(expectationText(step))}</small>` : ""}
      </li>`;
    })
    .join("");
  const done = project.scenarioPos >= steps.length;
  el.scenarioNext.hidden = !steps.length;
  el.scenarioNext.disabled = done || Boolean(state.player);
  el.scenarioNext.textContent = done ? "Scenariusz zakończony" : `Przygotuj krok ${project.scenarioPos + 1}`;
}

function renderHistory() {
  const project = state.project;
  const items = [
    `<li><button class="history-item ${project.historyIndex === 0 ? "is-current" : ""}" data-history-index="0" type="button" ${project.history.length && !state.player ? "" : "disabled"}>
      <span class="history-step">G₀</span>
      <span class="history-copy"><strong>Stan początkowy</strong><small>${project.history.length ? countText(project.history[0].before) : "brak zastosowanych produkcji"}</small></span>
    </button></li>`,
  ];
  project.history.forEach((entry, index) => {
    const position = index + 1;
    const changes = entry.changes || {};
    const beforeNodes = Object.fromEntries(entry.before.nodes.map((node) => [node.id, node]));
    const modified = entry.after.nodes
      .filter((node) => beforeNodes[node.id] && JSON.stringify(node.attributes) !== JSON.stringify(beforeNodes[node.id].attributes))
      .map((node) => node.id);
    const summary = [
      changes.deletedNodes?.length ? `−${changes.deletedNodes.length} w.` : "",
      changes.deletedEdges?.length ? `−${changes.deletedEdges.length} kr.` : "",
      changes.addedNodes?.length ? `+${changes.addedNodes.length} w.` : "",
      changes.addedEdges?.length ? `+${changes.addedEdges.length} kr.` : "",
      modified.length ? `atrybuty: ${modified.join(", ")}` : "",
    ].filter(Boolean).join(" · ") || "bez zmian";
    const classes = ["history-item", position === project.historyIndex ? "is-current" : "", position > project.historyIndex ? "is-future" : ""];
    items.push(`<li><button class="${classes.filter(Boolean).join(" ")}" data-history-index="${position}" type="button" ${state.player ? "disabled" : ""} title="${escapeMarkup(pairs(entry.match.nodeMapping) || "puste dopasowanie")}">
      <span class="history-step">G${toSubscript(position)}</span>
      <span class="history-copy"><strong>${escapeMarkup(entry.productionId)} · ${escapeMarkup(entry.productionName)}</strong><small>${escapeMarkup(summary)}</small></span>
    </button></li>`);
  });
  el.historyList.innerHTML = items.join("");
}

function toSubscript(number) {
  return String(number).replace(/\d/g, (digit) => "₀₁₂₃₄₅₆₇₈₉"[digit]);
}

function renderGraphPanel() {
  const project = state.project;
  el.graphSubtitle.textContent = project.historyIndex
    ? `= G${toSubscript(project.historyIndex)} po ${project.historyIndex} ${plural(project.historyIndex, "produkcji", "produkcjach", "produkcjach")}`
    : "";
  el.previewBadge.hidden = !state.player;
  el.findButton.disabled = Boolean(state.player);
  el.traceButton.disabled = Boolean(state.player);
  el.runAllButton.disabled = Boolean(state.player);

  el.matchTray.hidden = !state.matchesSearched || Boolean(state.player);
  el.applyButton.disabled = !selectedMatch();
  el.stepButton.disabled = !selectedMatch();
  if (!state.matchesSearched) return;
  if (!state.matches.length) {
    el.matchSummary.textContent = `Produkcja ${production().id} nie ma dopasowania w G${state.noMatchReason ? `: ${state.noMatchReason}` : ", więc nie można jej zastosować."}`;
    el.matchList.innerHTML = "";
    return;
  }
  el.matchSummary.textContent = `${state.matches.length}${state.matchesTruncated ? "+" : ""} ${plural(state.matches.length, "znalezione", "znalezione", "znalezionych")}. ${state.matches.length > 1 ? "Wybierz jedno." : ""}`;
  el.matchList.innerHTML = state.matches
    .map((match, index) => {
      const active = match.id === state.selectedMatch;
      const text = pairs(match.nodeMapping) || "puste dopasowanie (L = ∅)";
      return `<button class="match-card ${active ? "is-active" : ""}" data-match-id="${escapeMarkup(match.id)}" type="button">
        <strong>Dopasowanie ${index + 1}</strong>
        <span title="${escapeMarkup(text)}">${escapeMarkup(text)}</span>
      </button>`;
    })
    .join("");
}

function renderPlayer() {
  const player = state.player;
  el.player.hidden = !player;
  if (!player) return;
  const step = currentStep();
  const total = player.steps.length;
  el.playerKind.textContent = player.label;
  el.playerCounter.textContent = `krok ${player.index + 1} z ${total}`;
  el.playerTitle.textContent = step.title;
  el.playerText.textContent = step.text;
  el.playerProgress.style.width = `${((player.index + 1) / total) * 100}%`;
  el.playerPlay.classList.toggle("is-playing", Boolean(state.playTimer));
  el.playerPlay.innerHTML = state.playTimer
    ? '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"></path></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"></path></svg>';
  el.playerCommit.hidden = player.kind !== "spo";
  el.player.dataset.kind = player.kind;
  el.player.dataset.tone = step.tone || "";
}

function renderProperties() {
  const selection = state.selection;
  const graph = selection ? graphFor(selection.pane) : null;
  const item = selection?.type === "node" ? nodeById(graph, selection.id) : selection?.type === "edge" ? edgeById(graph, selection.id) : null;

  if (!item || state.player) {
    if (!item) state.selection = null;
    el.propertyForm.hidden = true;
    el.emptyProperty.hidden = false;
    el.deleteSelected.disabled = true;
    el.selectionCaption.textContent = "Nic nie zaznaczono";
    return;
  }

  el.propertyForm.hidden = false;
  el.emptyProperty.hidden = true;
  el.deleteSelected.disabled = false;
  const where = selection.pane === "graph" ? "grafie G" : `${PANE_NAMES[selection.pane]} produkcji ${production().id}`;
  el.selectionCaption.textContent = `${selection.type === "node" ? "Węzeł" : "Krawędź"} w ${where}`;
  if (document.activeElement?.closest?.("#property-form")) return;
  el.propertyId.value = item.id;
  el.propertyLabel.value = item.label;
  el.propertyAttributes.value = JSON.stringify(item.attributes || {}, null, 2);

  const isEdge = selection.type === "edge";
  el.edgeEndpoints.hidden = !isEdge;
  if (isEdge) {
    const options = graph.nodes
      .map((node) => `<option value="${escapeMarkup(node.id)}">${escapeMarkup(node.id)}${node.label ? `, ${escapeMarkup(node.label)}` : ""}</option>`)
      .join("");
    el.propertySource.innerHTML = options;
    el.propertyTarget.innerHTML = options;
    el.propertySource.value = item.source;
    el.propertyTarget.value = item.target;
  }
}

function mappingOptions(kind, leftItem) {
  const prod = production();
  const rightItems = kind === "nodes" ? prod.right.nodes : prod.right.edges;
  const used = new Set(Object.values(prod.mapping[kind]));
  const current = prod.mapping[kind][leftItem.id];
  return rightItems.filter((candidate) => {
    if (!prod.relabel && candidate.label !== leftItem.label) return false;
    if (used.has(candidate.id) && candidate.id !== current) return false;
    if (kind === "edges") {
      const nodeMap = prod.mapping.nodes;
      return nodeMap[leftItem.source] === candidate.source && nodeMap[leftItem.target] === candidate.target;
    }
    return true;
  });
}

function renderMappings() {
  const prod = production();
  if (!prod.left.nodes.length) {
    el.mappingList.innerHTML = '<p class="mapping-empty">Lewa strona jest pusta: produkcja niczego nie usuwa i nie zachowuje, tylko dodaje R.</p>';
    return;
  }
  const numbers = Object.fromEntries(Object.keys(prod.mapping.nodes).map((id, index) => [id, index + 1]));
  const groups = [
    ["nodes", "Węzły", prod.left.nodes],
    ["edges", "Krawędzie", prod.left.edges],
  ];
  el.mappingList.innerHTML = groups
    .map(([kind, label, items]) => {
      if (!items.length) return "";
      const rows = items
        .map((item) => {
          const current = prod.mapping[kind][item.id] || "";
          const options = mappingOptions(kind, item)
            .map((candidate) => {
              const relabel = candidate.label !== item.label ? ` (etykieta ${item.label || "∅"} → ${candidate.label || "∅"})` : "";
              return `<option value="${escapeMarkup(candidate.id)}" ${candidate.id === current ? "selected" : ""}>zachowaj jako ${escapeMarkup(candidate.id)}${escapeMarkup(relabel)}</option>`;
            })
            .join("");
          const number = kind === "nodes" && numbers[item.id] ? `<i class="mapping-number">${numbers[item.id]}</i>` : "";
          return `<div class="mapping-row ${current ? "is-preserved" : "is-removed"}">
            <code title="${escapeMarkup(item.id)}">${number}${escapeMarkup(item.id)}${item.label ? ` <small>${escapeMarkup(item.label)}</small>` : ""}</code>
            <select data-mapping-kind="${kind}" data-left-id="${escapeMarkup(item.id)}" aria-label="Obraz elementu ${escapeMarkup(item.id)} w R" ${state.player ? "disabled" : ""}>
              <option value="">usuń</option>
              ${options}
            </select>
          </div>`;
        })
        .join("");
      return `<div class="mapping-group"><h3>${label}</h3>${rows}</div>`;
    })
    .join("");
}

function render() {
  renderHeader();
  renderTools();
  renderProductions();
  renderScenario();
  renderHistory();
  renderGraphPanel();
  renderPlayer();
  renderProperties();
  renderMappings();
  renderCanvases();
  saveProject();
}

/* ------------------------------------------------------------------ */
/* Editing                                                             */
/* ------------------------------------------------------------------ */

function markEdited(pane) {
  if (pane === "graph") graphEdited();
  else invalidateMatches();
}

function setTool(tool) {
  if (state.player) return;
  state.tool = tool;
  state.edgeSource = null;
  renderTools();
  renderCanvases();
}

function canvasPoint(pane, event) {
  const svg = canvases[pane];
  const point = svg.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  const local = point.matrixTransform(svg.getScreenCTM().inverse());
  return { x: Math.round(local.x), y: Math.round(local.y) };
}

function addNode(pane, point) {
  const graph = graphFor(pane);
  const prefix = pane === "left" ? "l" : pane === "right" ? "r" : "n";
  const id = nextId(prefix, graph.nodes.map((node) => node.id));
  graph.nodes.push({ id, label: "", attributes: {}, position: point });
  state.selection = { pane, type: "node", id };
  markEdited(pane);
  render();
  el.propertyLabel.focus();
}

function addEdge(pane, source, target) {
  const graph = graphFor(pane);
  const id = nextId(pane === "graph" ? "e" : `${pane[0]}e`, graph.edges.map((edge) => edge.id));
  graph.edges.push({ id, source, target, label: "", attributes: {} });
  state.selection = { pane, type: "edge", id };
  state.edgeSource = null;
  markEdited(pane);
  render();
  el.propertyLabel.focus();
}

function removeMappingFor(kind, id, pane) {
  if (pane === "graph") return;
  const mapping = production().mapping[kind];
  if (pane === "left") delete mapping[id];
  if (pane === "right") {
    Object.entries(mapping).forEach(([leftId, rightId]) => {
      if (rightId === id) delete mapping[leftId];
    });
  }
}

function deleteElement(pane, type, id) {
  const graph = graphFor(pane);
  if (type === "node") {
    graph.edges
      .filter((edge) => edge.source === id || edge.target === id)
      .forEach((edge) => removeMappingFor("edges", edge.id, pane));
    graph.edges = graph.edges.filter((edge) => edge.source !== id && edge.target !== id);
    graph.nodes = graph.nodes.filter((node) => node.id !== id);
    removeMappingFor("nodes", id, pane);
  } else {
    graph.edges = graph.edges.filter((edge) => edge.id !== id);
    removeMappingFor("edges", id, pane);
  }
  state.selection = null;
  state.edgeSource = null;
  cleanEdgeMappings();
  markEdited(pane);
  render();
}

function handlePointerDown(pane, event) {
  if (state.player) return;
  const nodeId = event.target.closest?.("[data-node-id]")?.dataset.nodeId;
  const edgeId = event.target.closest?.("[data-edge-id]")?.dataset.edgeId;
  if (state.focus !== pane) {
    state.focus = pane;
    if (state.selection?.pane !== pane) state.selection = null;
  }

  if (state.tool === "delete") {
    if (nodeId || edgeId) deleteElement(pane, nodeId ? "node" : "edge", nodeId || edgeId);
    else render();
    return;
  }
  if (state.tool === "node") {
    if (!nodeId && !edgeId) addNode(pane, canvasPoint(pane, event));
    else render();
    return;
  }
  if (state.tool === "edge") {
    if (!nodeId) {
      render();
      return;
    }
    if (!state.edgeSource || state.edgeSource.pane !== pane) {
      state.edgeSource = { pane, id: nodeId };
      state.selection = { pane, type: "node", id: nodeId };
      render();
    } else {
      addEdge(pane, state.edgeSource.id, nodeId);
    }
    return;
  }

  if (nodeId) {
    state.selection = { pane, type: "node", id: nodeId };
    state.dragging = { pane, id: nodeId, pointerId: event.pointerId };
    canvases[pane].setPointerCapture?.(event.pointerId);
    event.preventDefault();
  } else if (edgeId) {
    state.selection = { pane, type: "edge", id: edgeId };
  } else {
    state.selection = null;
  }
  renderTools();
  renderProperties();
  renderCanvases();
}

function handlePointerMove(pane, event) {
  if (state.dragging?.pane !== pane || state.dragging.pointerId !== event.pointerId) return;
  const node = nodeById(graphFor(pane), state.dragging.id);
  if (!node) return;
  node.position = canvasPoint(pane, event);
  renderCanvas(pane);
}

function handlePointerUp(pane, event) {
  if (state.dragging?.pane !== pane || state.dragging.pointerId !== event.pointerId) return;
  state.dragging = null;
  canvases[pane].releasePointerCapture?.(event.pointerId);
  renderCanvas(pane);
  saveProject();
}

function renameElement(pane, type, oldId, newId) {
  const graph = graphFor(pane);
  const collection = type === "node" ? graph.nodes : graph.edges;
  if (!newId) throw new Error("Identyfikator nie może być pusty.");
  if (newId !== oldId && collection.some((item) => item.id === newId)) {
    throw new Error(`Identyfikator „${newId}” jest już używany.`);
  }
  const item = collection.find((candidate) => candidate.id === oldId);
  item.id = newId;
  if (type === "node") {
    graph.edges.forEach((edge) => {
      if (edge.source === oldId) edge.source = newId;
      if (edge.target === oldId) edge.target = newId;
    });
  }
  if (pane !== "graph") {
    const mapping = production().mapping[type === "node" ? "nodes" : "edges"];
    if (pane === "left" && Object.hasOwn(mapping, oldId)) {
      const entries = Object.entries(mapping).map(([left, right]) => [left === oldId ? newId : left, right]);
      production().mapping[type === "node" ? "nodes" : "edges"] = Object.fromEntries(entries);
    } else if (pane === "right") {
      Object.entries(mapping).forEach(([leftId, rightId]) => {
        if (rightId === oldId) mapping[leftId] = newId;
      });
    }
  }
  state.selection.id = newId;
}

function cleanEdgeMappings() {
  const prod = production();
  const leftEdges = Object.fromEntries(prod.left.edges.map((edge) => [edge.id, edge]));
  const rightEdges = Object.fromEntries(prod.right.edges.map((edge) => [edge.id, edge]));
  const leftNodes = Object.fromEntries(prod.left.nodes.map((node) => [node.id, node]));
  const rightNodes = Object.fromEntries(prod.right.nodes.map((node) => [node.id, node]));
  Object.entries(prod.mapping.nodes).forEach(([leftId, rightId]) => {
    if (!leftNodes[leftId] || !rightNodes[rightId] || (!prod.relabel && leftNodes[leftId].label !== rightNodes[rightId].label)) {
      delete prod.mapping.nodes[leftId];
    }
  });
  const nodeMap = prod.mapping.nodes;
  Object.entries(prod.mapping.edges).forEach(([leftId, rightId]) => {
    const left = leftEdges[leftId];
    const right = rightEdges[rightId];
    if (!left || !right || (!prod.relabel && left.label !== right.label) || nodeMap[left.source] !== right.source || nodeMap[left.target] !== right.target) {
      delete prod.mapping.edges[leftId];
    }
  });
}

function saveProperties(event) {
  event.preventDefault();
  const selection = state.selection;
  if (!selection) return;
  const graph = graphFor(selection.pane);
  const item = selection.type === "node" ? nodeById(graph, selection.id) : edgeById(graph, selection.id);
  if (!item) return;
  try {
    const attributes = JSON.parse(el.propertyAttributes.value || "{}");
    if (!attributes || Array.isArray(attributes) || typeof attributes !== "object") {
      throw new Error("Atrybuty muszą być obiektem JSON.");
    }
    renameElement(selection.pane, selection.type, item.id, el.propertyId.value.trim());
    item.label = el.propertyLabel.value;
    item.attributes = attributes;
    if (selection.type === "edge") {
      item.source = el.propertySource.value;
      item.target = el.propertyTarget.value;
    }
    cleanEdgeMappings();
    markEdited(selection.pane);
    document.activeElement?.blur();
    render();
    toast("Właściwości zapisane.");
  } catch (error) {
    toast(error.message, "error");
  }
}

function autoLayout() {
  if (state.player) return;
  const pane = state.focus;
  const graph = graphFor(pane);
  const count = graph.nodes.length;
  if (!count) return;
  const radiusX = count === 1 ? 0 : Math.min(420, 110 + count * 30);
  const radiusY = count === 1 ? 0 : Math.min(260, 80 + count * 20);
  graph.nodes.forEach((node, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
    node.position = { x: Math.round(500 + Math.cos(angle) * radiusX), y: Math.round(320 + Math.sin(angle) * radiusY) };
  });
  state.refit.add(pane);
  render();
  toast(`Rozmieszczono węzły grafu ${PANE_NAMES[pane]}.`);
}

function setMapping(kind, leftId, rightId) {
  const mapping = production().mapping[kind];
  if (!rightId) delete mapping[leftId];
  else {
    Object.entries(mapping).forEach(([otherLeft, existingRight]) => {
      if (existingRight === rightId && otherLeft !== leftId) delete mapping[otherLeft];
    });
    mapping[leftId] = rightId;
  }
  cleanEdgeMappings();
  invalidateMatches();
  render();
}

function autoMapById() {
  const prod = production();
  const mapping = { nodes: {}, edges: {} };
  prod.left.nodes.forEach((leftNode) => {
    const rightNode = prod.right.nodes.find((candidate) => candidate.id === leftNode.id && candidate.label === leftNode.label);
    if (rightNode) mapping.nodes[leftNode.id] = rightNode.id;
  });
  prod.left.edges.forEach((leftEdge) => {
    const rightEdge = prod.right.edges.find(
      (candidate) =>
        candidate.id === leftEdge.id &&
        candidate.label === leftEdge.label &&
        mapping.nodes[leftEdge.source] === candidate.source &&
        mapping.nodes[leftEdge.target] === candidate.target,
    );
    if (rightEdge) mapping.edges[leftEdge.id] = rightEdge.id;
  });
  prod.mapping = mapping;
  invalidateMatches();
  render();
  toast("Połączono elementy o zgodnych identyfikatorach i etykietach.");
}

/* ------------------------------------------------------------------ */
/* Productions                                                         */
/* ------------------------------------------------------------------ */

function selectProduction(id) {
  if (state.project.activeProduction === id) return;
  state.project.activeProduction = id;
  if (state.selection && state.selection.pane !== "graph") state.selection = null;
  if (state.edgeSource && state.edgeSource.pane !== "graph") state.edgeSource = null;
  invalidateMatches();
  state.refit.add("left");
  state.refit.add("right");
  render();
}

function addProduction() {
  const id = nextId("P", state.project.productions.map((item) => item.id));
  state.project.productions.push(emptyProduction(id));
  selectProduction(id);
  el.productionName.focus();
  el.productionName.select();
}

function duplicateProduction() {
  const copy = clone(production());
  copy.id = nextId("P", state.project.productions.map((item) => item.id));
  copy.name = `${copy.name} (kopia)`;
  state.project.productions.push(copy);
  selectProduction(copy.id);
  toast(`Utworzono ${copy.id} jako kopię.`);
}

function deleteProduction() {
  const project = state.project;
  if (project.productions.length < 2) return;
  const prod = production();
  if (!window.confirm(`Usunąć produkcję ${prod.id} „${prod.name}”?`)) return;
  project.productions = project.productions.filter((item) => item.id !== prod.id);
  if (project.scenario) {
    project.scenario.steps = project.scenario.steps.filter((step) => step.production !== prod.id);
  }
  selectProduction(project.productions[0].id);
}

/* ------------------------------------------------------------------ */
/* Finding matches and applying SPO                                    */
/* ------------------------------------------------------------------ */

async function findGraphMatches({ trace = false, select = null } = {}) {
  stopPlayer(false);
  const prod = production();
  const button = trace ? el.traceButton : el.findButton;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Szukam…";
  try {
    // The trace is always requested: it is cheap and lets us explain a missing match.
    const result = await api("/api/matches", { graph: state.project.graph, left: prod.left, limit: 250, trace: true });
    state.matches = result.matches;
    state.noMatchReason = result.matches.length ? "" : explainNoMatch(result, prod);
    state.matchesTruncated = result.truncated;
    state.matchesSearched = true;
    state.selectedMatch = result.matches.length === 1 ? result.matches[0].id : null;
    if (select !== null && result.matches[select]) state.selectedMatch = result.matches[select].id;
    if (state.selection?.pane === "graph") state.selection = null;
    if (trace) {
      openPlayer({ kind: "trace", label: `Wyszukiwanie dopasowań ${prod.id}`, steps: buildTraceSteps(result, prod) });
    } else {
      render();
      if (result.matches.length > 1) toast(`Znaleziono ${result.matches.length} dopasowań produkcji ${prod.id}. Wybierz jedno.`);
      else if (result.matches.length === 1) toast(`Znaleziono jedno dopasowanie produkcji ${prod.id}.`);
      else toast(`Produkcja ${prod.id} nie ma dopasowania w G${state.noMatchReason ? `: ${state.noMatchReason}` : "."}`, "error");
    }
    return result;
  } catch (error) {
    toast(error.message, "error");
    return null;
  } finally {
    button.textContent = label;
    button.disabled = Boolean(state.player);
  }
}

async function requestApplication() {
  const match = selectedMatch();
  if (!match) return null;
  const prod = production();
  const before = clone(state.project.graph);
  const result = await api("/api/apply", { graph: before, rule: prod, match });
  return { prod: clone(prod), match: clone(match), result, before };
}

function applicationToast(result) {
  const c = result.changes;
  const parts = [
    c.deletedNodes.length ? `usunięto węzły: ${c.deletedNodes.join(", ")}` : "",
    c.deletedEdges.length ? `usunięto krawędzie: ${c.deletedEdges.join(", ")}${c.danglingEdges.length ? ` (wiszące: ${c.danglingEdges.join(", ")})` : ""}` : "",
    c.addedNodes.length ? `dodano węzły: ${c.addedNodes.join(", ")}` : "",
    c.addedEdges.length ? `dodano krawędzie: ${c.addedEdges.join(", ")}` : "",
  ].filter(Boolean);
  toast(`Zastosowano produkcję${parts.length ? `: ${parts.join("; ")}` : " (zmiana tylko atrybutów zachowanych elementów)"}.`);
}

async function applySelectedMatch() {
  try {
    const application = await requestApplication();
    if (!application) return;
    commitApplication(application);
    render();
    applicationToast(application.result);
  } catch (error) {
    toast(error.message, "error");
  }
}

async function stepThroughApplication() {
  try {
    const application = await requestApplication();
    if (!application) return;
    openPlayer({
      kind: "spo",
      label: `Transformacja SPO · ${application.prod.id}`,
      steps: buildSpoSteps(application),
      payload: application,
    });
  } catch (error) {
    toast(error.message, "error");
  }
}

/**
 * Applies productions over and over (list order = priority, first match each time)
 * until none of them matches G. Every application becomes its own history entry.
 */
async function applyUntilDone() {
  stopPlayer(false);
  const project = state.project;
  const button = el.runAllButton;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Stosuję…";
  try {
    const result = await api("/api/run", { graph: project.graph, productions: project.productions, maxSteps: 500 });
    if (!result.steps.length) {
      toast("Żadna produkcja nie ma dopasowania w G – nie ma czego zmieniać.", "error");
      return;
    }
    state.preparedScenarioStep = null;
    result.steps.forEach((step) => {
      const prod = project.productions.find((item) => item.id === step.productionId);
      commitApplication({ prod, match: step.match, result: { graph: step.after, changes: step.changes }, before: step.before });
    });
    render();
    const used = result.steps.map((step) => step.productionId).join(" → ");
    if (result.finished) {
      toast(`Zastosowano ${result.steps.length} ${plural(result.steps.length, "produkcję", "produkcje", "produkcji")} (${used}). Żadna produkcja nie ma już dopasowania.`);
    } else {
      toast(`Przerwano po ${result.steps.length} krokach – produkcje wciąż mają dopasowania (np. pusta L dopasowuje się zawsze).`, "error");
    }
  } catch (error) {
    toast(error.message, "error");
  } finally {
    button.textContent = label;
    button.disabled = Boolean(state.player);
  }
}

/* ------------------------------------------------------------------ */
/* Player: step-by-step SPO and search trace                           */
/* ------------------------------------------------------------------ */

function buildSpoSteps({ prod, match, result, before }) {
  const changes = result.changes;
  const dangling = new Set(changes.danglingEdges);
  const deletedNodes = new Set(changes.deletedNodes);
  const deletedEdges = new Set(changes.deletedEdges);
  const explicitEdges = changes.deletedEdges.filter((id) => !dangling.has(id));
  const preservedNodes = new Set(changes.preservedNodes);
  const preservedEdges = new Set(changes.preservedEdges);
  const leftOf = Object.fromEntries(Object.entries(match.nodeMapping).map(([left, graph]) => [graph, left]));

  const baseDeco = (withBadges = true) => {
    const deco = emptyDeco();
    if (withBadges) Object.assign(deco.badges, leftOf);
    return deco;
  };

  const matchDeco = baseDeco();
  Object.values(match.nodeMapping).forEach((id) => { matchDeco.nodes[id] = "is-match"; });
  Object.values(match.edgeMapping).forEach((id) => { matchDeco.edges[id] = "is-match"; });

  const deleteDeco = baseDeco();
  preservedNodes.forEach((id) => { deleteDeco.nodes[id] = "is-preserved"; });
  preservedEdges.forEach((id) => { deleteDeco.edges[id] = "is-preserved"; });
  deletedNodes.forEach((id) => { deleteDeco.nodes[id] = "is-removed"; });
  explicitEdges.forEach((id) => { deleteDeco.edges[id] = "is-removed"; });

  const danglingDeco = clone(deleteDeco);
  dangling.forEach((id) => { danglingDeco.edges[id] = "is-dangling"; });

  const context = {
    nodes: before.nodes.filter((node) => !deletedNodes.has(node.id)),
    edges: before.edges.filter((edge) => !deletedEdges.has(edge.id)),
  };
  const contextDeco = baseDeco();
  preservedNodes.forEach((id) => { contextDeco.nodes[id] = "is-preserved"; });
  preservedEdges.forEach((id) => { contextDeco.edges[id] = "is-preserved"; });

  const resultDeco = clone(contextDeco);
  changes.addedNodes.forEach((id) => { resultDeco.nodes[id] = "is-added"; resultDeco.badges[id] = "+"; });
  changes.addedEdges.forEach((id) => { resultDeco.edges[id] = "is-added"; });

  const beforeNodes = Object.fromEntries(before.nodes.map((node) => [node.id, node]));
  const modified = result.graph.nodes
    .filter((node) => preservedNodes.has(node.id) && JSON.stringify(node.attributes) !== JSON.stringify(beforeNodes[node.id]?.attributes))
    .map((node) => `${node.id} (${attributeSummary(node.attributes)})`);

  return [
    {
      title: "1. Dopasowanie m: L → G",
      text: `Produkcja „${prod.name}” pasuje w tym miejscu grafu: ${pairs(match.nodeMapping) || "L jest puste, dopasowanie jest puste"}. ` +
        "Etykiety, kierunki krawędzi i atrybuty z L zgadzają się z G. Odznaki przy węzłach pokazują, który węzeł L jest ich przeciwobrazem.",
      graph: before,
      deco: { graph: matchDeco },
    },
    {
      title: "2. Usunięcie m(L ∖ R)",
      tone: "remove",
      text: `Elementy L bez odpowiednika w R są usuwane z G (na czerwono). Węzły: ${listOrNone([...deletedNodes])}. ` +
        `Krawędzie: ${listOrNone(explicitEdges)}. Elementy zachowane (niebieskie) zostają na miejscu.`,
      graph: before,
      deco: { graph: deleteDeco },
    },
    {
      title: "3. Wiszące krawędzie",
      tone: dangling.size ? "dangling" : "",
      text: dangling.size
        ? `Krawędzie ${[...dangling].join(", ")} (pomarańczowe) nie należą do dopasowania, ale dotykają usuwanego węzła. ` +
          "SPO usuwa je automatycznie. W podejściu DPO tej produkcji nie dałoby się tu zastosować (warunek dangling condition)."
        : "Żadna krawędź spoza dopasowania nie dotyka usuwanych węzłów, więc nie ma wiszących krawędzi. W tym przypadku DPO dałoby ten sam wynik.",
      graph: before,
      deco: { graph: danglingDeco },
    },
    {
      title: "4. Graf pośredni (kontekst)",
      text: `Po usunięciach zostaje ${countText(context)}. Niebieskie elementy to obrazy wspólnej części L i R, do której zostanie doklejona reszta R.`,
      graph: context,
      deco: { graph: contextDeco },
    },
    {
      title: "5. Dodanie R ∖ L, wynik H",
      tone: "add",
      text: `Dodajemy elementy R bez przeciwobrazu w L (zielone). Węzły: ${listOrNone(changes.addedNodes)}. Krawędzie: ${listOrNone(changes.addedEdges)}. ` +
        `${modified.length ? `Zmienione atrybuty zachowanych węzłów: ${modified.join(", ")}. ` : ""}Otrzymujemy graf H: ${countText(result.graph)}. ` +
        "„Zatwierdź wynik H” zapisze krok w historii.",
      graph: result.graph,
      deco: { graph: resultDeco },
    },
  ];
}

function buildTraceSteps(result, prod) {
  const leftEdges = Object.fromEntries(prod.left.edges.map((edge) => [edge.id, edge]));
  const edgeText = (id) => {
    const edge = leftEdges[id];
    return edge ? `${id} (${edge.source} → ${edge.target}${edge.label ? `, „${edge.label}”` : ""})` : id;
  };
  const steps = [];
  const events = result.trace || [];

  events.forEach((event) => {
    const mapping = event.mapping || {};
    const graphDecoStep = emptyDeco();
    const leftDeco = productionDeco("left");
    Object.keys(leftDeco.nodes).forEach((id) => { leftDeco.nodes[id] = ""; });
    Object.keys(leftDeco.edges).forEach((id) => { leftDeco.edges[id] = ""; });
    leftDeco.badges = {};
    Object.entries(mapping).forEach(([leftId, graphId]) => {
      graphDecoStep.nodes[graphId] = "is-match";
      graphDecoStep.badges[graphId] = leftId;
      leftDeco.nodes[leftId] = "is-match";
      leftDeco.badges[leftId] = graphId;
    });
    let title = "";
    let text = "";
    let tone = "";

    switch (event.type) {
      case "candidates": {
        title = "Kandydaci dla węzłów L";
        const lines = event.order.map((id) => `${id}: {${event.candidates[id].join(", ") || "∅"}}`);
        text = `Dla każdego węzła L wybieramy węzły G o tej samej etykiecie i zgodnych atrybutach. ${lines.join("; ")}. ` +
          `Kolejność przeszukiwania: ${event.order.join(", ")} (najpierw węzły z najmniejszą liczbą kandydatów).`;
        Object.values(event.candidates).flat().forEach((id) => { graphDecoStep.nodes[id] = "is-candidate"; });
        break;
      }
      case "empty":
        title = "Pusta lewa strona";
        text = "L nie ma węzłów, więc istnieje dokładnie jedno, puste dopasowanie. Produkcja tylko dodaje elementy R.";
        break;
      case "no-candidates":
        title = "Brak kandydatów";
        tone = "remove";
        text = `Węzeł ${event.left} nie ma w G żadnego węzła o pasującej etykiecie i atrybutach, więc dopasowanie nie istnieje.`;
        leftDeco.nodes[event.left] = "is-removed";
        break;
      case "used":
        title = `Pomijam ${event.left} → ${event.graph}`;
        text = `${event.graph} jest już obrazem innego węzła L. Dopasowanie musi być iniektywne, więc ten wybór odpada.`;
        graphDecoStep.nodes[event.graph] = "is-rejected";
        leftDeco.nodes[event.left] = "is-trying";
        break;
      case "accept":
        title = `Próba ${event.left} → ${event.graph}: OK`;
        text = `Etykieta i atrybuty pasują, a wszystkie krawędzie L między już przypisanymi węzłami mają odpowiedniki w G. Przechodzę do następnego węzła L.`;
        graphDecoStep.nodes[event.graph] = "is-trying";
        leftDeco.nodes[event.left] = "is-trying";
        break;
      case "reject":
        title = `Próba ${event.left} → ${event.graph}: odrzucona`;
        tone = "remove";
        text = `W G brakuje krawędzi odpowiadającej ${edgeText(event.edge)}. Obcinam tę gałąź przeszukiwania.`;
        graphDecoStep.nodes[event.graph] = "is-rejected";
        leftDeco.nodes[event.left] = "is-rejected";
        leftDeco.edges[event.edge] = "is-removed";
        break;
      case "backtrack":
        title = `Cofam ${event.left} → ${event.graph}`;
        text = "Backtracking: wracam o poziom wyżej, usuwam to przypisanie i sprawdzam kolejnego kandydata.";
        graphDecoStep.nodes[event.graph] = "is-candidate";
        leftDeco.nodes[event.left] = "is-trying";
        break;
      case "edge-fail":
        title = "Brak obrazu krawędzi";
        tone = "remove";
        text = `Nie da się dopasować krawędzi ${edgeText(event.edge)}.`;
        break;
      case "match":
        title = `Znaleziono dopasowanie nr ${event.index}`;
        tone = "add";
        text = `Wszystkie węzły i krawędzie L mają obrazy: ${pairs(event.mapping)}${Object.keys(event.edgeMapping).length ? `; krawędzie: ${pairs(event.edgeMapping)}` : ""}.`;
        Object.values(event.mapping).forEach((id) => { graphDecoStep.nodes[id] = "is-added"; });
        Object.values(event.edgeMapping).forEach((id) => { graphDecoStep.edges[id] = "is-added"; });
        Object.keys(event.mapping).forEach((id) => { leftDeco.nodes[id] = "is-added"; });
        Object.keys(event.edgeMapping).forEach((id) => { leftDeco.edges[id] = "is-added"; });
        break;
      case "done":
        title = "Koniec przeszukiwania";
        tone = event.count ? "add" : "remove";
        text = `Liczba dopasowań: ${event.count}${event.truncated ? " (osiągnięto limit wyników)" : ""}. ` +
          `${result.traceTruncated ? "Ślad skrócono do początkowych kroków. " : ""}` +
          `${event.count ? "Po zamknięciu odtwarzacza możesz wybrać dopasowanie i zastosować produkcję." : "Produkcji nie można zastosować."}`;
        break;
      default:
        return;
    }
    steps.push({ title, text, tone, deco: { graph: graphDecoStep, left: leftDeco } });
  });
  return steps;
}

function openPlayer(player) {
  stopPlayback();
  state.player = { ...player, index: 0 };
  state.selection = null;
  state.edgeSource = null;
  state.dragging = null;
  state.refit.add("graph");
  render();
  el.player.scrollIntoView({ block: "nearest" });
}

function stopPlayer(rerender = true) {
  stopPlayback();
  if (!state.player) return;
  state.player = null;
  state.refit.add("graph");
  if (rerender) render();
}

function playerGo(index) {
  const player = state.player;
  if (!player) return;
  player.index = Math.max(0, Math.min(index, player.steps.length - 1));
  if (player.index === player.steps.length - 1) stopPlayback();
  renderPlayer();
  renderCanvases();
}

function stopPlayback() {
  if (state.playTimer) window.clearInterval(state.playTimer);
  state.playTimer = null;
}

function togglePlayback() {
  const player = state.player;
  if (!player) return;
  if (state.playTimer) {
    stopPlayback();
  } else {
    if (player.index >= player.steps.length - 1) player.index = -1;
    state.playTimer = window.setInterval(() => playerGo(state.player.index + 1), Number(el.playerSpeed.value));
    playerGo(player.index + 1);
  }
  renderPlayer();
}

function commitFromPlayer() {
  const player = state.player;
  if (player?.kind !== "spo") return;
  commitApplication(player.payload);
  stopPlayer(false);
  render();
  applicationToast(player.payload.result);
}

/* ------------------------------------------------------------------ */
/* Scenario of a loaded example                                        */
/* ------------------------------------------------------------------ */

async function prepareScenarioStep() {
  const project = state.project;
  const steps = project.scenario?.steps || [];
  const position = project.scenarioPos;
  const step = steps[position];
  if (!step) return;
  if (project.historyIndex < project.history.length) {
    project.history = project.history.slice(0, project.historyIndex);
  }
  selectProduction(step.production);
  const result = await findGraphMatches({ select: step.match });
  if (!result) return;
  const expected = step.expect?.matches;
  const matchInfo = expected === undefined || expected === result.matches.length
    ? `${result.matches.length} ${plural(result.matches.length, "dopasowanie", "dopasowania", "dopasowań")}, zgodnie z oczekiwaniem`
    : `UWAGA: ${result.matches.length} dopasowań, oczekiwano ${expected}`;
  if (step.apply === false) {
    project.scenarioPos += 1;
    render();
    toast(`Krok ${position + 1}: ${matchInfo}. Ten krok tylko to pokazuje.`, expected === result.matches.length ? "success" : "error");
    return;
  }
  state.preparedScenarioStep = position;
  render();
  toast(`Krok ${position + 1}: ${matchInfo}. Wybrano dopasowanie ${step.match + 1}. Użyj „Krok po kroku” albo „Zastosuj produkcję”.`);
}

function resetScenario() {
  if (state.project.history.length) jumpToHistory(0);
  state.project.scenarioPos = 0;
  state.preparedScenarioStep = null;
  invalidateMatches();
  render();
}

/* ------------------------------------------------------------------ */
/* Examples, tests, files                                              */
/* ------------------------------------------------------------------ */

async function openExamples() {
  el.examplesDialog.showModal();
  if (!state.examples) {
    el.examplesList.innerHTML = '<p class="muted">Wczytywanie…</p>';
    try {
      state.examples = (await api("/api/examples")).examples;
    } catch (error) {
      el.examplesList.innerHTML = `<p class="dialog-error">${escapeMarkup(error.message)}</p>`;
      return;
    }
  }
  renderExamples();
}

function renderExamples(results = null) {
  const byId = Object.fromEntries((results || []).map((item) => [item.id, item]));
  el.examplesList.innerHTML = state.examples
    .map((example) => {
      const result = byId[example.id];
      const report = result
        ? `<ul class="test-report">${(result.steps || [])
            .map((step) => `<li class="${step.ok ? "ok" : "fail"}">${step.ok ? "✓" : "✗"} krok ${step.step} (${escapeMarkup(step.production)}): ${escapeMarkup(step.message)}</li>`)
            .join("")}${result.error ? `<li class="fail">✗ ${escapeMarkup(result.error)}</li>` : ""}</ul>`
        : "";
      return `<article class="example-card ${result ? (result.ok ? "is-ok" : "is-fail") : ""}">
        <div class="example-copy">
          <h3>${escapeMarkup(example.title)}</h3>
          <p>${escapeMarkup(example.description)}</p>
          <small>${example.productions} ${plural(example.productions, "produkcja", "produkcje", "produkcji")} · ${example.steps} ${plural(example.steps, "krok", "kroki", "kroków")} scenariusza</small>
          ${report}
        </div>
        <button class="button button-primary" data-example-id="${escapeMarkup(example.id)}" type="button">Wczytaj</button>
      </article>`;
    })
    .join("");
}

async function runExampleTests() {
  el.testsSummary.textContent = "Uruchamiam…";
  try {
    if (!state.examples) state.examples = (await api("/api/examples")).examples;
    const report = await api("/api/examples/check");
    const passed = report.results.filter((item) => item.ok).length;
    el.testsSummary.textContent = `${passed}/${report.results.length} przykładów zgodnych z oczekiwaniami`;
    el.testsSummary.className = report.ok ? "tests-ok" : "tests-fail";
    renderExamples(report.results);
  } catch (error) {
    el.testsSummary.textContent = error.message;
    el.testsSummary.className = "tests-fail";
  }
}

async function loadExample(id, { quiet = false } = {}) {
  try {
    setProject(await api(`/api/examples/${encodeURIComponent(id)}`));
    if (el.examplesDialog.open) el.examplesDialog.close();
    if (!quiet) toast(`Wczytano przykład: ${state.project.title}.`);
  } catch (error) {
    toast(error.message, "error");
  }
}

function newProject() {
  if (!window.confirm("Utworzyć pusty projekt? Obecny projekt zostanie zastąpiony (możesz go wcześniej pobrać jako JSON).")) return;
  setProject(emptyProject());
  toast("Utworzono pusty projekt.");
}

async function exportCsv() {
  try {
    const blob = await api("/api/export/adjacency", { graph: state.project.graph }, "blob");
    downloadBlob(blob, "macierz-powiazan-G.csv");
    toast("Wyeksportowano macierz powiązań grafu G.");
  } catch (error) {
    toast(error.message, "error");
  }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function exportableProject() {
  const project = clone(state.project);
  delete project.scenarioPos;
  return project;
}

function openJsonDialog() {
  el.jsonEditor.value = JSON.stringify(exportableProject(), null, 2);
  el.jsonError.textContent = "";
  el.jsonDialog.showModal();
}

async function importJson() {
  el.jsonError.textContent = "";
  try {
    const parsed = JSON.parse(el.jsonEditor.value);
    setProject(await api("/api/validate", parsed));
    el.jsonDialog.close();
    toast("Projekt JSON jest poprawny i został wczytany.");
  } catch (error) {
    el.jsonError.textContent = error.message;
  }
}

function downloadJson() {
  const blob = new Blob([JSON.stringify(exportableProject(), null, 2)], { type: "application/json;charset=utf-8" });
  downloadBlob(blob, "projekt-spo.json");
}

function setLayout(layout) {
  state.layout = layout;
  localStorage.setItem(LAYOUT_KEY, layout);
  renderHeader();
  refitAll();
  requestAnimationFrame(renderCanvases);
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

PANES.forEach((pane) => {
  const svg = canvases[pane];
  svg.addEventListener("pointerdown", (event) => handlePointerDown(pane, event));
  svg.addEventListener("pointermove", (event) => handlePointerMove(pane, event));
  svg.addEventListener("pointerup", (event) => handlePointerUp(pane, event));
  svg.addEventListener("pointercancel", (event) => handlePointerUp(pane, event));
});

let resizeFrame = null;
const resizeObserver = new ResizeObserver(() => {
  if (resizeFrame) cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => {
    if (state.project) renderCanvases();
  });
});
PANES.forEach((pane) => resizeObserver.observe(canvases[pane]));

document.querySelectorAll("[data-tool]").forEach((button) => button.addEventListener("click", () => setTool(button.dataset.tool)));
document.querySelectorAll("[data-layout]").forEach((button) => button.addEventListener("click", () => setLayout(button.dataset.layout)));

el.productionList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-production-id]");
  if (button) selectProduction(button.dataset.productionId);
});
el.productionName.addEventListener("input", () => {
  production().name = el.productionName.value.trim() || production().id;
  renderProductions();
  saveProject();
});
el.productionDescription.addEventListener("input", () => {
  production().description = el.productionDescription.value;
  saveProject();
});
el.productionRelabel.addEventListener("change", () => {
  production().relabel = el.productionRelabel.checked;
  if (!production().relabel) cleanEdgeMappings();
  render();
  saveProject();
});
$("#add-production").addEventListener("click", addProduction);
$("#duplicate-production").addEventListener("click", duplicateProduction);
el.deleteProduction.addEventListener("click", deleteProduction);

el.historyList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-history-index]");
  if (button) jumpToHistory(Number(button.dataset.historyIndex));
});
$("#clear-history").addEventListener("click", () => {
  if (!state.project.history.length || !window.confirm("Wyczyścić historię? Obecny graf G zostanie stanem początkowym.")) return;
  state.project.history = [];
  state.project.historyIndex = 0;
  state.project.scenarioPos = 0;
  render();
});
el.undo.addEventListener("click", undo);
el.redo.addEventListener("click", redo);

el.scenarioNext.addEventListener("click", prepareScenarioStep);
el.scenarioDetails.open = localStorage.getItem("spo-studio-scenario-open") === "1";
el.scenarioDetails.addEventListener("toggle", () => {
  localStorage.setItem("spo-studio-scenario-open", el.scenarioDetails.open ? "1" : "0");
});
$("#scenario-reset").addEventListener("click", resetScenario);

el.findButton.addEventListener("click", () => findGraphMatches());
el.traceButton.addEventListener("click", () => findGraphMatches({ trace: true }));
el.runAllButton.addEventListener("click", applyUntilDone);
el.matchList.addEventListener("click", (event) => {
  const card = event.target.closest("[data-match-id]");
  if (!card) return;
  state.selectedMatch = card.dataset.matchId;
  render();
});
el.applyButton.addEventListener("click", applySelectedMatch);
el.stepButton.addEventListener("click", stepThroughApplication);

$("#player-first").addEventListener("click", () => { stopPlayback(); playerGo(0); });
$("#player-prev").addEventListener("click", () => { stopPlayback(); playerGo(state.player.index - 1); });
$("#player-next").addEventListener("click", () => { stopPlayback(); playerGo(state.player.index + 1); });
$("#player-last").addEventListener("click", () => { stopPlayback(); playerGo(state.player.steps.length - 1); });
el.playerPlay.addEventListener("click", togglePlayback);
el.playerSpeed.addEventListener("change", () => {
  if (state.playTimer) { stopPlayback(); togglePlayback(); }
});
el.playerCommit.addEventListener("click", commitFromPlayer);
$("#player-close").addEventListener("click", () => stopPlayer());

el.propertyForm.addEventListener("submit", saveProperties);
el.deleteSelected.addEventListener("click", () => {
  if (state.selection) deleteElement(state.selection.pane, state.selection.type, state.selection.id);
});
el.mappingList.addEventListener("change", (event) => {
  const select = event.target.closest("[data-mapping-kind]");
  if (select) setMapping(select.dataset.mappingKind, select.dataset.leftId, select.value);
});
$("#auto-map-button").addEventListener("click", autoMapById);
$("#fit-button").addEventListener("click", autoLayout);

$("#examples-button").addEventListener("click", openExamples);
$("#run-tests-button").addEventListener("click", runExampleTests);
el.examplesList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-example-id]");
  if (button) loadExample(button.dataset.exampleId);
});
$("#new-project-button").addEventListener("click", newProject);
$("#json-button").addEventListener("click", openJsonDialog);
$("#download-json-menu-button").addEventListener("click", downloadJson);
$("#csv-button").addEventListener("click", exportCsv);
$("#import-json-button").addEventListener("click", importJson);
$("#download-json-button").addEventListener("click", downloadJson);
$("#json-file-input").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  el.jsonEditor.value = await file.text();
  el.jsonError.textContent = "";
  event.target.value = "";
});
$(".file-menu-popover").addEventListener("click", (event) => {
  if (event.target.closest("button")) $(".file-menu").removeAttribute("open");
});
document.addEventListener("pointerdown", (event) => {
  const menu = $(".file-menu");
  if (menu.open && !menu.contains(event.target)) menu.removeAttribute("open");
});

window.addEventListener("keydown", (event) => {
  const tag = document.activeElement?.tagName;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(tag) || el.jsonDialog.open || el.examplesDialog.open) return;
  const key = event.key.toLowerCase();

  if ((event.ctrlKey || event.metaKey) && key === "z") {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && key === "y") {
    event.preventDefault();
    redo();
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;

  if (state.player) {
    if (event.key === "ArrowRight") { stopPlayback(); playerGo(state.player.index + 1); }
    if (event.key === "ArrowLeft") { stopPlayback(); playerGo(state.player.index - 1); }
    if (event.key === " ") { event.preventDefault(); togglePlayback(); }
    if (event.key === "Escape") stopPlayer();
    return;
  }

  const shortcuts = { v: "select", n: "node", e: "edge", d: "delete" };
  if (shortcuts[key]) setTool(shortcuts[key]);
  if ((event.key === "Delete" || event.key === "Backspace") && state.selection) {
    event.preventDefault();
    deleteElement(state.selection.pane, state.selection.type, state.selection.id);
  }
  if (event.key === "Escape") {
    state.edgeSource = null;
    state.selection = null;
    render();
  }
});

/* ------------------------------------------------------------------ */
/* Start                                                               */
/* ------------------------------------------------------------------ */

const savedProject = loadSavedProject();
state.project = savedProject || emptyProject();
render();
if (!savedProject) loadExample(DEFAULT_EXAMPLE, { quiet: true });
