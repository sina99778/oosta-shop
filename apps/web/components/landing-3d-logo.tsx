"use client";

import type { PointerEvent } from "react";
import { useEffect, useRef, useState } from "react";
import type { Locale } from "@/lib/i18n";
import styles from "./landing-3d.module.css";

const VERTEX_SHADER = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Real-time WebGL SDF Raymarcher:
// Machined brushed-titanium Persian Cyber-Astrolabe rings + 3D Gyroid Neural Core
// with studio HDRI reflections, 5-tap AO, Schlick Fresnel & volumetric subsurface glow.
const FRAGMENT_SHADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uRes;
uniform float uTime;
uniform float uRx;
uniform float uRy;
uniform vec3 uLightDir;

varying vec2 vUv;

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

float sdSphere(vec3 p, float r) {
  return length(p) - r;
}

float sdOctahedron(vec3 p, float s) {
  p = abs(p);
  return (p.x + p.y + p.z - s) * 0.57735027;
}

// Precision chamfered rectangular-section ring (astrolabe gimbal)
float sdMachinedRing(vec3 p, float radius, float width, float thick, float bevel) {
  vec2 q = vec2(length(p.xz) - radius, p.y);
  vec2 d = abs(q) - vec2(width, thick);
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - bevel;
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float smax(float a, float b, float k) {
  return -smin(-a, -b, k);
}

// Returns vec4(dist, matId, auxDistHeart, auxDistInlay)
// matId: 0 = Brushed titanium, 1 = Glowing mint inlay, 2 = Obsidian gyroid lattice,
//        3 = Glowing neural energy heart, 4 = Faceted diamond nodes
vec4 mapScene(vec3 p) {
  // 1. Central 3D Gyroid Neural Core (slow counter-rotation)
  vec3 pg = p;
  pg.xz *= rot2(uTime * 0.18);
  pg.yz *= rot2(0.25);

  float outerCore = sdSphere(pg, 0.52);
  float gyroidRaw = abs(dot(sin(pg * 10.5), cos(pg.yzx * 10.5))) / 10.5 - 0.068;
  float gyroidShell = smax(outerCore, -gyroidRaw, 0.025);
  // Carve inner cavity so the glowing neural heart shines through the lattice
  float innerCavity = sdSphere(pg, 0.30);
  float gyroidDist = smax(gyroidShell, -innerCavity, 0.02);

  float pulse = 0.014 * sin(uTime * 2.6 + pg.y * 7.0);
  float heartDist = sdSphere(pg, 0.25 + pulse);

  // 2. Three interlocking precision-machined gyroscopic astrolabe rings
  // Outer Ring (tilted gimbal)
  vec3 p1 = p;
  p1.yz *= rot2(0.46 + sin(uTime * 0.35) * 0.08);
  p1.xz *= rot2(uTime * 0.22);
  float ang1 = atan(p1.z, p1.x);
  float notch1 = smoothstep(0.65, 0.95, cos(ang1 * 24.0)) * 0.0055;
  float ring1 = sdMachinedRing(p1, 1.04, 0.052, 0.024, 0.009) + notch1;
  float inlay1 = sdMachinedRing(p1, 1.04, 0.012, 0.027, 0.003);

  // Middle Ring
  vec3 p2 = p;
  p2.xy *= rot2(-0.62 + uTime * 0.28);
  p2.yz *= rot2(0.82);
  float ang2 = atan(p2.z, p2.x);
  float notch2 = smoothstep(0.68, 0.96, cos(ang2 * 18.0)) * 0.0045;
  float ring2 = sdMachinedRing(p2, 0.85, 0.042, 0.020, 0.008) + notch2;
  float inlay2 = sdMachinedRing(p2, 0.85, 0.010, 0.023, 0.0025);

  // Inner Ring
  vec3 p3 = p;
  p3.yz *= rot2(-0.78 - uTime * 0.34);
  p3.xy *= rot2(0.55);
  float ring3 = sdMachinedRing(p3, 0.67, 0.032, 0.017, 0.007);
  float inlay3 = sdMachinedRing(p3, 0.67, 0.008, 0.020, 0.002);

  // 3. Four precision octahedral data nodes orbiting the outer gimbal
  float nodes = 1e5;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float a = fi * 1.5707963 + uTime * 0.22;
    vec3 np = p1 - vec3(cos(a) * 1.04, 0.0, sin(a) * 1.04);
    np.xy *= rot2(uTime * 1.1 + fi);
    np.xz *= rot2(uTime * 0.8);
    nodes = min(nodes, sdOctahedron(np, 0.068));
  }

  float metalDist = min(ring1, min(ring2, ring3));
  float inlayDist = min(inlay1, min(inlay2, inlay3));

  float d = gyroidDist;
  float matId = 2.0;

  if (heartDist < d) {
    d = heartDist;
    matId = 3.0;
  }
  if (metalDist < d) {
    d = metalDist;
    matId = 0.0;
  }
  if (inlayDist < d) {
    d = inlayDist;
    matId = 1.0;
  }
  if (nodes < d) {
    d = nodes;
    matId = 4.0;
  }

  return vec4(d, matId, heartDist, inlayDist);
}

vec3 calcNormal(vec3 p) {
  vec2 e = vec2(0.0018, -0.0018);
  return normalize(
    e.xyy * mapScene(p + e.xyy).x +
    e.yyx * mapScene(p + e.yyx).x +
    e.yxy * mapScene(p + e.yxy).x +
    e.xxx * mapScene(p + e.xxx).x
  );
}

// 5-tap SDF Ambient Occlusion for grounded studio crevice depth
float calcAO(vec3 pos, vec3 nor) {
  float occ = 0.0;
  float sca = 1.0;
  for (int i = 0; i < 5; i++) {
    float h = 0.015 + 0.045 * float(i);
    float d = mapScene(pos + h * nor).x;
    occ += (h - d) * sca;
    sca *= 0.72;
  }
  return clamp(1.0 - 2.6 * occ, 0.12, 1.0);
}

// Procedural Cinema 4D Studio HDRI environment reflections
vec3 studioEnv(vec3 ref, vec3 lightDir) {
  vec3 navy = vec3(0.03, 0.07, 0.13);
  vec3 teal = vec3(0.212, 0.725, 0.776);
  vec3 mint = vec3(0.718, 0.925, 0.847);

  vec3 env = mix(navy, vec3(0.08, 0.16, 0.24), smoothstep(-0.5, 0.8, ref.y));

  // Overhead studio softbox strip
  float softbox = smoothstep(0.62, 0.86, ref.y) * smoothstep(0.55, 0.1, abs(ref.x));
  env += vec3(0.92, 0.98, 1.0) * softbox * 1.15;

  // Left cyan strip light & right mint rim strip
  float stripL = smoothstep(0.55, 0.92, -ref.x) * smoothstep(0.7, 0.0, abs(ref.y));
  float stripR = smoothstep(0.55, 0.92, ref.x) * smoothstep(0.7, 0.0, abs(ref.y - 0.15));
  env += teal * stripL * 0.95;
  env += mint * stripR * 0.85;

  // Sharp studio key highlight
  float keySpec = pow(max(dot(ref, lightDir), 0.0), 42.0);
  env += vec3(1.0, 0.98, 0.95) * keySpec * 1.35;

  return env;
}

void main() {
  float minDim = max(min(uRes.x, uRes.y), 1.0);
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / minDim * 2.0;

  vec3 roBase = vec3(0.0, 0.0, 3.35);
  vec3 rdBase = normalize(vec3(p, -2.25));

  // Rotate camera around the sculpture (inverse object rotation)
  mat2 rxMat = rot2(-uRx);
  mat2 ryMat = rot2(-uRy);

  vec3 ro = roBase;
  vec3 rd = rdBase;
  ro.yz *= rxMat;
  rd.yz *= rxMat;
  ro.xz *= ryMat;
  rd.xz *= ryMat;

  vec3 L = normalize(uLightDir);
  L.yz *= rxMat;
  L.xz *= ryMat;

  // Analytical bounding-sphere check (r = 1.38) for 60fps performance
  float b = dot(ro, rd);
  float c = dot(ro, ro) - 1.38 * 1.38;
  float disc = b * b - c;

  vec3 mint = vec3(0.718, 0.925, 0.847); // #b7ecd8
  vec3 teal = vec3(0.212, 0.725, 0.776); // #36b9c6

  if (disc < 0.0) {
    // Subtle outer volumetric aura around the astrolabe
    float radial = length(p);
    float aura = exp(-radial * 3.4) * 0.16;
    gl_FragColor = vec4(mix(teal, mint, 0.4), aura);
    return;
  }

  float sqrtDisc = sqrt(disc);
  float t = max(0.0, -b - sqrtDisc);
  float tMax = -b + sqrtDisc;

  float hit = 0.0;
  float matId = 0.0;
  float glowHeart = 0.0;
  float glowInlay = 0.0;
  vec3 pos = ro;

  for (int i = 0; i < 68; i++) {
    pos = ro + rd * t;
    vec4 res = mapScene(pos);
    float d = res.x;

    // Accumulate volumetric subsurface light from the neural heart & mint inlays
    glowHeart += exp(-max(res.z, 0.0) * 8.5) * 0.016;
    glowInlay += exp(-max(res.w, 0.0) * 26.0) * 0.008;

    if (d < 0.0018) {
      hit = 1.0;
      matId = res.y;
      break;
    }
    t += d * 0.72;
    if (t > tMax) break;
  }

  vec3 volCol = mix(teal, mint, 0.45) * glowHeart * 1.25 + mint * glowInlay * 0.85;

  if (hit < 0.5) {
    float alpha = clamp(max(volCol.r, max(volCol.g, volCol.b)), 0.0, 0.90);
    gl_FragColor = vec4(volCol / max(alpha, 0.001), alpha);
    return;
  }

  vec3 N = calcNormal(pos);
  vec3 V = normalize(-rd);
  vec3 R = reflect(-V, N);
  float ao = calcAO(pos, N);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);
  float NdotL = max(dot(N, L), 0.0);
  vec3 env = studioEnv(R, L);

  vec3 col = vec3(0.0);

  if (matId < 0.5) {
    // Brushed Dark Titanium Rings
    vec3 titanium = vec3(0.11, 0.17, 0.24);
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 64.0) * 1.1;
    col = titanium * (0.35 + 0.65 * NdotL) * ao;
    col += env * (0.42 + 0.58 * fresnel) * ao;
    col += mix(mint, vec3(1.0), 0.5) * spec * ao;
    col += teal * fresnel * 0.35;
  } else if (matId < 1.5) {
    // Glowing Mint/Cyan Inlay Grooves
    col = mix(teal, mint, 0.72) * (1.25 + 0.45 * sin(uTime * 2.5)) + env * 0.25;
  } else if (matId < 2.5) {
    // Obsidian-Crystal Gyroid Neural Lattice with internal subsurface teal glow
    vec3 obsidian = vec3(0.04, 0.09, 0.15);
    float coreDist = length(pos);
    float subsurface = exp(-max(coreDist - 0.25, 0.0) * 5.2);
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 96.0) * 1.35;
    col = obsidian * ao + env * (0.58 + 0.42 * fresnel) * ao;
    col += mix(teal, mint, 0.35) * subsurface * 0.95;
    col += vec3(0.95, 1.0, 1.0) * spec + mint * fresnel * 0.65;
  } else if (matId < 3.5) {
    // Inner Glowing Neural Energy Heart
    float wave = 0.5 + 0.5 * sin(pos.y * 16.0 - uTime * 3.5);
    col = mix(teal, mint, 0.45 + 0.45 * wave) * (1.45 + 0.45 * fresnel);
  } else {
    // Precision Faceted Diamond Data Nodes
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 90.0) * 1.4;
    col = mix(teal, mint, 0.55) * (0.45 + 0.55 * NdotL) + env * 0.7 + vec3(1.0) * spec + mint * fresnel * 0.8;
  }

  col += volCol * 0.65;

  // Soft filmic tone mapping so specular highlights never clip harshly
  col = (col * 1.15) / (col + 0.78);
  gl_FragColor = vec4(col, 1.0);
}
`;

function compileProgram(
  gl: WebGLRenderingContext,
  vsSource: string,
  fsSource: string,
): { program: WebGLProgram; vs: WebGLShader; fs: WebGLShader } | null {
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSource);
  const fs = compile(gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  return { program, vs, fs };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function Landing3DLogo({ locale }: { locale: Locale }) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const shadowRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [fallbackMode, setFallbackMode] = useState(false);

  const physicsRef = useRef({
    hovering: false,
    dragging: false,
    lastX: 0,
    lastY: 0,
    hoverRx: 0.24,
    hoverRyOffset: 0,
    baseRy: 0.35,
    rx: 0.24,
    ry: 0.35,
    velRx: 0,
    velRy: 0,
    lightX: 0.58,
    lightY: 0.72,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      premultipliedAlpha: false,
      powerPreference: "high-performance",
    });

    if (!gl) {
      setFallbackMode(true);
      return;
    }

    const prog = compileProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
    if (!prog) {
      setFallbackMode(true);
      return;
    }

    gl.useProgram(prog.program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const quadBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );

    const aPos = gl.getAttribLocation(prog.program, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog.program, "uRes");
    const uTime = gl.getUniformLocation(prog.program, "uTime");
    const uRx = gl.getUniformLocation(prog.program, "uRx");
    const uRy = gl.getUniformLocation(prog.program, "uRy");
    const uLightDir = gl.getUniformLocation(prog.program, "uLightDir");

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      // Cap DPR at 1.5 for crisp studio raymarching at steady 60fps
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.floor(rect.width * dpr));
      const h = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.uniform2f(uRes, w, h);
    };

    const drawScene = (timeSec: number) => {
      const p = physicsRef.current;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.uniform1f(uTime, timeSec);
      gl.uniform1f(uRx, p.rx);
      gl.uniform1f(uRy, p.ry);
      gl.uniform3f(uLightDir, p.lightX, p.lightY, 0.85);

      gl.drawArrays(gl.TRIANGLES, 0, 6);

      if (shadowRef.current) {
        const pulse = Math.sin(timeSec * 1.4) * 0.04;
        shadowRef.current.style.transform = `translateX(${(Math.sin(p.ry) * 10).toFixed(1)}px) scale(${(1 - pulse).toFixed(3)})`;
      }
    };

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reduced = motionQuery.matches;
    let rafId = 0;
    let start = performance.now();
    let prevNow = start;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - prevNow) / 1000));
      prevNow = now;
      const t = (now - start) / 1000;
      const p = physicsRef.current;

      if (!p.dragging) {
        p.baseRy += p.velRy + (p.hovering ? 0 : dt * 0.22);
        p.rx = clamp(p.rx + p.velRx, -1.15, 1.15);
        p.velRy *= 0.94;
        p.velRx *= 0.92;

        const speed = Math.abs(p.velRy) + Math.abs(p.velRx);
        const idleRx = 0.24 + Math.cos(t * 0.65) * 0.12;

        const targetRx = p.hovering ? p.hoverRx : idleRx;
        const targetRy = p.baseRy + (p.hovering ? p.hoverRyOffset : 0);

        if (speed < 0.008) {
          p.rx += (targetRx - p.rx) * 0.08;
          p.ry += (targetRy - p.ry) * 0.08;
        } else {
          p.ry += p.velRy;
        }
      }

      drawScene(t);
      rafId = requestAnimationFrame(tick);
    };

    const handleMotionChange = (e: MediaQueryListEvent) => {
      reduced = e.matches;
      cancelAnimationFrame(rafId);
      if (reduced) {
        physicsRef.current.rx = 0.24;
        physicsRef.current.ry = 0.38;
        drawScene(0.8);
      } else {
        start = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    resize();

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            resize();
            if (reduced) drawScene(0.8);
          })
        : null;
    if (observer && canvas.parentElement) {
      observer.observe(canvas.parentElement);
    }

    window.addEventListener("resize", resize, { passive: true });
    motionQuery.addEventListener("change", handleMotionChange);

    if (reduced) {
      physicsRef.current.rx = 0.24;
      physicsRef.current.ry = 0.38;
      drawScene(0.8);
    } else {
      start = performance.now();
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      motionQuery.removeEventListener("change", handleMotionChange);
      gl.deleteBuffer(quadBuffer);
      gl.deleteShader(prog.vs);
      gl.deleteShader(prog.fs);
      gl.deleteProgram(prog.program);
    };
  }, []);

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = physicsRef.current;
    if (p.dragging) {
      const dx = e.clientX - p.lastX;
      const dy = e.clientY - p.lastY;
      p.lastX = e.clientX;
      p.lastY = e.clientY;
      p.velRy = dx * 0.011;
      p.velRx = dy * 0.009;
      p.ry += p.velRy;
      p.baseRy = p.ry;
      p.rx = clamp(p.rx + p.velRx, -1.15, 1.15);
      return;
    }

    if (e.pointerType === "touch") return;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const nx = clamp((e.clientX - rect.left) / rect.width - 0.5, -0.5, 0.5) * 2;
    const ny = clamp((e.clientY - rect.top) / rect.height - 0.5, -0.5, 0.5) * 2;
    p.hovering = true;
    p.hoverRyOffset = nx * 0.55;
    p.hoverRx = 0.22 + ny * 0.38;
    p.lightX = 0.55 + nx * 0.7;
    p.lightY = 0.72 - ny * 0.55;
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const p = physicsRef.current;
    p.dragging = true;
    p.lastX = e.clientX;
    p.lastY = e.clientY;
    p.velRx = 0;
    p.velRy = 0;
    p.baseRy = p.ry;
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    const p = physicsRef.current;
    if (!p.dragging) return;
    p.dragging = false;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handlePointerLeave = () => {
    const p = physicsRef.current;
    if (!p.dragging) {
      p.hovering = false;
      p.lightX = 0.58;
      p.lightY = 0.72;
    }
  };

  const fa = locale === "fa";

  return (
    <div
      ref={stageRef}
      className={styles.logoStage}
      data-dragging={dragging ? "true" : undefined}
      onPointerMove={handlePointerMove}
      onPointerDown={handlePointerDown}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={handlePointerLeave}
      aria-label={fa ? "هسته عصبی و اسطرلاب سه‌بعدی اوستا" : "3D Oosta neural core & astrolabe"}
    >
      <div className={styles.logoAura} aria-hidden="true" />

      {fallbackMode ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src="/brand/oosta-hero-v1-640.webp"
          width={360}
          height={360}
          className={styles.logoFallbackImg}
          alt={
            fa
              ? "نشان اوستا ای‌آی؛ استاد ایرانی با مغز دیجیتال و مدارهای فیروزه‌ای"
              : "Oosta AI: a Persian master with a digital brain and turquoise circuits"
          }
        />
      ) : (
        <canvas ref={canvasRef} className={styles.logoCanvas} />
      )}

      <div ref={shadowRef} className={styles.logoShadow} aria-hidden="true" />

      <span className={styles.logoHint}>
        {fa ? "بکش و ۳۶۰ درجه بچرخان" : "Drag to spin 360°"}
      </span>
    </div>
  );
}
