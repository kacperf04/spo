const SVG_NS = "http://www.w3.org/2000/svg";

const sampleProject = {
  graph: {
    nodes: [
      { id: "a1", label: "A", attributes: { group: 1 }, position: { x: 170, y: 175 } },
      { id: "b1", label: "B", attributes: { group: 1 }, position: { x: 390, y: 175 } },
      { id: "c1", label: "C", attributes: { group: 1 }, position: { x: 610, y: 175 } },
      { id: "x", label: "X", attributes: {}, position: { x: 390, y: 365 } },
      { id: "a2", label: "A", attributes: { group: 2 }, position: { x: 170, y: 500 } },
      { id: "b2", label: "B", attributes: { group: 2 }, position: { x: 390, y: 500 } },
      { id: "c2", label: "C", attributes: { group: 2 }, position: { x: 610, y: 500 } },
    ],
    edges: [
      { id: "g1", source: "a1", target: "b1", label: "next", attributes: {} },
      { id: "g2", source: "b1", target: "c1", label: "next", attributes: {} },
      { id: "external", source: "x", target: "b1", label: "ref", attributes: {} },
      { id: "g3", source: "a2", target: "b2", label: "next", attributes: {} },
      { id: "g4", source: "b2", target: "c2", label: "next", attributes: {} },
    ],
  },
  rule: {
    left: {
      nodes: [
        { id: "lA", label: "A", attributes: {}, position: { x: 210, y: 310 } },
        { id: "lB", label: "B", attributes: {}, position: { x: 500, y: 310 } },
        { id: "lC", label: "C", attributes: {}, position: { x: 790, y: 310 } },
      ],
      edges: [
        { id: "l1", source: "lA", target: "lB", label: "next", attributes: {} },
        { id: "l2", source: "lB", target: "lC", label: "next", attributes: {} },
      ],
    },
    right: {
      nodes: [
        { id: "rA", label: "A", attributes: {}, position: { x: 210, y: 310 } },
        { id: "rD", label: "D", attributes: { createdBy: "SPO" }, position: { x: 500, y: 310 } },
        { id: "rC", label: "C", attributes: {}, position: { x: 790, y: 310 } },
      ],
      edges: [
        { id: "r1", source: "rA", target: "rD", label: "next", attributes: {} },
        { id: "r2", source: "rD", target: "rC", label: "next", attributes: {} },
      ],
    },
    mapping: {
      nodes: { lA: "rA", lC: "rC" },
      edges: {},
    },
  },
};

const state = {
  project: loadSavedProject() || structuredClone(sampleProject),
  activeTab: "graph",
  tool: "select",
  selection: null,
  edgeSource: null,
  dragging: null,
  matches: [],
  selectedMatch: null,
  matchesSearched: false,
  matchesTruncated: false,
};

const elements = {
  canvas: document.querySelector("#graph-canvas"),
  instruction: document.querySelector("#canvas-instruction"),
  legend: document.querySelector("#rule-legend"),
  propertyForm: document.querySelector("#property-form"),
  emptyProperty: document.querySelector("#empty-property"),
  selectionCaption: document.querySelector("#selection-caption"),
  propertyId: document.querySelector("#property-id"),
  propertyLabel: document.querySelector("#property-label"),
  propertyAttributes: document.querySelector("#property-attributes"),
  edgeEndpoints: document.querySelector("#edge-endpoints"),
  propertySource: document.querySelector("#property-source"),
  propertyTarget: document.querySelector("#property-target"),
  deleteSelected: document.querySelector("#delete-selected"),
  mappingList: document.querySelector("#mapping-list"),
  mappingSection: document.querySelector("#mapping-section"),
  matchList: document.querySelector("#match-list"),
  matchTray: document.querySelector("#match-tray"),
  matchSummary: document.querySelector("#match-summary"),
  applyButton: document.querySelector("#apply-button"),
  findButton: document.querySelector("#find-button"),
  jsonDialog: document.querySelector("#json-dialog"),
  jsonEditor: document.querySelector("#json-editor"),
  jsonError: document.querySelector("#json-error"),
  toastRegion: document.querySelector("#toast-region"),
};

function loadSavedProject() {
  try {
    const raw = localStorage.getItem("spo-studio-project");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveProject() {
  try {
    localStorage.setItem("spo-studio-project", JSON.stringify(state.project));
  } catch {
    // The editor remains fully functional when storage is unavailable.
  }
}

function activeGraph() {
  if (state.activeTab === "graph") return state.project.graph;
  return state.project.rule[state.activeTab];
}

function graphTitle() {
  return state.activeTab === "graph" ? "G" : state.activeTab === "left" ? "L" : "R";
}

function escapeMarkup(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function slugId(value) {
  return String(value).replace(/[^a-zA-Z0-9_-]/g, "-");
}

function toast(message, type = "success") {
  elements.toastRegion.replaceChildren();
  const item = document.createElement("div");
  item.className = `toast ${type === "error" ? "error" : ""}`;
  item.textContent = message;
  elements.toastRegion.append(item);
  window.setTimeout(() => item.remove(), 3600);
}

async function api(path, payload, responseType = "json") {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    let message = `Błąd HTTP ${response.status}`;
    try {
      const data = await response.json();
      message = data.error || message;
    } catch {
      // Keep the generic status message.
    }
    throw new Error(message);
  }
  return responseType === "blob" ? response.blob() : response.json();
}

function nodeById(graph, id) {
  return graph.nodes.find((node) => node.id === id);
}

function edgeById(graph, id) {
  return graph.edges.find((edge) => edge.id === id);
}

function nextId(prefix, values) {
  const occupied = new Set(values);
  let index = 1;
  while (occupied.has(`${prefix}${index}`)) index += 1;
  return `${prefix}${index}`;
}

function selectedMatch() {
  return state.matches.find((match) => match.id === state.selectedMatch) || null;
}

function invalidateMatches() {
  state.matches = [];
  state.selectedMatch = null;
  state.matchesSearched = false;
  state.matchesTruncated = false;
}

function ruleClass(type, id) {
  if (state.activeTab === "left") {
    return Object.hasOwn(state.project.rule.mapping[type], id) ? "is-preserved" : "is-removed";
  }
  if (state.activeTab === "right") {
    return Object.values(state.project.rule.mapping[type]).includes(id) ? "is-preserved" : "is-added";
  }
  const match = selectedMatch();
  if (!match) return "";
  const matchValues = type === "nodes" ? Object.values(match.nodeMapping) : Object.values(match.edgeMapping);
  return matchValues.includes(id) ? "is-match" : "";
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
    const path = `M ${sx - 18} ${sy - 27} C ${sx - 72} ${sy - 92}, ${sx + 72} ${sy - 92}, ${sx + 18} ${sy - 27}`;
    return { path, labelX: sx, labelY: sy - 78 };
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
  let offset = (index - (sameDirection.length - 1) / 2) * 34;
  if (reverseExists && sameDirection.length === 1) {
    offset = edge.source.localeCompare(edge.target) < 0 ? 22 : -22;
  }
  const normalX = -uy;
  const normalY = ux;
  const controlX = (startX + endX) / 2 + normalX * offset;
  const controlY = (startY + endY) / 2 + normalY * offset;
  const labelX = 0.25 * startX + 0.5 * controlX + 0.25 * endX;
  const labelY = 0.25 * startY + 0.5 * controlY + 0.25 * endY - 9;
  return {
    path: `M ${startX} ${startY} Q ${controlX} ${controlY} ${endX} ${endY}`,
    labelX,
    labelY,
  };
}

function renderCanvas() {
  const graph = activeGraph();
  const defs = `
    <defs>
      <pattern id="minor-grid" width="24" height="24" patternUnits="userSpaceOnUse">
        <path d="M 24 0 L 0 0 0 24" class="graph-grid-minor" fill="none"></path>
      </pattern>
      <pattern id="major-grid" width="120" height="120" patternUnits="userSpaceOnUse">
        <rect width="120" height="120" fill="url(#minor-grid)"></rect>
        <path d="M 120 0 L 0 0 0 120" class="graph-grid-major" fill="none"></path>
      </pattern>
      ${marker("arrow-default", "#708097")}
      ${marker("arrow-selected", "#2356d8")}
      ${marker("arrow-preserved", "#2356d8")}
      ${marker("arrow-removed", "#c83d54")}
      ${marker("arrow-added", "#07877c")}
    </defs>
    <rect class="canvas-background" width="1000" height="640" fill="url(#major-grid)"></rect>
  `;

  const edges = graph.edges
    .map((edge) => {
      const geometry = edgeGeometry(edge, graph);
      if (!geometry) return "";
      const selected = state.selection?.type === "edge" && state.selection.id === edge.id;
      const className = ["edge", selected ? "is-selected" : "", ruleClass("edges", edge.id)]
        .filter(Boolean)
        .join(" ");
      const label = edge.label || edge.id;
      const labelWidth = Math.max(34, Math.min(160, label.length * 7 + 16));
      return `
        <g class="${className}" data-edge-id="${escapeMarkup(edge.id)}">
          <path class="edge-hitbox" d="${geometry.path}"></path>
          <path class="edge-path" d="${geometry.path}"></path>
          <rect class="edge-label-bg" x="${geometry.labelX - labelWidth / 2}" y="${geometry.labelY - 14}" width="${labelWidth}" height="20" rx="5"></rect>
          <text class="edge-label" x="${geometry.labelX}" y="${geometry.labelY}">${escapeMarkup(label)}</text>
        </g>`;
    })
    .join("");

  const nodes = graph.nodes
    .map((node) => {
      const selected = state.selection?.type === "node" && state.selection.id === node.id;
      const edgeSource = state.edgeSource === node.id;
      const className = [
        "node",
        selected ? "is-selected" : "",
        edgeSource ? "is-edge-source" : "",
        ruleClass("nodes", node.id),
      ]
        .filter(Boolean)
        .join(" ");
      const label = node.label || node.id;
      const showId = node.label && node.label !== node.id;
      return `
        <g class="${className}" data-node-id="${escapeMarkup(node.id)}" transform="translate(${node.position.x} ${node.position.y})">
          <circle class="node-circle" r="34"></circle>
          <text class="node-label" y="${showId ? -2 : 5}">${escapeMarkup(label.slice(0, 12))}</text>
          ${showId ? `<text class="node-id" y="15">${escapeMarkup(node.id.slice(0, 18))}</text>` : ""}
        </g>`;
    })
    .join("");

  const empty = graph.nodes.length
    ? ""
    : `<text class="empty-graph-copy" x="500" y="305">Graf ${graphTitle()} jest pusty</text>
       <text class="empty-graph-copy" x="500" y="333">Wybierz narzędzie „Węzeł” i kliknij na płótnie.</text>`;
  elements.canvas.innerHTML = defs + edges + nodes + empty;
  elements.canvas.className.baseVal = `graph-canvas tool-${state.tool}`;
}

function marker(id, color) {
  return `<marker id="${id}" markerWidth="10" markerHeight="10" refX="8.5" refY="3" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L0,6 L9,3 z" fill="${color}"></path></marker>`;
}

function renderTabs() {
  let activeTabElement = null;
  document.querySelectorAll(".graph-tab").forEach((tab) => {
    const active = tab.dataset.tab === state.activeTab;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
    if (active) activeTabElement = tab;
  });
  if (activeTabElement) activeTabElement.parentElement.scrollLeft = activeTabElement.offsetLeft - 7;
  const graphs = {
    graph: state.project.graph,
    left: state.project.rule.left,
    right: state.project.rule.right,
  };
  Object.entries(graphs).forEach(([name, graph]) => {
    document.querySelector(`[data-count-for="${name}"]`).textContent = `${graph.nodes.length} węzłów, ${graph.edges.length} krawędzi`;
  });
  elements.legend.hidden = state.activeTab === "graph";
  elements.mappingSection.hidden = state.activeTab === "graph";
}

function renderTools() {
  document.querySelectorAll("[data-tool]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.tool === state.tool);
  });
  const hints = {
    select: "Kliknij element, aby go edytować. Przeciągnij węzeł, aby zmienić położenie.",
    node: "Kliknij puste miejsce, aby dodać węzeł.",
    edge: state.edgeSource
      ? `Początek: ${state.edgeSource}. Kliknij węzeł docelowy.`
      : "Kliknij węzeł początkowy, a potem docelowy.",
    delete: "Kliknij węzeł lub krawędź, aby go usunąć.",
  };
  elements.instruction.textContent = hints[state.tool];
}

function renderProperties() {
  const graph = activeGraph();
  const selection = state.selection;
  const item =
    selection?.type === "node"
      ? nodeById(graph, selection.id)
      : selection?.type === "edge"
        ? edgeById(graph, selection.id)
        : null;

  if (!item) {
    state.selection = null;
    elements.propertyForm.hidden = true;
    elements.emptyProperty.hidden = false;
    elements.deleteSelected.disabled = true;
    elements.selectionCaption.textContent = "Nic nie zaznaczono";
    return;
  }

  elements.propertyForm.hidden = false;
  elements.emptyProperty.hidden = true;
  elements.deleteSelected.disabled = false;
  elements.selectionCaption.textContent = selection.type === "node" ? `Węzeł w grafie ${graphTitle()}` : `Krawędź w grafie ${graphTitle()}`;
  elements.propertyId.value = item.id;
  elements.propertyLabel.value = item.label;
  elements.propertyAttributes.value = JSON.stringify(item.attributes || {}, null, 2);

  const isEdge = selection.type === "edge";
  elements.edgeEndpoints.hidden = !isEdge;
  if (isEdge) {
    const options = graph.nodes
      .map((node) => `<option value="${escapeMarkup(node.id)}">${escapeMarkup(node.id)}, ${escapeMarkup(node.label || "bez etykiety")}</option>`)
      .join("");
    elements.propertySource.innerHTML = options;
    elements.propertyTarget.innerHTML = options;
    elements.propertySource.value = item.source;
    elements.propertyTarget.value = item.target;
  }
}

function mappingOptions(kind, leftItem) {
  const rightItems = kind === "nodes" ? state.project.rule.right.nodes : state.project.rule.right.edges;
  const used = new Set(Object.values(state.project.rule.mapping[kind]));
  const current = state.project.rule.mapping[kind][leftItem.id];
  return rightItems.filter((candidate) => {
    if (candidate.label !== leftItem.label) return false;
    if (used.has(candidate.id) && candidate.id !== current) return false;
    if (kind === "edges") {
      const nodeMap = state.project.rule.mapping.nodes;
      return nodeMap[leftItem.source] === candidate.source && nodeMap[leftItem.target] === candidate.target;
    }
    return true;
  });
}

function renderMappings() {
  const groups = [
    ["nodes", "Węzły", state.project.rule.left.nodes],
    ["edges", "Krawędzie", state.project.rule.left.edges],
  ];
  if (!state.project.rule.left.nodes.length && !state.project.rule.left.edges.length) {
    elements.mappingList.innerHTML = '<p class="mapping-empty">Dodaj elementy do grafów L i R, a następnie wskaż, które mają zostać zachowane.</p>';
    return;
  }
  elements.mappingList.innerHTML = groups
    .map(([kind, label, items]) => {
      if (!items.length) return "";
      const rows = items
        .map((item) => {
          const current = state.project.rule.mapping[kind][item.id] || "";
          const options = mappingOptions(kind, item)
            .map(
              (candidate) =>
                `<option value="${escapeMarkup(candidate.id)}" ${candidate.id === current ? "selected" : ""}>${escapeMarkup(candidate.id)}, ${escapeMarkup(candidate.label || "bez etykiety")}</option>`,
            )
            .join("");
          return `<div class="mapping-row">
            <code title="${escapeMarkup(item.id)}">L: ${escapeMarkup(item.id)}</code>
            <select data-mapping-kind="${kind}" data-left-id="${escapeMarkup(item.id)}" aria-label="Obraz elementu ${escapeMarkup(item.id)}">
              <option value="">Usuwany</option>
              ${options}
            </select>
          </div>`;
        })
        .join("");
      return `<div class="mapping-group"><h3>${label}</h3>${rows}</div>`;
    })
    .join("");
}

function renderMatches() {
  elements.matchTray.hidden = !state.matchesSearched;
  elements.applyButton.disabled = !selectedMatch();
  if (!state.matchesSearched) {
    elements.matchSummary.textContent = "Uruchom wyszukiwanie, aby wybrać miejsce transformacji.";
    elements.matchList.innerHTML = "";
    return;
  }
  if (!state.matches.length) {
    elements.matchSummary.textContent = "Reguła L nie pasuje do aktualnego grafu G.";
    elements.matchList.innerHTML = "";
    return;
  }
  elements.matchSummary.textContent = `${state.matches.length}${state.matchesTruncated ? "+" : ""} znalezionych. Wybierz jedno.`;
  elements.matchList.innerHTML = state.matches
    .map((match, index) => {
      const active = match.id === state.selectedMatch;
      const nodes = Object.entries(match.nodeMapping)
        .map(([left, graph]) => `${left}: ${graph}`)
        .join(", ");
      return `<button class="match-card ${active ? "is-active" : ""}" data-match-id="${escapeMarkup(match.id)}" type="button">
        <strong>Dopasowanie ${index + 1}</strong>
        <span title="${escapeMarkup(nodes)}">${escapeMarkup(nodes || "puste dopasowanie")}</span>
      </button>`;
    })
    .join("");
}

function render() {
  renderTabs();
  renderTools();
  renderCanvas();
  renderProperties();
  renderMappings();
  renderMatches();
  saveProject();
}

function setTool(tool) {
  state.tool = tool;
  state.edgeSource = null;
  renderTools();
  renderCanvas();
}

function canvasPoint(event) {
  const rect = elements.canvas.getBoundingClientRect();
  return {
    x: Math.max(45, Math.min(955, ((event.clientX - rect.left) / rect.width) * 1000)),
    y: Math.max(45, Math.min(595, ((event.clientY - rect.top) / rect.height) * 640)),
  };
}

function addNode(point) {
  const graph = activeGraph();
  const id = nextId("n", graph.nodes.map((node) => node.id));
  graph.nodes.push({ id, label: "", attributes: {}, position: point });
  state.selection = { type: "node", id };
  invalidateMatches();
  render();
  elements.propertyLabel.focus();
}

function addEdge(source, target) {
  const graph = activeGraph();
  const id = nextId("e", graph.edges.map((edge) => edge.id));
  graph.edges.push({ id, source, target, label: "", attributes: {} });
  state.selection = { type: "edge", id };
  state.edgeSource = null;
  invalidateMatches();
  render();
  elements.propertyLabel.focus();
}

function removeMappingFor(kind, id, tab) {
  const mapping = state.project.rule.mapping[kind];
  if (tab === "left") delete mapping[id];
  if (tab === "right") {
    Object.entries(mapping).forEach(([leftId, rightId]) => {
      if (rightId === id) delete mapping[leftId];
    });
  }
}

function deleteElement(type, id) {
  const graph = activeGraph();
  if (type === "node") {
    const incident = graph.edges.filter((edge) => edge.source === id || edge.target === id);
    incident.forEach((edge) => removeMappingFor("edges", edge.id, state.activeTab));
    graph.edges = graph.edges.filter((edge) => edge.source !== id && edge.target !== id);
    graph.nodes = graph.nodes.filter((node) => node.id !== id);
    removeMappingFor("nodes", id, state.activeTab);
  } else {
    graph.edges = graph.edges.filter((edge) => edge.id !== id);
    removeMappingFor("edges", id, state.activeTab);
  }
  state.selection = null;
  state.edgeSource = null;
  cleanEdgeMappings();
  invalidateMatches();
  render();
}

function handleCanvasPointerDown(event) {
  const nodeElement = event.target.closest?.("[data-node-id]");
  const edgeElement = event.target.closest?.("[data-edge-id]");
  const nodeId = nodeElement?.dataset.nodeId;
  const edgeId = edgeElement?.dataset.edgeId;

  if (state.tool === "delete" && (nodeId || edgeId)) {
    deleteElement(nodeId ? "node" : "edge", nodeId || edgeId);
    return;
  }

  if (state.tool === "node" && !nodeId && !edgeId) {
    addNode(canvasPoint(event));
    return;
  }

  if (state.tool === "edge" && nodeId) {
    if (!state.edgeSource) {
      state.edgeSource = nodeId;
      state.selection = { type: "node", id: nodeId };
      render();
    } else {
      addEdge(state.edgeSource, nodeId);
    }
    return;
  }

  if (state.tool !== "select") return;
  if (nodeId) {
    state.selection = { type: "node", id: nodeId };
    state.dragging = { id: nodeId, pointerId: event.pointerId };
    elements.canvas.setPointerCapture?.(event.pointerId);
    renderProperties();
    renderCanvas();
    event.preventDefault();
  } else if (edgeId) {
    state.selection = { type: "edge", id: edgeId };
    renderProperties();
    renderCanvas();
  } else {
    state.selection = null;
    renderProperties();
    renderCanvas();
  }
}

function handleCanvasPointerMove(event) {
  if (!state.dragging || state.dragging.pointerId !== event.pointerId) return;
  const node = nodeById(activeGraph(), state.dragging.id);
  if (!node) return;
  node.position = canvasPoint(event);
  renderCanvas();
}

function handleCanvasPointerUp(event) {
  if (!state.dragging || state.dragging.pointerId !== event.pointerId) return;
  state.dragging = null;
  elements.canvas.releasePointerCapture?.(event.pointerId);
  saveProject();
}

function renameElement(type, oldId, newId) {
  const graph = activeGraph();
  const collection = type === "node" ? graph.nodes : graph.edges;
  if (!newId.trim()) throw new Error("Identyfikator nie może być pusty.");
  if (newId !== oldId && collection.some((item) => item.id === newId)) {
    throw new Error(`Identyfikator „${newId}” jest już używany.`);
  }
  const item = type === "node" ? nodeById(graph, oldId) : edgeById(graph, oldId);
  item.id = newId;

  if (type === "node") {
    graph.edges.forEach((edge) => {
      if (edge.source === oldId) edge.source = newId;
      if (edge.target === oldId) edge.target = newId;
    });
  }

  const mapping = state.project.rule.mapping[type === "node" ? "nodes" : "edges"];
  if (state.activeTab === "left" && Object.hasOwn(mapping, oldId)) {
    mapping[newId] = mapping[oldId];
    delete mapping[oldId];
  } else if (state.activeTab === "right") {
    Object.entries(mapping).forEach(([leftId, rightId]) => {
      if (rightId === oldId) mapping[leftId] = newId;
    });
  }
  state.selection.id = newId;
}

function cleanEdgeMappings() {
  const leftEdges = Object.fromEntries(state.project.rule.left.edges.map((edge) => [edge.id, edge]));
  const rightEdges = Object.fromEntries(state.project.rule.right.edges.map((edge) => [edge.id, edge]));
  const nodeMap = state.project.rule.mapping.nodes;
  Object.entries(state.project.rule.mapping.edges).forEach(([leftId, rightId]) => {
    const left = leftEdges[leftId];
    const right = rightEdges[rightId];
    if (
      !left ||
      !right ||
      left.label !== right.label ||
      nodeMap[left.source] !== right.source ||
      nodeMap[left.target] !== right.target
    ) {
      delete state.project.rule.mapping.edges[leftId];
    }
  });
}

function saveProperties(event) {
  event.preventDefault();
  const graph = activeGraph();
  const selection = state.selection;
  if (!selection) return;
  const item = selection.type === "node" ? nodeById(graph, selection.id) : edgeById(graph, selection.id);
  if (!item) return;
  try {
    const attributes = JSON.parse(elements.propertyAttributes.value || "{}");
    if (!attributes || Array.isArray(attributes) || typeof attributes !== "object") {
      throw new Error("Atrybuty muszą być obiektem JSON.");
    }
    const newId = elements.propertyId.value.trim();
    renameElement(selection.type, item.id, newId);
    item.label = elements.propertyLabel.value;
    item.attributes = attributes;
    if (selection.type === "edge") {
      item.source = elements.propertySource.value;
      item.target = elements.propertyTarget.value;
    }
    cleanEdgeMappings();
    invalidateMatches();
    render();
    toast("Właściwości zapisane.");
  } catch (error) {
    toast(error.message, "error");
  }
}

function autoLayout() {
  const graph = activeGraph();
  const count = graph.nodes.length;
  if (!count) return;
  if (count === 1) {
    graph.nodes[0].position = { x: 500, y: 320 };
  } else {
    const radiusX = Math.min(350, 120 + count * 26);
    const radiusY = Math.min(235, 90 + count * 17);
    graph.nodes.forEach((node, index) => {
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
      node.position = { x: 500 + Math.cos(angle) * radiusX, y: 320 + Math.sin(angle) * radiusY };
    });
  }
  renderCanvas();
  saveProject();
}

function setMapping(kind, leftId, rightId) {
  const mapping = state.project.rule.mapping[kind];
  if (!rightId) {
    delete mapping[leftId];
  } else {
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
  const mapping = { nodes: {}, edges: {} };
  for (const leftNode of state.project.rule.left.nodes) {
    const rightNode = state.project.rule.right.nodes.find(
      (candidate) => candidate.id === leftNode.id && candidate.label === leftNode.label,
    );
    if (rightNode) mapping.nodes[leftNode.id] = rightNode.id;
  }
  for (const leftEdge of state.project.rule.left.edges) {
    const rightEdge = state.project.rule.right.edges.find(
      (candidate) =>
        candidate.id === leftEdge.id &&
        candidate.label === leftEdge.label &&
        mapping.nodes[leftEdge.source] === candidate.source &&
        mapping.nodes[leftEdge.target] === candidate.target,
    );
    if (rightEdge) mapping.edges[leftEdge.id] = rightEdge.id;
  }
  state.project.rule.mapping = mapping;
  invalidateMatches();
  render();
  toast("Połączono elementy o zgodnych identyfikatorach i etykietach.");
}

async function findGraphMatches() {
  elements.findButton.disabled = true;
  elements.findButton.textContent = "Szukam…";
  try {
    const result = await api("/api/matches", {
      graph: state.project.graph,
      left: state.project.rule.left,
      limit: 250,
    });
    state.matches = result.matches;
    state.matchesTruncated = result.truncated;
    state.matchesSearched = true;
    state.selectedMatch = result.matches.length === 1 ? result.matches[0].id : null;
    state.activeTab = "graph";
    state.selection = null;
    render();
    if (result.matches.length > 1) toast(`Znaleziono ${result.matches.length} dopasowania. Wybierz jedno.`);
    if (result.matches.length === 1) toast("Znaleziono jedno dopasowanie.");
    if (!result.matches.length) toast("Nie znaleziono dopasowania reguły L w grafie G.", "error");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    elements.findButton.disabled = false;
    elements.findButton.textContent = "Znajdź dopasowania";
  }
}

async function applySelectedMatch() {
  const match = selectedMatch();
  if (!match) return;
  elements.applyButton.disabled = true;
  elements.applyButton.textContent = "Stosuję…";
  try {
    const result = await api("/api/apply", {
      graph: state.project.graph,
      rule: state.project.rule,
      match,
    });
    state.project.graph = result.graph;
    invalidateMatches();
    state.activeTab = "graph";
    state.selection = null;
    render();
    elements.findButton.focus({ preventScroll: true });
    const changes = result.changes;
    toast(`Usunięto ${changes.deletedNodes.length} węzłów i ${changes.deletedEdges.length} krawędzi. Dodano ${changes.addedNodes.length} węzłów i ${changes.addedEdges.length} krawędzi.`);
  } catch (error) {
    toast(error.message, "error");
  } finally {
    elements.applyButton.textContent = "Zastosuj wybrane SPO";
    elements.applyButton.disabled = !selectedMatch();
  }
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

function openJsonDialog() {
  elements.jsonEditor.value = JSON.stringify(state.project, null, 2);
  elements.jsonError.textContent = "";
  elements.jsonDialog.showModal();
}

async function importJson() {
  elements.jsonError.textContent = "";
  try {
    const parsed = JSON.parse(elements.jsonEditor.value);
    const normalized = await api("/api/validate", parsed);
    state.project = normalized;
    state.selection = null;
    state.edgeSource = null;
    invalidateMatches();
    elements.jsonDialog.close();
    render();
    toast("Projekt JSON jest poprawny i został wczytany.");
  } catch (error) {
    elements.jsonError.textContent = error.message;
  }
}

function downloadJson() {
  const blob = new Blob([JSON.stringify(state.project, null, 2)], { type: "application/json;charset=utf-8" });
  downloadBlob(blob, "projekt-spo.json");
}

function loadSample() {
  state.project = structuredClone(sampleProject);
  state.activeTab = "graph";
  state.selection = null;
  state.edgeSource = null;
  invalidateMatches();
  render();
  toast("Wczytano przykład z dwoma możliwymi dopasowaniami.");
}

document.querySelectorAll("[data-tab]").forEach((button) => {
  button.addEventListener("click", () => {
    state.activeTab = button.dataset.tab;
    state.selection = null;
    state.edgeSource = null;
    render();
  });
});

document.querySelectorAll("[data-tool]").forEach((button) => {
  button.addEventListener("click", () => setTool(button.dataset.tool));
});

elements.canvas.addEventListener("pointerdown", handleCanvasPointerDown);
elements.canvas.addEventListener("pointermove", handleCanvasPointerMove);
elements.canvas.addEventListener("pointerup", handleCanvasPointerUp);
elements.canvas.addEventListener("pointercancel", handleCanvasPointerUp);
elements.propertyForm.addEventListener("submit", saveProperties);
elements.deleteSelected.addEventListener("click", () => {
  if (state.selection) deleteElement(state.selection.type, state.selection.id);
});

elements.mappingList.addEventListener("change", (event) => {
  const select = event.target.closest("[data-mapping-kind]");
  if (!select) return;
  setMapping(select.dataset.mappingKind, select.dataset.leftId, select.value);
});

elements.matchList.addEventListener("click", (event) => {
  const card = event.target.closest("[data-match-id]");
  if (!card) return;
  state.selectedMatch = card.dataset.matchId;
  state.activeTab = "graph";
  state.selection = null;
  render();
});

document.querySelector("#fit-button").addEventListener("click", autoLayout);
document.querySelector("#auto-map-button").addEventListener("click", autoMapById);
elements.findButton.addEventListener("click", findGraphMatches);
elements.applyButton.addEventListener("click", applySelectedMatch);
document.querySelector("#csv-button").addEventListener("click", exportCsv);
document.querySelector("#json-button").addEventListener("click", openJsonDialog);
document.querySelector("#sample-button").addEventListener("click", loadSample);
document.querySelector("#import-json-button").addEventListener("click", importJson);
document.querySelector("#download-json-button").addEventListener("click", downloadJson);
document.querySelector(".file-menu-popover").addEventListener("click", (event) => {
  if (event.target.closest("button")) document.querySelector(".file-menu").removeAttribute("open");
});
document.addEventListener("pointerdown", (event) => {
  const menu = document.querySelector(".file-menu");
  if (menu.open && !menu.contains(event.target)) menu.removeAttribute("open");
});
document.querySelector("#json-file-input").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  elements.jsonEditor.value = await file.text();
  elements.jsonError.textContent = "";
  event.target.value = "";
});

window.addEventListener("keydown", (event) => {
  const tag = document.activeElement?.tagName;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(tag) || elements.jsonDialog.open) return;
  const shortcuts = { v: "select", n: "node", e: "edge", d: "delete" };
  if (shortcuts[event.key.toLowerCase()]) setTool(shortcuts[event.key.toLowerCase()]);
  if ((event.key === "Delete" || event.key === "Backspace") && state.selection) {
    event.preventDefault();
    deleteElement(state.selection.type, state.selection.id);
  }
  if (event.key === "Escape") {
    state.edgeSource = null;
    state.selection = null;
    render();
  }
});

render();
