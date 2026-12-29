/**
 * One material for every plane. The quad is larger than the picture so that
 * the picture's edge can go soft with it when the plane leaves the focal
 * distance, and so the focus brackets have somewhere to be drawn.
 */

export const PLANE_VERT = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const PLANE_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uMap;
uniform vec2 uHalf;      // half size of the picture, world units
uniform vec2 uTex;       // texture size, px
uniform float uRadius;   // corner radius, world units
uniform float uBlur;     // defocus radius, world units
uniform float uDim;      // brightness
uniform float uAlpha;
uniform float uFocus;    // 0..1, draws the focus brackets
uniform float uSheen;    // position of the light sweep
uniform float uGlow;     // light the screen spills into the room
uniform vec3 uAccent;
uniform vec3 uRim;

varying vec2 vP;

float sdBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

// Interleaved gradient noise: rotates the tap pattern per pixel so the
// defocus reads as grain instead of rings.
float ign(vec2 c) {
  return fract(52.9829189 * fract(dot(c, vec2(0.06711056, 0.00583715))));
}

void main() {
  float d = sdBox(vP, uHalf, uRadius);
  float aa = max(fwidth(d), 1e-5);
  float edge = max(uBlur, aa);
  float cover = 1.0 - smoothstep(-edge, edge, d);

  // Focus brackets: four corners just outside the picture.
  float mark = 0.0;
  if (uFocus > 0.002) {
    float gap = uHalf.y * 0.055;
    float len = uHalf.y * 0.11;
    vec2 q = abs(vP) - (uHalf + gap);
    float t = aa * 1.1;
    float lx = (1.0 - smoothstep(t * 0.4, t, abs(q.x))) * step(-len, q.y) * step(q.y, t);
    float ly = (1.0 - smoothstep(t * 0.4, t, abs(q.y))) * step(-len, q.x) * step(q.x, t);
    mark = max(lx, ly) * uFocus;
  }

  // A screen is a lamp: it spills its own colour a little way into the dark.
  float fall = 1.0 - smoothstep(0.0, uHalf.y * 0.66, d);
  float glow = fall * fall * fall * uGlow * (1.0 - cover);

  if (cover < 0.003 && mark < 0.003 && glow < 0.003) discard;

  vec2 uv = vP / (2.0 * uHalf) + 0.5;
  vec2 r = uBlur / (2.0 * uHalf);

  vec2 tx = uv * uTex;
  vec2 dx = dFdx(tx);
  vec2 dy = dFdy(tx);
  float autoLod = 0.5 * log2(max(max(dot(dx, dx), dot(dy, dy)), 1e-8));
  float blurTexels = r.y * uTex.y;
  float lod = max(autoLod, log2(max(blurTexels * 0.5, 1.0)));

  vec3 col = vec3(0.0);
  if (blurTexels < 0.6) {
    // In focus: one honest sample.
    col = textureLod(uMap, uv, autoLod).rgb;
  } else {
    float rot = ign(gl_FragCoord.xy) * 6.2831853;
    for (int i = 0; i < TAPS; i++) {
      float fi = float(i);
      float rr = sqrt((fi + 0.5) / float(TAPS));
      float a = fi * 2.39996323 + rot;
      vec2 o = vec2(cos(a), sin(a)) * rr * r;
      col += textureLod(uMap, clamp(uv + o, 0.0, 1.0), lod).rgb;
    }
    col /= float(TAPS);
  }

  // A screen is never pure black: lift it a touch so dark captures still
  // read as objects against the room.
  col = col * 0.96 + vec3(0.012, 0.013, 0.016);

  // Light from above and a little in front: a bright top edge, a faint one
  // elsewhere, and a soft sweep that moves with the pointer.
  float sharp = 1.0 - smoothstep(0.0, uHalf.y * 0.05, uBlur);
  float rimW = max(aa * 1.6, uHalf.y * 0.006);
  float rim = smoothstep(-rimW, 0.0, d) * (1.0 - smoothstep(0.0, aa, d));
  float top = clamp(vP.y / uHalf.y * 0.5 + 0.5, 0.0, 1.0);
  col += uRim * rim * mix(0.05, 0.34, top * top) * mix(0.35, 1.0, sharp);

  float band = vP.x / uHalf.x * 0.62 + vP.y / uHalf.y * 0.38 - uSheen;
  col += vec3(1.0, 0.98, 0.95) * exp(-band * band * 5.0) * 0.03;

  // A soft plane is out-of-focus light, not a lamp: its highlights roll off
  // with a soft knee, so a light page or a white wall never reads as a pale
  // card behind the type. Dark captures sit under the knee and are untouched.
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
  float lum = dot(col, LUMA);
  float knee = 0.26;
  if (lum > knee) col *= mix((knee + (lum - knee) * 0.3) / lum, 1.0, sharp);

  col *= uDim;

  // The spill takes the picture's mean colour, held to a dim lamp: a light
  // texture (paper, a portrait on a bright wall) spills no more than a screen.
  vec3 mean = textureLod(uMap, clamp(mix(uv, vec2(0.5), 0.7), 0.0, 1.0), 8.0).rgb;
  vec3 spill = mean * 1.7 * min(1.0, 0.3 / max(dot(mean, LUMA) * 1.7, 1e-3));
  float a = cover + glow;
  col = (col * cover + spill * glow) / max(a, 1e-4);

  float alpha = min(a, 1.0) * uAlpha;
  col = mix(col, uAccent, mark);
  alpha = max(alpha, mark * uAlpha);

  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`;
