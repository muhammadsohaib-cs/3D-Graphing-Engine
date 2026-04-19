import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Client } from '@gradio/client';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// --- CONFIGURATION ---
const CONFIG = {
    gridSize: 50,
    camStart: new THREE.Vector3(8, 8, 12),
    bloomStrength: 0.4 // Reduced for cleaner Black/White look
};

const state = {
    mode: 'draw',
    isPinching: false,
    isMouseMode: false,
    color: 0xffffff,
    size: 1.0,
    cursorPos: new THREE.Vector3(),
    drawPoints: [],
    params: { a: 1.0, b: 1.0 }
};

// --- SCENE & MANAGER SETUP ---
class HistoryManager {
    constructor(scene) {
        this.scene = scene;
        this.undoStack = [];
    }
    add(obj) { this.undoStack.push(obj); }
    undo() {
        if(this.undoStack.length===0) return;
        const obj = this.undoStack.pop();
        this.scene.remove(obj);
        if(obj.geometry) obj.geometry.dispose();
    }
    clear() {
        this.undoStack.forEach(o => this.scene.remove(o));
        this.undoStack = [];
    }
}

class SceneManager {
    constructor() {
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x050505);

        this.renderer = new THREE.WebGLRenderer({ antialias: true });
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.toneMapping = THREE.ReinhardToneMapping;
        document.body.appendChild(this.renderer.domElement);

        this.camera = new THREE.PerspectiveCamera(75, window.innerWidth/window.innerHeight, 0.1, 1000);
        this.camera.position.copy(CONFIG.camStart);

        // --- VISUAL GUIDES (AXES & GRIDS) ---
        
        // 1. Square Grid (Distance) - Darker for pro look
        this.scene.add(new THREE.GridHelper(CONFIG.gridSize, CONFIG.gridSize, 0x222222, 0x111111));

        // 2. Polar Grid (Angles) - Helps with rotation orientation
        const polar = new THREE.PolarGridHelper(25, 16, 8, 0x222222, 0x111111);
        polar.position.y = 0.01; // Avoid Z-fighting
        this.scene.add(polar);

        // 3. Axes Helper (RGB Lines)
        this.scene.add(new THREE.AxesHelper(5));

        // 4. Text Labels (X, Y, Z)
        this.createAxisLabels();

        // ------------------------------------
        
        const amb = new THREE.AmbientLight(0xffffff, 0.6);
        const dir = new THREE.DirectionalLight(0xffffff, 1);
        dir.position.set(10, 15, 10);
        this.scene.add(amb);
        this.scene.add(dir);

        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;

        this.composer = new EffectComposer(this.renderer);
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 1.5, 0.4, 0.85);
        bloom.strength = CONFIG.bloomStrength;
        this.composer.addPass(bloom);
        this.composer.addPass(new OutputPass());

        this.transformControl = new TransformControls(this.camera, this.renderer.domElement);
        this.transformControl.addEventListener('dragging-changed', e => this.controls.enabled = !e.value);
        this.scene.add(this.transformControl);

        this.raycaster = new THREE.Raycaster();
        this.mouse = new THREE.Vector2();

        window.addEventListener('resize', () => this.onResize());
        window.addEventListener('click', e => this.onSelect(e));
    }

    // --- HELPER TO CREATE X,Y,Z LABELS ---
    createAxisLabels() {
        const makeLabel = (text, color, pos) => {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            canvas.width = 64; canvas.height = 64;
            ctx.fillStyle = color;
            ctx.font = 'bold 48px monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, 32, 32);
            
            const tex = new THREE.CanvasTexture(canvas);
            const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
            const sprite = new THREE.Sprite(mat);
            sprite.position.copy(pos);
            sprite.scale.set(1.5, 1.5, 1.5);
            this.scene.add(sprite);
        };

        makeLabel('X', '#ff4444', new THREE.Vector3(5.5, 0, 0));
        makeLabel('Y', '#44ff44', new THREE.Vector3(0, 5.5, 0));
        makeLabel('Z', '#4444ff', new THREE.Vector3(0, 0, 5.5));
    }

    onResize() {
        this.camera.aspect = window.innerWidth/window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.composer.setSize(window.innerWidth, window.innerHeight);
    }
    onSelect(e) {
        if(state.mode !== 'select') return;
        this.mouse.x = (e.clientX/window.innerWidth)*2-1;
        this.mouse.y = -(e.clientY/window.innerHeight)*2+1;
        this.raycaster.setFromCamera(this.mouse, this.camera);
        const intersects = this.raycaster.intersectObjects(this.scene.children.filter(o => o.type==='Mesh'));
        if(intersects.length>0) this.transformControl.attach(intersects[0].object);
        else this.transformControl.detach();
    }
    render() {
        this.controls.update();
        this.composer.render();
    }
}

const app = new SceneManager();
const history = new HistoryManager(app.scene);
const cursor = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
);
app.scene.add(cursor);

// --- INPUTS ---
function initInputs() {
    const hands = new Hands({locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}`});
    hands.setOptions({maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.7});
    hands.onResults(results => {
        document.getElementById('loader').style.display='none';
        document.getElementById('status-text').innerText = "LINK ACTIVE";
        document.querySelector('.status-dot').style.background = "#fff"; // Assuming style.css updated
        if(results.multiHandLandmarks && results.multiHandLandmarks[0]) updateCursor(results.multiHandLandmarks[0]);
    });

    const vid = document.getElementById('webcam');
    const cam = new Camera(vid, {
        onFrame: async () => await hands.send({image: vid}),
        width: 640, height: 480
    });
    cam.start();
}

function updateCursor(lm) {
    if(state.mode === 'select') return;
    const index = lm[8];
    const thumb = lm[4];
    
    // Mirror Logic
    const x = 1.0 - index.x;
    const vec = new THREE.Vector3((x*2)-1, -(index.y*2)+1, 0.5);
    vec.unproject(app.camera);
    const dir = vec.sub(app.camera.position).normalize();
    const target = app.camera.position.clone().add(dir.multiplyScalar(12));
    
    state.cursorPos.lerp(target, 0.2);
    cursor.position.copy(state.cursorPos);

    const dist = Math.hypot(index.x-thumb.x, index.y-thumb.y);
    const pinching = dist < 0.06;
    
    if(pinching && !state.isPinching) handleStart();
    else if(pinching && state.isPinching) handleHold();
    else if(!pinching && state.isPinching) handleEnd();
    
    state.isPinching = pinching;
}

// --- ACTIONS ---
function handleStart() {
    cursor.scale.setScalar(1.5);
    cursor.material.color.setHex(0x00ff00);
    if(state.mode === 'draw') state.drawPoints = [state.cursorPos.clone()];
    else if(state.mode !== 'select') spawnPrimitive(state.mode, state.cursorPos);
    else attemptSelect();
}

function handleHold() {
    if(state.mode === 'draw') {
        const last = state.drawPoints[state.drawPoints.length-1];
        if(last && last.distanceTo(state.cursorPos) > 0.05) {
            state.drawPoints.push(state.cursorPos.clone());
            updateLiveLine();
        }
    }
}

function handleEnd() {
    cursor.scale.setScalar(1);
    cursor.material.color.setHex(0xffffff);
    if(state.mode === 'draw' && state.drawPoints.length > 1) finalizeLine();
    if(window.liveLine) { app.scene.remove(window.liveLine); window.liveLine = null; }
}

function updateLiveLine() {
    if(!window.liveLine) {
        const mat = new THREE.LineBasicMaterial({ color: 0x00ff00 });
        const geo = new THREE.BufferGeometry().setFromPoints(state.drawPoints);
        window.liveLine = new THREE.Line(geo, mat);
        app.scene.add(window.liveLine);
    } else {
        window.liveLine.geometry.setFromPoints(state.drawPoints);
    }
}

function finalizeLine() {
    const curve = new THREE.CatmullRomCurve3(state.drawPoints);
    const geo = new THREE.TubeGeometry(curve, Math.min(state.drawPoints.length*4, 200), 0.05*state.size, 6, false);
    const mat = new THREE.MeshStandardMaterial({ color: state.color, roughness: 0.4, metalness: 0.1 });
    const mesh = new THREE.Mesh(geo, mat);
    app.scene.add(mesh);
    history.add(mesh);
}

function spawnPrimitive(type, pos) {
    let geo;
    const s = state.size;
    if(type==='cube') geo = new THREE.BoxGeometry(s,s,s);
    else if(type==='sphere') geo = new THREE.SphereGeometry(s/2, 32, 32);
    else if(type==='box') geo = new THREE.BoxGeometry(s*1.5, s, s*0.5);
    else if(type==='cylinder') geo = new THREE.CylinderGeometry(s/2, s/2, s, 32);
    else if(type==='pyramid') geo = new THREE.ConeGeometry(s/2, s, 4);
    
    const mat = new THREE.MeshStandardMaterial({ color: state.color, roughness: 0.2, metalness: 0.1 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    if(type==='pyramid') mesh.rotation.y = Math.PI/4;
    app.scene.add(mesh);
    history.add(mesh);
}

function attemptSelect() {
    const ray = new THREE.Raycaster();
    ray.set(app.camera.position, state.cursorPos.clone().sub(app.camera.position).normalize());
    const hits = ray.intersectObjects(app.scene.children.filter(o=>o.type==='Mesh'));
    if(hits.length>0 && hits[0].object !== cursor) {
        app.transformControl.attach(hits[0].object);
    } else {
        app.transformControl.detach();
    }
}

// --- ROBUST GRAPHING ---
function plotGraph() {
    const isParametric = document.querySelector('.tab-btn[data-tab="parametric"]').classList.contains('active');
    if(state.currentGraph) { app.scene.remove(state.currentGraph); state.currentGraph.geometry.dispose(); }
    
    if(isParametric) plotParametric();
    else plotExplicit();
}

function plotExplicit() {
    const eq = document.getElementById('eq-z').value;
    const geo = new THREE.PlaneGeometry(16, 16, 80, 80);
    try {
        const compiled = math.parse(eq).compile();
        const count = geo.attributes.position.count;
        let minZ=Infinity, maxZ=-Infinity, zVals=[];
        
        for(let i=0; i<count; i++) {
            const x = geo.attributes.position.getX(i);
            const y = -geo.attributes.position.getY(i);
            const z = compiled.evaluate({x, y, a:state.params.a, b:state.params.b});
            geo.attributes.position.setZ(i, z);
            zVals.push(z);
            if(z<minZ) minZ=z; if(z>maxZ) maxZ=z;
        }
        
        geo.computeVertexNormals();
        applyHeatmap(geo, zVals, minZ, maxZ);
        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ side: 2, vertexColors: true }));
        mesh.rotation.x = -Math.PI/2;
        app.scene.add(mesh);
        state.currentGraph = mesh;
    } catch(e) { alert("Equation Error: " + e.message); }
}

function plotParametric() {
    const eqX = document.getElementById('eq-px').value;
    const eqY = document.getElementById('eq-py').value;
    const eqZ = document.getElementById('eq-pz').value;
    const points = [];
    const steps = 300;
    
    if(typeof math === 'undefined') return alert("Math lib missing");

    try {
        const cx = math.parse(eqX).compile();
        const cy = math.parse(eqY).compile();
        const cz = math.parse(eqZ).compile();

        for(let i=0; i<=steps; i++) {
            const t = (i/steps)*20;
            const scope = {t, a:state.params.a, b:state.params.b};
            let x = cx.evaluate(scope);
            let y = cz.evaluate(scope); // Z to Y
            let z = -cy.evaluate(scope); // Y to -Z
            
            // Handle complex returns
            if(typeof x === 'object') x = x.re;
            if(typeof y === 'object') y = y.re;
            if(typeof z === 'object') z = z.re;

            if(!isNaN(x) && !isNaN(y) && !isNaN(z)) points.push(new THREE.Vector3(x,y,z));
        }
        
        if(points.length < 2) return alert("No valid points generated.");

        const curve = new THREE.CatmullRomCurve3(points);
        const geo = new THREE.TubeGeometry(curve, steps, 0.1, 8, false);
        const mat = new THREE.MeshStandardMaterial({ color: state.color, metalness: 0.2 });
        const mesh = new THREE.Mesh(geo, mat);
        app.scene.add(mesh);
        state.currentGraph = mesh;
    } catch(e) { alert("Parametric Error: " + e.message); }
}

function applyHeatmap(geo, vals, min, max) {
    const colors = [];
    const c = new THREE.Color();
    const range = max-min || 1;
    for(let i=0; i<vals.length; i++) {
        const n = (vals[i]-min)/range;
        c.setHSL((1-n)*0.6, 0.8, 0.5); // Adjusted heatmap colors
        colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
}

// --- AI 2D TO 3D RECONSTRUCTION ---
document.getElementById('ai-image-upload').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if(!file) return;

    const status = document.getElementById('ai-status');
    status.style.display = 'block';
    status.className = 'ai-processing';
    status.innerText = 'Initializing Collaborative AI Pipeline...';

    try {
        await generateCollaborativeHFPipeline(file, status);
    } catch (err) {
        // Since Hugging Face physical servers are confirmed offline right now, 
        // we intercept the crash and use the local mathematical 3D engine instead!
        console.warn("HuggingFace Cloud Servers Offline. Engaging offline mathematical extraction.", err);
        status.innerText = 'AI Servers Offline! Executing Local 3D Generation...';
        
        const reader = new FileReader();
        reader.onload = function(event) {
            const img = new Image();
            img.onload = function() {
                generatePrintableSolidModel(img, status);
            };
            img.src = event.target.result;
        };
        reader.readAsDataURL(file);
    }
});

function generatePrintableSolidModel(img, status) {
    status.innerText = 'Generating Continuous 3D Solid...';
    
    setTimeout(() => {
        const size = 250; 
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        
        // This generates a perfectly contiguous, closed geometric Solid Block
        const geometry = new THREE.BoxGeometry(10, 10, 1, size-1, size-1, 1);
        const position = geometry.attributes.position;
        
        for (let i = 0; i < position.count; i++) {
            const x = position.getX(i);
            const y = position.getY(i);
            const z = position.getZ(i);
            
            if (z > 0) {
                const u = (x / 10) + 0.5;
                const v = 1 - ((y / 10) + 0.5); 
                const px = Math.max(0, Math.min(size - 1, Math.floor(u * size)));
                const py = Math.max(0, Math.min(size - 1, Math.floor(v * size)));
                const idx = (py * size + px) * 4;
                
                const r = data[idx], g = data[idx+1], b = data[idx+2], a = data[idx+3];
                let lum = (0.299*r + 0.587*g + 0.114*b) / 255.0;
                
                if (a < 10 || lum > 0.95 || lum < 0.05) lum = 0.0;
                position.setZ(i, 0.5 + (lum * 3.5)); // Heavy extrusion for 3D realism
            }
        }
        
        geometry.computeVertexNormals();
        
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        const material = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, metalness: 0.2 });
        const mesh = new THREE.Mesh(geometry, material);

        mesh.position.y = 6;
        
        if(state.currentGraph) { app.scene.remove(state.currentGraph); }
        app.scene.add(mesh);
        state.currentGraph = mesh;
        history.add(mesh);
        
        status.innerText = 'Offline Watertight 3D Generated!';
        status.classList.remove('ai-processing');
        setTimeout(() => status.style.display = 'none', 3000);
    }, 500);
}

async function generateCollaborativeHFPipeline(file, status) {
    // =======================================================
    // AI STAGE 1: HIGH PRECISION FOREGROUND MATTING (BRIA AI)
    // =======================================================
    status.innerText = 'Phase 1: Connecting BriaAI RMBG-1.4...';
    
    const rmbgClient = await Client.connect("briaai/RMBG-1.4");
    status.innerText = 'Phase 1: BriaAI mapping environmental separation...';
    
    // Send raw image to BriaAI
    const rmbgResult = await rmbgClient.predict(0, [file]);
    
    let transparentImageURL = null;
    if(rmbgResult.data && rmbgResult.data[0]) {
        const bgData = rmbgResult.data[0];
        transparentImageURL = (typeof bgData === 'string') ? bgData : bgData.url;
    }
    
    if(!transparentImageURL) {
        throw new Error("AI #1 (BriaAI) failed to generate a segmented mask.");
    }

    // Convert the returned transparent image URL back into a raw File buffer
    // so we can hand it directly into the next AI model's brain.
    const maskBlobRes = await fetch(transparentImageURL);
    const maskBlob = await maskBlobRes.blob();
    const cleanFile = new File([maskBlob], "clean_mask.png", { type: "image/png" });


    // =======================================================
    // AI STAGE 2: TRI-PLANE 3D NEURAL EMULATION (TRIPO SR)
    // =======================================================
    status.innerText = 'Phase 2: Handing over mask to TripoSR...';
    
    const tripoClient = await Client.connect("stabilityai/TripoSR");
    status.innerText = 'Phase 2: TripoSR projecting 3D Volumetric Mesh...';
    
    // We explicitly tell TripoSR NOT to try and remove the background (false), 
    // because Artificial Intelligence #1 already perfected the segmentation mask for it!
    const tripoResult = await tripoClient.predict("/to_3d", [
        cleanFile, 
        false, 
        85     
    ]);
    
    let modelUrl = null;
    if(tripoResult.data && tripoResult.data.length > 0) {
        const out = tripoResult.data[0];
        modelUrl = (typeof out === 'string') ? out : out.url;
    }
    
    if(!modelUrl) {
        throw new Error("AI #2 (TripoSR) failed to construct the GLB geometry output.");
    }
    
    
    // =======================================================
    // FINAL STAGE: VISUALIZATION
    // =======================================================
    status.innerText = `Final Phase: Importing Collaborative Mesh to Engine...`;
    
    const loader = new GLTFLoader();
    loader.load(modelUrl, (gltf) => {
        const meshModel = gltf.scene;
        
        // Auto scale and position cleanly on the visual grid
        const box = new THREE.Box3().setFromObject(meshModel);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const maxAxis = Math.max(size.x, size.y, size.z);
        
        meshModel.scale.multiplyScalar(10 / maxAxis); 
        meshModel.position.sub(center.multiplyScalar(10 / maxAxis));
        meshModel.position.y += Math.max((size.y*10/maxAxis)/2, 0); 
        
        if(state.currentGraph) { app.scene.remove(state.currentGraph); }
        app.scene.add(meshModel);
        state.currentGraph = meshModel;
        history.add(meshModel);
        
        status.innerText = 'Pipeline Complete! True AI 3D Mesh Output!';
        status.classList.remove('ai-processing');
        setTimeout(() => status.style.display = 'none', 3000);
    }, undefined, (error) => {
        throw new Error('Failed to parse the final 3D file: ' + error.message);
    });
}

// --- UI LOGIC ---
// Sidebar Toggle
document.getElementById('sidebar-toggle').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('collapsed');
    document.body.classList.toggle('menu-closed');
});

// Tabs
document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
        const target = e.currentTarget.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        e.currentTarget.classList.add('active');
        document.getElementById(`tab-${target}`).classList.add('active');
    });
});

// Tools
document.querySelectorAll('.tool-btn').forEach(btn => {
    if(btn.parentElement.classList.contains('sub-menu')) return;
    btn.addEventListener('click', e => {
        if(e.currentTarget.id==='btn-undo') { history.undo(); return; }
        if(e.currentTarget.id==='btn-clear') { 
            history.clear(); 
            if(state.currentGraph) { app.scene.remove(state.currentGraph); state.currentGraph = null; }
            return; 
        }

        document.querySelectorAll('.tool-btn').forEach(b => {
            if(!b.parentElement.classList.contains('sub-menu')) b.classList.remove('active');
        });
        e.currentTarget.classList.add('active');
        state.mode = e.currentTarget.dataset.mode;

        const sub = document.getElementById('transform-controls');
        if(state.mode === 'select') {
            sub.style.display = 'grid';
            app.transformControl.enabled = true;
        } else {
            sub.style.display = 'none';
            app.transformControl.detach();
            app.transformControl.enabled = false;
        }
    });
});

// Transform Sub-menu
['move', 'rotate', 'scale'].forEach(m => {
    document.getElementById(`btn-trans-${m}`).addEventListener('click', e => {
        app.transformControl.setMode(m === 'move' ? 'translate' : m);
        document.querySelectorAll('.sub-menu .tool-btn').forEach(b => b.classList.remove('active'));
        e.currentTarget.classList.add('active');
    });
});

// Sliders & Colors
document.querySelectorAll('.color-swatch').forEach(sw => {
    sw.addEventListener('click', e => {
        document.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
        e.currentTarget.classList.add('active');
        state.color = parseInt(e.currentTarget.dataset.col);
    });
});
document.getElementById('size-slider').addEventListener('input', e => state.size = parseFloat(e.target.value));
['slider-a', 'slider-b'].forEach(id => {
    document.getElementById(id).addEventListener('input', e => {
        const val = parseFloat(e.target.value);
        state.params[id.split('-')[1]] = val;
        document.getElementById(`val-${id.split('-')[1]}`).innerText = val.toFixed(1);
        plotGraph();
    });
});
document.getElementById('btn-plot').addEventListener('click', plotGraph);
document.getElementById('btn-export').addEventListener('click', () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([new STLExporter().parse(app.scene)], {type:'text/plain'}));
    link.download = 'model.stl';
    link.click();
});

document.getElementById('btn-enable-cam').addEventListener('click', () => {
    document.getElementById('camera-prompt-overlay').style.display = 'none';
    document.getElementById('loader').style.display = 'flex';
    initInputs();
});

document.getElementById('btn-disable-cam').addEventListener('click', () => {
    document.getElementById('camera-prompt-overlay').style.display = 'none';
    document.querySelector('.camera-container').style.display = 'none';
    document.getElementById('status-text').innerText = "MOUSE MODE";
    state.isMouseMode = true;
});

document.getElementById('btn-mouse-mode').addEventListener('click', () => {
    document.getElementById('error-overlay').style.display = 'none';
    document.querySelector('.camera-container').style.display = 'none';
    document.getElementById('status-text').innerText = "MOUSE MODE";
    state.isMouseMode = true;
});

function loop() {
    requestAnimationFrame(loop);
    app.render();
}
loop();