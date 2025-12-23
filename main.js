import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

// --- CONFIGURATION & STATE ---
const CONFIG = {
  gridSize: 50,
  camStart: new THREE.Vector3(8, 8, 12),
  bloomStrength: 0.6,
  mobileThreshold: 768,
};

const state = {
  mode: "draw",
  isPinching: false,
  isMouseMode: false,
  color: 0x00f2ff,
  size: 1.0,
  cursorPos: new THREE.Vector3(),
  drawPoints: [],
  params: { a: 1.0, b: 1.0 },
};

// --- MANAGER CLASSES ---

class HistoryManager {
  constructor(scene) {
    this.scene = scene;
    this.undoStack = [];
    this.redoStack = [];
  }
  add(object) {
    this.undoStack.push(object);
    this.redoStack = [];
  }
  undo() {
    if (this.undoStack.length === 0) return;
    const obj = this.undoStack.pop();
    this.scene.remove(obj);
    this.redoStack.push(obj);
  }
  clear() {
    [...this.undoStack, ...this.redoStack].forEach((obj) =>
      this.scene.remove(obj)
    );
    this.undoStack = [];
    this.redoStack = [];
  }
}

class SceneManager {
  constructor() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x050505);

    // Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ReinhardToneMapping;
    document.body.appendChild(this.renderer.domElement);

    // Camera
    this.camera = new THREE.PerspectiveCamera(
      75,
      window.innerWidth / window.innerHeight,
      0.1,
      1000
    );
    this.camera.position.copy(CONFIG.camStart);

    // Helpers
    this.scene.add(
      new THREE.GridHelper(CONFIG.gridSize, CONFIG.gridSize, 0x333333, 0x111111)
    );
    this.scene.add(new THREE.AxesHelper(2));

    // Lights
    const amb = new THREE.AmbientLight(0xffffff, 0.6);
    const dir = new THREE.DirectionalLight(0xffffff, 1);
    dir.position.set(10, 15, 10);
    this.scene.add(amb);
    this.scene.add(dir);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;

    // Post-Processing
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      1.5,
      0.4,
      0.85
    );
    bloom.strength = CONFIG.bloomStrength;
    this.composer.addPass(bloom);
    this.composer.addPass(new OutputPass());

    // Transform Gizmo
    this.transformControl = new TransformControls(
      this.camera,
      this.renderer.domElement
    );
    this.transformControl.addEventListener("dragging-changed", (e) => {
      this.controls.enabled = !e.value;
    });
    this.scene.add(this.transformControl);

    // Selection
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();

    window.addEventListener("resize", () => this.onResize());
    window.addEventListener("click", (e) => this.onSelect(e));
  }

  onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setSize(window.innerWidth, window.innerHeight);
  }

  onSelect(event) {
    if (state.mode !== "select") return;
    this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const intersects = this.raycaster.intersectObjects(
      this.scene.children.filter((o) => o.type === "Mesh")
    );
    if (intersects.length > 0) {
      this.transformControl.attach(intersects[0].object);
    } else {
      this.transformControl.detach();
    }
  }

  render() {
    this.controls.update();
    this.composer.render();
  }
}

// --- INITIALIZATION ---
const app = new SceneManager();
const history = new HistoryManager(app.scene);

// Cursor
const cursor = new THREE.Mesh(
  new THREE.SphereGeometry(0.1, 16, 16),
  new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 2,
  })
);
app.scene.add(cursor);

// --- INPUT MANAGER ---
function initInputs() {
  const hands = new Hands({
    locateFile: (file) =>
      `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
  });
  hands.setOptions({
    maxNumHands: 1,
    modelComplexity: 1,
    minDetectionConfidence: 0.7,
  });

  hands.onResults((results) => {
    const loader = document.getElementById("loader");
    if (loader && loader.style.display !== "none") {
      loader.style.display = "none";
      document.getElementById("status-text").innerText = "NEURAL LINK ACTIVE";
    }
    if (results.multiHandLandmarks && results.multiHandLandmarks[0]) {
      updateCursorFromHand(results.multiHandLandmarks[0]);
    }
  });

  const camElement = document.getElementById("webcam");
  const cameraUtils = new Camera(camElement, {
    onFrame: async () => {
      await hands.send({ image: camElement });
    },
    width: 640,
    height: 480,
  });

  cameraUtils.start().catch((err) => {
    console.error("Camera Failed:", err);
    document.getElementById("loader").style.display = "none";
    document.getElementById("error-overlay").style.display = "flex";
  });

  // Mouse Fallback
  document.getElementById("btn-mouse-mode").addEventListener("click", () => {
    document.getElementById("error-overlay").style.display = "none";
    state.isMouseMode = true;
    document.getElementById("status-text").innerText = "MOUSE MODE ACTIVE";

    window.addEventListener("mousemove", (e) => {
      if (!state.isMouseMode) return;
      const mouse = new THREE.Vector2(
        (e.clientX / window.innerWidth) * 2 - 1,
        -(e.clientY / window.innerHeight) * 2 + 1
      );
      const vec = new THREE.Vector3(mouse.x, mouse.y, 0.5).unproject(
        app.camera
      );
      const dir = vec.sub(app.camera.position).normalize();
      state.cursorPos.copy(app.camera.position).add(dir.multiplyScalar(10));
      cursor.position.copy(state.cursorPos);
    });

    window.addEventListener("mousedown", (e) => {
      if (e.button === 0 && state.isMouseMode) handleInputStart();
    });
    window.addEventListener("mouseup", () => handleInputEnd());
  });
}

function updateCursorFromHand(lm) {
  if (state.mode === "select") return;

  const indexTip = lm[8];
  const thumbTip = lm[4];

  // FIX: Mirror Logic (1.0 - x)
  const x = 1.0 - indexTip.x;
  const y = indexTip.y;

  const vec = new THREE.Vector3(x * 2 - 1, -(y * 2) + 1, 0.5);
  vec.unproject(app.camera);
  const dir = vec.sub(app.camera.position).normalize();
  const targetPos = app.camera.position.clone().add(dir.multiplyScalar(12));

  state.cursorPos.lerp(targetPos, 0.15);
  cursor.position.copy(state.cursorPos);

  const pinchDist = Math.hypot(
    indexTip.x - thumbTip.x,
    indexTip.y - thumbTip.y
  );
  const wasPinching = state.isPinching;
  state.isPinching = pinchDist < 0.06;

  if (state.isPinching && !wasPinching) handleInputStart();
  else if (state.isPinching && wasPinching) handleInputHold();
  else if (!state.isPinching && wasPinching) handleInputEnd();
}

// --- OPTIMIZED ACTION HANDLERS ---

function handleInputStart() {
  cursor.scale.set(1.5, 1.5, 1.5);
  cursor.material.color.setHex(0x00ff00);

  if (state.mode === "draw") {
    state.drawPoints = [state.cursorPos.clone()];
  } else if (
    ["cube", "sphere", "box", "cylinder", "pyramid"].includes(state.mode)
  ) {
    spawnPrimitive(state.mode, state.cursorPos);
  } else if (state.mode === "select") {
    attemptHandSelection();
  }
}

function handleInputHold() {
  if (state.mode === "draw") {
    const last = state.drawPoints[state.drawPoints.length - 1];
    // PERFORMANCE FIX: Only add point if moved > 0.05 units
    if (last && last.distanceTo(state.cursorPos) > 0.05) {
      state.drawPoints.push(state.cursorPos.clone());
      updateLiveStroke();
    }
  }
}

function handleInputEnd() {
  cursor.scale.set(1, 1, 1);
  cursor.material.color.setHex(0xffffff);

  if (state.mode === "draw" && state.drawPoints.length > 1) {
    finalizeStroke();
  }

  // Remove the temporary green line
  if (window.liveLine) {
    app.scene.remove(window.liveLine);
    window.liveLine = null;
  }
}

// --- CREATION FUNCTIONS (OPTIMIZED) ---

function updateLiveStroke() {
  // PERFORMANCE FIX: Use GL Line for preview (Zero Lag)
  if (!window.liveLine) {
    const mat = new THREE.LineBasicMaterial({ color: 0x00ff00, linewidth: 2 });
    const geo = new THREE.BufferGeometry().setFromPoints(state.drawPoints);
    window.liveLine = new THREE.Line(geo, mat);
    app.scene.add(window.liveLine);
  } else {
    window.liveLine.geometry.setFromPoints(state.drawPoints);
  }
}

function finalizeStroke() {
  if (state.drawPoints.length < 2) return;

  const curve = new THREE.CatmullRomCurve3(state.drawPoints);

  // PERFORMANCE FIX: Calculate efficient segments
  const tubularSegments = Math.min(state.drawPoints.length * 6, 200);
  const radius = 0.08 * state.size;
  const radialSegments = 6; // Low poly count for speed

  const geo = new THREE.TubeGeometry(
    curve,
    tubularSegments,
    radius,
    radialSegments,
    false
  );
  const mat = new THREE.MeshStandardMaterial({
    color: state.color,
    roughness: 0.4,
    metalness: 0.2,
  });

  const mesh = new THREE.Mesh(geo, mat);
  app.scene.add(mesh);
  history.add(mesh);
}

function spawnPrimitive(type, pos) {
  let geo;
  const s = state.size;

  switch (type) {
    case "cube":
      geo = new THREE.BoxGeometry(s, s, s);
      break;
    case "sphere":
      geo = new THREE.SphereGeometry(s / 2, 32, 32);
      break;
    case "box":
      geo = new THREE.BoxGeometry(s * 1.5, s, s * 0.5);
      break;
    case "cylinder":
      geo = new THREE.CylinderGeometry(s / 2, s / 2, s, 32);
      break;
    case "pyramid":
      geo = new THREE.ConeGeometry(s / 2, s, 4);
      break;
  }

  const mat = new THREE.MeshStandardMaterial({
    color: state.color,
    roughness: 0.2,
    metalness: 0.4,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(pos);
  if (type === "pyramid") mesh.rotation.y = Math.PI / 4;

  app.scene.add(mesh);
  history.add(mesh);
}

// --- GRAPHING & SELECTION ---

function plotGraph() {
  const isParametric =
    document.querySelector(".tab-btn.active").dataset.tab === "parametric";
  if (state.currentGraph) {
    app.scene.remove(state.currentGraph);
    state.currentGraph.geometry.dispose();
  }
  isParametric ? plotParametric() : plotExplicit();
}

function plotExplicit() {
  const eq = document.getElementById("eq-z").value;
  const geo = new THREE.PlaneGeometry(16, 16, 80, 80);
  const count = geo.attributes.position.count;
  try {
    const code = math.parse(eq).compile();
    let minZ = Infinity,
      maxZ = -Infinity,
      zVals = [];
    for (let i = 0; i < count; i++) {
      const x = geo.attributes.position.getX(i);
      const y = -geo.attributes.position.getY(i);
      const z = code.evaluate({ x, y, a: state.params.a, b: state.params.b });
      geo.attributes.position.setZ(i, z);
      zVals.push(z);
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    geo.computeVertexNormals();
    applyHeatmap(geo, zVals, minZ, maxZ);
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        side: THREE.DoubleSide,
        vertexColors: true,
      })
    );
    mesh.rotation.x = -Math.PI / 2;
    app.scene.add(mesh);
    state.currentGraph = mesh;
  } catch (e) {
    console.warn("Graph Error", e);
  }
}

function plotParametric() {
  const eqX = document.getElementById("eq-px").value;
  const eqY = document.getElementById("eq-py").value;
  const eqZ = document.getElementById("eq-pz").value;
  const points = [];
  const tMin = 0,
    tMax = 20,
    steps = 200;
  try {
    const cx = math.parse(eqX).compile();
    const cy = math.parse(eqY).compile();
    const cz = math.parse(eqZ).compile();
    for (let i = 0; i <= steps; i++) {
      const t = tMin + (i / steps) * (tMax - tMin);
      const scope = { t, a: state.params.a, b: state.params.b };
      points.push(
        new THREE.Vector3(
          cx.evaluate(scope),
          cz.evaluate(scope),
          -cy.evaluate(scope)
        )
      );
    }
    const curve = new THREE.CatmullRomCurve3(points);
    const geo = new THREE.TubeGeometry(curve, steps, 0.15, 8, false);
    const mat = new THREE.MeshStandardMaterial({
      color: state.color,
      metalness: 0.3,
    });
    const mesh = new THREE.Mesh(geo, mat);
    app.scene.add(mesh);
    state.currentGraph = mesh;
  } catch (e) {
    console.warn("Parametric Error", e);
  }
}

function applyHeatmap(geo, values, min, max) {
  const colors = [];
  const c = new THREE.Color();
  const range = max - min || 1;
  for (let i = 0; i < values.length; i++) {
    const n = (values[i] - min) / range;
    c.setHSL((1 - n) * 0.66, 1.0, 0.5);
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
}

function attemptHandSelection() {
  const raycaster = new THREE.Raycaster();
  const direction = new THREE.Vector3()
    .subVectors(state.cursorPos, app.camera.position)
    .normalize();
  raycaster.set(app.camera.position, direction);
  const intersects = raycaster.intersectObjects(
    app.scene.children.filter((o) => o.type === "Mesh"),
    false
  );

  if (intersects.length > 0) {
    const selectedObj = intersects[0].object;
    if (selectedObj === cursor) return;
    app.transformControl.attach(selectedObj);
    const oldHex = selectedObj.material.emissive.getHex();
    selectedObj.material.emissive.setHex(0x555555);
    setTimeout(() => selectedObj.material.emissive.setHex(oldHex), 200);
  } else {
    app.transformControl.detach();
  }
}

// --- UI LISTENERS ---

function initTransformListeners() {
  const transformBtns = {
    "btn-trans-move": "translate",
    "btn-trans-rotate": "rotate",
    "btn-trans-scale": "scale",
  };
  Object.keys(transformBtns).forEach((id) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.addEventListener("click", () => {
      const mode = transformBtns[id];
      app.transformControl.setMode(mode);
      document
        .querySelectorAll("#transform-controls .tool-btn")
        .forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
    });
  });
}
initTransformListeners();

// Main Tool Buttons
document.querySelectorAll(".tool-btn").forEach((btn) => {
  if (btn.parentElement.id === "transform-controls") return;
  btn.addEventListener("click", (e) => {
    if (e.target.id === "btn-undo") {
      history.undo();
      return;
    }

    // Reset Logic
    document
      .querySelectorAll("#toolbar > .tool-section .tool-grid > .tool-btn")
      .forEach((b) => b.classList.remove("active"));
    e.target.classList.add("active");
    state.mode = e.target.dataset.mode;

    // Transform Menu Toggle
    const transPanel = document.getElementById("transform-controls");
    if (state.mode === "select") {
      transPanel.style.display = "grid";
      app.transformControl.enabled = true;
    } else {
      transPanel.style.display = "none";
      app.transformControl.detach();
      app.transformControl.enabled = false;
    }
  });
});

// Colors & Properties
document.querySelectorAll(".color-swatch").forEach((sw) => {
  sw.addEventListener("click", (e) => {
    document
      .querySelectorAll(".color-swatch")
      .forEach((s) => s.classList.remove("active"));
    e.target.classList.add("active");
    state.color = parseInt(e.target.dataset.col);
  });
});
document
  .getElementById("size-slider")
  .addEventListener("input", (e) => (state.size = parseFloat(e.target.value)));

// Tab Switching
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    const tabName = e.target.dataset.tab;

    // Remove active from all tab buttons
    document
      .querySelectorAll(".tab-btn")
      .forEach((b) => b.classList.remove("active"));
    // Add active to clicked button
    e.target.classList.add("active");

    // Hide all tab content
    document
      .querySelectorAll(".tab-content")
      .forEach((content) => content.classList.remove("active"));
    // Show the selected tab content
    const targetContent = document.getElementById(`tab-${tabName}`);
    if (targetContent) {
      targetContent.classList.add("active");
    }
  });
});

// Graphing
document.getElementById("btn-plot").addEventListener("click", plotGraph);
["slider-a", "slider-b"].forEach((id) => {
  document.getElementById(id).addEventListener("input", (e) => {
    const val = parseFloat(e.target.value);
    state.params[id.split("-")[1]] = val;
    document.getElementById(`val-${id.split("-")[1]}`).innerText =
      val.toFixed(1);
    plotGraph();
  });
});

// Actions
document.getElementById("btn-clear").addEventListener("click", () => {
  history.clear();
  if (state.currentGraph) {
    app.scene.remove(state.currentGraph);
    state.currentGraph.geometry.dispose();
    state.currentGraph = null;
  }
  state.drawPoints = [];
  if (window.liveLine) {
    app.scene.remove(window.liveLine);
    window.liveLine = null;
  }
});

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "z") history.undo();
});

document.getElementById("btn-export").addEventListener("click", () => {
  const exporter = new STLExporter();
  const sceneBytes = exporter.parse(app.scene);
  const blob = new Blob([sceneBytes], { type: "text/plain" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "air_canvas_model.stl";
  link.click();
});

// --- START ---
initInputs();
function loop() {
  requestAnimationFrame(loop);
  app.render();
}
loop();
