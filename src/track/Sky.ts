// Procedural gradient sky dome with sun disk, stars and an animated aurora (one draw call).
import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry, Vector3 } from 'three';
import type { LightingDef } from '../data/themes';

const vert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const frag = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uBottom;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uStars;
uniform float uAurora;
uniform float uSunDisk;
varying vec3 vDir;
float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 c = h > 0.0 ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.5)) : mix(uHorizon, uBottom, pow(clamp(-h, 0.0, 1.0), 0.35));
  float sd = max(dot(d, normalize(uSunDir)), 0.0);
  c += uSun * (pow(sd, 900.0) * 3.0 + pow(sd, 12.0) * 0.25) * uSunDisk;
  if (uStars > 0.0) {
    vec3 cell = floor(d * 260.0);
    float r = hash(cell);
    c += vec3(step(0.9975, r)) * smoothstep(0.02, 0.25, h) * (0.6 + 0.4 * sin(uTime * 2.0 + r * 50.0));
  }
  if (uAurora > 0.0) {
    float band = smoothstep(0.06, 0.22, h) * smoothstep(0.75, 0.3, h);
    float w = sin(d.x * 5.0 + uTime * 0.25 + sin(d.z * 3.0 + uTime * 0.15) * 2.2);
    float a = 0.5 + 0.5 * w;
    float curtain = pow(0.5 + 0.5 * sin(d.x * 40.0 + d.z * 25.0 + uTime * 0.6), 3.0);
    c += vec3(0.15, 1.0, 0.55) * a * band * (0.25 + 0.25 * curtain) * uAurora;
    c += vec3(0.55, 0.2, 0.95) * (1.0 - a) * band * 0.18 * uAurora;
  }
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

export class Sky {
  readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;

  constructor() {
    this.mat = new ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      side: BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTop: { value: new Color() },
        uHorizon: { value: new Color() },
        uBottom: { value: new Color() },
        uSun: { value: new Color() },
        uSunDir: { value: new Vector3(0, 1, 0) },
        uTime: { value: 0 },
        uStars: { value: 0 },
        uAurora: { value: 0 },
        uSunDisk: { value: 1 },
      },
    });
    this.mesh = new Mesh(new SphereGeometry(1000, 24, 12), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.name = 'sky';
  }

  apply(l: LightingDef, aurora: boolean): void {
    const u = this.mat.uniforms;
    (u.uTop.value as Color).setHex(l.skyTop);
    (u.uHorizon.value as Color).setHex(l.skyHorizon);
    (u.uBottom.value as Color).setHex(l.skyBottom);
    (u.uSun.value as Color).setHex(l.sun);
    (u.uSunDir.value as Vector3).set(l.sunDir[0], l.sunDir[1], l.sunDir[2]).normalize();
    u.uStars.value = l.stars ? 1 : 0;
    u.uAurora.value = aurora ? 1 : 0;
    u.uSunDisk.value = l.sunDisk ? 1 : 0;
  }

  update(time: number, camX: number, camY: number, camZ: number): void {
    this.mat.uniforms.uTime.value = time;
    this.mesh.position.set(camX, camY, camZ);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
