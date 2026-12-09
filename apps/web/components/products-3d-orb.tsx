"use client";

import type { PointerEvent } from "react";
import { useEffect, useRef, useState } from "react";
import type { Locale } from "@/lib/i18n";
import styles from "./products-bento.module.css";

const VERTEX_SHADER = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Real-time WebGL1 SDF Raymarcher for Products Spotlight:
// Modular 2x2x2 brushed obsidian-titanium Quantum Vault Cube over a glowing
// structural sdBoxFrame cage & spinning diamond core, with 14-step soft shadows.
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

float sdRoundBox(vec3 p, vec3 b, float r) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

float sdBoxFrame(vec3 p, vec3 b, float e) {
  p = abs(p) - b;
  vec3 q = abs(p + e) - e;
  return min(
    min(
      length(max(vec3(p.x, q.y, q.z), 0.0)) + min(max(p.x, max(q.y, q.z)), 0.0),
      length(max(vec3(q.x, p.y, q.z), 0.0)) + min(max(q.x, max(p.y, q.z)), 0.0)
    ),
    length(max(vec3(q.x, q.y, p.z), 0.0)) + min(max(q.x, max(q.y, p.z)), 0.0)
  );
}

float sdOctahedron(vec3 p, float s) {
  p = abs(p);
  return (p.x + p.y + p.z - s) * 0.57735027;
}

// Returns vec4(dist, matId, coreDist, frameDist)
// matId: 0 = Brushed obsidian-titanium armor blocks, 1 = Spinning diamond crystal core,
//        2 = Floating beveled micro-cubes, 3 = Luminous structural frame
vec4 mapScene(vec3 p) {
  // Rhythmic breathing separation between the 8 modular chamfered armor blocks
  float breath = 0.030 * (0.5 + 0.5 * sin(uTime * 1.65));
  float offset = 0.285 + breath;

  // 8 symmetric sub-cubes around the origin
  vec3 q = abs(p) - vec3(offset);
  float blocks = sdRoundBox(q, vec3(0.215), 0.032);

  // Architectural cross-channels along block faces
  float grooveX = sdRoundBox(vec3(q.x, abs(q.y) - 0.135, q.z), vec3(0.26, 0.011, 0.26), 0.003);
  float grooveY = sdRoundBox(vec3(abs(q.x) - 0.135, q.y, q.z), vec3(0.011, 0.26, 0.26), 0.003);
  blocks = max(blocks, -min(grooveX, grooveY) * 0.48);

  // Luminous structural cage sitting inside the breathing seams
  float frame = sdBoxFrame(p, vec3(0.39 + breath * 0.35), 0.015);

  // Spinning faceted diamond crystal core inside the structural cage
  vec3 pc = p;
  pc.xz *= rot2(uTime * 0.65);
  pc.xy *= rot2(uTime * 0.38);
  float corePulse = 0.018 * sin(uTime * 2.5);
  float core = sdOctahedron(pc, 0.33 + corePulse);

  // 4 floating beveled micro-cubes orbiting near diagonal corners
  float micros = 1e5;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float a = fi * 1.5707963 + uTime * 0.38;
    float bob = sin(uTime * 1.8 + fi * 1.7) * 0.07;
    vec3 mp = p - vec3(cos(a) * 0.90, bob + (mod(fi, 2.0) - 0.5) * 0.44, sin(a) * 0.90);
    mp.xy *= rot2(uTime * 0.95 + fi);
    mp.xz *= rot2(uTime * 0.72 - fi);
    micros = min(micros, sdRoundBox(mp, vec3(0.052), 0.013));
  }

  float d = blocks;
  float matId = 0.0;
  if (frame < d) {
    d = frame;
    matId = 3.0;
  }
  if (core < d) {
    d = core;
    matId = 1.0;
  }
  if (micros < d) {
    d = micros;
    matId = 2.0;
  }

  return vec4(d, matId, core, frame);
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

// 5-tap SDF Ambient Occlusion for crisp shadows inside the modular cube seams
float calcAO(vec3 pos, vec3 nor) {
  float occ = 0.0;
  float sca = 1.0;
  for (int i = 0; i < 5; i++) {
    float h = 0.015 + 0.042 * float(i);
    float d = mapScene(pos + h * nor).x;
    occ += (h - d) * sca;
    sca *= 0.72;
  }
  return clamp(1.0 - 2.5 * occ, 0.14, 1.0);
}

// 14-step raymarched soft shadows for realistic 3D self-shadowing across armor seams
float calcSoftShadow(vec3 ro, vec3 rd) {
  float res = 1.0;
  float t = 0.03;
  for (int i = 0; i < 14; i++) {
    float h = mapScene(ro + rd * t).x;
    res = min(res, 10.0 * h / t);
    t += clamp(h, 0.02, 0.14);
    if (res < 0.02 || t > 1.35) break;
  }
  return clamp(res, 0.15, 1.0);
}

vec3 studioEnv(vec3 ref, vec3 lightDir) {
  vec3 navy = vec3(0.03, 0.07, 0.13);
  vec3 teal = vec3(0.212, 0.725, 0.776);
  vec3 mint = vec3(0.718, 0.925, 0.847);

  vec3 env = mix(navy, vec3(0.09, 0.18, 0.27), smoothstep(-0.5, 0.8, ref.y));
  float softbox = smoothstep(0.60, 0.88, ref.y) * smoothstep(0.58, 0.08, abs(ref.x));
  env += vec3(0.95, 1.0, 1.0) * softbox * 1.15;

  float stripL = smoothstep(0.52, 0.92, -ref.x) * smoothstep(0.72, 0.0, abs(ref.y));
  float stripR = smoothstep(0.52, 0.92, ref.x) * smoothstep(0.72, 0.0, abs(ref.y - 0.12));
  env += teal * stripL * 0.95 + mint * stripR * 0.88;

  float keySpec = pow(max(dot(ref, lightDir), 0.0), 46.0);
  env += vec3(1.0) * keySpec * 1.45;
  return env;
}

void main() {
  float minDim = max(min(uRes.x, uRes.y), 1.0);
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / minDim * 2.0;

  vec3 roBase = vec3(0.0, 0.0, 3.65);
  vec3 rdBase = normalize(vec3(p, -2.3));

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

  float b = dot(ro, rd);
  float c = dot(ro, ro) - 1.38 * 1.38;
  float disc = b * b - c;

  vec3 teal = vec3(0.212, 0.725, 0.776);
  vec3 mint = vec3(0.718, 0.925, 0.847);

  if (disc < 0.0) {
    float aura = exp(-length(p) * 3.3) * 0.16;
    gl_FragColor = vec4(mix(teal, mint, 0.45), aura);
    return;
  }

  float sqrtDisc = sqrt(disc);
  float t = max(0.0, -b - sqrtDisc);
  float tMax = -b + sqrtDisc;

  float hit = 0.0;
  float matId = 0.0;
  float coreGlow = 0.0;
  float frameGlow = 0.0;
  vec3 pos = ro;

  for (int i = 0; i < 66; i++) {
    pos = ro + rd * t;
    vec4 res = mapScene(pos);
    float d = res.x;
    coreGlow += exp(-max(res.z, 0.0) * 9.5) * 0.018;
    frameGlow += exp(-max(res.w, 0.0) * 26.0) * 0.008;
    if (d < 0.0018) {
      hit = 1.0;
      matId = res.y;
      break;
    }
    t += d * 0.74;
    if (t > tMax) break;
  }

  vec3 volCol = mix(teal, mint, 0.55) * coreGlow * 1.25 + mint * frameGlow * 0.9;

  if (hit < 0.5) {
    float alpha = clamp(max(volCol.r, max(volCol.g, volCol.b)), 0.0, 0.88);
    gl_FragColor = vec4(volCol / max(alpha, 0.001), alpha);
    return;
  }

  vec3 N = calcNormal(pos);
  vec3 V = normalize(-rd);
  vec3 R = reflect(-V, N);
  float ao = calcAO(pos, N);
  float shadow = calcSoftShadow(pos + N * 0.004, L);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
  float NdotL = max(dot(N, L), 0.0);
  vec3 env = studioEnv(R, L);
  vec3 H = normalize(L + V);

  vec3 col = vec3(0.0);

  if (matId < 0.5) {
    // Brushed obsidian-titanium modular blocks with anisotropic micro-grain & soft shadows
    float grain = 0.94 + 0.06 * sin(pos.y * 140.0 + pos.x * 40.0);
    vec3 obsidianMetal = vec3(0.08, 0.14, 0.21) * grain;
    float spec = pow(max(dot(N, H), 0.0), 84.0) * 1.35 * shadow;
    float innerLeak = exp(-max(length(pos) - 0.30, 0.0) * 6.0);
    col = obsidianMetal * (0.34 + 0.66 * NdotL * shadow) * ao;
    col += env * (0.48 + 0.52 * fresnel) * ao * (0.45 + 0.55 * shadow);
    col += mix(mint, vec3(1.0), 0.55) * spec * ao;
    col += mix(teal, mint, 0.5) * innerLeak * 0.75;
    col += teal * fresnel * 0.42;
  } else if (matId < 1.5) {
    // Spinning faceted diamond crystal core
    float wave = 0.5 + 0.5 * sin(pos.y * 18.0 - uTime * 3.6);
    float spec = pow(max(dot(N, H), 0.0), 110.0) * 1.5;
    col = mix(teal, mint, 0.52 + 0.42 * wave) * (1.35 + 0.45 * NdotL) + vec3(1.0) * spec + mint * fresnel * 0.85;
  } else if (matId < 2.5) {
    // Floating chamfered micro-cubes
    float spec = pow(max(dot(N, H), 0.0), 86.0) * 1.3;
    col = mix(teal, mint, 0.6) * (0.48 + 0.52 * NdotL * shadow) + env * 0.65 + vec3(1.0) * spec + mint * fresnel * 0.72;
  } else {
    // Luminous structural wireframe skeleton inside the seams
    float pulse = 0.5 + 0.5 * sin(uTime * 2.8 + pos.x * 6.0);
    col = mix(teal, mint, 0.65 + 0.3 * pulse) * (1.3 + 0.3 * fresnel);
  }

  col += volCol * 0.5;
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

export function Products3DOrb({ locale }: { locale: Locale }) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [fallbackMode, setFallbackMode] = useState(false);

  const physicsRef = useRef({
    hovering: false,
    dragging: false,
    lastX: 0,
    lastY: 0,
    hoverRx: 0.42,
    hoverRyOffset: 0,
    baseRy: 0.68,
    rx: 0.42,
    ry: 0.68,
    velRx: 0,
    velRy: 0,
    lightX: 0.56,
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
      gl.uniform3f(uLightDir, p.lightX, p.lightY, 0.86);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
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
        p.baseRy += p.velRy + (p.hovering ? 0 : dt * 0.24);
        p.rx = clamp(p.rx + p.velRx, -1.1, 1.1);
        p.velRy *= 0.94;
        p.velRx *= 0.92;

        const speed = Math.abs(p.velRy) + Math.abs(p.velRx);
        const idleRx = 0.42 + Math.cos(t * 0.65) * 0.12;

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
        physicsRef.current.rx = 0.42;
        physicsRef.current.ry = 0.68;
        drawScene(0.8);
      } else {
        start = performance.now();
        prevNow = start;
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
      physicsRef.current.rx = 0.42;
      physicsRef.current.ry = 0.68;
      drawScene(0.8);
    } else {
      start = performance.now();
      prevNow = start;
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
      p.rx = clamp(p.rx + p.velRx, -1.1, 1.1);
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
    p.hoverRx = 0.42 + ny * 0.35;
    p.lightX = 0.54 + nx * 0.7;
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
      p.lightX = 0.56;
      p.lightY = 0.72;
    }
  };

  const fa = locale === "fa";

  return (
    <div
      ref={stageRef}
      className={styles.orbInteractive}
      data-dragging={dragging ? "true" : undefined}
      onPointerMove={handlePointerMove}
      onPointerDown={handlePointerDown}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={handlePointerLeave}
      aria-label={fa ? "مکعب کوانتومی سه‌بعدی تعاملی" : "Interactive 3D quantum cube"}
    >
      {fallbackMode ? (
        <div className={styles.orbSphere} />
      ) : (
        <canvas ref={canvasRef} className={styles.orbCanvas} />
      )}
      <span className={styles.orbHint}>
        {fa ? "بکش و ۳۶۰ درجه بچرخان" : "Drag to spin 360°"}
      </span>
    </div>
  );
}
