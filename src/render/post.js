// Post chain: HDR scene -> bloom -> tone map + sRGB (OutputPass) -> grade (display space) -> AA.
// Medium quality drops bloom and swaps SMAA for the single-pass FXAA.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

// Only HDR highlights bloom: the sun disc, its glare, torches and lava.
const BLOOM_STRENGTH = 0.2;
const BLOOM_RADIUS = 0.55;
const BLOOM_THRESHOLD = 1.1;

const GRADE_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uTexel;
uniform float uTime;
uniform float uUnderwater;
uniform float uDaylight;
varying vec2 vUv;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const float CONTRAST = 0.14;
const float SATURATION = 1.1;
const float NIGHT_SATURATION = 0.72;
const vec3 SHADOW_TINT = vec3(0.975, 1.0, 1.035);
const vec3 HIGHLIGHT_TINT = vec3(1.03, 1.0, 0.965);
const float VIGNETTE = 0.32;
const vec3 WATER_TINT = vec3(0.22, 0.52, 0.58);
const vec3 WATER_FLOOR = vec3(0.004, 0.02, 0.03);
const float WATER_BLUR = 3.0;
const float WATER_WOBBLE = 0.0025;

float ditherHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec3 underwater(vec2 uv) {
  vec2 wobble = vec2(sin(uv.y * 38.0 + uTime * 2.1), cos(uv.x * 33.0 + uTime * 1.7)) * WATER_WOBBLE;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7853982;
    sum += texture2D(tDiffuse, uv + wobble + vec2(cos(a), sin(a)) * uTexel * WATER_BLUR).rgb;
  }
  vec3 c = sum / 8.0;
  float l = dot(c, LUMA);
  return mix(vec3(l), c, 0.5) * WATER_TINT * 1.6 + WATER_FLOOR;
}

void main() {
  vec3 c = uUnderwater > 0.5 ? underwater(vUv) : texture2D(tDiffuse, vUv).rgb;
  float l = dot(c, LUMA);
  // Night vision is rod-dominated: colour drains out of dark scenes.
  c = mix(vec3(l), c, mix(NIGHT_SATURATION, SATURATION, uDaylight));
  c = clamp(c, 0.0, 1.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), CONTRAST);
  c *= mix(SHADOW_TINT, HIGHLIGHT_TINT, smoothstep(0.1, 0.8, l));
  vec2 d = vUv - 0.5;
  c *= 1.0 - VIGNETTE * dot(d, d) * 2.0;
  // Break up 8-bit banding in the sky gradients.
  c += (ditherHash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

function createGradeMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: GRADE_FRAG,
    uniforms: {
      tDiffuse: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uTime: uniforms.uTime,
      uUnderwater: uniforms.uUnderwater,
      uDaylight: uniforms.uDaylight,
    },
    depthTest: false,
    depthWrite: false,
  });
}

export class PostChain {
  constructor(renderer, scene, camera, uniforms) {
    this.renderer = renderer;
    this.composer = new EffectComposer(renderer);
    this.renderPass = new RenderPass(scene, camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD);
    this.output = new OutputPass();
    // A ShaderMaterial (not a shader object) so the pass shares the pipeline's uniforms instead of cloning them.
    this.grade = new ShaderPass(createGradeMaterial(uniforms));
    this.smaa = new SMAAPass();
    this.fxaa = new ShaderPass(FXAAShader);
  }

  configure(quality) {
    for (const pass of [...this.composer.passes]) this.composer.removePass(pass);
    const high = quality === 'high';
    this.composer.addPass(this.renderPass);
    if (high) this.composer.addPass(this.bloom);
    this.composer.addPass(this.output);
    this.composer.addPass(this.grade);
    this.composer.addPass(high ? this.smaa : this.fxaa);
  }

  setSize(width, height, pixelRatio) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    const w = width * pixelRatio;
    const h = height * pixelRatio;
    this.grade.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.fxaa.uniforms.resolution.value.set(1 / w, 1 / h);
  }

  render() {
    this.composer.render();
  }
}
