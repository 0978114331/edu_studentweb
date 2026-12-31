import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

interface HeroChip {
  id: string;
  icon: string;
  labelKm: string;
  labelEn: string;
  to: string;
  delay: string;
  positionClass: string;
  accentClass: string;
}

const FLOATING_CHIPS: HeroChip[] = [
  {
    id: 'photo-4x6',
    icon: '4×6',
    labelKm: 'បង្កើតរូប ៤x៦',
    labelEn: '4×6 Photo',
    to: '/photo-studio',
    delay: '0s',
    positionClass: 'top-[2%] left-[1%] sm:top-[5%] sm:left-[0%]',
    accentClass: 'text-sky-600 dark:text-sky-300 font-extrabold',
  },
  {
    id: 'voice-report',
    icon: '≡',
    labelKm: 'សង្ខេបរបាយការណ៍ប្រជុំ',
    labelEn: 'Meeting Report',
    to: '/tools/ai-voice-report',
    delay: '0.7s',
    positionClass: 'top-[5%] right-[0%] sm:top-[8%] sm:right-[-1%]',
    accentClass: 'text-cyan-600 dark:text-cyan-300 font-bold',
  },
  {
    id: 'slides-maker',
    icon: '▦',
    labelKm: 'ធ្វើស្លាយ',
    labelEn: 'Slides Maker',
    to: '/toolmore',
    delay: '1.4s',
    positionClass: 'top-[44%] left-[0%] sm:top-[46%] sm:left-[-2%]',
    accentClass: 'text-blue-600 dark:text-blue-300',
  },
  {
    id: 'image-gen',
    icon: '✦',
    labelKm: 'បង្កើតរូបភាព',
    labelEn: 'Create Images',
    to: '/tools/ai-image-generator',
    delay: '2.1s',
    positionClass: 'top-[53%] right-[0%] sm:top-[56%] sm:right-[-1%]',
    accentClass: 'text-cyan-500 dark:text-cyan-300',
  },
  {
    id: 'learn-code',
    icon: '</>',
    labelKm: 'រៀនកូដ',
    labelEn: 'Learn Code',
    to: '/tools/ai-programming',
    delay: '2.8s',
    positionClass: 'bottom-[13%] left-[1%] sm:bottom-[16%] sm:left-[0%]',
    accentClass: 'text-indigo-600 dark:text-cyan-300 font-mono font-bold',
  },
  {
    id: 'more-tools',
    icon: '+',
    labelKm: 'បន្ថែមទៀត',
    labelEn: 'More Tools',
    to: '/tools',
    delay: '3.4s',
    positionClass: 'bottom-[4%] right-[2%] sm:bottom-[6%] sm:right-[2%]',
    accentClass: 'text-sky-600 dark:text-sky-300 font-bold',
  },
];

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function CssFallbackRobot({
  onTap,
  bouncing,
}: {
  onTap: () => void;
  bouncing: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onTap}
      aria-label="Interactive AI Robot"
      className={`home-robot-fallback-float relative flex flex-col items-center justify-center focus:outline-none transition-transform duration-300 ${
        bouncing ? 'scale-105 -translate-y-2' : ''
      }`}
    >
      <div className="w-2.5 h-2.5 rounded-full bg-cyan-300 shadow-[0_0_16px_rgba(34,211,238,0.95)]" />
      <div className="w-1 h-4 bg-slate-300 dark:bg-slate-400" />
      <div className="relative w-28 h-24 rounded-[2.2rem] bg-gradient-to-b from-white to-slate-200 shadow-xl flex items-center justify-center border border-white/60">
        <span className="absolute -left-3 w-4 h-9 rounded-full bg-gradient-to-b from-sky-400 to-blue-600 shadow-md" />
        <span className="absolute -right-3 w-4 h-9 rounded-full bg-gradient-to-b from-sky-400 to-blue-600 shadow-md" />
        <div className="w-20 h-14 rounded-2xl bg-[#07142b] flex flex-col items-center justify-center gap-1.5 shadow-inner">
          <div className="flex items-center gap-3.5">
            <span className="w-3 h-4 rounded-full bg-cyan-300 shadow-[0_0_10px_#22d3ee]" />
            <span className="w-3 h-4 rounded-full bg-cyan-300 shadow-[0_0_10px_#22d3ee]" />
          </div>
          <div className="w-5 h-2 border-b-[3px] border-cyan-300 rounded-b-full shadow-[0_2px_8px_#22d3ee]" />
        </div>
      </div>
      <div className="w-5 h-2.5 bg-slate-800 rounded-full -my-0.5 z-10" />
      <div className="w-24 h-28 rounded-[2.5rem] bg-gradient-to-b from-white to-slate-200 shadow-xl flex items-center justify-center border border-white/70">
        <div className="w-6 h-6 rounded-full bg-cyan-300/90 shadow-[0_0_16px_rgba(34,211,238,0.85)]" />
      </div>
      <div className="mt-3 w-20 h-3 rounded-full border-2 border-cyan-300/90 shadow-[0_0_18px_rgba(34,211,238,0.75)]" />
    </button>
  );
}

export default function HomeHeroRobot3D({ isKm }: { isKm: boolean }) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const pointerTargetRef = useRef({ x: 0, y: 0 });
  const bounceTriggerRef = useRef<() => void>(() => {});
  const [webglReady, setWebglReady] = useState(true);
  const [fallbackBouncing, setFallbackBouncing] = useState(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    const isSoftwareGl = detectSoftwareGl();

    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglReady(false);
      return;
    }

    const glCheck = renderer.getContext();
    if (!glCheck) {
      renderer.dispose();
      setWebglReady(false);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'pan-y';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 40);
    camera.position.set(0, 0.3, 6.7);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    // Balanced lighting
    const hemiLight = new THREE.HemisphereLight(0xcffafe, 0x0f172a, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.45);
    keyLight.position.set(3.4, 5.2, 4.2);
    scene.add(keyLight);

    const cyanRimLight = new THREE.PointLight(0x22d3ee, 2.2, 12);
    cyanRimLight.position.set(-2.6, 1.4, -2.1);
    scene.add(cyanRimLight);

    const blueFillLight = new THREE.PointLight(0x60a5fa, 1.5, 10);
    blueFillLight.position.set(2.5, -1.2, 2.4);
    scene.add(blueFillLight);

    // Track disposable resources
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    const whiteBodyMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xf8fbff,
        roughness: 0.15,
        metalness: 0.06,
        clearcoat: 0.9,
        clearcoatRoughness: 0.12,
      })
    );

    const visorMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x06142e,
        roughness: 0.08,
        metalness: 0.3,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
      })
    );

    const blueAccentMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2563eb,
        roughness: 0.25,
        metalness: 0.45,
        emissive: 0x0d2f85,
        emissiveIntensity: 0.25,
      })
    );

    const darkJointMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x0b1630,
        roughness: 0.45,
        metalness: 0.35,
      })
    );

    const cyanGlowMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x06d6f2,
        emissive: 0x22d3ee,
        emissiveIntensity: 1.35,
        roughness: 0.18,
        metalness: 0.08,
      })
    );

    const ringGlowMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x67e8f9,
        emissive: 0x06b6d4,
        emissiveIntensity: 2.4,
        roughness: 0.2,
        metalness: 0.2,
        transparent: true,
        opacity: 0.92,
      })
    );

    const shadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x040b1c,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      })
    );

    // Root Robot Hierarchy
    const robotRoot = new THREE.Group();
    robotRoot.position.set(0, 0.12, 0);
    scene.add(robotRoot);

    const bodyPivot = new THREE.Group();
    robotRoot.add(bodyPivot);

    // 1. Torso (glossy white pear-shaped sphere + glowing chest orb)
    const torsoMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.76, 36, 28)), whiteBodyMat);
    torsoMesh.scale.set(0.95, 1.12, 0.84);
    torsoMesh.position.set(0, -0.38, 0);
    bodyPivot.add(torsoMesh);

    const chestCore = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.18, 0.18, 0.06, 28)),
      cyanGlowMat
    );
    chestCore.rotation.x = Math.PI / 2;
    chestCore.position.set(0, -0.25, 0.63);
    bodyPivot.add(chestCore);

    // Neck collar
    const neckMesh = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.24, 0.28, 0.22, 24)),
      darkJointMat
    );
    neckMesh.position.set(0, 0.44, 0);
    bodyPivot.add(neckMesh);

    const neckTrim = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.265, 0.265, 0.04, 24)),
      cyanGlowMat
    );
    neckTrim.position.set(0, 0.4, 0);
    bodyPivot.add(neckTrim);

    // Lower floating propulsion pod (sphere + navy nozzle)
    const lowerPod = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.42, 0.26, 0.26, 28)),
      darkJointMat
    );
    lowerPod.position.set(0, -1.24, 0);
    bodyPivot.add(lowerPod);

    const podTip = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.24, 24, 20)), darkJointMat);
    podTip.scale.set(1.05, 0.65, 1.05);
    podTip.position.set(0, -1.39, 0);
    bodyPivot.add(podTip);

    // 2. Head Group (follows mouse & touch)
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.96, 0);
    bodyPivot.add(headGroup);

    const headSphere = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.76, 36, 28)), whiteBodyMat);
    headSphere.scale.set(1.12, 0.94, 0.96);
    headGroup.add(headSphere);

    // Dark blue visor
    const visorMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.66, 32, 24)), visorMat);
    visorMesh.scale.set(1.0, 0.72, 0.56);
    visorMesh.position.set(0, -0.02, 0.44);
    headGroup.add(visorMesh);

    // Exact front surface Z on the visor ellipsoid centered at (0, -0.02, 0.44)
    const visorSurfaceZ = (x: number, y: number) => {
      const nx = x / 0.66;
      const ny = (y + 0.02) / 0.475;
      const inside = Math.max(0, 1 - nx * nx - ny * ny);
      return 0.44 + 0.37 * Math.sqrt(inside);
    };

    // Cyan glowing eyes sitting cleanly in front of the visor surface (blink on Y)
    const eyeGeo = trackGeo(new THREE.SphereGeometry(0.105, 22, 16));
    const eyeZ = visorSurfaceZ(0.21, 0.08) + 0.014;
    const leftEye = new THREE.Mesh(eyeGeo, cyanGlowMat);
    leftEye.scale.set(0.84, 1.32, 0.42);
    leftEye.position.set(-0.21, 0.08, eyeZ);
    leftEye.rotation.y = -0.22;
    headGroup.add(leftEye);

    const rightEye = new THREE.Mesh(eyeGeo, cyanGlowMat);
    rightEye.scale.set(0.84, 1.32, 0.42);
    rightEye.position.set(0.21, 0.08, eyeZ);
    rightEye.rotation.y = 0.22;
    headGroup.add(rightEye);

    // Smooth continuous glowing cyan smile built strictly from overlapping spheres & tangent cylinders
    const upAxis = new THREE.Vector3(0, 1, 0);
    const smileDotGeo = trackGeo(new THREE.SphereGeometry(0.021, 12, 10));
    const smileSegGeo = trackGeo(new THREE.CylinderGeometry(0.02, 0.02, 1, 10));
    const smilePoints: THREE.Vector3[] = [];
    const smileSegments = 14;
    for (let i = 0; i <= smileSegments; i++) {
      const t = (i / smileSegments) * 2 - 1;
      const sx = t * 0.145;
      const sy = -0.15 + t * t * 0.052;
      const sz = visorSurfaceZ(sx, sy) + 0.018;
      smilePoints.push(new THREE.Vector3(sx, sy, sz));
    }
    for (let i = 0; i < smilePoints.length; i++) {
      const dot = new THREE.Mesh(smileDotGeo, cyanGlowMat);
      dot.position.copy(smilePoints[i]);
      headGroup.add(dot);
      if (i < smilePoints.length - 1) {
        const p0 = smilePoints[i];
        const p1 = smilePoints[i + 1];
        const dir = new THREE.Vector3().subVectors(p1, p0);
        const len = dir.length();
        const seg = new THREE.Mesh(smileSegGeo, cyanGlowMat);
        seg.scale.set(1, len, 1);
        seg.position.copy(p0).addScaledVector(dir, 0.5);
        seg.quaternion.setFromUnitVectors(upAxis, dir.normalize());
        headGroup.add(seg);
      }
    }

    // Headphones on both ears + smooth arched band hugging crown (spheres & tangent cylinders)
    const earOuterGeo = trackGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.14, 24));
    const earCushionGeo = trackGeo(new THREE.CylinderGeometry(0.25, 0.25, 0.08, 24));

    const leftEar = new THREE.Mesh(earOuterGeo, blueAccentMat);
    leftEar.rotation.z = Math.PI / 2;
    leftEar.position.set(-0.88, -0.02, 0.02);
    headGroup.add(leftEar);

    const leftCushion = new THREE.Mesh(earCushionGeo, darkJointMat);
    leftCushion.rotation.z = Math.PI / 2;
    leftCushion.position.set(-0.81, -0.02, 0.02);
    headGroup.add(leftCushion);

    const rightEar = new THREE.Mesh(earOuterGeo, blueAccentMat);
    rightEar.rotation.z = Math.PI / 2;
    rightEar.position.set(0.88, -0.02, 0.02);
    headGroup.add(rightEar);

    const rightCushion = new THREE.Mesh(earCushionGeo, darkJointMat);
    rightCushion.rotation.z = Math.PI / 2;
    rightCushion.position.set(0.81, -0.02, 0.02);
    headGroup.add(rightCushion);

    const bandSegments = 22;
    const bandJointGeo = trackGeo(new THREE.SphereGeometry(0.056, 12, 10));
    const bandSegGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 1, 12));
    const bandPoints: THREE.Vector3[] = [];
    for (let i = 0; i <= bandSegments; i++) {
      const a = (i / bandSegments) * Math.PI;
      bandPoints.push(new THREE.Vector3(-Math.cos(a) * 0.87, Math.sin(a) * 0.77 - 0.01, 0.02));
    }
    for (let i = 0; i < bandPoints.length; i++) {
      const joint = new THREE.Mesh(bandJointGeo, blueAccentMat);
      joint.position.copy(bandPoints[i]);
      headGroup.add(joint);
      if (i < bandPoints.length - 1) {
        const p0 = bandPoints[i];
        const p1 = bandPoints[i + 1];
        const dir = new THREE.Vector3().subVectors(p1, p0);
        const len = dir.length();
        const seg = new THREE.Mesh(bandSegGeo, blueAccentMat);
        seg.scale.set(1, len, 1);
        seg.position.copy(p0).addScaledVector(dir, 0.5);
        seg.quaternion.setFromUnitVectors(upAxis, dir.normalize());
        headGroup.add(seg);
      }
    }

    // Antenna with glowing tip
    const antennaStem = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.024, 0.032, 0.34, 12)),
      whiteBodyMat
    );
    antennaStem.position.set(0, 0.9, -0.02);
    headGroup.add(antennaStem);

    const antennaTip = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.088, 20, 16)), cyanGlowMat);
    antennaTip.position.set(0, 1.09, -0.02);
    headGroup.add(antennaTip);

    // 3. Arms (Left hangs softly; Right waves happily!)
    const shoulderGeo = trackGeo(new THREE.SphereGeometry(0.16, 20, 16));
    const upperArmGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.1, 0.42, 16));
    const elbowGeo = trackGeo(new THREE.SphereGeometry(0.11, 16, 14));
    const forearmGeo = trackGeo(new THREE.CylinderGeometry(0.1, 0.095, 0.36, 16));
    const handGeo = trackGeo(new THREE.SphereGeometry(0.145, 20, 16));

    // Left arm
    const leftArmGroup = new THREE.Group();
    leftArmGroup.position.set(-0.8, -0.1, 0.04);
    bodyPivot.add(leftArmGroup);

    const leftShoulder = new THREE.Mesh(shoulderGeo, blueAccentMat);
    leftArmGroup.add(leftShoulder);

    const leftUpper = new THREE.Mesh(upperArmGeo, whiteBodyMat);
    leftUpper.position.set(-0.08, -0.26, 0);
    leftUpper.rotation.z = -0.22;
    leftArmGroup.add(leftUpper);

    const leftElbow = new THREE.Mesh(elbowGeo, blueAccentMat);
    leftElbow.position.set(-0.14, -0.48, 0.02);
    leftArmGroup.add(leftElbow);

    const leftForearm = new THREE.Mesh(forearmGeo, whiteBodyMat);
    leftForearm.position.set(-0.16, -0.68, 0.04);
    leftArmGroup.add(leftForearm);

    const leftHand = new THREE.Mesh(handGeo, whiteBodyMat);
    leftHand.scale.set(1.0, 1.12, 0.9);
    leftHand.position.set(-0.16, -0.9, 0.05);
    leftArmGroup.add(leftHand);

    // Right arm (raised & waving)
    const rightArmGroup = new THREE.Group();
    rightArmGroup.position.set(0.8, -0.1, 0.04);
    bodyPivot.add(rightArmGroup);

    const rightShoulder = new THREE.Mesh(shoulderGeo, blueAccentMat);
    rightArmGroup.add(rightShoulder);

    const rightUpper = new THREE.Mesh(upperArmGeo, whiteBodyMat);
    rightUpper.position.set(0.22, 0.08, 0.04);
    rightUpper.rotation.z = -1.1;
    rightArmGroup.add(rightUpper);

    const rightForearmGroup = new THREE.Group();
    rightForearmGroup.position.set(0.42, 0.18, 0.08);
    rightArmGroup.add(rightForearmGroup);

    const rightElbow = new THREE.Mesh(elbowGeo, blueAccentMat);
    rightForearmGroup.add(rightElbow);

    const rightForearm = new THREE.Mesh(forearmGeo, whiteBodyMat);
    rightForearm.position.set(0.14, 0.2, 0.04);
    rightForearm.rotation.z = -0.55;
    rightForearmGroup.add(rightForearm);

    const rightHand = new THREE.Mesh(handGeo, whiteBodyMat);
    rightHand.scale.set(1.0, 1.12, 0.9);
    rightHand.position.set(0.26, 0.4, 0.06);
    rightForearmGroup.add(rightHand);

    // 4. Glowing hover ring underneath + ground contact shadow (constructed with thin hollow cylinder band)
    const hoverRing = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.68, 0.68, 0.045, 42, 1, true)),
      ringGlowMat
    );
    hoverRing.position.set(0, -1.62, 0);
    robotRoot.add(hoverRing);

    const hoverDiscEdge = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.7, 0.62, 0.03, 42, 1, true)),
      ringGlowMat
    );
    hoverDiscEdge.position.set(0, -1.63, 0);
    robotRoot.add(hoverDiscEdge);

    const groundShadow = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.92, 0.92, 0.01, 32)),
      shadowMat
    );
    groundShadow.position.set(0, -1.78, 0);
    robotRoot.add(groundShadow);

    // Pre-compile shaders cleanly on GPU
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // ResizeObserver for crisp responsive sizing
    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(120, Math.floor(rect.width));
      const h = Math.max(120, Math.floor(rect.height));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(container);

    // Interaction state (bounce & spin on click/tap, head follows mouse/touch)
    let spinVelocity = 0;
    let spinAngle = 0;
    let bounceOffset = 0;
    let bounceVel = 0;
    let blinkTimer = 1.8;
    let blinkPhase = 0;

    bounceTriggerRef.current = () => {
      bounceVel = 3.6;
      spinVelocity = Math.PI * 2.2;
    };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ny = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
      pointerTargetRef.current.x = THREE.MathUtils.clamp(nx, -1.2, 1.2);
      pointerTargetRef.current.y = THREE.MathUtils.clamp(ny, -1.2, 1.2);
    };

    const handleTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!touch) return;
      const rect = container.getBoundingClientRect();
      const nx = ((touch.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ny = ((touch.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
      pointerTargetRef.current.x = THREE.MathUtils.clamp(nx, -1.2, 1.2);
      pointerTargetRef.current.y = THREE.MathUtils.clamp(ny, -1.2, 1.2);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });

    const reduceMq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let frameId = 0;
    let elapsed = 0;
    let lastNow = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const cancelFrame = () => {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      frameId = 0;
    };

    const renderStep = () => {
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;

      const reduced = Boolean(reduceMq?.matches);

      if (!reduced) {
        elapsed += dt;

        // Float body smoothly up and down
        const floatY = Math.sin(elapsed * 2.0) * 0.11;

        // Click/tap bounce & spin spring
        if (Math.abs(bounceVel) > 0.001 || Math.abs(bounceOffset) > 0.001) {
          bounceOffset += bounceVel * dt;
          bounceVel -= bounceOffset * 38 * dt;
          bounceVel *= Math.exp(-7 * dt);
          if (Math.abs(bounceVel) < 0.02 && Math.abs(bounceOffset) < 0.004) {
            bounceVel = 0;
            bounceOffset = 0;
          }
        }
        if (spinVelocity > 0.001) {
          spinAngle += spinVelocity * dt;
          spinVelocity *= Math.exp(-4.2 * dt);
          if (spinVelocity < 0.02) spinVelocity = 0;
        } else {
          spinAngle = THREE.MathUtils.damp(spinAngle, 0, 5, dt);
        }

        bodyPivot.position.y = floatY + Math.max(0, bounceOffset);
        bodyPivot.rotation.y = spinAngle + Math.sin(elapsed * 0.8) * 0.08;

        // Pulse hover ring & shadow inversely with hover height
        const ringPulse = 1 + Math.sin(elapsed * 3.0) * 0.05;
        hoverRing.scale.set(ringPulse, 1, ringPulse);
        hoverDiscEdge.scale.set(ringPulse, 1, ringPulse);
        groundShadow.scale.setScalar(1 - floatY * 0.65);

        // Head smoothly follows cursor/finger
        const targetYaw = pointerTargetRef.current.x * 0.36;
        const targetPitch = pointerTargetRef.current.y * 0.22;
        headGroup.rotation.y = THREE.MathUtils.damp(headGroup.rotation.y, targetYaw, 6, dt);
        headGroup.rotation.x = THREE.MathUtils.damp(headGroup.rotation.x, targetPitch, 6, dt);

        // Waving right hand + gentle left arm sway
        rightForearmGroup.rotation.z = Math.sin(elapsed * 4.4) * 0.28 - 0.1;
        leftArmGroup.rotation.z = Math.sin(elapsed * 1.8) * 0.06;

        // Periodic natural blink
        blinkTimer -= dt;
        if (blinkTimer <= 0 && blinkPhase <= 0) {
          blinkPhase = 1;
          blinkTimer = 2.8 + (Math.sin(elapsed * 3.7) * 0.5 + 0.5) * 2.2;
        }
        if (blinkPhase > 0) {
          blinkPhase = Math.max(0, blinkPhase - dt * 5.2);
          const eyeScaleY = 1.32 - Math.sin(blinkPhase * Math.PI) * 1.18;
          leftEye.scale.y = Math.max(0.1, eyeScaleY);
          rightEye.scale.y = Math.max(0.1, eyeScaleY);
        }
      } else {
        bodyPivot.position.y = 0;
        bodyPivot.rotation.y = 0;
        headGroup.rotation.set(0, 0, 0);
        rightForearmGroup.rotation.z = -0.1;
        leftEye.scale.y = 1.32;
        rightEye.scale.y = 1.32;
      }

      renderer.render(scene, camera);

      if (document.hidden || reduced) {
        return;
      }
      if (isSoftwareGl) {
        afterDraw(renderStep);
      } else {
        frameId = window.requestAnimationFrame(renderStep);
      }
    };

    const startLoop = () => {
      cancelFrame();
      lastNow = performance.now();
      renderStep();
    };

    startLoop();

    const onVisibilityChange = () => {
      if (document.hidden) {
        cancelFrame();
      } else {
        startLoop();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    reduceMq?.addEventListener?.('change', startLoop);

    return () => {
      cancelFrame();
      ro.disconnect();
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('touchmove', handleTouchMove);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reduceMq?.removeEventListener?.('change', startLoop);

      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const handleTapRobot = () => {
    bounceTriggerRef.current();
    if (!webglReady) {
      setFallbackBouncing(true);
      window.setTimeout(() => setFallbackBouncing(false), 360);
    }
  };

  return (
    <div
      data-testid="home-hero-robot-stage"
      className="relative mx-auto w-full max-w-[540px] h-[350px] sm:h-[435px] lg:h-[480px] flex items-center justify-center select-none"
    >
      {/* Subtle Concentric Orbital Rings behind robot */}
      <div className="home-robot-orbit-ring w-[220px] h-[220px] sm:w-[300px] sm:h-[300px]" />
      <div className="home-robot-orbit-ring w-[290px] h-[290px] sm:w-[395px] sm:h-[395px]" />

      {/* 3D Robot Canvas (or CSS fallback if WebGL unavailable) */}
      {webglReady ? (
        <div
          ref={mountRef}
          onClick={handleTapRobot}
          role="button"
          tabIndex={0}
          aria-label={isKm ? 'មនុស្សយន្ត AI អាចចុចដើម្បីលោត' : 'Interactive 3D AI Robot — click to bounce'}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleTapRobot();
            }
          }}
          className="relative z-10 w-[215px] h-[270px] sm:w-[295px] sm:h-[370px] lg:w-[325px] lg:h-[405px] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded-full"
        />
      ) : (
        <div className="relative z-10">
          <CssFallbackRobot onTap={handleTapRobot} bouncing={fallbackBouncing} />
        </div>
      )}

      {/* 6 Floating Glass Chips Around the Robot */}
      {FLOATING_CHIPS.map((chip) => (
        <Link
          key={chip.id}
          to={chip.to}
          style={{ animationDelay: chip.delay }}
          className={`home-glass-chip absolute z-20 ${chip.positionClass}`}
        >
          <span className={chip.accentClass}>{chip.icon}</span>
          <span>{isKm ? chip.labelKm : chip.labelEn}</span>
        </Link>
      ))}
    </div>
  );
}
