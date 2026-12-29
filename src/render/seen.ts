/**
 * How a ray through the iris finds the place, when all that is known of the place is a picture taken from the middle of the lens.
 * GLSL for the tracer when it draws over a place. It declares its own two uniforms, and uses the tracer's camera and `uRes`.
 */
export const SEEN = `
uniform sampler2D uPlaceDepth; // three.js's own depth, 1 = sky
uniform vec2 uPlaceRange;      // its near and far

/* How near the place is at a spot of the picture: 1 / metres along the lens axis, 0 for sky. */
float nearness(vec2 uv){
  ivec2 size = textureSize(uPlaceDepth, 0);
  float deep = texelFetch(uPlaceDepth, clamp(ivec2(uv*vec2(size)), ivec2(0), size - 1), 0).r;
  return deep < 1. ? (1. - deep)/uPlaceRange.x + deep/uPlaceRange.y : 0.;
}

/* The nearest spot that is in the picture, so that the place carries on past its edge. */
vec2 spot(vec2 uv){ return clamp(uv, vec2(0.), vec2(.9999)); }

/* Where a ray leaving the iris at o first meets the place, if that is nearer than zMax. uv is the spot of the picture that shows it.
   If it meets nothing, uv is the piece of sky or place that it goes on to. zMax and z are metres along the lens axis.
   In the picture the ray runs along a straight line, evenly as 1/distance falls. So it meets a thing if, at the spot it has
   reached when it is just as far off, the picture shows that thing. jitter, 0 to 1 and new each time, shifts where it looks. */
bool seen(vec3 o, vec3 d, float zMax, float jitter, out vec2 uv, out float z){
  vec2 swing = .5*vec2(dot(o - uCamPos, uCamR), dot(o - uCamPos, uCamU))/uCamTan;
  vec2 end = .5 + .5*vec2(dot(d, uCamR), dot(d, uCamU))/(dot(d, uCamF)*uCamTan);
  float px = length(swing*uRes), last = 1./zMax, sharp = max(1./uFocus, last), first = max(1./uPlaceRange.x, sharp);
  z = zMax;
  uv = spot(end + swing*sharp);
  if (px*(first - last) < .5) {
    float here = nearness(uv);
    if (here > last) z = 1./here;
    return here > last;
  }
  // Up to the focus by equal shares of the distance, then evenly, no finer than a pixel. One look always falls on the focus
  // itself, where a thin thing would be missed most
  int before = int(clamp(ceil(px*(first - sharp)), 1., 5.)), after = int(clamp(ceil(px*(sharp - last)), 0., 8.));
  float from = first, ahead = -1., clear = sharp, view = -1.;
  for (int i = 0; i <= before + (after > 0 ? after + 1 : 0); i++) {
    float n = i <= before ? sharp*exp2(log2(first/sharp)*(1. - min((float(i) + jitter)/float(before), 1.)))
      : mix(sharp, last, min((float(i - before - 1) + jitter)/float(after), 1.));
    float here = nearness(spot(end + swing*n));
    // It could meet two things on the way to n: what shows there, and the nearest thing seen so far that is still ahead
    for (int k = 0; k < 2; k++) {
      float m = k == 0 ? max(here, ahead) : min(here, ahead);
      // A slope needs a repeat or two to pin down
      for (int r = 0; r < 3 && m >= n && m <= from && m > last; r++) {
        uv = spot(end + swing*m);
        float there = nearness(uv);
        if (there > last && abs(there - m)*px < .5) { z = 1./there; return true; }
        if (there < m) { clear = m; view = there; }
        m = there;
      }
    }
    if (here <= n) { clear = n; view = here; }
    // It has slipped behind something. What it last had a clear view of is taken to carry on back there
    else if (view >= n && view > last) { uv = spot(end + swing*clear); z = 1./view; return true; }
    ahead = max(ahead <= n ? ahead : -1., view);
    from = n;
  }
  uv = spot(end + swing*clear);
  return false;
}
`
