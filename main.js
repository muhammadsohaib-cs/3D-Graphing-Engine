import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// --- CONFIGURATION & STATE ---
const CONFIG = {
    gridSize: 50,
    camStart: new THREE.Vector3(8, 8, 12),
    bloomStrength: 0.6,
    mobileThreshold: 768
};

const state = {
    mode: 'draw', // draw, select, cube, sphere
    isPinching: false,
    isMouseMode: false,
    color: 0x00f2ff,
    size: 1.0,
    cursorPos: new THREE.Vector3(),
    drawPoints: [],
    params: { a: 1.0, b: 1.0 }
};

// --- MANAGER CLASSES (Architecture) ---

class HistoryManager {
    constructor(scene) {
        this.scene = scene;
        this.undoStack = [];
        this.redoStack = [];
    }

    add(object) {
        this.undoStack.push(object);
        this.redoStack = []; // Clear redo on new action
    }

    undo() {
        if (this.undoStack.length === 0) return;
        const obj = this.undoStack.pop();
        this.scene.remove(obj);
        this.redoStack.push(obj);
    }

    clear() {
        // Clear scene objects but keep helpers
        [...this.undoStack, ...this.redoStack].forEach(obj => this.scene.remove(obj));
        this.undoStack = [];
        this.redoStack = [];
    }
}

class SceneManager {
    constructor() {
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x050505);
        
        // Setup Renderer
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.toneMapping = THREE.ReinhardToneMapping;
        document.body.appendChild(this.renderer.domElement);

        // Setup Camera
        this.camera = new THREE.PerspectiveCamera(75, window.innerWidth/window.innerHeight, 0.1, 1000);
        this.camera.position.copy(CONFIG.camStart);

        // Setup Helpers
        this.scene.add(new THREE.GridHelper(CONFIG.gridSize, CONFIG.gridSize, 0x333333, 0x111111));
        this.scene.add(new THREE.AxesHelper(2));

        // Setup Lights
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
        const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 1.5, 0.4, 0.85);
        bloom.strength = CONFIG.bloomStrength;
        this.composer.addPass(bloom);
        this.composer.addPass(new OutputPass());

        // Transform Gizmo
        this.transformControl = new TransformControls(this.camera, this.renderer.domElement);
        this.transformControl.addEventListener('dragging-changed', (e) => {
            this.controls.enabled = !e.value;
        });
        this.scene.add(this.transformControl);
        
        // Raycaster for Selection
        this.raycaster = new THREE.Raycaster();
        this.mouse = new THREE.Vector2();

        window.addEventListener('resize', () => this.onResize());
        window.addEventListener('click', (e) => this.onSelect(e));
    }

    onResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.composer.setSize(window.innerWidth, window.innerHeight);
    }

    onSelect(event) {
        if (state.mode !== 'select') return;
        
        // Normalize mouse coordinates
        this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
        this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

        this.raycaster.setFromCamera(this.mouse, this.camera);
        // Intersect only 'solid' meshes, not helpers
        const intersects = this.raycaster.intersectObjects(this.scene.children.filter(o => o.type === 'Mesh'));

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
    new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2 })
);
app.scene.add(cursor);


// --- INPUT MANAGER (Hand + Mouse Fallback) ---
function initInputs() {
    const hands = new Hands({locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`});
    hands.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.7 });

    hands.onResults((results) => {
        // HIDE LOADER ON FIRST SUCCESS
        const loader = document.getElementById('loader');
        if (loader && loader.style.display !== 'none') {
            loader.style.display = 'none';
            document.getElementById('status-text').innerText = "NEURAL LINK ACTIVE";
        }

        if (results.multiHandLandmarks && results.multiHandLandmarks[0]) {
            const lm = results.multiHandLandmarks[0];
            updateCursorFromHand(lm);
        }
    });

    const camElement = document.getElementById('webcam');
    const cameraUtils = new Camera(camElement, {
        onFrame: async () => { await hands.send({image: camElement}); },
        width: 640, height: 480
    });
    
    // START CAMERA WITH ERROR HANDLING
    cameraUtils.start().catch((err) => {
        console.error("Camera Failed:", err);
        document.getElementById('loader').style.display = 'none';
        document.getElementById('error-overlay').style.display = 'flex';
    });

    // MOUSE FALLBACK
    document.getElementById('btn-mouse-mode').addEventListener('click', () => {
        document.getElementById('error-overlay').style.display = 'none';
        state.isMouseMode = true;
        document.getElementById('status-text').innerText = "MOUSE MODE ACTIVE";
        
        // Simple mouse plane raycasting
        const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
        window.addEventListener('mousemove', (e) => {
            if (!state.isMouseMode) return;
            const mouse = new THREE.Vector2(
                (e.clientX / window.innerWidth) * 2 - 1,
                -(e.clientY / window.innerHeight) * 2 + 1
            );
            const raycaster = new THREE.Raycaster();
            raycaster.setFromCamera(mouse, app.camera);
            const target = new THREE.Vector3();
            // Project onto a plane at z=0 (or z=targetDist)
            raycaster.ray.intersectPlane(new THREE.Plane(app.camera.getWorldDirection(new THREE.Vector3()), 10), target);
            // Just simulate a fixed distance draw
            const vec = new THREE.Vector3(mouse.x, mouse.y, 0.5).unproject(app.camera);
            const dir = vec.sub(app.camera.position).normalize();
            state.cursorPos.copy(app.camera.position).add(dir.multiplyScalar(10));
            cursor.position.copy(state.cursorPos);
        });

        window.addEventListener('mousedown', (e) => {
            if(e.button === 0 && state.isMouseMode) handleInputStart();
        });
        window.addEventListener('mouseup', () => handleInputEnd());
    });
}

function updateCursorFromHand(lm) {
    if (state.mode === 'select') return; // Don't move cursor in select mode

    const indexTip = lm[8];
    const thumbTip = lm[4];

    // --- FIX: MIRRORING LOGIC ---
    // MediaPipe gives x from 0 (left) to 1 (right) of the IMAGE.
    // Because we mirrored the video with CSS, we must flip the X coordinate here.
    // We do (1.0 - x) to swap left/right.
    const x = 1.0 - indexTip.x; 
    const y = indexTip.y; // Y is usually fine

    // 1. Projection (Convert 2D Hand to 3D Space)
    // Map x/y (0 to 1) to NDC (-1 to 1)
    const vec = new THREE.Vector3(
        (x * 2) - 1,      // X: -1 to 1
        -(y * 2) + 1,     // Y: Invert because Canvas Y is opposite to MediaPipe Y
        0.5
    );

    vec.unproject(app.camera);
    const dir = vec.sub(app.camera.position).normalize();
    const targetPos = app.camera.position.clone().add(dir.multiplyScalar(12));

    // 2. Smoothing
    state.cursorPos.lerp(targetPos, 0.15);
    cursor.position.copy(state.cursorPos);

    // 3. Pinch Logic
    const pinchDist = Math.hypot(indexTip.x - thumbTip.x, indexTip.y - thumbTip.y);
    const wasPinching = state.isPinching;
    state.isPinching = pinchDist < 0.06;

    if (state.isPinching && !wasPinching) handleInputStart();
    else if (state.isPinching && wasPinching) handleInputHold();
    else if (!state.isPinching && wasPinching) handleInputEnd();
}

// --- ACTION HANDLERS ---
function handleInputStart() {
    cursor.scale.set(1.5, 1.5, 1.5);
    cursor.material.color.setHex(0x00ff00);

    if (state.mode === 'draw') {
        state.drawPoints = [state.cursorPos.clone()];
    } else if (['cube', 'sphere', 'box', 'cylinder', 'pyramid'].includes(state.mode)) {
        spawnPrimitive(state.mode, state.cursorPos);
    } else if (state.mode === 'select') {
        // --- NEW: PINCH TO SELECT LOGIC ---
        attemptHandSelection();
    }
}

function handleInputHold() {
    if (state.mode === 'draw') {
        const last = state.drawPoints[state.drawPoints.length - 1];
        if (last && last.distanceTo(state.cursorPos) > 0.1) {
            state.drawPoints.push(state.cursorPos.clone());
            updateLiveStroke();
        }
    }
}

function handleInputEnd() {
    cursor.scale.set(1, 1, 1);
    cursor.material.color.setHex(0xffffff);

    if (state.mode === 'draw' && state.drawPoints.length > 1) {
        finalizeStroke();
    }
    
    // Cleanup live line preview
    if (window.liveLine) {
        app.scene.remove(window.liveLine);
        window.liveLine = null;
    }
    
    // Note: We don't detach controls here for 'select' mode 
    // because we might want to rotate/scale in multiple pinches.
    // Deselection happens when you pinch empty space (in attemptHandSelection).
}

// --- CREATION FUNCTIONS ---
function updateLiveStroke() {
    if (window.liveLine) app.scene.remove(window.liveLine);
    const geo = new THREE.BufferGeometry().setFromPoints(state.drawPoints);
    const mat = new THREE.LineBasicMaterial({ color: state.color });
    window.liveLine = new THREE.Line(geo, mat);
    app.scene.add(window.liveLine);
}

function finalizeStroke() {
    const curve = new THREE.CatmullRomCurve3(state.drawPoints);
    const geo = new THREE.TubeGeometry(curve, state.drawPoints.length * 2, 0.1 * state.size, 8, false);
    const mat = new THREE.MeshStandardMaterial({ color: state.color, roughness: 0.4 });
    const mesh = new THREE.Mesh(geo, mat);
    app.scene.add(mesh);
    history.add(mesh);
}

function spawnPrimitive(type, pos) {
    let geo;
    const s = state.size; // Global size multiplier

    switch (type) {
        case 'cube':
            geo = new THREE.BoxGeometry(s, s, s);
            break;
        case 'sphere':
            geo = new THREE.SphereGeometry(s / 2, 32, 32);
            break;
        case 'box': 
            // Creates a rectangular prism (Wider than it is tall/deep)
            geo = new THREE.BoxGeometry(s * 1.5, s, s * 0.5);
            break;
        case 'cylinder':
            // RadiusTop, RadiusBottom, Height, Segments
            geo = new THREE.CylinderGeometry(s / 2, s / 2, s, 32);
            break;
        case 'pyramid':
            // Radius, Height, RadialSegments (4 makes it a square pyramid)
            geo = new THREE.ConeGeometry(s / 2, s, 4);
            break;
    }
    
    // Standard material for all shapes
    const mat = new THREE.MeshStandardMaterial({ 
        color: state.color, 
        roughness: 0.2, 
        metalness: 0.4 
    });
    
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    
    // Adjust rotation for Pyramid so it sits flat
    if(type === 'pyramid') {
        mesh.rotation.y = Math.PI / 4; 
    }

    app.scene.add(mesh);
    history.add(mesh);
}

// --- GRAPHING ENGINE (Parametric & Explicit) ---
function plotGraph() {
    const isParametric = document.querySelector('.tab-btn.active').dataset.tab === 'parametric';
    
    // Cleanup
    if (state.currentGraph) {
        app.scene.remove(state.currentGraph);
        state.currentGraph.geometry.dispose();
    }

    if (isParametric) {
        plotParametric();
    } else {
        plotExplicit();
    }
}

function plotExplicit() {
    const eq = document.getElementById('eq-z').value;
    const geo = new THREE.PlaneGeometry(16, 16, 80, 80);
    const count = geo.attributes.position.count;
    
    try {
        const code = math.parse(eq).compile();
        let minZ=Infinity, maxZ=-Infinity, zVals=[];

        for(let i=0; i<count; i++) {
            const x = geo.attributes.position.getX(i);
            const y = -geo.attributes.position.getY(i);
            const z = code.evaluate({x, y, a:state.params.a, b:state.params.b});
            geo.attributes.position.setZ(i, z);
            zVals.push(z);
            if(z<minZ) minZ=z; if(z>maxZ) maxZ=z;
        }
        
        geo.computeVertexNormals();
        applyHeatmap(geo, zVals, minZ, maxZ);

        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
            side: THREE.DoubleSide, vertexColors: true, wireframe: false
        }));
        mesh.rotation.x = -Math.PI/2;
        app.scene.add(mesh);
        state.currentGraph = mesh;
    } catch(e) { console.warn("Graph Error", e); }
}

function plotParametric() {
    const eqX = document.getElementById('eq-px').value;
    const eqY = document.getElementById('eq-py').value;
    const eqZ = document.getElementById('eq-pz').value;

    const points = [];
    const tMin=0, tMax=20, steps=200;

    try {
        const cx = math.parse(eqX).compile();
        const cy = math.parse(eqY).compile();
        const cz = math.parse(eqZ).compile();

        for(let i=0; i<=steps; i++) {
            const t = tMin + (i/steps)*(tMax-tMin);
            const scope = { t, a:state.params.a, b:state.params.b };
            points.push(new THREE.Vector3(
                cx.evaluate(scope),
                cz.evaluate(scope), // Map math Z to Y up for visual
                -cy.evaluate(scope)
            ));
        }

        const curve = new THREE.CatmullRomCurve3(points);
        const geo = new THREE.TubeGeometry(curve, steps, 0.15, 8, false);
        const mat = new THREE.MeshStandardMaterial({ color: state.color, metalness: 0.3 });
        const mesh = new THREE.Mesh(geo, mat);
        
        app.scene.add(mesh);
        state.currentGraph = mesh;
    } catch(e) { console.warn("Parametric Error", e); }
}

function applyHeatmap(geo, values, min, max) {
    const colors = [];
    const c = new THREE.Color();
    const range = max - min || 1;
    for(let i=0; i<values.length; i++) {
        const n = (values[i] - min) / range;
        c.setHSL((1-n)*0.66, 1.0, 0.5);
        colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
}




function attemptHandSelection() {
    // 1. Get direction from Camera to 3D Cursor
    const raycaster = new THREE.Raycaster();
    const direction = new THREE.Vector3()
        .subVectors(state.cursorPos, app.camera.position)
        .normalize();

    raycaster.set(app.camera.position, direction);

    // 2. Intersect Objects
    // We filter for Meshes. This includes Shapes AND the TubeGeometry from drawings.
    const intersects = raycaster.intersectObjects(
        app.scene.children.filter(o => o.type === 'Mesh'), 
        false // set true if your objects have children
    );

    if (intersects.length > 0) {
        // 3. Attach Transform Controls to the first hit
        const selectedObj = intersects[0].object;
        
        // Don't select the helper cursor or grid
        if(selectedObj === cursor) return; 

        app.transformControl.attach(selectedObj);
        
        // Optional: Flash the object color to show selection
        const oldHex = selectedObj.material.emissive.getHex();
        selectedObj.material.emissive.setHex(0x555555);
        setTimeout(() => selectedObj.material.emissive.setHex(oldHex), 200);
    } else {
        // If we clicked empty space, deselect
        app.transformControl.detach();
    }
}

// --- UI EVENT LISTENERS ---
// Tabs
document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        e.target.classList.add('active');
        document.getElementById(`tab-${e.target.dataset.tab}`).classList.add('active');
    });
});

// Tools
// --- UPDATED TOOLBAR LOGIC ---
document.querySelectorAll('.tool-btn').forEach(btn => {
    // Skip the transform buttons (handled by initTransformListeners)
    if(btn.parentElement.id === 'transform-controls') return;

    btn.addEventListener('click', (e) => {
        if(e.target.id === 'btn-undo') { history.undo(); return; }
        
        // 1. Reset all Main Tool Buttons
        // We only target buttons in the main toolbar sections, not the sub-menu
        const mainToolbarBtns = document.querySelectorAll('#toolbar > .tool-section .tool-grid > .tool-btn');
        mainToolbarBtns.forEach(b => b.classList.remove('active'));
        
        // 2. Set Active State
        e.target.classList.add('active');
        state.mode = e.target.dataset.mode;

        // 3. Handle Transform Menu Visibility
        const transPanel = document.getElementById('transform-controls');
        
        if (state.mode === 'select') {
            // SHOW Move/Rotate/Scale
            transPanel.style.display = 'grid'; 
            app.transformControl.enabled = true;
        } else {
            // HIDE Move/Rotate/Scale
            transPanel.style.display = 'none';
            app.transformControl.detach(); // Stop editing object
            app.transformControl.enabled = false;
        }
    });
});

// Colors & Size
document.querySelectorAll('.color-swatch').forEach(sw => {
    sw.addEventListener('click', e => {
        document.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
        e.target.classList.add('active');
        state.color = parseInt(e.target.dataset.col);
    });
});
document.getElementById('size-slider').addEventListener('input', e => state.size = parseFloat(e.target.value));

// Graphing
document.getElementById('btn-plot').addEventListener('click', plotGraph);
['slider-a', 'slider-b'].forEach(id => {
    document.getElementById(id).addEventListener('input', e => {
        const val = parseFloat(e.target.value);
        state.params[id.split('-')[1]] = val;
        document.getElementById(`val-${id.split('-')[1]}`).innerText = val.toFixed(1);
        plotGraph();
    });
});

// Global Actions
// Global Actions
document.getElementById('btn-clear').addEventListener('click', () => {
    // 1. Clear History (Undo/Redo stacks)
    history.clear();

    // 2. Clear Graph (if active)
    if (state.currentGraph) {
        app.scene.remove(state.currentGraph);
        if (state.currentGraph.geometry) state.currentGraph.geometry.dispose();
        state.currentGraph = null;
    }

    // 3. Clear Active Drawing State
    state.drawPoints = [];
    if (window.liveLine) {
        app.scene.remove(window.liveLine);
        window.liveLine = null;
    }
});

document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') history.undo();
});

// Export
document.getElementById('btn-export').addEventListener('click', () => {
    const exporter = new STLExporter();
    // Only export Meshes, not lines or helpers
    const sceneBytes = exporter.parse(app.scene);
    const blob = new Blob([sceneBytes], { type: 'text/plain' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'air_canvas_model.stl';
    link.click();
});


window.setTransformMode = (mode) => {
    // Update TransformControls mode
    app.transformControl.setMode(mode);
    
    // Update UI Buttons
    const container = document.getElementById('transform-controls');
    Array.from(container.children).forEach(btn => {
        btn.classList.remove('active');
        if(btn.innerText.toLowerCase().includes(mode)) btn.classList.add('active');
    });
};

// Also toggle the visibility of these buttons when Select mode changes
const originalToolHandler = document.querySelectorAll('.tool-btn');
originalToolHandler.forEach(btn => {
    btn.addEventListener('click', (e) => {
        const transPanel = document.getElementById('transform-controls');
        if (e.target.dataset.mode === 'select') {
            transPanel.style.display = 'grid';
        } else if (e.target.dataset.mode && e.target.dataset.mode !== 'select') {
            // Hide if switching to Draw/Cube/etc
            transPanel.style.display = 'none';
            app.transformControl.detach(); // Deselect object
        }
    });
});



function initTransformListeners() {
    const transformBtns = {
        'btn-trans-move': 'translate',
        'btn-trans-rotate': 'rotate',
        'btn-trans-scale': 'scale'
    };

    Object.keys(transformBtns).forEach(id => {
        const btn = document.getElementById(id);
        if (!btn) return; // Skip if button missing

        btn.addEventListener('click', () => {
            const mode = transformBtns[id];
            
            // 1. Set the Three.js Transform Mode
            app.transformControl.setMode(mode);

            // 2. Update Button Visuals (Active State)
            document.querySelectorAll('#transform-controls .tool-btn').forEach(b => {
                b.classList.remove('active');
            });
            btn.classList.add('active');
        });
    });
}

// CALL THIS FUNCTION IMMEDIATELY
initTransformListeners();





// START
initInputs();
function loop() {
    requestAnimationFrame(loop);
    app.render();
}
loop();