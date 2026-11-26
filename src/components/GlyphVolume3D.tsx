import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type {
  BlendedGlyphMetrics,
  GhostDensityField,
  StageViewState,
} from '../engine/types';

export interface GlyphVolume3DHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  resetView: () => void;
}

interface GlyphVolume3DProps {
  ghostField?: GhostDensityField;
  metrics: BlendedGlyphMetrics;
  reliefHeight: number;
  fillCutoff: number;
  darkProof: boolean;
  showContours: boolean;
  showCutoffSlice: boolean;
  showMetricGuides: boolean;
  viewState: StageViewState;
  onViewChange: (next: StageViewState) => void;
}

const FOV_DEG = 36;
const HALF_FOV_TAN = Math.tan(THREE.MathUtils.degToRad(FOV_DEG * 0.5));

function computeBaseDistance(width: number, height: number): number {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  // Matches SVG preserveAspectRatio="xMidYMid meet" for viewBox 1440x1280
  const visibleUpmH = Math.max(1280, 1440 * (safeH / safeW));
  return (visibleUpmH * 0.5) / HALF_FOV_TAN;
}

function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param) || '');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 18, 128, 128, 124);
    grad.addColorStop(0, 'rgba(15, 23, 42, 0.36)');
    grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.14)');
    grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const LIGHT_STOP_BASE = new THREE.Color('#EBEAE4');
const LIGHT_STOP_LOW = new THREE.Color('#93C5FD');
const LIGHT_STOP_MID = new THREE.Color('#2563EB');
const LIGHT_STOP_HIGH = new THREE.Color('#1E3A8A');
const LIGHT_STOP_PEAK = new THREE.Color('#0F172A');

const DARK_STOP_BASE = new THREE.Color('#181B22');
const DARK_STOP_LOW = new THREE.Color('#0369A1');
const DARK_STOP_MID = new THREE.Color('#0EA5E9');
const DARK_STOP_HIGH = new THREE.Color('#7DD3FC');
const DARK_STOP_PEAK = new THREE.Color('#F0F9FF');

function sampleDensityColor(
  t: number,
  darkProof: boolean,
  out: THREE.Color
): THREE.Color {
  const v = Math.min(1, Math.max(0, t));
  if (darkProof) {
    if (v < 0.08) return out.copy(DARK_STOP_BASE).lerp(DARK_STOP_LOW, v / 0.08);
    if (v < 0.35) return out.copy(DARK_STOP_LOW).lerp(DARK_STOP_MID, (v - 0.08) / 0.27);
    if (v < 0.72) return out.copy(DARK_STOP_MID).lerp(DARK_STOP_HIGH, (v - 0.35) / 0.37);
    return out.copy(DARK_STOP_HIGH).lerp(DARK_STOP_PEAK, (v - 0.72) / 0.28);
  }

  if (v < 0.08) return out.copy(LIGHT_STOP_BASE).lerp(LIGHT_STOP_LOW, v / 0.08);
  if (v < 0.35) return out.copy(LIGHT_STOP_LOW).lerp(LIGHT_STOP_MID, (v - 0.08) / 0.27);
  if (v < 0.72) return out.copy(LIGHT_STOP_MID).lerp(LIGHT_STOP_HIGH, (v - 0.35) / 0.37);
  return out.copy(LIGHT_STOP_HIGH).lerp(LIGHT_STOP_PEAK, (v - 0.72) / 0.28);
}

function smoothScalarField(field: GhostDensityField): Float32Array {
  const { width, height, values } = field;
  let curr = new Float32Array(values);
  let next = new Float32Array(width * height);

  for (let pass = 0; pass < 2; pass++) {
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const idx = r * width + c;
        const center = curr[idx];
        const l = c > 0 ? curr[idx - 1] : 0;
        const rt = c < width - 1 ? curr[idx + 1] : 0;
        const d = r > 0 ? curr[idx - width] : 0;
        const u = r < height - 1 ? curr[idx + width] : 0;
        const blended = center * 0.56 + (l + rt + d + u) * 0.11;
        next[idx] = blended < 0.004 ? 0 : Math.min(1, blended);
      }
    }
    const tmp = curr;
    curr = next;
    next = tmp;
  }
  return curr;
}

function buildIsoContourPositionsXY(
  field: GhostDensityField,
  smoothed: Float32Array,
  levels: number[],
  reliefHeight: number,
  zLift: number
): Float32Array {
  const { minX, minY, maxX, maxY, width, height } = field;
  const dx = (maxX - minX) / (width - 1);
  const dy = (maxY - minY) / (height - 1);
  const coords: number[] = [];

  const interpT = (va: number, vb: number, th: number) => {
    const denom = vb - va;
    if (Math.abs(denom) < 1e-6) return 0.5;
    return Math.min(0.98, Math.max(0.02, (th - va) / denom));
  };

  for (const th of levels) {
    const elev = Math.max(0, (th - 0.015) / 0.985) * reliefHeight + zLift;
    for (let r = 0; r < height - 1; r++) {
      const y0 = minY + r * dy;
      const y1 = y0 + dy;
      const row0 = r * width;
      const row1 = (r + 1) * width;

      for (let c = 0; c < width - 1; c++) {
        const v0 = smoothed[row0 + c];
        const v1 = smoothed[row0 + c + 1];
        const v2 = smoothed[row1 + c + 1];
        const v3 = smoothed[row1 + c];

        const mask =
          (v0 >= th ? 1 : 0) |
          (v1 >= th ? 2 : 0) |
          (v2 >= th ? 4 : 0) |
          (v3 >= th ? 8 : 0);

        if (mask === 0 || mask === 15) continue;

        const x0 = minX + c * dx;
        const x1 = x0 + dx;

        const edgePt = (edge: number): [number, number] => {
          if (edge === 0) return [x0 + interpT(v0, v1, th) * dx, y0];
          if (edge === 1) return [x1, y0 + interpT(v1, v2, th) * dy];
          if (edge === 2) return [x0 + interpT(v3, v2, th) * dx, y1];
          return [x0, y0 + interpT(v0, v3, th) * dy];
        };

        let pairs: [number, number][] = [];
        if (mask === 1 || mask === 14) pairs = [[3, 0]];
        else if (mask === 2 || mask === 13) pairs = [[0, 1]];
        else if (mask === 3 || mask === 12) pairs = [[3, 1]];
        else if (mask === 4 || mask === 11) pairs = [[1, 2]];
        else if (mask === 6 || mask === 9) pairs = [[0, 2]];
        else if (mask === 7 || mask === 8) pairs = [[3, 2]];
        else if (mask === 5) {
          const avg = 0.25 * (v0 + v1 + v2 + v3) >= th;
          pairs = avg ? [[3, 2], [0, 1]] : [[3, 0], [1, 2]];
        } else if (mask === 10) {
          const avg = 0.25 * (v0 + v1 + v2 + v3) >= th;
          pairs = avg ? [[3, 0], [1, 2]] : [[3, 2], [0, 1]];
        }

        for (const [eA, eB] of pairs) {
          const [ax, ay] = edgePt(eA);
          const [bx, by] = edgePt(eB);
          coords.push(ax, ay, elev);
          coords.push(bx, by, elev);
        }
      }
    }
  }

  return new Float32Array(coords);
}

function disposeObject3D(root: THREE.Object3D) {
  root.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh ||
      obj instanceof THREE.Line ||
      obj instanceof THREE.LineSegments
    ) {
      obj.geometry.dispose();
      const mat = obj.material;
      if (Array.isArray(mat)) {
        for (const m of mat) m.dispose();
      } else {
        mat.dispose();
      }
    }
  });
}

const _spherical = new THREE.Spherical();
const _offsetVec = new THREE.Vector3();

export const GlyphVolume3D = forwardRef<GlyphVolume3DHandle, GlyphVolume3DProps>(
  function GlyphVolume3D(
    {
      ghostField,
      metrics,
      reliefHeight,
      fillCutoff,
      darkProof,
      showContours,
      showCutoffSlice,
      showMetricGuides,
      viewState,
      onViewChange,
    },
    ref
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const requestRenderRef = useRef<() => void>(() => {});
    const syncingFromPropsRef = useRef(false);

    const viewStateRef = useRef(viewState);
    viewStateRef.current = viewState;
    const advRef = useRef(Math.max(240, metrics.advanceWidth));
    advRef.current = Math.max(240, metrics.advanceWidth);
    const onViewChangeRef = useRef(onViewChange);
    onViewChangeRef.current = onViewChange;

    const threeRef = useRef<{
      renderer: THREE.WebGLRenderer;
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      controls: OrbitControls;
      sculptureGroup: THREE.Group;
      envTexture: THREE.Texture;
      shadowTexture: THREE.CanvasTexture;
      keyLight: THREE.DirectionalLight;
      rimLight: THREE.DirectionalLight;
      hemiLight: THREE.HemisphereLight;
      isSoftwareGl: boolean;
      width: number;
      height: number;
    } | null>(null);

    const applyViewStateToCamera = (vs: StageViewState, adv: number) => {
      const ctx = threeRef.current;
      if (!ctx) return;

      const baseDist = computeBaseDistance(ctx.width, ctx.height);
      const safeZoom = THREE.MathUtils.clamp(vs.zoom, 0.45, 4);
      const radius = baseDist / safeZoom;

      const targetX = adv * 0.5 - vs.panX;
      const targetY = 245 + vs.panY;

      syncingFromPropsRef.current = true;
      ctx.controls.target.set(targetX, targetY, 0);
      _spherical.set(radius, vs.orbitPhi, vs.orbitTheta);
      _offsetVec.setFromSpherical(_spherical);
      ctx.camera.position.copy(ctx.controls.target).add(_offsetVec);
      ctx.controls.minDistance = baseDist / 4;
      ctx.controls.maxDistance = baseDist / 0.45;
      ctx.controls.update();
      syncingFromPropsRef.current = false;
    };

    useImperativeHandle(
      ref,
      () => ({
        zoomIn: () => {
          const nextZoom = Math.min(4, Number((viewStateRef.current.zoom + 0.25).toFixed(2)));
          onViewChangeRef.current({ ...viewStateRef.current, zoom: nextZoom });
        },
        zoomOut: () => {
          const nextZoom = Math.max(0.45, Number((viewStateRef.current.zoom - 0.25).toFixed(2)));
          onViewChangeRef.current({ ...viewStateRef.current, zoom: nextZoom });
        },
        resetView: () => {
          onViewChangeRef.current({
            zoom: 1,
            panX: 0,
            panY: 0,
            orbitTheta: 0,
            orbitPhi: Math.PI / 2,
          });
        },
      }),
      []
    );

    useEffect(() => {
      const mountEl = mountRef.current;
      if (!mountEl) return;

      const isSoftwareGl = detectSoftwareWebGL();
      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      mountEl.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const initialBg = new THREE.Color('#F4F4F0');
      scene.background = initialBg;
      scene.fog = new THREE.Fog(initialBg, 4200, 9600);

      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTexture;
      pmremGenerator.dispose();

      const width = Math.max(1, mountEl.clientWidth);
      const height = Math.max(1, mountEl.clientHeight);
      const camera = new THREE.PerspectiveCamera(FOV_DEG, width / height, 10, 14000);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.08;
      controls.minPolarAngle = 0.14;
      controls.maxPolarAngle = Math.PI - 0.14;
      controls.minAzimuthAngle = -Math.PI * 0.65;
      controls.maxAzimuthAngle = Math.PI * 0.65;
      controls.screenSpacePanning = true;

      // Raking warm/cool studio light rig oriented for XY relief extruded along +Z
      const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x94a3b8, 0.85);
      scene.add(hemiLight);

      const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.0);
      keyLight.position.set(1100, 1200, 980);
      keyLight.castShadow = !isSoftwareGl;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -1200;
      keyLight.shadow.camera.right = 1200;
      keyLight.shadow.camera.top = 1200;
      keyLight.shadow.camera.bottom = -1200;
      keyLight.shadow.camera.near = 100;
      keyLight.shadow.camera.far = 4200;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.95);
      rimLight.position.set(-760, -480, 640);
      scene.add(rimLight);

      const shadowTexture = createContactShadowTexture();
      const sculptureGroup = new THREE.Group();
      scene.add(sculptureGroup);

      renderer.setSize(width, height, false);
      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      threeRef.current = {
        renderer,
        scene,
        camera,
        controls,
        sculptureGroup,
        envTexture,
        shadowTexture,
        keyLight,
        rimLight,
        hemiLight,
        isSoftwareGl,
        width,
        height,
      };

      // Initialize camera exactly at shared StageViewState
      applyViewStateToCamera(viewStateRef.current, advRef.current);

      let rafId = 0;
      let timeoutId = 0;
      let disposed = false;
      let renderBusy = false;
      let renderDirty = false;

      const afterDraw = (cb: () => void) => {
        const gl = renderer.getContext() as WebGL2RenderingContext | null;
        if (!gl || typeof gl.fenceSync !== 'function') {
          timeoutId = window.setTimeout(cb, 16);
          return;
        }
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (state === gl.UNSIGNALED) {
            timeoutId = window.setTimeout(poll, 4);
          } else {
            if (sync) gl.deleteSync(sync);
            if (renderDirty) {
              cb();
            } else {
              timeoutId = window.setTimeout(cb, 16);
            }
          }
        };
        timeoutId = window.setTimeout(poll, 4);
      };

      const requestRender = () => {
        if (disposed) return;
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        rafId = requestAnimationFrame(() => {
          if (disposed) return;
          renderDirty = false;
          syncingFromPropsRef.current = true;
          controls.update();
          syncingFromPropsRef.current = false;
          renderer.render(scene, camera);

          const done = () => {
            renderBusy = false;
            if (renderDirty && !disposed) {
              requestRender();
            }
          };
          if (isSoftwareGl) afterDraw(done);
          else done();
        });
      };

      requestRenderRef.current = requestRender;

      const handleControlsChange = () => {
        if (!syncingFromPropsRef.current && threeRef.current) {
          const baseDist = computeBaseDistance(threeRef.current.width, threeRef.current.height);
          _offsetVec.copy(camera.position).sub(controls.target);
          _spherical.setFromVector3(_offsetVec);

          const nextZoom = THREE.MathUtils.clamp(
            Number((baseDist / Math.max(120, _spherical.radius)).toFixed(2)),
            0.45,
            4
          );
          const nextPanX = Number((advRef.current * 0.5 - controls.target.x).toFixed(1));
          const nextPanY = Number((controls.target.y - 245).toFixed(1));

          const prev = viewStateRef.current;
          if (
            Math.abs(nextZoom - prev.zoom) > 0.005 ||
            Math.abs(nextPanX - prev.panX) > 0.4 ||
            Math.abs(nextPanY - prev.panY) > 0.4 ||
            Math.abs(_spherical.theta - prev.orbitTheta) > 0.002 ||
            Math.abs(_spherical.phi - prev.orbitPhi) > 0.002
          ) {
            onViewChangeRef.current({
              zoom: nextZoom,
              panX: nextPanX,
              panY: nextPanY,
              orbitTheta: _spherical.theta,
              orbitPhi: _spherical.phi,
            });
          }
        }
        requestRender();
      };
      controls.addEventListener('change', handleControlsChange);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
      };
      const handleContextRestored = () => {
        requestRender();
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

      const ro = new ResizeObserver(() => {
        const w = Math.max(1, mountEl.clientWidth);
        const h = Math.max(1, mountEl.clientHeight);
        if (threeRef.current) {
          threeRef.current.width = w;
          threeRef.current.height = h;
        }
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
        applyViewStateToCamera(viewStateRef.current, advRef.current);
        requestRender();
      });
      ro.observe(mountEl);

      requestRender();

      return () => {
        disposed = true;
        cancelAnimationFrame(rafId);
        clearTimeout(timeoutId);
        ro.disconnect();
        controls.removeEventListener('change', handleControlsChange);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
        disposeObject3D(sculptureGroup);
        envTexture.dispose();
        shadowTexture.dispose();
        controls.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === mountEl) {
          mountEl.removeChild(renderer.domElement);
        }
        threeRef.current = null;
      };
    }, []);

    // Synchronize camera whenever shared viewState or glyph advanceWidth changes externally
    useEffect(() => {
      const ctx = threeRef.current;
      if (!ctx) return;
      const adv = Math.max(240, metrics.advanceWidth);
      const baseDist = computeBaseDistance(ctx.width, ctx.height);
      _offsetVec.copy(ctx.camera.position).sub(ctx.controls.target);
      _spherical.setFromVector3(_offsetVec);

      const curZoom = baseDist / Math.max(120, _spherical.radius);
      const curPanX = adv * 0.5 - ctx.controls.target.x;
      const curPanY = ctx.controls.target.y - 245;

      const needsSync =
        Math.abs(curZoom - viewState.zoom) > 0.01 ||
        Math.abs(curPanX - viewState.panX) > 0.5 ||
        Math.abs(curPanY - viewState.panY) > 0.5 ||
        Math.abs(_spherical.theta - viewState.orbitTheta) > 0.004 ||
        Math.abs(_spherical.phi - viewState.orbitPhi) > 0.004;

      if (needsSync) {
        applyViewStateToCamera(viewState, adv);
        requestRenderRef.current();
      }
    }, [
      viewState.zoom,
      viewState.panX,
      viewState.panY,
      viewState.orbitTheta,
      viewState.orbitPhi,
      metrics.advanceWidth,
    ]);

    // Rebuild 3D density relief & drafting plate in XY plane (+Z elevation)
    useEffect(() => {
      const ctx = threeRef.current;
      if (!ctx) return;

      const { scene, sculptureGroup, shadowTexture, keyLight, hemiLight } = ctx;

      const bgHex = darkProof ? '#111318' : '#F4F4F0';
      const bgColor = new THREE.Color(bgHex);
      scene.background = bgColor;
      if (scene.fog instanceof THREE.Fog) {
        scene.fog.color.copy(bgColor);
      }
      hemiLight.color.set(darkProof ? 0xbae6fd : 0xdbeafe);
      hemiLight.groundColor.set(darkProof ? 0x0f172a : 0x94a3b8);
      keyLight.intensity = darkProof ? 2.1 : 1.95;

      disposeObject3D(sculptureGroup);
      sculptureGroup.clear();

      const field = ghostField;
      if (!field) {
        requestRenderRef.current();
        return;
      }

      const { minX, minY, maxX, maxY, width, height } = field;
      const smoothed = smoothScalarField(field);
      const dx = (maxX - minX) / (width - 1);
      const dy = (maxY - minY) / (height - 1);

      // Compute tight core ink bounds (>= 5% overlap) for cleanly sized backing plate & slice
      let coreMinX = Infinity;
      let coreMaxX = -Infinity;
      let coreMinY = Infinity;
      let coreMaxY = -Infinity;
      for (let r = 0; r < height; r++) {
        const wy = minY + r * dy;
        const rowOff = r * width;
        for (let c = 0; c < width; c++) {
          if (smoothed[rowOff + c] >= 0.05) {
            const wx = minX + c * dx;
            if (wx < coreMinX) coreMinX = wx;
            if (wx > coreMaxX) coreMaxX = wx;
            if (wy < coreMinY) coreMinY = wy;
            if (wy > coreMaxY) coreMaxY = wy;
          }
        }
      }
      if (!Number.isFinite(coreMinX)) {
        coreMinX = minX;
        coreMaxX = maxX;
        coreMinY = minY;
        coreMaxY = maxY;
      }

      const cx = (coreMinX + coreMaxX) * 0.5;
      const cy = (coreMinY + coreMaxY) * 0.5;
      const coreSpanX = Math.max(420, coreMaxX - coreMinX);
      const coreSpanY = Math.max(520, coreMaxY - coreMinY);
      const plateW = coreSpanX + 260;
      const plateH = coreSpanY + 260;

      // Update key light shadow camera around active glyph
      keyLight.target.position.set(cx, cy, 0);
      keyLight.target.updateMatrixWorld();
      keyLight.position.set(cx + 950, cy + 1050, 980);

      // Part 1: Grounded Architectural Backing Drafting Plate + Contact Shadow
      const shadowGeo = new THREE.PlaneGeometry(plateW * 1.24, plateH * 1.24);
      const shadowMat = new THREE.MeshBasicMaterial({
        map: shadowTexture,
        transparent: true,
        opacity: darkProof ? 0.5 : 0.28,
        depthWrite: false,
      });
      const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
      shadowMesh.position.set(cx, cy, -18.2);
      sculptureGroup.add(shadowMesh);

      const plinthGeo = new THREE.BoxGeometry(plateW, plateH, 18);
      const plinthMat = new THREE.MeshStandardMaterial({
        color: darkProof ? '#181B22' : '#EBEAE4',
        roughness: 0.88,
        metalness: 0.04,
      });
      const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
      plinthMesh.position.set(cx, cy, -9);
      plinthMesh.receiveShadow = true;
      sculptureGroup.add(plinthMesh);

      const plinthEdgeGeo = new THREE.EdgesGeometry(plinthGeo);
      const plinthEdgeMat = new THREE.LineBasicMaterial({
        color: darkProof ? '#334155' : '#C8C7BF',
      });
      const plinthEdges = new THREE.LineSegments(plinthEdgeGeo, plinthEdgeMat);
      plinthEdges.position.set(cx, cy, -9);
      sculptureGroup.add(plinthEdges);

      if (showMetricGuides) {
        const xLeft = cx - plateW * 0.46;
        const xRight = cx + plateW * 0.46;
        const yBot = cy - plateH * 0.46;
        const yTop = cy + plateH * 0.46;

        const metricYs = [
          { y: 0, color: darkProof ? '#38BDF8' : '#1D4ED8', opacity: 0.85 },
          { y: metrics.xHeight, color: darkProof ? '#64748B' : '#94A3B8', opacity: 0.5 },
          { y: metrics.capHeight, color: darkProof ? '#64748B' : '#94A3B8', opacity: 0.5 },
          { y: metrics.descender, color: darkProof ? '#475569' : '#CBD5E1', opacity: 0.45 },
        ];

        for (const m of metricYs) {
          if (m.y < yBot || m.y > yTop) continue;
          const lineGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(xLeft, m.y, 0.7),
            new THREE.Vector3(xRight, m.y, 0.7),
          ]);
          const lineMat = new THREE.LineBasicMaterial({
            color: m.color,
            transparent: true,
            opacity: m.opacity,
          });
          sculptureGroup.add(new THREE.Line(lineGeo, lineMat));
        }

        for (const gx of [0, metrics.advanceWidth]) {
          if (gx < xLeft || gx > xRight) continue;
          const vGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(gx, yBot, 0.7),
            new THREE.Vector3(gx, yTop, 0.7),
          ]);
          const vMat = new THREE.LineBasicMaterial({
            color: darkProof ? '#475569' : '#94A3B8',
            transparent: true,
            opacity: 0.45,
          });
          sculptureGroup.add(new THREE.Line(vGeo, vMat));
        }
      }

      // Part 2: Continuous 3D Overlap-Density Relief Volume in XY (+Z height)
      const xMinClamp = cx - plateW * 0.49;
      const xMaxClamp = cx + plateW * 0.49;
      const yMinClamp = cy - plateH * 0.49;
      const yMaxClamp = cy + plateH * 0.49;

      const vertCount = width * height;
      const gridWx = new Float32Array(vertCount);
      const gridWy = new Float32Array(vertCount);
      const gridVal = new Float32Array(vertCount);
      const gridColor = new Float32Array(vertCount * 3);
      const gridNorm = new Float32Array(vertCount * 3);
      const tmpColor = new THREE.Color();

      for (let r = 0; r < height; r++) {
        const wy = THREE.MathUtils.clamp(minY + r * dy, yMinClamp, yMaxClamp);
        const rowOff = r * width;

        for (let c = 0; c < width; c++) {
          const idx = rowOff + c;
          const wx = THREE.MathUtils.clamp(minX + c * dx, xMinClamp, xMaxClamp);
          const rawVal = smoothed[idx];
          const val = rawVal <= 0.015 ? 0 : (rawVal - 0.015) / 0.985;

          gridWx[idx] = wx;
          gridWy[idx] = wy;
          gridVal[idx] = val;

          sampleDensityColor(val, darkProof, tmpColor);
          const cOff = idx * 3;
          gridColor[cOff] = tmpColor.r;
          gridColor[cOff + 1] = tmpColor.g;
          gridColor[cOff + 2] = tmpColor.b;
        }
      }

      // Compute smooth central-difference surface normals on the underlying grid
      for (let r = 0; r < height; r++) {
        const rPrev = Math.max(0, r - 1);
        const rNext = Math.min(height - 1, r + 1);
        const spanY = Math.max(1e-4, (rNext - rPrev) * dy);
        for (let c = 0; c < width; c++) {
          const cPrev = Math.max(0, c - 1);
          const cNext = Math.min(width - 1, c + 1);
          const spanX = Math.max(1e-4, (cNext - cPrev) * dx);
          const idx = r * width + c;
          const dzdx = ((gridVal[r * width + cNext] - gridVal[r * width + cPrev]) * reliefHeight) / spanX;
          const dzdy = ((gridVal[rNext * width + c] - gridVal[rPrev * width + c]) * reliefHeight) / spanY;
          const nx = -dzdx;
          const ny = -dzdy;
          const nz = 1;
          const len = Math.hypot(nx, ny, nz) || 1;
          const nOff = idx * 3;
          gridNorm[nOff] = nx / len;
          gridNorm[nOff + 1] = ny / len;
          gridNorm[nOff + 2] = nz / len;
        }
      }

      // Faint flat footprint on the plinth showing full pre-cutoff glyph ink extent
      const footPos: number[] = [];
      const footIdx: number[] = [];
      const footVertMap = new Int32Array(vertCount).fill(-1);
      for (let r = 0; r < height - 1; r++) {
        const row0 = r * width;
        const row1 = (r + 1) * width;
        for (let c = 0; c < width - 1; c++) {
          const i00 = row0 + c;
          const i10 = row0 + c + 1;
          const i01 = row1 + c;
          const i11 = row1 + c + 1;
          if (
            gridVal[i00] <= 0.01 &&
            gridVal[i10] <= 0.01 &&
            gridVal[i01] <= 0.01 &&
            gridVal[i11] <= 0.01
          ) {
            continue;
          }
          const getFootVert = (gIdx: number) => {
            if (footVertMap[gIdx] !== -1) return footVertMap[gIdx];
            const vIdx = footPos.length / 3;
            footPos.push(gridWx[gIdx], gridWy[gIdx], 0.7);
            footVertMap[gIdx] = vIdx;
            return vIdx;
          };
          const v00 = getFootVert(i00);
          const v10 = getFootVert(i10);
          const v01 = getFootVert(i01);
          const v11 = getFootVert(i11);
          footIdx.push(v00, v10, v11, v00, v11, v01);
        }
      }
      if (footIdx.length > 0) {
        const footGeo = new THREE.BufferGeometry();
        footGeo.setAttribute('position', new THREE.Float32BufferAttribute(footPos, 3));
        footGeo.setIndex(footIdx);
        const footMat = new THREE.MeshBasicMaterial({
          color: darkProof ? '#475569' : '#94A3B8',
          transparent: true,
          opacity: darkProof ? 0.28 : 0.22,
          depthWrite: false,
        });
        sculptureGroup.add(new THREE.Mesh(footGeo, footMat));
      }

      // Clipped 3D volume strictly above fillCutoff + vertical cut walls down to plinth
      const clampedCutoff = Math.min(0.95, Math.max(0.05, fillCutoff));
      const cutThreshold = Math.max(0.001, (clampedCutoff - 0.015) / 0.985);
      const sliceZ = cutThreshold * reliefHeight;

      const volPos: number[] = [];
      const volCol: number[] = [];
      const volNorm: number[] = [];
      const wallColTop = new THREE.Color(darkProof ? '#FBBF24' : '#EA580C');
      const wallColBot = new THREE.Color(darkProof ? '#334155' : '#94A3B8');

      interface GridVertSample {
        x: number;
        y: number;
        z: number;
        v: number;
        r: number;
        g: number;
        b: number;
        nx: number;
        ny: number;
        nz: number;
      }

      const sampleGridVert = (idx: number): GridVertSample => {
        const cOff = idx * 3;
        return {
          x: gridWx[idx],
          y: gridWy[idx],
          z: gridVal[idx] * reliefHeight,
          v: gridVal[idx],
          r: gridColor[cOff],
          g: gridColor[cOff + 1],
          b: gridColor[cOff + 2],
          nx: gridNorm[cOff],
          ny: gridNorm[cOff + 1],
          nz: gridNorm[cOff + 2],
        };
      };

      const interpVert = (a: GridVertSample, b: GridVertSample): GridVertSample => {
        const denom = b.v - a.v;
        const t = Math.abs(denom) < 1e-7 ? 0.5 : THREE.MathUtils.clamp((cutThreshold - a.v) / denom, 0, 1);
        const nx = a.nx + (b.nx - a.nx) * t;
        const ny = a.ny + (b.ny - a.ny) * t;
        const nz = a.nz + (b.nz - a.nz) * t;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        return {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          z: sliceZ,
          v: cutThreshold,
          r: a.r + (b.r - a.r) * t,
          g: a.g + (b.g - a.g) * t,
          b: a.b + (b.b - a.b) * t,
          nx: nx / nLen,
          ny: ny / nLen,
          nz: nz / nLen,
        };
      };

      const pushTopTri = (a: GridVertSample, b: GridVertSample, c: GridVertSample) => {
        volPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
        volCol.push(a.r, a.g, a.b, b.r, b.g, b.b, c.r, c.g, c.b);
        volNorm.push(a.nx, a.ny, a.nz, b.nx, b.ny, b.nz, c.nx, c.ny, c.nz);
      };

      const pushCutWall = (p1: GridVertSample, p2: GridVertSample) => {
        if (sliceZ <= 1) return;
        const ex = p2.x - p1.x;
        const ey = p2.y - p1.y;
        const eLen = Math.hypot(ex, ey);
        if (eLen < 1e-4) return;
        // Outward wall normal in XY perpendicular to cut edge
        const nx = ey / eLen;
        const ny = -ex / eLen;

        // Triangle 1: p1_top, p1_bot, p2_bot
        volPos.push(p1.x, p1.y, sliceZ, p1.x, p1.y, 0.7, p2.x, p2.y, 0.7);
        volCol.push(
          wallColTop.r, wallColTop.g, wallColTop.b,
          wallColBot.r, wallColBot.g, wallColBot.b,
          wallColBot.r, wallColBot.g, wallColBot.b
        );
        volNorm.push(nx, ny, 0, nx, ny, 0, nx, ny, 0);

        // Triangle 2: p1_top, p2_bot, p2_top
        volPos.push(p1.x, p1.y, sliceZ, p2.x, p2.y, 0.7, p2.x, p2.y, sliceZ);
        volCol.push(
          wallColTop.r, wallColTop.g, wallColTop.b,
          wallColBot.r, wallColBot.g, wallColBot.b,
          wallColTop.r, wallColTop.g, wallColTop.b
        );
        volNorm.push(nx, ny, 0, nx, ny, 0, nx, ny, 0);
      };

      const clipTriangle = (a: GridVertSample, b: GridVertSample, c: GridVertSample) => {
        const ina = a.v >= cutThreshold;
        const inb = b.v >= cutThreshold;
        const inc = c.v >= cutThreshold;
        const inCount = (ina ? 1 : 0) + (inb ? 1 : 0) + (inc ? 1 : 0);

        if (inCount === 0) return;
        if (inCount === 3) {
          pushTopTri(a, b, c);
          return;
        }

        if (inCount === 1) {
          // Rotate CCW order so `v0` is the single vertex inside
          let v0 = a, v1 = b, v2 = c;
          if (inb) { v0 = b; v1 = c; v2 = a; }
          else if (inc) { v0 = c; v1 = a; v2 = b; }
          const p01 = interpVert(v0, v1);
          const p02 = interpVert(v0, v2);
          pushTopTri(v0, p01, p02);
          pushCutWall(p01, p02);
          return;
        }

        // inCount === 2: rotate CCW order so `v2` is the single vertex outside
        let v0 = a, v1 = b, v2 = c;
        if (!ina) { v0 = b; v1 = c; v2 = a; }
        else if (!inb) { v0 = c; v1 = a; v2 = b; }
        const p02 = interpVert(v0, v2);
        const p12 = interpVert(v1, v2);
        pushTopTri(v0, v1, p12);
        pushTopTri(v0, p12, p02);
        pushCutWall(p12, p02);
      };

      for (let r = 0; r < height - 1; r++) {
        const row0 = r * width;
        const row1 = (r + 1) * width;
        for (let c = 0; c < width - 1; c++) {
          const i00 = row0 + c;
          const i10 = row0 + c + 1;
          const i01 = row1 + c;
          const i11 = row1 + c + 1;

          if (
            gridVal[i00] < cutThreshold &&
            gridVal[i10] < cutThreshold &&
            gridVal[i01] < cutThreshold &&
            gridVal[i11] < cutThreshold
          ) {
            continue;
          }

          const s00 = sampleGridVert(i00);
          const s10 = sampleGridVert(i10);
          const s01 = sampleGridVert(i01);
          const s11 = sampleGridVert(i11);
          clipTriangle(s00, s10, s11);
          clipTriangle(s00, s11, s01);
        }
      }

      if (volPos.length > 0) {
        const volumeGeo = new THREE.BufferGeometry();
        volumeGeo.setAttribute('position', new THREE.Float32BufferAttribute(volPos, 3));
        volumeGeo.setAttribute('color', new THREE.Float32BufferAttribute(volCol, 3));
        volumeGeo.setAttribute('normal', new THREE.Float32BufferAttribute(volNorm, 3));

        const volumeMat = new THREE.MeshPhysicalMaterial({
          vertexColors: true,
          roughness: 0.36,
          metalness: 0.05,
          clearcoat: 0.24,
          clearcoatRoughness: 0.34,
          side: THREE.DoubleSide,
        });

        const volumeMesh = new THREE.Mesh(volumeGeo, volumeMat);
        volumeMesh.castShadow = true;
        volumeMesh.receiveShadow = true;
        sculptureGroup.add(volumeMesh);
      }

      // Part 3: Topographic Iso-Density Elevation Contours (only levels above cutoff)
      if (showContours) {
        const contourLevels = [0.2, 0.4, 0.6, 0.8].filter((lvl) => lvl > clampedCutoff + 0.02);
        const isoCoords =
          contourLevels.length > 0
            ? buildIsoContourPositionsXY(field, smoothed, contourLevels, reliefHeight, 1.4)
            : new Float32Array(0);
        if (isoCoords.length > 0) {
          const isoGeo = new THREE.BufferGeometry();
          isoGeo.setAttribute('position', new THREE.BufferAttribute(isoCoords, 3));
          const isoMat = new THREE.LineBasicMaterial({
            color: darkProof ? '#E0F2FE' : '#FFFFFF',
            transparent: true,
            opacity: darkProof ? 0.38 : 0.56,
          });
          sculptureGroup.add(new THREE.LineSegments(isoGeo, isoMat));
        }
      }

      // Part 4: Highlighted Cutoff Iso-Ring + Translucent Slice Datum
      const cutoffCoords = buildIsoContourPositionsXY(
        field,
        smoothed,
        [clampedCutoff],
        reliefHeight,
        1.8
      );
      if (cutoffCoords.length > 0) {
        const cutoffGeo = new THREE.BufferGeometry();
        cutoffGeo.setAttribute('position', new THREE.BufferAttribute(cutoffCoords, 3));
        const cutoffMat = new THREE.LineBasicMaterial({
          color: darkProof ? '#FBBF24' : '#EA580C',
          transparent: true,
          opacity: 0.98,
        });
        sculptureGroup.add(new THREE.LineSegments(cutoffGeo, cutoffMat));
      }

      if (showCutoffSlice) {
        const sliceW = coreSpanX + 90;
        const sliceH = coreSpanY + 90;

        const sliceGeo = new THREE.PlaneGeometry(sliceW, sliceH);
        const sliceMat = new THREE.MeshPhysicalMaterial({
          color: darkProof ? '#FBBF24' : '#F97316',
          transparent: true,
          opacity: 0.12,
          roughness: 0.2,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const sliceMesh = new THREE.Mesh(sliceGeo, sliceMat);
        sliceMesh.position.set(cx, cy, sliceZ);
        sliceMesh.renderOrder = 2;
        sculptureGroup.add(sliceMesh);

        const sliceFrameGeo = new THREE.EdgesGeometry(sliceGeo);
        const sliceFrameMat = new THREE.LineBasicMaterial({
          color: darkProof ? '#FBBF24' : '#EA580C',
          transparent: true,
          opacity: 0.48,
        });
        const sliceFrame = new THREE.LineSegments(sliceFrameGeo, sliceFrameMat);
        sliceFrame.position.set(cx, cy, sliceZ);
        sculptureGroup.add(sliceFrame);
      }

      requestRenderRef.current();
    }, [
      ghostField,
      metrics.advanceWidth,
      metrics.capHeight,
      metrics.descender,
      metrics.xHeight,
      reliefHeight,
      fillCutoff,
      darkProof,
      showContours,
      showCutoffSlice,
      showMetricGuides,
    ]);

    return (
      <div
        ref={mountRef}
        data-testid="glyph-3d-canvas"
        aria-label="Interactive 3D font overlap density topography"
        className="w-full h-full cursor-grab active:cursor-grabbing"
      />
    );
  }
);
