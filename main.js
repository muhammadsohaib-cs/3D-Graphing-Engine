import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// --- SCENE SETUP ---
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050505);

// Grid & Axes
const grid = new THREE.GridHelper(50, 50, 0x333333, 0x111111);
scene.add(grid);
const axesHelper = new THREE.AxesHelper(5);
scene.add(axesHelper);

// Lights
const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
scene.add(ambientLight);
const dirLight = new THREE.DirectionalLight(0xffffff, 1);
dirLight.position.set(10, 15, 10);
scene.add(dirLight);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(8, 8, 12);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ReinhardToneMapping;
document.body.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

// Bloom Effect
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 1.5, 0.4, 0.85);
bloom.strength = 0.6;
composer.addPass(bloom);
composer.addPass(new OutputPass());

// --- APP STATE ---
const state = {
    mode: 'draw',
    isPinching: false,
    color: 0x00f2ff, // Default Cyan
    size: 1.0,       // Default Size
    handPos: new THREE.Vector3(),
    smoothedPos: new THREE.Vector3(),
    drawPoints: [],
    objects: [],
    paramA: 1.0,
    paramB: 1.0,
    currentGraphMesh: null
};

// Cursor (Visual Feedback)
const cursorGeo = new THREE.SphereGeometry(0.1, 16, 16); // Base size 0.1
const cursorMat = new THREE.MeshStandardMaterial({ 
    color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2 
});
const cursor = new THREE.Mesh(cursorGeo, cursorMat);
scene.add(cursor);

// --- HAND TRACKING ---
const hands = new Hands({locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`});
hands.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.7 });

hands.onResults((results) => {
    const statusDot = document.querySelector('.status-indicator');
    if (results.multiHandLandmarks && results.multiHandLandmarks[0]) {
        statusDot.classList.add('active');
        const lm = results.multiHandLandmarks[0];
        const indexTip = lm[8];
        const thumbTip = lm[4];

        // 1. Unproject 2D -> 3D
        const vec = new THREE.Vector3((indexTip.x * 2) - 1, -(indexTip.y * 2) + 1, 0.5);
        vec.unproject(camera);
        const dir = vec.sub(camera.position).normalize();
        const dist = 12; 
        const targetPos = camera.position.clone().add(dir.multiplyScalar(dist));
        
        // 2. Smooth Movement
        state.smoothedPos.lerp(targetPos, 0.15); 
        cursor.position.copy(state.smoothedPos);

        // 3. Update Cursor Visuals (FIX FOR SIZE/COLOR CONFUSION)
        // Cursor size now reflects stroke size
        const cursorScale = 1.0 + (state.size * 0.5); 
        cursor.scale.set(cursorScale, cursorScale, cursorScale);
        
        // Cursor color reflects active color (dimmed slightly)
        cursor.material.color.setHex(state.color);
        cursor.material.emissive.setHex(state.color);

        // 4. Pinch Detection
        const pinchDist = Math.hypot(indexTip.x - thumbTip.x, indexTip.y - thumbTip.y);
        const wasPinching = state.isPinching;
        state.isPinching = pinchDist < 0.06;

        if (state.isPinching && !wasPinching) onPinchStart();
        else if (state.isPinching && wasPinching) onPinchHold();
        else if (!state.isPinching && wasPinching) onPinchEnd();
    } else {
        statusDot.classList.remove('active');
    }
});

function onPinchStart() {
    // Brighten cursor on pinch
    cursor.material.emissiveIntensity = 4;
    
    if (state.mode === 'draw') {
        state.drawPoints = [state.smoothedPos.clone()];
    } else {
        spawnShape(state.mode, state.smoothedPos);
    }
}

function onPinchHold() {
    if (state.mode === 'draw') {
        const last = state.drawPoints[state.drawPoints.length - 1];
        if (last.distanceTo(state.smoothedPos) > 0.1) {
            state.drawPoints.push(state.smoothedPos.clone());
            updateLiveStroke();
        }
    }
}

function onPinchEnd() {
    // Dim cursor on release
    cursor.material.emissiveIntensity = 2;
    
    if (state.mode === 'draw' && state.drawPoints.length > 2) finalizeStroke();
    if (window.liveLine) { scene.remove(window.liveLine); window.liveLine = null; }
}

// --- 3D GENERATION ---
function updateLiveStroke() {
    if (window.liveLine) scene.remove(window.liveLine);
    const geo = new THREE.BufferGeometry().setFromPoints(state.drawPoints);
    const mat = new THREE.LineBasicMaterial({ color: state.color });
    window.liveLine = new THREE.Line(geo, mat);
    scene.add(window.liveLine);
}

function finalizeStroke() {
    const curve = new THREE.CatmullRomCurve3(state.drawPoints);
    // FIX: Radius uses state.size correctly
    const radius = 0.15 * state.size; 
    const geometry = new THREE.TubeGeometry(curve, state.drawPoints.length * 2, radius, 8, false);
    const material = new THREE.MeshStandardMaterial({ 
        color: state.color, 
        roughness: 0.3, 
        metalness: 0.1 
    });
    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);
    
    const vol = curve.getLength() * Math.PI * radius * radius;
    registerObject(mesh, "Stroke", vol);
}

function spawnShape(type, pos) {
    let geo, vol; 
    const s = state.size; // Uses state.size correctly
    
    if (type === 'cube') { 
        geo = new THREE.BoxGeometry(s, s, s); 
        vol = s**3; 
    }
    else if (type === 'sphere') { 
        geo = new THREE.SphereGeometry(s/2, 32, 32); 
        vol = (4/3)*Math.PI*(s/2)**3; 
    }
    
    const mat = new THREE.MeshStandardMaterial({ color: state.color, roughness: 0.2, metalness: 0.5 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    scene.add(mesh);
    registerObject(mesh, type, vol);
}

// --- GRAPHING ENGINE ---
function plotEquation() {
    const eqInput = document.getElementById('eq-input').value;
    const showWire = document.getElementById('chk-wireframe').checked;
    
    if(state.currentGraphMesh) {
        scene.remove(state.currentGraphMesh);
        state.currentGraphMesh.geometry.dispose();
    }

    const gridSize = 16; 
    const segments = 120; // High Res
    const geometry = new THREE.PlaneGeometry(gridSize, gridSize, segments, segments);
    const count = geometry.attributes.position.count;

    try {
        const node = math.parse(eqInput);
        const code = node.compile();

        let minZ = Infinity, maxZ = -Infinity;
        const zValues = [];

        for (let i = 0; i < count; i++) {
            const x = geometry.attributes.position.getX(i);
            const y = -geometry.attributes.position.getY(i);
            
            // Scope includes sliders 'a' and 'b'
            const scope = { x: x, y: y, a: state.paramA, b: state.paramB };
            const z = code.evaluate(scope);
            
            geometry.attributes.position.setZ(i, z);
            zValues.push(z);
            if(z < minZ) minZ = z;
            if(z > maxZ) maxZ = z;
        }
        
        geometry.computeVertexNormals();

        // Heatmap Coloring
        const colors = [];
        const color = new THREE.Color();
        const range = maxZ - minZ || 1;

        for (let i = 0; i < count; i++) {
            const z = zValues[i];
            const normalized = (z - minZ) / range;
            color.setHSL((1.0 - normalized) * 0.66, 1.0, 0.5); // Blue to Red
            colors.push(color.r, color.g, color.b);
        }
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

        const material = new THREE.MeshStandardMaterial({ 
            vertexColors: true, 
            side: THREE.DoubleSide,
            roughness: 0.3,
            wireframe: showWire
        });

        const mesh = new THREE.Mesh(geometry, material);
        mesh.rotation.x = -Math.PI / 2;
        scene.add(mesh);
        state.currentGraphMesh = mesh;

    } catch (err) {
        console.warn("Equation Error", err);
    }
}

// --- UI LISTENERS ---
// Fix for Colors
document.querySelectorAll('.color-swatch').forEach(sw => {
    sw.addEventListener('click', (e) => {
        document.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
        e.target.classList.add('active');
        // Ensure hex string is parsed correctly
        state.color = parseInt(e.target.dataset.col); 
    });
});

// Fix for Size
document.getElementById('size-slider').addEventListener('input', (e) => {
    state.size = parseFloat(e.target.value);
});

// Graph Controls
document.getElementById('btn-plot').addEventListener('click', plotEquation);
document.getElementById('slider-a').addEventListener('input', (e) => {
    state.paramA = parseFloat(e.target.value);
    document.getElementById('val-a').innerText = state.paramA.toFixed(1);
    plotEquation();
});
document.getElementById('slider-b').addEventListener('input', (e) => {
    state.paramB = parseFloat(e.target.value);
    document.getElementById('val-b').innerText = state.paramB.toFixed(1);
    plotEquation();
});
document.getElementById('chk-wireframe').addEventListener('change', plotEquation);

// Tool Switch
document.querySelectorAll('.tool-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
        state.mode = e.target.dataset.mode;
    });
});

// Clear
document.getElementById('btn-clear').addEventListener('click', () => {
    state.objects.forEach(o => scene.remove(o.mesh));
    if(state.currentGraphMesh) scene.remove(state.currentGraphMesh);
    state.objects = [];
    document.getElementById('volume-list').innerHTML = '<div class="empty-msg">Cleared</div>';
});

// Helper Function for UI
function registerObject(mesh, name, volume) {
    state.objects.push({ mesh, volume });
    const list = document.getElementById('volume-list');
    const emptyMsg = list.querySelector('.empty-msg');
    if(emptyMsg) emptyMsg.remove();
    const div = document.createElement('div');
    div.className = 'vol-item';
    div.innerHTML = `<span>${name}</span> <span class="vol-val">${volume.toFixed(2)}</span>`;
    list.prepend(div);
}

// Camera Setup
const camElement = document.getElementById('webcam');
const cameraUtils = new Camera(camElement, {
    onFrame: async () => { await hands.send({image: camElement}); },
    width: 640, height: 480
});
cameraUtils.start();

function animate() {
    requestAnimationFrame(animate);
    controls.update();
    composer.render();
}
animate();

window.addEventListener('resize', () => { 
    camera.aspect = window.innerWidth / window.innerHeight; 
    camera.updateProjectionMatrix(); 
    renderer.setSize(window.innerWidth, window.innerHeight); 
    composer.setSize(window.innerWidth, window.innerHeight); 
});