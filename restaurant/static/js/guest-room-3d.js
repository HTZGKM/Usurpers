/* Rough 3D seating view for the guest booking page.
   Loaded as an ES module and exposed as window.mountRoom3D for guest.js. */
import * as THREE from "./vendor/three.module.min.js";

const PALETTE = {
  available: 0x353c32,
  availableEdge: 0x898d77,
  selected: 0xdbc69a,
  selectedEdge: 0xffedbc,
  disabled: 0x292c26,
  disabledEdge: 0x4c5046,
  deck: 0x20241d,
  leg: 0x2f2a20,
  label: "#ecead8",
  labelSub: "#c8c5b1",
};

const SPAN = 150;
const DEPTH = SPAN * 0.8;
const WALL_HEIGHT = 16;
const TABLE_SURFACE = 3.2;
const UNIT = SPAN / 1000;

function labelSprite(text, sub) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = PALETTE.label;
  ctx.font = "600 64px Georgia, serif";
  ctx.fillText(text, 128, sub ? 52 : 64, 248);
  if (sub) {
    ctx.fillStyle = PALETTE.labelSub;
    ctx.font = "400 30px Arial, sans-serif";
    ctx.fillText(sub, 128, 100);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(10, 5, 1);
  return sprite;
}

export function mountRoom3D(host, { tables = [], onSelect, reduce } = {}) {
  const canvas = document.createElement("canvas");
  canvas.className = "floor-3d-canvas";
  canvas.setAttribute("aria-hidden", "true");
  host.appendChild(canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setClearColor(0x000000, 0);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1.44, 0.1, 1000);

  /* Orbit state driven by wheel zoom drag rotate and shift drag pan. */
  const target = new THREE.Vector3(0, 0, 0);
  const spherical = new THREE.Spherical();
  camera.position.set(0, 62, 74);
  spherical.setFromVector3(camera.position.clone().sub(target));
  const MIN_RADIUS = 18;
  const MAX_RADIUS = SPAN * 4;
  const MIN_PHI = 0.15;
  const MAX_PHI = Math.PI / 2 - 0.04;
  let userInteracted = false;

  scene.add(new THREE.AmbientLight(0xffffff, 1.1));
  const key = new THREE.DirectionalLight(0xffe9c4, 1.4);
  key.position.set(-30, 60, 40);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x9fb3ff, 0.5);
  fill.position.set(40, 30, -50);
  scene.add(fill);

  const deckMaterial = new THREE.MeshStandardMaterial({ color: PALETTE.deck, roughness: 1 });
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(950*UNIT,680*UNIT), deckMaterial);
  deck.rotation.x = -Math.PI/2;
  deck.position.z = -40*UNIT;
  scene.add(deck);
  const plan = host.parentElement.querySelector(".room-drawing");
  const parts = new Map();
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const matrix = new THREE.Matrix4();
  for (const node of plan.querySelectorAll("rect[data-height]")) {
    const w = +node.getAttribute("width"), d = +node.getAttribute("height");
    const h = +node.dataset.height, base = +node.dataset.base;
    const color = node.getAttribute("fill");
    matrix.makeScale(w*UNIT, h*UNIT, d*UNIT);
    matrix.setPosition((+node.getAttribute("x")+w/2-500)*UNIT, (base+h/2)*UNIT,
      (+node.getAttribute("y")+d/2-400)*UNIT);
    if (!parts.has(color)) parts.set(color, []);
    parts.get(color).push(matrix.clone());
  }
  for (const [color, transforms] of parts) {
    const mesh = new THREE.InstancedMesh(cube, new THREE.MeshStandardMaterial({color}), transforms.length);
    transforms.forEach((m, i) => mesh.setMatrixAt(i, m));
    scene.add(mesh);
  }
  const legMaterial = new THREE.MeshStandardMaterial({ color: PALETTE.leg, roughness: 0.8 });

  const meshes = new Map();
  for (const [id, seats, x, y] of tables) {
    const shape = plan.querySelector(`[data-top="${CSS.escape(id)}"]`);
    if (!shape) continue;
    const radius = Number(shape.getAttribute("r")) * UNIT;
    const size = {width: radius*2 || +shape.getAttribute("width")*UNIT,
      depth: radius*2 || +shape.getAttribute("height")*UNIT};
    const group = new THREE.Group();

    const top = new THREE.Mesh(
      radius ? new THREE.CylinderGeometry(radius,radius,0.9,32) : new THREE.BoxGeometry(size.width, 0.9, size.depth),
      new THREE.MeshStandardMaterial({ color: PALETTE.available, roughness: 0.55, metalness: 0.05 }),
    );
    top.userData.tableId = id;
    top.position.y = TABLE_SURFACE - 0.45;
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(top.geometry),
      new THREE.LineBasicMaterial({ color: PALETTE.availableEdge }),
    );
    edges.position.copy(top.position);
    group.add(top, edges);

    const legHeight = TABLE_SURFACE - 0.9;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.8, legHeight, 0.8), legMaterial);
        leg.position.set(sx * (size.width / 2 - 1.2), legHeight / 2, sz * (size.depth / 2 - 1.2));
        group.add(leg);
      }
    }

    const label = labelSprite(id, seats + " seats");
    label.position.set(0, TABLE_SURFACE + 6, 0);
    group.add(label);

    group.position.set(((x - 50) / 100) * SPAN, 0, ((y - 50) / 100) * DEPTH);
    scene.add(group);
    meshes.set(id, { top, edges, group });
  }

  for (const node of plan.querySelectorAll("text[data-sign]")) {
    const sign = labelSprite(node.dataset.sign, "");
    sign.position.set((Number(node.getAttribute("x")) - 500) * UNIT, 8,
      (Number(node.getAttribute("y")) - 400) * UNIT);
    sign.scale.set(13, 6.5, 1);
    scene.add(sign);
  }

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let hoverId = null;
  let current = { selected: "", isAvailable: () => true };
  let disposed = false;

  function paint() {
    for (const [id, { top, edges, group }] of meshes) {
      const selected = id === current.selected;
      const usable = current.isAvailable(id);
      top.material.color.setHex(selected ? PALETTE.selected : usable ? PALETTE.available : PALETTE.disabled);
      top.material.emissive.setHex(selected ? 0x3a2f14 : 0x000000);
      edges.material.color.setHex(selected ? PALETTE.selectedEdge : usable ? PALETTE.availableEdge : PALETTE.disabledEdge);
      group.position.y = selected ? 1.2 : id === hoverId && usable ? 0.6 : 0;
    }
    render();
  }

  function render() {
    renderer.render(scene, camera);
  }

  function applyCamera() {
    spherical.phi = Math.min(Math.max(spherical.phi, MIN_PHI), MAX_PHI);
    spherical.radius = Math.min(Math.max(spherical.radius, MIN_RADIUS), MAX_RADIUS);
    const sinPhi = Math.sin(spherical.phi);
    camera.position.set(
      target.x + spherical.radius * sinPhi * Math.sin(spherical.theta),
      target.y + spherical.radius * Math.cos(spherical.phi),
      target.z + spherical.radius * sinPhi * Math.cos(spherical.theta),
    );
    camera.lookAt(target);
  }

  function pick(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const tops = [...meshes.values()].map((entry) => entry.top);
    const hits = raycaster.intersectObjects(tops, false);
    return hits.length ? hits[0].object.userData.tableId : null;
  }

  const RIGHT = new THREE.Vector3();
  const UP = new THREE.Vector3();
  const drag = { mode: null, id: null, x: 0, y: 0, travel: 0 };

  function markInteraction() {
    if (userInteracted) return;
    userInteracted = true;
    scene.rotation.y = 0;
  }

  function panBy(dx, dy) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const worldHeight = 2 * Math.tan((camera.fov * Math.PI) / 360) * spherical.radius;
    const worldWidth = worldHeight * camera.aspect;
    RIGHT.setFromMatrixColumn(camera.matrix, 0);
    UP.setFromMatrixColumn(camera.matrix, 1);
    target.addScaledVector(RIGHT, (-dx * worldWidth) / rect.width);
    target.addScaledVector(UP, (dy * worldHeight) / rect.height);
  }

  function onWheel(event) {
    event.preventDefault();
    markInteraction();
    spherical.radius *= Math.exp(event.deltaY * 0.001);
    applyCamera();
    render();
  }

  function onPointerDown(event) {
    if (event.button !== 0) return;
    drag.mode = event.shiftKey ? "pan" : "rotate";
    drag.id = event.pointerId;
    drag.x = event.clientX;
    drag.y = event.clientY;
    drag.travel = 0;
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = drag.mode === "pan" ? "move" : "grabbing";
  }

  function onPointerMove(event) {
    if (drag.mode) {
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      drag.x = event.clientX;
      drag.y = event.clientY;
      drag.travel += Math.abs(dx) + Math.abs(dy);
      markInteraction();
      if (drag.mode === "rotate") {
        spherical.theta -= dx * 0.006;
        spherical.phi -= dy * 0.006;
      } else {
        panBy(dx, dy);
      }
      applyCamera();
      render();
      return;
    }
    const id = pick(event.clientX, event.clientY);
    const usable = id && current.isAvailable(id) ? id : null;
    canvas.style.cursor = usable ? "pointer" : "default";
    if (usable === hoverId) return;
    hoverId = usable;
    paint();
  }

  function endDrag(event) {
    if (!drag.mode || event.pointerId !== drag.id) return;
    const select = drag.mode === "rotate" && drag.travel < 4;
    drag.mode = null;
    drag.id = null;
    canvas.style.cursor = "default";
    if (select) {
      const id = pick(event.clientX, event.clientY);
      if (id && current.isAvailable(id)) onSelect?.(id);
      return;
    }
    onPointerMove(event);
  }

  function onLeave() {
    if (drag.mode || hoverId === null) return;
    hoverId = null;
    canvas.style.cursor = "default";
    paint();
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("wheel", onWheel, { passive: false });

  function resize() {
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (!width || !height) return;
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    if (!userInteracted) {
      const halfHeight = Math.tan(camera.fov * Math.PI / 360);
      const nearDepth = DEPTH * 0.5 * Math.sin(spherical.phi);
      spherical.radius = nearDepth + 1.12 * Math.max(
        SPAN * 0.5 / camera.aspect,
        DEPTH * 0.5 * Math.cos(spherical.phi) + WALL_HEIGHT
      ) / halfHeight;
      applyCamera();
    }
    camera.updateProjectionMatrix();
    render();
  }

  const observer = new ResizeObserver(resize);
  observer.observe(host);
  applyCamera();
  resize();
  paint();

  const animated = !reduce?.matches;
  const clock = new THREE.Clock();
  let frameId = 0;
  function loop() {
    if (disposed) return;
    if (!userInteracted) scene.rotation.y = Math.sin(clock.getElapsedTime() * 0.25) * 0.12;
    render();
    frameId = requestAnimationFrame(loop);
  }
  if (animated) frameId = requestAnimationFrame(loop);

  function update(next) {
    current = { ...current, ...next };
    paint();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frameId);
    observer.disconnect();
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", endDrag);
    canvas.removeEventListener("pointercancel", endDrag);
    canvas.removeEventListener("pointerleave", onLeave);
    canvas.removeEventListener("wheel", onWheel);
    scene.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) {
        if (object.material.map) object.material.map.dispose();
        object.material.dispose();
      }
    });
    renderer.dispose();
    canvas.remove();
  }

  return { update, resize, dispose };
}

window.mountRoom3D = mountRoom3D;
