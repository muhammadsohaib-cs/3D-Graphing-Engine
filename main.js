import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// --- SCENE SETUP ---
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a0a);
// 3D Grid floor
const grid = new THREE.GridHelper(50, 50, 0x333333, 0x111111);
scene.add(grid);

// Lights
const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
scene.add(ambientLight);
const dirLight = new THREE.DirectionalLight(0xffffff, 1);
dirLight.position.set(5, 10, 7);
scene.add(dirLight);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 8, 12);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ReinhardToneMapping;
document.body.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

// Post-Processing
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 1.5, 0.4, 0.85);
bloom.strength = 0.8;
composer.addPass(bloom);
composer.addPass(new OutputPass());

// --- APP STATE ---
const state = {
    mode: 'draw',
    isPinching: false,
    color: 0x00f2ff,
    size: 1.0,
    handPos: new THREE.Vector3(),
    smoothedPos: new THREE.Vector3(),
    drawPoints: [],
    objects: [] 
};

// Cursor
const cursorGeo = new THREE.SphereGeometry(0.1, 16, 16);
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
        document.getElementById('status-text').innerText = "HAND DETECTED";

        const lm = results.multiHandLandmarks[0];
        const indexTip = lm[8];
        const thumbTip = lm[4];

        // 1. Unproject 2D -> 3D
        const vec = new THREE.Vector3((indexTip.x * 2) - 1, -(indexTip.y * 2) + 1, 0.5);
        vec.unproject(camera);
        const dir = vec.sub(camera.position).normalize();
        const dist = 12; 
        const targetPos = camera.position.clone().add(dir.multiplyScalar(dist));
        targetPos.x = -targetPos.x; 

        // 2. Smooth
        state.smoothedPos.lerp(targetPos, 0.15); 
        cursor.position.copy(state.smoothedPos);

        // 3. Pinch
        const pinchDist = Math.hypot(indexTip.x - thumbTip.x, indexTip.y - thumbTip.y);
        const wasPinching = state.isPinching;
        state.isPinching = pinchDist < 0.06;

        if (state.isPinching && !wasPinching) onPinchStart();
        else if (state.isPinching && wasPinching) onPinchHold();
        else if (!state.isPinching && wasPinching) onPinchEnd();
    } else {
        statusDot.classList.remove('active');
        document.getElementById('status-text').innerText = "SEARCHING...";
    }
});

function onPinchStart() {
    cursor.scale.set(1.5, 1.5, 1.5);
    cursor.material.color.setHex(0x00ff00);

    if (state.mode === 'draw') {
        state.drawPoints = [];
        state.drawPoints.push(state.smoothedPos.clone());
    } else {
        spawnShape(state.mode, state.smoothedPos);
    }
}

function onPinchHold() {
    if (state.mode === 'draw') {
        const lastPt = state.drawPoints[state.drawPoints.length - 1];
        if (lastPt.distanceTo(state.smoothedPos) > 0.1) {
            state.drawPoints.push(state.smoothedPos.clone());
            updateLiveStroke(); 
        }
    }
}

function onPinchEnd() {
    cursor.scale.set(1, 1, 1);
    cursor.material.color.setHex(0xffffff);
    if (state.mode === 'draw' && state.drawPoints.length > 2) finalizeStroke();
    if (window.liveLine) { scene.remove(window.liveLine); window.liveLine = null; }
}

// --- 3D ACTIONS ---
function updateLiveStroke() {
    if (window.liveLine) scene.remove(window.liveLine);
    const geo = new THREE.BufferGeometry().setFromPoints(state.drawPoints);
    const mat = new THREE.LineBasicMaterial({ color: state.color });
    window.liveLine = new THREE.Line(geo, mat);
    scene.add(window.liveLine);
}

function finalizeStroke() {
    const curve = new THREE.CatmullRomCurve3(state.drawPoints);
    const radius = 0.1 * state.size;
    const geometry = new THREE.TubeGeometry(curve, state.drawPoints.length * 2, radius, 8, false);
    const material = new THREE.MeshStandardMaterial({ color: state.color, roughness: 0.4, metalness: 0.2 });
    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);
    registerObject(mesh, "Stroke", curve.getLength() * Math.PI * radius * radius);
}

function spawnShape(type, pos) {
    let geo, vol;
    const s = state.size; 
    if (type === 'cube') { geo = new THREE.BoxGeometry(s, s, s); vol = s * s * s; }
    else if (type === 'sphere') { geo = new THREE.SphereGeometry(s/2, 32, 32); vol = (4/3)*Math.PI*Math.pow(s/2, 3); }
    else if (type === 'cone') { geo = new THREE.ConeGeometry(s/2, s, 32); vol = (1/3)*Math.PI*Math.pow(s/2, 2)*s; }

    const mat = new THREE.MeshStandardMaterial({ color: state.color, roughness: 0.2, metalness: 0.5 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    scene.add(mesh);
    registerObject(mesh, type.charAt(0).toUpperCase() + type.slice(1), vol);
}

// --- MATH GRAPHING ENGINE ---
function plotEquation() {
    const eqInput = document.getElementById('eq-input').value;
    const gridSize = 10; // Range -5 to 5
    const segments = 60; // Resolution
    
    // Create Plane
    const geometry = new THREE.PlaneGeometry(gridSize, gridSize, segments, segments);
    const posAttribute = geometry.attributes.position;
    
    // Evaluate Equation z = f(x, y)
    try {
        const node = math.parse(eqInput);
        const code = node.compile();

        for (let i = 0; i < posAttribute.count; i++) {
            const x = posAttribute.getX(i);
            const y = posAttribute.getY(i); // This is technically Y in plane logic, but we map it to 3D Z usually.
            // In ThreeJS PlaneGeometry lies on XY plane. We want x,z inputs for height y.
            // Let's assume input x=x, y=y, and result maps to Z height.
            
            // Scope: x, y
            const scope = { x: x, y: -y }; // Invert Y to match grid orientation
            const z = code.evaluate(scope);
            
            // Set Height (Z)
            posAttribute.setZ(i, z);
        }

        geometry.computeVertexNormals();
        
        const material = new THREE.MeshStandardMaterial({ 
            color: state.color, 
            side: THREE.DoubleSide, 
            roughness: 0.3,
            metalness: 0.1,
            wireframe: false
        });
        
        const mesh = new THREE.Mesh(geometry, material);
        // Rotate to lie flat on XZ plane
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.y = 0; // Center height
        
        scene.add(mesh);
        registerObject(mesh, "Graph", 0); // Surfaces have 0 volume technically
        
    } catch (err) {
        alert("Invalid Equation! Try: sin(x) * cos(y)");
        console.error(err);
    }
}

function registerObject(mesh, name, volume) {
    state.objects.push({ mesh, volume });
    const list = document.getElementById('volume-list');
    const emptyMsg = list.querySelector('.empty-msg');
    if(emptyMsg) emptyMsg.remove();
    const div = document.createElement('div');
    div.className = 'vol-item';
    div.innerHTML = `<span>${name}</span> <span class="vol-val">${volume.toFixed(2)} u³</span>`;
    list.prepend(div);
    const total = state.objects.reduce((acc, obj) => acc + obj.volume, 0);
    document.getElementById('total-volume').innerText = total.toFixed(2) + " units³";
}

// --- UI EVENT LISTENERS ---
document.getElementById('btn-plot').addEventListener('click', plotEquation);

document.querySelectorAll('.tool-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
        state.mode = e.target.dataset.mode;
    });
});

document.querySelectorAll('.color-swatch').forEach(sw => {
    sw.addEventListener('click', (e) => {
        document.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
        e.target.classList.add('active');
        state.color = parseInt(e.target.dataset.col);
    });
});

document.getElementById('size-slider').addEventListener('input', (e) => {
    state.size = parseFloat(e.target.value);
    document.getElementById('size-val').innerText = state.size.toFixed(1) + "x";
});

document.getElementById('btn-clear').addEventListener('click', () => {
    state.objects.forEach(o => scene.remove(o.mesh));
    state.objects = [];
    document.getElementById('volume-list').innerHTML = '<div class="empty-msg">No objects in scene</div>';
    document.getElementById('total-volume').innerText = "0.00 units³";
});

// --- CAMERA FEED ---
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
window.addEventListener('resize', () => { camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); renderer.setSize(window.innerWidth, window.innerHeight); composer.setSize(window.innerWidth, window.innerHeight); });