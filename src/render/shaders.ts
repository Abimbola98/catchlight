/**
 * GLSL for the light tracer, the noise filter and the final picture.
 *
 * What stands between `#ifdef PLACE` and `#endif` is only for drawing people and lights over a picture of a real place.
 * The tracer made for one asks for it, and the photo on the Set side goes without.
 */

import { SEEN } from './seen.ts'

export const MAX_LIGHTS = 10
export const MAX_PANELS = 8
export const MAX_PEOPLE = 2

/** Material numbers shared with the mesh builders. */
export const M = {
  skin: 0, eye: 1, hair: 2, top: 3, trousers: 4, shoes: 5, brow: 6,
  metal: 10, nylon: 11, silver: 12, fabric: 13, wood: 14, body: 15, camera: 16,
  floor: 20, backdrop: 21, wall: 22, ground: 23, white: 24, silverBoard: 25, goldBoard: 26, black: 27,
  emit: 30,
} as const

/** The second person's own materials, skin to brow, come after everything else. */
export const SECOND = 32
export const COLORS = SECOND + M.brow + 1

export const VERT = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p*2.-1., 0., 1.); }`

export const TRACE = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
layout(location=0) out vec4 oColor;
layout(location=1) out vec4 oGeom;
layout(location=2) out vec4 oAlb;

uniform sampler2D uNodes, uTris, uPrev0, uPrev1, uPrev2;
uniform vec2 uRes;
uniform int uSample, uBounces;
uniform float uClamp;
uniform float uWork;         // plain light so an unlit set can still be seen

uniform vec3 uCamPos, uCamR, uCamU, uCamF;
uniform vec2 uCamTan;
uniform float uLens, uFocus;
uniform vec4 uAperture;      // blades (0 or >= 3), roundness, rotation, cat's-eye clipping

#define MAXF ${MAX_PEOPLE}
uniform int uFigs, uPropRoot;
uniform int uFigRoot[MAXF], uHair[MAXF]; // hair: 0 none, 1 short, 2 long
uniform vec3 uFigPos[MAXF], uFigLo[MAXF], uFigHi[MAXF];
uniform vec2 uFigRot[MAXF];
uniform float uFigScale[MAXF];
uniform vec4 uEye[2*MAXF];
uniform vec3 uGaze[MAXF];
uniform vec3 uHead[4*MAXF];  // origin, sitter's left, up, forward

#define MAXL ${MAX_LIGHTS}
uniform int uLights;
uniform vec4 uLPos[MAXL];   // centre, shape
uniform vec4 uLRight[MAXL]; // right, half width
uniform vec4 uLUp[MAXL];    // up, half height
uniform vec4 uLFwd[MAXL];   // forward, intensity 1 m away
uniform vec4 uLRgb[MAXL];   // colour, rim falloff
uniform vec4 uLSpread[MAXL];// type, p or hx, hy, s
uniform vec4 uLGrid[MAXL];  // tangent of cut-off, round?, back, chance of being picked

#define MAXP ${MAX_PANELS}
uniform int uPanels;
uniform vec4 uPPos[MAXP];   // centre, material
uniform vec4 uPRight[MAXP]; // right, half width
uniform vec4 uPUp[MAXP];    // up, half height
uniform float uPRound[MAXP];

uniform vec4 uBack;         // centre x, wall z, half width, height (0 = none)
uniform float uBackRun;
uniform vec4 uRoom;         // half width, z of back wall, z of front wall, height (0 = none)
uniform vec4 uCol[${COLORS}];      // colour and roughness by material

uniform float uOutdoor;
uniform vec4 uSun;          // direction, blur radius
uniform vec3 uSunE;         // light recorded facing the sun
uniform vec4 uSkyA;         // CIE sky a b c d
uniform vec2 uSkyB;         // e, scale
uniform vec3 uZenith, uHorizon;

const float PI = 3.14159265359;
const float RING = 0.36;

/* ---- random numbers ---- */
uvec3 gSeed;
uvec3 mixBits(uvec3 v){
  v = v*1664525u + 1013904223u;
  v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y;
  v ^= v >> 16u;
  v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y;
  return v;
}
vec3 rnd(){ gSeed = mixBits(gSeed); return min(vec3(gSeed)*(1./4294967296.), vec3(0.9999999)); }
/* An even spread over successive samples, shifted per pixel, so soft shadows settle quickly. */
vec2 even(int stream){
  vec3 h = vec3(mixBits(uvec3(uvec2(gl_FragCoord.xy), uint(stream)*7919u + 11u)))*(1./4294967296.);
  return min(fract(h.xy + float(uSample)*vec2(0.7548776662, 0.5698402910)), vec2(0.9999999));
}
/* XOR-scrambled 2D Sobol for aperture sampling: GLSL ES 3.00 safe and uncorrelated with R2 light streams. */
vec2 sobol2(uint n, uvec2 scram){
  uint x = 0u, y = 0u, vx = 0x80000000u, vy = 0x80000000u;
  for (int i = 0; i < 12; i++) {
    if (n == 0u) break;
    if ((n & 1u) != 0u) { x ^= vx; y ^= vy; }
    vx >>= 1u; vy ^= vy >> 1u;
    n >>= 1u;
  }
  return min(vec2(x ^ scram.x, y ^ scram.y)*(1./4294967296.), vec2(0.9999999));
}
/* Area-uniform Shirley-Chiu disk mapped to a rounded N-blade iris. */
vec2 sampleAperture(vec2 u){
  vec2 a = 2.*u - 1.;
  float r = 0., phi = 0.;
  if (a.x != 0. || a.y != 0.) {
    if (abs(a.x) > abs(a.y)) { r = a.x; phi = (PI*.25)*(a.y/a.x); }
    else { r = a.y; phi = (PI*.5) - (PI*.25)*(a.x/a.y); }
  }
  if (r < 0.) { r = -r; phi += PI; }
  vec2 pDisk = r*vec2(cos(phi), sin(phi));
  if (uAperture.x < 2.9 || uAperture.y >= .999) return pDisk;
  float blades = uAperture.x, halfA = PI/blades;
  float ang = phi - uAperture.z;
  float k = floor((ang + halfA)/(2.*halfA));
  float t = (ang - 2.*halfA*k)/halfA;
  float th = atan(t*tan(halfA));
  float rPoly = cos(halfA)/cos(th);
  float eq = sqrt(PI/(.5*blades*sin(2.*halfA)));
  float pAng = 2.*halfA*k + th + uAperture.z;
  vec2 pPoly = (r*rPoly*eq)*vec2(cos(pAng), sin(pAng));
  return mix(pPoly, pDisk, clamp(uAperture.y, 0., 1.));
}

/* ---- triangles ---- */
vec4 N(int i){ return texelFetch(uNodes, ivec2(i & 2047, i >> 11), 0); }
vec4 T(int i){ return texelFetch(uTris, ivec2(i & 2047, i >> 11), 0); }

void triTest(vec3 o, vec3 d, int i, inout float t, inout vec2 uv, inout int found){
  int b = i*4;
  vec3 e1 = T(b+1).xyz, e2 = T(b+2).xyz;
  vec3 p = cross(d, e2);
  float det = dot(e1, p);
  if (abs(det) < 1e-16) return;
  float inv = 1./det;
  vec3 s = o - T(b).xyz;
  float u = dot(s, p)*inv;
  if (u < 0. || u > 1.) return;
  vec3 q = cross(s, e1);
  float v = dot(d, q)*inv;
  if (v < 0. || u + v > 1.) return;
  float h = dot(e2, q)*inv;
  if (h > 1e-5 && h < t) { t = h; uv = vec2(u, v); found = i; }
}

int bvh(vec3 o, vec3 d, int root, bool any, inout float t, out vec2 uv){
  int found = -1;
  uv = vec2(0.);
  d += vec3(equal(d, vec3(0.)))*1e-9;
  vec3 inv = 1./d, oi = o*inv;
  int stack[40];
  int sp = 0, node = root;
  for (int guard = 0; guard < 1500; guard++) {
    int b = node*4;
    vec4 a = N(b), c = N(b+1), e = N(b+2), k = N(b+3);
    vec3 p0 = a.xyz*inv - oi, q0 = vec3(a.w, c.xy)*inv - oi;
    vec3 p1 = vec3(c.zw, e.x)*inv - oi, q1 = e.yzw*inv - oi;
    vec3 lo0 = min(p0, q0), hi0 = max(p0, q0), lo1 = min(p1, q1), hi1 = max(p1, q1);
    float n0 = max(max(lo0.x, lo0.y), max(lo0.z, 0.)), f0 = min(min(hi0.x, hi0.y), min(hi0.z, t));
    float n1 = max(max(lo1.x, lo1.y), max(lo1.z, 0.)), f1 = min(min(hi1.x, hi1.y), min(hi1.z, t));
    bool h0 = n0 <= f0, h1 = n1 <= f1;
    int i0 = int(k.x), i1 = int(k.y), c0 = int(k.z), c1 = int(k.w);
    if (h0 && c0 > 0) { for (int i = 0; i < c0; i++) triTest(o, d, i0+i, t, uv, found); h0 = false; }
    if (h1 && c1 > 0) { for (int i = 0; i < c1; i++) triTest(o, d, i1+i, t, uv, found); h1 = false; }
    if (any && found >= 0) return found;
    if (h0 && h1) {
      if (n0 < n1) { stack[sp++] = i1; node = i0; } else { stack[sp++] = i0; node = i1; }
      if (sp > 39) return found;
    }
    else if (h0) node = i0;
    else if (h1) node = i1;
    else { if (sp == 0) break; node = stack[--sp]; }
  }
  return found;
}

vec3 unpackN(float f){
  float a = floor(f/4096.);
  vec2 e = vec2(a, f - a*4096.)/4095.*2. - 1.;
  vec3 n = vec3(e, 1. - abs(e.x) - abs(e.y));
  if (n.z < 0.) n.xy = (1. - abs(n.yx))*vec2(n.x >= 0. ? 1. : -1., n.y >= 0. ? 1. : -1.);
  return normalize(n);
}

struct Hit { float t; vec3 n; vec3 g; int mat; float tint; vec3 q; int id; int who; };

vec3 toFig(vec3 v, int w){ vec2 r = uFigRot[w]; return vec3(r.x*v.x - r.y*v.z, v.y, r.y*v.x + r.x*v.z); }
vec3 fromFig(vec3 v, int w){ vec2 r = uFigRot[w]; return vec3(r.x*v.x + r.y*v.z, v.y, -r.y*v.x + r.x*v.z); }

bool boxHit(vec3 o, vec3 inv, vec3 lo, vec3 hi, float t){
  vec3 a = (lo - o)*inv, b = (hi - o)*inv, mn = min(a, b), mx = max(a, b);
  return max(max(mn.x, mn.y), max(mn.z, 0.)) <= min(min(mx.x, mx.y), min(mx.z, t));
}

void triInfo(int i, vec2 uv, inout Hit h){
  int b = i*4;
  vec4 k = T(b+3), v0 = T(b);
  h.g = normalize(cross(T(b+1).xyz, T(b+2).xyz));
  h.n = normalize(unpackN(k.x)*(1.-uv.x-uv.y) + unpackN(k.y)*uv.x + unpackN(k.z)*uv.y);
  if (dot(h.g, h.n) < 0.) h.g = -h.g;
  h.mat = int(v0.w + .5);
  float r = floor(k.w/65536.), g = floor((k.w - r*65536.)/256.), bl = k.w - r*65536. - g*256.;
  h.tint = dot(vec3(r, g, bl), vec3(1.-uv.x-uv.y, uv.x, uv.y))/255.;
}

/* ---- flat things: emitters, boards, backdrop, room ---- */
bool inShape(int shape, vec2 q){
  if (shape == 0) return max(abs(q.x), abs(q.y)) <= 1.;
  if (shape == 2) { vec2 a = abs(q); return max(max(a.x, a.y), (a.x + a.y)*.70710678) <= 1.; }
  return dot(q, q) <= 1.;
}

bool lightFace(int i, vec3 o, vec3 d, float tMax, out float t){
  vec3 c = uLPos[i].xyz;
  int shape = int(uLPos[i].w + .5);
  if (shape == 4) {
    vec3 oc = o - c;
    float b = dot(oc, d), r = uLRight[i].w, q = b*b - dot(oc, oc) + r*r;
    if (q < 0.) return false;
    t = -b - sqrt(q);
    return t > 1e-4 && t < tMax;
  }
  vec3 f = uLFwd[i].xyz;
  float dn = dot(d, f);
  if (abs(dn) < 1e-6) return false;
  t = dot(c - o, f)/dn;
  if (t < 1e-4 || t > tMax) return false;
  vec3 p = o + d*t - c;
  return inShape(shape, vec2(dot(p, uLRight[i].xyz)/uLRight[i].w, dot(p, uLUp[i].xyz)/uLUp[i].w));
}

bool panelHit(int i, vec3 o, vec3 d, float tMax, out float t){
  vec3 c = uPPos[i].xyz, n = cross(uPRight[i].xyz, uPUp[i].xyz);
  float dn = dot(d, n);
  if (abs(dn) < 1e-6) return false;
  t = dot(c - o, n)/dn;
  if (t < 1e-4 || t > tMax) return false;
  vec3 p = o + d*t - c;
  vec2 q = vec2(dot(p, uPRight[i].xyz)/uPRight[i].w, dot(p, uPUp[i].xyz)/uPUp[i].w);
  return uPRound[i] > .5 ? dot(q, q) <= 1. : max(abs(q.x), abs(q.y)) <= 1.;
}

/* Paper sweep: down the wall, round a curve, out along the floor. */
bool sweepHit(vec3 o, vec3 d, float tMax, out float t, out vec3 n){
  n = vec3(0., 0., 1.); t = tMax;
  if (uBack.w <= 0.) return false;
  const float r = .55;
  float best = tMax; bool hit = false;
  if (abs(d.z) > 1e-6) {
    float s = (uBack.y - o.z)/d.z; vec3 p = o + d*s;
    if (s > 1e-4 && s < best && abs(p.x - uBack.x) < uBack.z && p.y >= r && p.y < uBack.w) { best = s; n = vec3(0., 0., 1.); hit = true; }
  }
  if (abs(d.y) > 1e-6) {
    float s = (.004 - o.y)/d.y; vec3 p = o + d*s;
    if (s > 1e-4 && s < best && abs(p.x - uBack.x) < uBack.z && p.z >= uBack.y + r && p.z < uBack.y + uBackRun) { best = s; n = vec3(0., 1., 0.); hit = true; }
  }
  vec2 oc = vec2(o.y - r, o.z - uBack.y - r), dd = d.yz;
  float a = dot(dd, dd), b = dot(oc, dd), c = dot(oc, oc) - r*r, q = b*b - a*c;
  if (q > 0. && a > 1e-9) {
    q = sqrt(q);
    for (int k = 0; k < 2; k++) {
      float s = (-b + (k == 0 ? -q : q))/a;
      vec3 p = o + d*s;
      if (s > 1e-4 && s < best && abs(p.x - uBack.x) < uBack.z && p.y < r && p.z < uBack.y + r) {
        best = s; n = normalize(vec3(0., r - p.y, uBack.y + r - p.z)); hit = true;
      }
    }
  }
  t = best;
  if (dot(n, d) > 0.) n = -n;
  return hit;
}

float ball(vec3 o, vec3 d, vec4 s){
  vec3 oc = o - s.xyz;
  float a = dot(d, d), b = dot(oc, d), q = b*b - a*(dot(oc, oc) - s.w*s.w);
  if (q < 0.) return -1.;
  return (-b - sqrt(q))/a;
}

Hit trace(vec3 o, vec3 d, bool camera){
  Hit h;
  h.t = 1e6; h.mat = -1; h.tint = 0.; h.id = -1; h.who = 0; h.n = h.g = vec3(0., 1., 0.); h.q = vec3(0.);
  float t; vec3 n;

#ifdef PLACE
  if (!camera) // what the lens itself sees is the place's own ground
#endif
  if (d.y < -1e-6) {
    t = -o.y/d.y;
    if (t > 1e-4 && t < h.t) { h.t = t; h.mat = uOutdoor > .5 ? ${M.ground} : ${M.floor}; h.n = h.g = vec3(0., 1., 0.); }
  }
  if (uRoom.w > 0.) {
    vec3 lo = vec3(-uRoom.x, 0., uRoom.y), hi = vec3(uRoom.x, uRoom.w, uRoom.z);
    for (int a = 0; a < 3; a++) {
      if (abs(d[a]) < 1e-7) continue;
      float s = ((d[a] > 0. ? hi[a] : lo[a]) - o[a])/d[a];
      if (a == 1 && d.y < 0.) continue;
      // The camera can look in from outside through the near wall.
      bool inside = all(greaterThan(o, lo - .001)) && all(lessThan(o, hi + .001));
      if (inside && s > 1e-4 && s < h.t) { h.t = s; h.mat = ${M.wall}; n = vec3(0.); n[a] = d[a] > 0. ? -1. : 1.; h.n = h.g = n; }
    }
  }
  if (sweepHit(o, d, h.t, t, n)) { h.t = t; h.mat = ${M.backdrop}; h.n = h.g = n; }
  for (int i = 0; i < uPanels; i++) if (panelHit(i, o, d, h.t, t)) {
    h.t = t; h.mat = int(uPPos[i].w + .5); n = cross(uPRight[i].xyz, uPUp[i].xyz); h.n = h.g = dot(n, d) > 0. ? -n : n;
  }
  for (int i = 0; i < uLights; i++) if (lightFace(i, o, d, h.t, t)) { h.t = t; h.mat = ${M.emit}; h.id = i; h.n = h.g = -d; }

  vec2 uv;
  for (int w = 0; w < uFigs; w++) {
    vec3 lo = toFig(o - uFigPos[w], w)/uFigScale[w], ld = toFig(d, w)/uFigScale[w];
    if (boxHit(lo, 1./(ld + 1e-9), uFigLo[w], uFigHi[w], h.t)) {
      t = h.t;
      int f = bvh(lo, ld, uFigRoot[w], false, t, uv);
      if (f >= 0) {
        h.t = t; h.who = w; triInfo(f, uv, h);
        h.q = lo + ld*t;
        h.n = fromFig(h.n, w); h.g = fromFig(h.g, w);
      }
      if (camera) for (int e = 0; e < 2; e++) {
        // eyeball, then the bulge of the cornea in front of it
        for (int c = 0; c < 2; c++) {
          vec4 s = uEye[2*w + e];
          if (c == 1) s = vec4(s.xyz + uGaze[w]*.0047, .0079);
          float k = ball(lo, ld, s);
          if (k > 1e-4 && k < h.t) {
            vec3 q = lo + ld*k;
            h.t = k; h.mat = ${M.eye}; h.id = 2*w + e; h.who = w; h.q = q;
            h.n = h.g = fromFig(normalize(q - s.xyz), w);
            h.tint = float(c);
          }
        }
      }
    }
  }
  if (uPropRoot >= 0) {
    t = h.t;
    int f = bvh(o, d, uPropRoot, false, t, uv);
    if (f >= 0) { h.t = t; h.who = 0; triInfo(f, uv, h); h.q = o + d*t; if (dot(h.n, d) > 0.) h.n = -h.n; if (dot(h.g, d) > 0.) h.g = -h.g; }
  }
  return h;
}

bool blocked(vec3 o, vec3 d, float tMax, int skip){
  float t = tMax; vec2 uv; vec3 n;
  for (int w = 0; w < uFigs; w++) {
    vec3 lo = toFig(o - uFigPos[w], w)/uFigScale[w], ld = toFig(d, w)/uFigScale[w];
    if (boxHit(lo, 1./(ld + 1e-9), uFigLo[w], uFigHi[w], t) && bvh(lo, ld, uFigRoot[w], true, t, uv) >= 0) return true;
  }
  if (uPropRoot >= 0 && bvh(o, d, uPropRoot, true, t, uv) >= 0) return true;
  for (int i = 0; i < uPanels; i++) if (panelHit(i, o, d, tMax, t)) return true;
  for (int i = 0; i < uLights; i++) if (i != skip && lightFace(i, o, d, tMax, t)) return true;
  return sweepHit(o, d, tMax, t, n);
}

/* ---- light sources (matches src/engine/emitter.ts) ---- */
float spread(int i, vec3 d){
  vec4 s = uLSpread[i], g = uLGrid[i];
  float c = dot(d, uLFwd[i].xyz);
  if (s.x > 1.5) return c > -.75 ? 1. : max(0., (c + 1.)/.25);
  if (c <= 0.) return s.x < .5 && g.z > 0. ? g.z*pow(-c, s.y) : 0.;
  float f, x = dot(d, uLRight[i].xyz), y = dot(d, uLUp[i].xyz);
  if (s.x < .5) f = pow(c, s.y);
  else {
    float th = degrees(acos(min(1., c))), m = max(length(vec2(x, y)), 1e-6);
    f = exp(-.69314718*pow(th*length(vec2(x/m/s.y, y/m/s.z)), s.w));
  }
  if (g.x > 0.) {
    vec2 q = abs(vec2(x, y))/c/g.x;
    f *= g.y > .5 ? pow(max(0., 1. - length(q)), 1.4) : max(0., 1. - q.x)*max(0., 1. - q.y);
  }
  return f;
}

float faceWeight(int i, int shape, vec2 q){
  float edge = uLRgb[i].w;
  if (edge <= 0. || shape == 4) return 1.;
  float mean = shape == 0 ? 1./3. : shape == 3 ? (1. + RING*RING)*.5 : .5;
  float r2 = shape == 0 ? dot(q, q)*.5 : dot(q, q);
  return (1. - edge*r2)/(1. - edge*mean);
}

vec2 samplePoint(int shape, vec2 u){
  if (shape == 0) return u*2. - 1.;
  if (shape == 2) {
    float t = u.x*8., k = min(7., floor(t)), a = sqrt(t - k), p0 = (k + .5)*PI*.25, p1 = (k + 1.5)*PI*.25;
    return (a*(1. - u.y)*vec2(cos(p0), sin(p0)) + a*u.y*vec2(cos(p1), sin(p1)))*1.0823922;
  }
  float r0 = shape == 3 ? RING : 0.;
  return sqrt(r0*r0 + (1. - r0*r0)*u.x)*vec2(cos(2.*PI*u.y), sin(2.*PI*u.y));
}

float faceArea(int i, int shape){
  float a = uLRight[i].w*uLUp[i].w;
  return shape == 0 ? 4.*a : shape == 2 ? 3.3137085*a : shape == 3 ? PI*(1. - RING*RING)*a : PI*a;
}

/* How bright the light itself looks from direction v (towards the viewer). */
vec3 glow(int i, vec3 p, vec3 v){
  int shape = int(uLPos[i].w + .5);
  float f = spread(i, v), c = shape == 4 ? 1. : max(.08, abs(dot(v, uLFwd[i].xyz)));
  vec3 r = p - uLPos[i].xyz;
  vec2 q = vec2(dot(r, uLRight[i].xyz)/uLRight[i].w, dot(r, uLUp[i].xyz)/uLUp[i].w);
  float w = faceWeight(i, shape, q);
  if (shape == 3 && dot(q, q) < RING*RING) w *= .06;
  return uLRgb[i].rgb*uLFwd[i].w*f*w/(faceArea(i, shape)*c);
}

/* ---- surfaces ---- */
struct Surf { vec3 alb; float rough; float spec; vec3 wrap; float eps; int kind; float jit; vec3 flow; };

float hash1(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7)))*43758.5453); }
float vnoise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f);
  return mix(mix(mix(hash1(i), hash1(i+vec3(1,0,0)), f.x), mix(hash1(i+vec3(0,1,0)), hash1(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash1(i+vec3(0,0,1)), hash1(i+vec3(1,0,1)), f.x), mix(hash1(i+vec3(0,1,1)), hash1(i+vec3(1,1,1)), f.x), f.y), f.z);
}

/** 1 below a, 0 above b. A smoothstep with its edges swapped is undefined, and some graphics cards take that literally. */
float fade(float a, float b, float x){ return 1. - smoothstep(a, b, x); }
/** To the fifth, for reflections. Rounding can take x a hair below nought, where pow gives no answer. */
float fifth(float x){ float q = x*x; return q*q*x; }

Surf surface(Hit h, vec3 p, vec3 d){
  Surf s;
  int w = h.who, own = ${SECOND}*w; // whose face this is, and where their colours start
  vec4 c = uCol[own + h.mat];
  s.alb = c.rgb; s.rough = c.w; s.spec = .04; s.wrap = vec3(0.); s.eps = 4e-4; s.kind = 0; s.jit = 0.; s.flow = vec3(0.);
  if (h.mat == ${M.skin}) {
    float lip = max(0., h.tint - .5)*2., flush = h.tint < .5 ? h.tint*2. : 0.;
    float mottle = vnoise(h.q*190.)*.6 + vnoise(h.q*620.)*.4;
    s.alb *= .95 + .1*mottle;
    s.alb *= mix(vec3(1.), vec3(1.05, .84, .82), flush);
    s.alb = mix(s.alb, pow(c.rgb, vec3(1.05))*vec3(.92, .52, .56), lip*.85);
    s.rough = mix(.47, .33, lip); s.spec = .028;
    int k = 4*w;
    vec3 r = h.q - uHead[k], f = vec3(dot(r, uHead[k+1]), dot(r, uHead[k+2]), dot(r, uHead[k+3]))*100.; // centimetres on the face
    if (f.y > -9. && f.z > -3.) {
      float ax = abs(f.x), side = sign(f.x);
      vec3 hair = uCol[own + ${M.brow}].rgb;
      // Eyebrows, hair by hair: upright by the nose, sweeping flat towards the temple
      float t = clamp((ax - 1.2)/3.9, 0., 1.), mid = 2.1 + .6*sin(t*2.35) - .5*t*t, wide = mix(.42, .13, pow(t, 1.3));
      float lean = mix(1.25, .12, smoothstep(0., .45, t));
      vec2 st = vec2(ax*sin(lean) - (f.y - mid)*cos(lean), ax*cos(lean) + (f.y - mid)*sin(lean));
      float strand = vnoise(vec3(st.x*13., st.y*1.3, side*4. + 9.))*.65 + vnoise(vec3(st.x*29., st.y*2.4, side*7.))*.35;
      float brow = fade(wide*.25, wide*1.45, abs(f.y - mid))*smoothstep(.95, 1.75, ax)*fade(4.3, 5.35, ax)*step(4., f.z);
      s.alb = mix(s.alb, hair, clamp(brow*(.62 + strand*.95) - .06, 0., .95));
      // The hairline thins out over the skin
      if (uHair[w] == 1) {
        float temple = max(0., ax - 3.), above = f.y - (7.4 + .93*(f.z - 7.4) - .05*temple*temple*smoothstep(0., 6., f.z));
        float root = vnoise(vec3(f.x*9., f.y*3. - f.z*3., 2.))*.6 + vnoise(vec3(f.x*21., f.y*6. - f.z*6., 5.))*.4;
        s.alb = mix(s.alb, hair, smoothstep(-.85, .35, above + (root - .5)*.9)*.9*fade(6.7, 7.2, ax));
      }
      // The line where the lips meet
      float off = (f.y + 6.5 - .07*cos(ax*2.4) + .02*ax*ax)/.055, line = exp(-off*off)*fade(1.7, 2.45, ax)*step(5., f.z);
      s.alb *= 1. - .62*line;
    }
    s.wrap = vec3(.2, .07, .035); s.eps = 1.3e-3;
  } else if (h.mat == ${M.eye}) {
    vec3 e = uEye[h.id].xyz, q = h.q, gaze = uGaze[w];
    if (h.tint > .5) { // look through the cornea to the iris behind it
      vec3 ld = normalize(toFig(d, w));
      ld = normalize(mix(ld, -gaze, .28));
      q += ld*((dot(e + gaze*.0104 - q, gaze))/min(-.2, dot(ld, gaze)));
    }
    vec3 r = q - e; float along = dot(r, gaze); vec3 side = r - gaze*along;
    float rad = length(side)*1000.;
    vec3 white = vec3(.62, .57, .54);
    white = mix(white, vec3(.55, .36, .32), smoothstep(8., 12.5, rad)*.5);
    float ang = atan(side.y, dot(side, normalize(cross(gaze, vec3(0., 1., 0.)))));
    float fib = .75 + .5*vnoise(vec3(ang*9., rad*.5, float(h.id)));
    vec3 iris = c.rgb*fib*mix(1.35, .55, smoothstep(3., 5.7, rad));
    iris = mix(vec3(.004), iris, smoothstep(1.75, 2.1, rad));
    s.alb = along > 0. ? mix(iris, white, smoothstep(5.5, 6.2, rad)) : white;
    s.rough = .5; s.spec = 0.; s.kind = 1; s.eps = 1.5e-3;
  } else if (h.mat == ${M.hair} || h.mat == ${M.brow}) {
    s.kind = h.mat == ${M.hair} ? 2 : 0; s.spec = .03; s.eps = 1.2e-3;
    vec3 flow = uHair[w] == 2 ? vec3(0., -1., 0.) : vec3(.35, -.35, -1.);
    s.flow = fromFig(flow, w);
    flow = normalize(flow);
    vec3 a1 = normalize(cross(flow, vec3(.2, .9, .3))), a2 = cross(flow, a1);
    vec3 at = vec3(dot(h.q, a1)*1100., dot(h.q, a2)*1100., dot(h.q, flow)*26.);
    float strand = vnoise(at)*.6 + vnoise(at*vec3(2.3, 2.3, 1.4) + 5.)*.4;
    s.alb *= .62 + .76*strand;
    s.jit = (strand - .5)*.42;
  } else if (h.mat == ${M.silver} || h.mat == ${M.silverBoard} || h.mat == ${M.goldBoard}) {
    s.kind = 3; s.spec = 1.;
  } else if (h.mat == ${M.top} || h.mat == ${M.trousers}) {
    s.spec = .02; s.eps = 1e-3;
    s.alb *= .93 + .14*vnoise(h.q*420.);
  } else if (h.mat == ${M.backdrop}) s.spec = .0;
  else if (h.mat == ${M.ground}) {
    float far = exp(-h.t*.02);
    s.alb *= mix(1., .72 + .56*(vnoise(p*7.)*.5 + vnoise(p*31.)*.5), far);
    s.spec = 0.;
  }
  return s;
}

/* Light leaving towards v for light arriving from l, including the cosine. */
vec3 shade(Surf s, vec3 n, vec3 v, vec3 l){
  float nl = dot(n, l), nv = max(dot(n, v), 1e-3);
  vec3 c = max(vec3(0.), (vec3(nl) + s.wrap)/(1. + s.wrap)), out_ = vec3(0.);
  if (s.kind != 3) out_ = s.alb*c/PI;
  if (s.kind == 2) {
    vec3 tg = normalize(s.flow - n*dot(s.flow, n) + 1e-4), hv = normalize(l + v);
    float a = dot(tg, hv - n*(.12 + s.jit)), b = dot(tg, hv + n*(.1 - s.jit)), vis = smoothstep(-.15, .35, nl);
    return s.alb*max(0., nl*.7 + .3*vis)/PI*.6 + vis*(vec3(.022)*pow(max(0., 1. - a*a), 60.) + (s.alb + .01)*.3*pow(max(0., 1. - b*b), 14.));
  }
  if (nl <= 0. || s.spec <= 0.) return out_;
  vec3 hv = normalize(l + v);
  float a = s.rough*s.rough, a2 = a*a, nh = max(dot(n, hv), 0.), vh = max(dot(v, hv), 0.);
  float dd = nh*nh*(a2 - 1.) + 1., D = a2/(PI*dd*dd), k = a*.5;
  float G = 1./((nl*(1. - k) + k)*(nv*(1. - k) + k)*4.);
  float F5 = fifth(1. - vh);
  vec3 F = s.kind == 3 ? s.alb : vec3(s.spec + (1. - s.spec)*F5);
  return out_ + F*(D*G*nl);
}

vec3 fromLight(int i, vec3 p, vec3 n, vec3 v, Surf s, vec2 u){
  int shape = int(uLPos[i].w + .5);
  vec3 x; float w = 1.;
  if (shape == 4) {
    float z = 1. - 2.*u.x, r = sqrt(max(0., 1. - z*z));
    x = uLPos[i].xyz + uLRight[i].w*vec3(r*cos(2.*PI*u.y), r*sin(2.*PI*u.y), z);
  } else {
    vec2 q = samplePoint(shape, u);
    w = faceWeight(i, shape, q);
    x = uLPos[i].xyz + uLRight[i].xyz*(q.x*uLRight[i].w) + uLUp[i].xyz*(q.y*uLUp[i].w);
  }
  vec3 l = x - p; float d2 = max(dot(l, l), 1e-4), dist = sqrt(d2); l /= dist;
  if (dot(n, l) < -.2) return vec3(0.);
  float f = spread(i, -l)*w*uLFwd[i].w/d2;
  if (f <= 0.) return vec3(0.);
  vec3 b = shade(s, n, v, l)*f;
  if (max(b.r, max(b.g, b.b))*uClamp < 2e-4) return vec3(0.);
  // Bare bulbs sit inside their own small globe: stop at its surface.
  if (blocked(p + n*s.eps, l, dist - (shape == 4 ? uLRight[i].w*.2 : 0.) - 2e-3, i)) return vec3(0.);
  return b*uLRgb[i].rgb;
}

vec3 cone(vec3 a, float r, vec2 u){
  vec3 t = normalize(abs(a.y) > .99 ? cross(a, vec3(1., 0., 0.)) : cross(a, vec3(0., 1., 0.))), b = cross(a, t);
  float q = sqrt(u.x)*r, f = 2.*PI*u.y;
  return normalize(a + t*(q*cos(f)) + b*(q*sin(f)));
}

vec3 fromSun(vec3 p, vec3 n, vec3 v, Surf s, vec2 u){
  if (uSunE.x + uSunE.y + uSunE.z <= 0.) return vec3(0.);
  vec3 l = cone(uSun.xyz, uSun.w, u);
  if (dot(n, l) < -.2) return vec3(0.);
  vec3 b = shade(s, n, v, l);
  if (max(b.r, max(b.g, b.b)) <= 0. || blocked(p + n*s.eps, l, 60., -1)) return vec3(0.);
  return b*uSunE;
}

vec3 sky(vec3 d){
  if (uOutdoor < .5) return vec3(0.);
  float up = max(d.y, 0.), cc = clamp(dot(d, uSun.xyz), -1., 1.), chi = acos(cc);
  float g = (1. + uSkyA.x*exp(uSkyA.y/max(up, .02)))*(1. + uSkyA.z*(exp(uSkyA.w*chi) - exp(uSkyA.w*PI*.5)) + uSkyB.x*cc*cc);
  float low = exp(-up*4.5)*(.55 + .45*max(0., cc));
  return mix(uZenith, uHorizon, low)*max(g, 0.)*uSkyB.y;
}

vec3 cosineDir(vec3 n, vec2 u){
  float z = 1. - 2.*u.x, r = sqrt(max(0., 1. - z*z));
  return normalize(n*1.0001 + vec3(r*cos(2.*PI*u.y), r*sin(2.*PI*u.y), z));
}

bool reflector(int mat){ return mat == ${M.white} || mat == ${M.silverBoard} || mat == ${M.goldBoard}; }

/* How big a reflector looks from p, which is how often to aim at it. */
float pull(int i, vec3 p, out float area){
  area = uPRight[i].w*uPUp[i].w*(uPRound[i] > .5 ? PI : 4.);
  vec3 r = uPPos[i].xyz - p;
  return reflector(int(uPPos[i].w + .5)) ? area/(dot(r, r) + area) : 0.;
}

/* The way on from a matt surface. Rays that leave at random seldom find a small reflector, so half of them aim
   at one. W makes up for it: a ray counts for less the more likely it was to go that way. */
vec3 wayOn(vec3 p, vec3 n, vec3 u, inout vec3 W){
  vec3 d = cosineDir(n, u.xy);
  float all = 0., area, t;
  for (int i = 0; i < uPanels; i++) all += pull(i, p, area);
  if (all <= 0.) return d;
  if (u.z < .5) {
    float pick = u.z*2.*all; int k = 0;
    for (int i = 0; i < uPanels; i++) {
      float w = pull(i, p, area);
      if (w > 0. && pick >= 0.) k = i;
      pick -= w;
    }
    vec2 q = uPRound[k] > .5 ? sqrt(u.x)*vec2(cos(2.*PI*u.y), sin(2.*PI*u.y)) : u.xy*2. - 1.;
    d = normalize(uPPos[k].xyz + uPRight[k].xyz*(q.x*uPRight[k].w) + uPUp[k].xyz*(q.y*uPUp[k].w) - p);
  }
  float c = max(dot(n, d), 0.), aimed = 0.;
  for (int i = 0; i < uPanels; i++) {
    float w = pull(i, p, area);
    if (w > 0. && panelHit(i, p, d, 1e6, t)) aimed += w/all*t*t/(area*max(abs(dot(d, cross(uPRight[i].xyz, uPUp[i].xyz))), 1e-4));
  }
  W *= 2.*c/(c + PI*aimed + 1e-6);
  return d;
}

vec3 limit(vec3 c, float top){ float m = max(c.r, max(c.g, c.b))*uClamp; return m > top ? c*(top/m) : c; }

#ifdef PLACE
/* ---- a real place, known from pictures of it: Place in pathtracer.ts says what they hold ---- */
uniform sampler2D uPlaceSun, uPlaceRest;
uniform vec3 uPlaceFlat;     // what skylight alone makes of white level ground, or 0 to take the plan's ground colour
uniform float uPlaceUnit;    // turns what the pictures hold into light here
${SEEN}
vec3 plate(sampler2D from, vec2 uv){
  ivec2 size = textureSize(from, 0);
  return texelFetch(from, clamp(ivec2(uv*vec2(size)), ivec2(0), size - 1), 0).rgb;
}
/* How steeply the place climbs at a spot of its picture, by the next dot up or down: 0 is level, and a wall is without end. */
float climb(vec2 uv, float z){
  float dy = (uv.y < .5 ? 1. : -1.)/float(textureSize(uPlaceDepth, 0).y), near = nearness(uv + vec2(0., dy));
  if (near <= 0.) return 0.;
  vec3 side = uCamF + uCamR*(uv.x*2. - 1.)*uCamTan.x, up = uCamU*uCamTan.y;
  vec3 go = (side + up*((uv.y + dy)*2. - 1.))/near - (side + up*(uv.y*2. - 1.))*z;
  return abs(go.y)/max(length(go.xz), 1e-5);
}
#endif
void main(){
  gSeed = uvec3(uvec2(gl_FragCoord.xy), uint(uSample) + 1u);
  rnd();
  vec3 j = rnd();
  vec2 tent = vec2(j.x < .5 ? sqrt(2.*j.x) - 1. : 1. - sqrt(2. - 2.*j.x), j.y < .5 ? sqrt(2.*j.y) - 1. : 1. - sqrt(2. - 2.*j.y));
  vec2 ndc = ((gl_FragCoord.xy + tent*.75)/uRes*2. - 1.)*uCamTan;
  vec3 d = normalize(uCamF + uCamR*ndc.x + uCamU*ndc.y), o = uCamPos;
  if (uLens > 0.) {
    vec3 fp = o + d*(uFocus/dot(d, uCamF));
    uvec2 scram = mixBits(uvec3(uvec2(gl_FragCoord.xy), 30u*7919u + 11u)).xy;
    vec2 ap = sampleAperture(sobol2(uint(uSample), scram));
    if (uAperture.w > 1e-4) {
      vec2 fuv = (gl_FragCoord.xy/uRes*2. - 1.)*uCamTan/max(length(uCamTan), 1e-4);
      float h = length(fuv), s = uAperture.w*h;
#ifdef PLACE
      s = min(s, .35); // the view is wider than the photo's frame, and further out this would shut the iris
#endif
      if (s > 1e-4) {
        vec2 er = fuv/h, et = vec2(-er.y, er.x);
        float pr = dot(ap, er), pt = dot(ap, et);
        float prs = abs(pr) + s;
        bool ok = prs*prs + pt*pt <= 1.;
        for (int k = 0; k < 4; k++) {
          if (ok) break;
          ap = sampleAperture(rnd().xy);
          pr = dot(ap, er); pt = dot(ap, et);
          prs = abs(pr) + s;
          ok = prs*prs + pt*pt <= 1.;
        }
        if (!ok) {
          float maxT = sqrt(max(0., 1. - s*s));
          pt = clamp(pt, -maxT, maxT);
          float maxR = max(0., sqrt(max(0., 1. - pt*pt)) - s);
          pr = clamp(pr, -maxR, maxR);
          ap = er*pr + et*pt;
        }
      }
    }
    o += (uCamR*ap.x + uCamU*ap.y)*uLens;
    d = normalize(fp - o);
  }

  float cocScale = uLens > 0. ? uLens*.5*uRes.x/max(uFocus*uCamTan.x, 1e-4) : 0.;
  vec3 L = vec3(0.), W = vec3(1.), gN = -d, gA = vec3(1.);
  float gZ = 60., gCoc = min(cocScale, 256.);
#ifdef PLACE
  float ground = 0.; // 1 where the lens sees level ground of the place, near enough for light from the set to show on it
  vec3 sunny = vec3(0.), rest = vec3(0.);
#endif
  for (int b = 0; b <= uBounces; b++) {
    Hit h = trace(o, d, b == 0);
#ifdef PLACE
    if (b == 0) {
      float along = dot(d, uCamF), z; vec2 uv;
      bool met = seen(o, d, h.mat < 0 ? 1e6 : h.t*along, rnd().x, uv, z);
      vec3 p = o + d*(z/along);
      // It can hide what is on set, but low bumps in the ground never hide shoes
      if (h.mat < 0 || (met && p.y > .3)) {
        sunny = plate(uPlaceSun, uv)*uPlaceUnit;
        rest = plate(uPlaceRest, uv)*uPlaceUnit;
        // The picture has the sun as it falls there, so all that is missing is the shadow of the people and their gear
        if (met && sunny.r > 0. && blocked(p, cone(uSun.xyz, uSun.w, even(31)), 60., -1)) sunny = vec3(0.);
        float off = distance(p.xz, .5*(uFigPos[0].xz + uFigPos[max(uFigs, 1) - 1].xz)), level = .3 + .2*off;
        ground = met ? fade(level, level + .3, abs(p.y))*fade(20., 30., off) : 0.;
        if (ground > 0.) ground *= fade(.6, 1.2, climb(uv, z)); // the foot of a wall is no ground
        if (ground <= 0.) {
          L = uLens > 0. ? limit(sunny + rest, 48.) : sunny + rest;
          if (met) { gZ = clamp(z, 1e-3, 60.); gCoc = min(cocScale*abs(z - uFocus)/z, 256.); }
          gA = vec3(met ? 1.009 : 1.03); // what it has over white tells DISPLAY how strongly to draw the sun's path here
          if (gCoc < .5) gCoc = -1.; // sharp, and no noise in it: leave unfiltered
          break;
        }
        h.t = z/along; h.mat = ${M.ground}; h.n = h.g = vec3(0., 1., 0.); h.who = 0;
      }
    }
    // The picture of the ground has all its skylight already. What is left to count is what hides some of that sky, and the light off it
    else if (b == 1 && ground > 0.) {
      if (h.mat < 0) break;
      L -= limit(W*sky(d), 12.);
    }
#endif
    if (h.mat < 0) { L += limit(W*sky(d), b == 0 ? 1e6 : 12.); break; }
    vec3 p = o + d*h.t;
    if (h.mat == ${M.emit}) {
      if (b == 0) {
        L += W*glow(h.id, p, -d);
        float axZ = clamp(dot(p - uCamPos, uCamF), 1e-3, 60.);
        gZ = axZ; gCoc = min(cocScale*abs(axZ - uFocus)/axZ, 256.);
      }
      break;
    }
    vec3 v = -d, n = h.n;
    if (dot(n, v) < 0.) n = normalize(n - v*dot(n, v)*1.02);
    Surf s = surface(h, p, d);
#ifdef PLACE
    if (b == 0 && ground > 0.) s.alb = (uPlaceFlat.g > 0. ? clamp(rest/(uPlaceFlat*uPlaceUnit), 0., 1.) : s.alb)*ground;
#endif
    if (b == 0) {
      float axZ = clamp(dot(p - uCamPos, uCamF), 1e-3, 60.);
      gN = n; gZ = axZ; gA = max(s.alb, vec3(.02));
      gCoc = min(cocScale*abs(axZ - uFocus)/axZ, 256.);
      if (s.kind == 1 && gCoc < .5) gCoc = -1.; // in-focus eye: leave unfiltered
      for (int i = 0; i < uLights; i++) L += fromLight(i, p, n, v, s, even(i));
#ifdef PLACE
      if (ground > 0.) L += rest + sunny;
      else
#endif
      if (uOutdoor > .5) L += fromSun(p, n, v, s, even(31));
      L += s.alb*uWork*(.55 + .3*n.y + .25*dot(n, v));
      if (s.kind == 1) {
        // The wet surface of the eye: this is where catchlights come from.
        vec3 r = reflect(d, n);
        float F = .028 + .972*fifth(1. - max(dot(n, v), 0.));
        Hit k = trace(p + n*1e-3, r, false);
        if (k.mat == ${M.emit}) {
          vec3 glw = F*glow(k.id, p + r*k.t, -r);
          L += uLens > 0. ? limit(glw, 48.) : glw;
        }
        else if (k.mat < 0) L += F*sky(r);
      }
      if (uLens > 0.) L = limit(L, 48.);
    } else {
      vec3 r = rnd(), add = vec3(0.);
      if (uLights > 0) {
        // One light picked by chance, but every light on a reflector, because which one it catches matters
        bool every = b == 1 && reflector(h.mat);
        float pick = r.z;
        for (int i = 0; i < uLights; i++) {
          bool mine = pick >= 0. && pick < uLGrid[i].w;
          if (every || mine) add += fromLight(i, p, n, v, s, r.xy)/(every ? 1. : uLGrid[i].w);
          pick -= uLGrid[i].w;
        }
      }
      if (uOutdoor > .5) add += fromSun(p, n, v, s, rnd().xy);
      L += limit(W*add, 6.);
    }
    W *= s.alb;
    float keep = max(W.r, max(W.g, W.b));
    vec3 r = rnd();
    if (b > 1) { if (r.z > keep) break; W /= max(keep, .05); }
    if (s.kind == 3) d = cone(reflect(d, n), s.rough*.7, r.xy);
    else if (b == 0) d = wayOn(p, n, vec3(even(20), r.z), W);
    else d = cosineDir(n, r.xy);
    if (dot(d, h.g) <= 0. && s.kind != 0) break;
    o = p + (dot(h.g, v) < 0. ? -h.g : h.g)*max(s.eps*.6, 3e-4);
  }
  if (any(isnan(L)) || any(isinf(L))) L = vec3(0.);

  ivec2 px = ivec2(gl_FragCoord.xy);
  float k = 1./float(uSample + 1), y = dot(L, vec3(.2126, .7152, .0722));
  // y*y, the second moment, is for judging noise. It sits beside the light because squares this big need full precision
  vec4 c = vec4(L, y*y), g = vec4(gN, gZ), a = vec4(gA, gCoc);
  if (uSample > 0) {
    c = mix(texelFetch(uPrev0, px, 0), c, k);
    g = mix(texelFetch(uPrev1, px, 0), g, k);
    a = mix(texelFetch(uPrev2, px, 0), a, k);
  }
  oColor = c; oGeom = g; oAlb = a;
}`

/** Edge-aware blur that fades away as the real samples add up. */
export const FILTER = `#version 300 es
precision highp float;
precision highp sampler2D;
layout(location=0) out vec4 oColor;
uniform sampler2D uSrc, uGeom, uAlb;
uniform int uStep, uFirst;
uniform float uCount, uDof;
const vec3 LUM = vec3(.2126, .7152, .0722);
float fade(float a, float b, float x){ return 1. - smoothstep(a, b, x); }
vec3 safeNorm(vec3 v){ float l = dot(v, v); return l > 1e-8 ? v*inversesqrt(l) : vec3(0., 0., 1.); }
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(uSrc, 0);
  vec4 g0 = texelFetch(uGeom, p, 0), a0 = texelFetch(uAlb, p, 0), s0 = texelFetch(uSrc, p, 0);
  bool dof = uDof > .5;
  vec3 alb0 = max(a0.rgb, vec3(.02));
  vec3 c0 = (!dof && uFirst == 1) ? s0.rgb/alb0 : s0.rgb;
  float var = s0.a;
  float al0 = max(dot(alb0, LUM), .02);
  if (uFirst == 1) {
    // Noise level from this pixel's own history, steadied by its neighbours.
    float m1 = 0., m2 = 0., vSum = 0., w = 0.;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      ivec2 q = clamp(p + ivec2(x, y), ivec2(0), size - 1);
      vec4 s = texelFetch(uSrc, q, 0);
      float lq = dot(s.rgb, LUM);
      m1 += lq; m2 += s.w; vSum += max(0., s.w - lq*lq); w += 1.;
    }
    m1 /= w; m2 /= w;
    if (dof) var = mix(max(0., m2 - m1*m1), vSum/w, smoothstep(1.5, 4., uCount))/max(1., uCount);
    else var = max(0., m2 - m1*m1)/(al0*al0*max(1., uCount));
  }
  if (a0.a < -.25) { oColor = vec4(c0, var); return; }
  vec3 n0 = safeNorm(g0.xyz);
  float z0 = max(g0.w, 1e-3), coc0 = max(0., a0.a);
  float l0 = dot(c0, LUM), sl = 3.2*sqrt(max(0., var)) + 1e-7;
  vec3 sum = c0; float ws = 1., vs = var;
  const float K[3] = float[3](.375, .25, .0625);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    if (x == 0 && y == 0) continue;
    ivec2 q = p + ivec2(x, y)*uStep;
    if (q.x < 0 || q.y < 0 || q.x >= size.x || q.y >= size.y) continue;
    vec4 g = texelFetch(uGeom, q, 0), s = texelFetch(uSrc, q, 0), aq = texelFetch(uAlb, q, 0);
    if (aq.a < -.25) continue;
    vec3 c = s.rgb;
    float rq = 1., relax = 0.;
    if (dof) {
      vec3 albq = max(aq.rgb, vec3(.02));
      float cocq = max(0., aq.a);
      float m = smoothstep(.5, 2., max(coc0, cocq));
      c = s.rgb*mix(alb0/albq, vec3(1.), m);
      float alq = max(dot(albq, LUM), .02);
      rq = min(mix(al0/alq, 1., m), 20.);
      float cPair = min(coc0, cocq);
      float dpx = length(vec2(float(x), float(y)))*float(uStep);
      relax = smoothstep(.5, 2.5, cPair)*fade(cPair*.7, cPair*1.4 + .5, dpx);
    } else if (uFirst == 1) {
      c = s.rgb/max(aq.rgb, vec3(.02));
    }
    float wn = pow(max(0., dot(safeNorm(g.xyz), n0)), 48.);
    float wz = exp(-abs(max(g.w, 1e-3) - z0)/(.012*z0*float(uStep)*.5 + .004));
    if (dof) {
      wn = mix(wn, 1., relax);
      wz = mix(wz, 1., relax);
    }
    float wl = exp(-abs(dot(c, LUM) - l0)/sl);
    float w = K[abs(x)]*K[abs(y)]/.1406*wn*wz*wl;
    sum += c*w; ws += w; vs += (uFirst == 1 ? var : s.a*rq*rq)*w*w;
  }
  oColor = vec4(sum/ws, vs/(ws*ws));
}`

/** Exposure, tone and the checking views. */
export const DISPLAY = `#version 300 es
precision highp float;
precision highp sampler2D;
out vec4 oColor;
uniform sampler2D uSrc, uAlb;
uniform float uScale, uDemod;
uniform int uView;
uniform vec2 uOut;
#ifdef PLACE
uniform sampler2D uPlaceMarks; // the sun's path
#endif
vec3 tone(vec3 x){
  // A camera's standard profile: gentle contrast round middle grey, then a soft shoulder into white
  x = .2*pow(max(x, 0.)/.18, vec3(1.18));
  const float a = .5;
  vec3 hi = a + (1. - a)*(1. - exp(-(x - a)/(1. - a)*.9));
  return mix(x, hi, step(a, x));
}
vec3 srgb(vec3 c){ return mix(c*12.92, 1.055*pow(max(c, vec3(1e-6)), vec3(1./2.4)) - .055, step(.0031308, c)); }
vec3 zones(float s){
  if (s < -5.5) return vec3(.05, .03, .12);
  if (s < -4.) return vec3(.20, .12, .45);
  if (s < -2.5) return vec3(.13, .30, .68);
  if (s < -1.5) return vec3(.12, .50, .62);
  if (s < -.5) return vec3(.22, .56, .40);
  if (s < .5) return vec3(.52, .52, .52);
  if (s < 1.) return vec3(.86, .62, .60);
  if (s < 1.75) return vec3(.90, .80, .32);
  if (s < 2.5) return vec3(.93, .52, .16);
  return vec3(.88, .16, .14);
}
void main(){
  ivec2 size = textureSize(uSrc, 0);
  vec2 uv = gl_FragCoord.xy/uOut*vec2(size) - .5;
  ivec2 p = ivec2(floor(uv)); vec2 f = fract(uv);
  vec3 c = vec3(0.);
#ifdef PLACE
  float open = 0.; // 1 where the sky shows here, less over buildings and none over people
#endif
  for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
    ivec2 q = clamp(p + ivec2(x, y), ivec2(0), size - 1);
    vec3 s = texelFetch(uSrc, q, 0).rgb;
    if (uDemod > .5) s *= texelFetch(uAlb, q, 0).rgb;
    c += s*(x == 0 ? 1. - f.x : f.x)*(y == 0 ? 1. - f.y : f.y);
#ifdef PLACE
    open += (texelFetch(uAlb, q, 0).g - 1.)/.03*(x == 0 ? 1. - f.x : f.x)*(y == 0 ? 1. - f.y : f.y);
#endif
  }
  c = max(c*uScale, 0.);
  float y = dot(c, vec3(.2126, .7152, .0722));
  if (uView == 1) { oColor = vec4(zones(log2(max(y, 1e-6)/.18)), 1.); return; }
  vec3 o = srgb(tone(c));
#ifdef PLACE
  // Drawn over the finished picture, as three.js does it. Mixed in as light, it would drown in a burnt-out sky
  ivec2 dots = textureSize(uPlaceMarks, 0);
  uv = gl_FragCoord.xy/uOut*vec2(dots) - .5;
  p = ivec2(floor(uv)); f = fract(uv);
  vec4 ink = vec4(0.);
  for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
    vec4 m = texelFetch(uPlaceMarks, clamp(p + ivec2(x, y), ivec2(0), dots - 1), 0);
    ink += vec4(m.rgb, 1.)*m.a*(x == 0 ? 1. - f.x : f.x)*(y == 0 ? 1. - f.y : f.y);
  }
  if (ink.a > 0.) o = mix(o, srgb(tone(ink.rgb/ink.a)), ink.a*clamp(open, 0., 1.));
#endif
  if (uView == 2) o = vec3(dot(o, vec3(.299, .587, .114)));
  float dith = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5;
  oColor = vec4(o + dith/255., 1.);
}`
