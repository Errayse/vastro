import * as THREE from "three";
import type { Biome } from "../data/biomes";
import { ABYSS_Y } from "../world/world";
import { shared } from "./materials";

const NOISE = `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for(int i=0;i<5;i++){ s += vn(p)*a; p = p*2.03 + 11.7; a *= 0.5; } return s; }`;

/** The dead star Vastro hangs over every island; `ignite` wakes its cracks. */
export class Sky {
  readonly group = new THREE.Group();
  private readonly dome: THREE.ShaderMaterial;
  private readonly clouds: THREE.ShaderMaterial;
  private readonly cloudMesh: THREE.Mesh;
  private readonly domeMesh: THREE.Mesh;
  ignite = 0;
  private shown = 0;

  constructor(b: Biome) {
    this.dome = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        uTime: shared.uTime, uSun: shared.uSunDir, uIgnite: { value: 0 },
        top: { value: new THREE.Color(b.skyTop) }, mid: { value: new THREE.Color(b.skyMid) }, low: { value: new THREE.Color(b.skyLow) },
        fogC: { value: new THREE.Color(b.fog) }, aur: { value: new THREE.Color(b.aurora) },
      },
      vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w * 0.99999; }`,
      fragmentShader: `
        varying vec3 vD; uniform float uTime, uIgnite; uniform vec3 uSun, top, mid, low, fogC, aur;
        ${NOISE}
        void main(){
          vec3 d = normalize(vD);
          float y = d.y;
          vec3 col = mix(low, mid, smoothstep(0.0, 0.26, y));
          col = mix(col, top, smoothstep(0.18, 0.75, y));
          // The same glow toward the star as in the fog, or far land would stand out against the sky behind it.
          float fogSun = pow(max(dot(d, uSun), 0.0), 5.0);
          col = mix(fogC * (1.0 + fogSun * 0.9) + vec3(0.16, 0.08, 0.02) * fogSun, col, smoothstep(-0.06, 0.12, y));
          vec2 sp = d.xz / (0.35 + abs(y));
          float neb = fbm(sp * 1.6 + 3.0);
          col += mid * pow(neb, 3.0) * 1.3 * smoothstep(0.0, 0.4, y);
          // stars
          vec2 g = vec2(atan(d.z, d.x) * 64.0, asin(clamp(y,-1.0,1.0)) * 64.0);
          vec2 id = floor(g); float r = h21(id);
          vec2 off = vec2(h21(id + 3.1), h21(id + 7.7)) * 0.7 + 0.15;
          float st = smoothstep(0.09, 0.0, length(fract(g) - off)) * step(0.86, r);
          col += st * (0.55 + 0.45 * sin(uTime * (1.0 + r * 3.0) + r * 90.0)) * smoothstep(0.02, 0.35, y) * 1.4;
          // aurora
          float band = fbm(vec2(sp.x * 0.7 + uTime * 0.015, sp.y * 0.7));
          float ribbon = smoothstep(0.075, 0.0, abs(band - 0.5 + 0.06 * sin(sp.x * 1.4 + uTime * 0.12)));
          float rays = 0.55 + 0.45 * vn(vec2(sp.x * 13.0 + sp.y * 5.0, uTime * 0.35));
          col += aur * ribbon * rays * smoothstep(0.08, 0.4, y) * smoothstep(1.0, 0.5, y) * 0.55;
          // the star
          vec3 u = normalize(cross(uSun, vec3(0.0, 1.0, 0.0)));
          vec3 v = cross(u, uSun);
          float front = dot(d, uSun);
          vec2 q = vec2(dot(d, u), dot(d, v)) / 0.19;
          float R = length(q);
          float halo = exp(-max(R - 1.0, 0.0) * 1.7) * step(0.0, front);
          vec3 fire = mix(vec3(1.0, 0.34, 0.1), vec3(1.0, 0.82, 0.45), uIgnite);
          col += fire * halo * (0.26 + 0.75 * uIgnite);
          if (front > 0.0 && R < 1.0) {
            float z = sqrt(1.0 - R * R);
            vec3 n = vec3(q, z);
            vec2 uvp = n.xy / (0.55 + z) * 2.2 + vec2(uTime * 0.004, 0.0);
            float c1 = abs(fbm(uvp * 1.5) - 0.47);
            float c2 = abs(fbm(uvp * 3.4 + 9.0) - 0.47);
            float crack = smoothstep(0.03 + 0.05 * uIgnite, 0.0, c1) + 0.55 * smoothstep(0.025 + 0.04 * uIgnite, 0.0, c2);
            vec3 crust = mix(top * 0.6, mid * 0.7, 0.35 + 0.5 * dot(n, normalize(vec3(-0.4, 0.6, 0.5)))) + fbm(uvp * 5.0) * 0.04;
            float pulse = 0.8 + 0.2 * sin(uTime * 0.9);
            vec3 body = crust + fire * crack * (0.8 + 2.4 * uIgnite) * pulse;
            body += fire * uIgnite * 0.8 * z;
            body += fire * pow(1.0 - z, 3.0) * (0.35 + uIgnite);
            col = mix(col, body, smoothstep(1.0, 0.985, R));
          }
          // broken ring in front of it
          if (front > 0.0) {
            vec2 e = mat2(0.94, 0.34, -0.34, 0.94) * q; e.y *= 5.2;
            float er = length(e);
            float ang = atan(e.y, e.x);
            float ring = smoothstep(1.45, 1.5, er) * smoothstep(2.15, 2.0, er);
            float gaps = step(0.36, vn(vec2(ang * 5.0, floor(er * 14.0)))) * (0.5 + 0.5 * vn(vec2(ang * 40.0, er * 30.0)));
            float hide = (R < 1.0 && e.y > 0.0) ? 0.0 : 1.0;
            col += mix(low, fire, 0.4 + 0.5 * uIgnite) * ring * gaps * hide * (0.4 + 0.5 * uIgnite);
          }
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.domeMesh = new THREE.Mesh(new THREE.SphereGeometry(600, 48, 32), this.dome);
    this.domeMesh.renderOrder = -10;
    this.domeMesh.frustumCulled = false;

    this.clouds = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uTime: shared.uTime, a: { value: new THREE.Color(b.fog) }, b: { value: new THREE.Color(b.skyLow) } },
      vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `
        varying vec3 vW; uniform float uTime; uniform vec3 a, b; ${NOISE}
        void main(){
          vec2 p = vW.xz * 0.012;
          float n = fbm(p + vec2(uTime * 0.012, uTime * 0.006) + fbm(p * 1.8 - uTime * 0.01) * 0.9);
          float d = length(vW.xz - cameraPosition.xz);
          vec3 c = mix(a * 0.75, b * 1.05, smoothstep(0.3, 0.75, n));
          float al = mix(0.75, 1.0, smoothstep(0.3, 0.6, n));
          c = mix(c, a, smoothstep(150.0, 480.0, d));
          gl_FragColor = vec4(c, al);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.cloudMesh = new THREE.Mesh(new THREE.CircleGeometry(590, 48).rotateX(-Math.PI / 2), this.clouds);
    this.cloudMesh.position.y = ABYSS_Y;
    this.group.add(this.domeMesh, this.cloudMesh);
  }

  update(cam: THREE.Vector3, dt: number) {
    this.domeMesh.position.copy(cam);
    this.cloudMesh.position.x = cam.x;
    this.cloudMesh.position.z = cam.z;
    this.shown += (this.ignite - this.shown) * (1 - Math.exp(-0.8 * dt));
    this.dome.uniforms.uIgnite.value = this.shown;
  }

  dispose() {
    this.domeMesh.geometry.dispose();
    this.cloudMesh.geometry.dispose();
    this.dome.dispose();
    this.clouds.dispose();
  }
}
