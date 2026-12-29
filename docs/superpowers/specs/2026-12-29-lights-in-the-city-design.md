# Lights in the city: design

29 December 2026. The owner approved this look ("Good, build it"): on Location, 3D, "Through the lens", the photo's own people stand in the place, under its sun, its sky and their own lights.

## What they see

1. While anything moves, the quick view: the place at the photo's exposure, and today's grey figure.
2. A moment after it stops, the photo: people, lights, boards, the shadow and flash light on the ground, and the place blurred by the lens. The grain clears over a few seconds.
3. Shutter, aperture, ISO and ND darken or brighten the place, and can be changed there. An indoor set is drawn as if outdoors.
4. If the device cannot draw the photo, the grey figure stays and a line says why. "Look round" does not change.

## How

**One canvas, drawn by one renderer at a time.** Laying a see-through photo over the city was the other way. Eight-bit colours cannot brighten a street truthfully, and two canvases can slip apart. Instead `PathTracer` borrows the 3D place's own WebGL context.

- `city.ts` draws the quick view. Once still, it draws the place without the people into three pictures: sunlight, all other light, and distance. The sun's path goes in a fourth.
- `PathTracer` then traces the photo as ever. Only the first thing the camera sees changes: where it would have found its own ground or sky, it looks the place up in those pictures, through the same point of the iris, so blur and edges come out as they do for the person.
- On ground near the pin's level it takes the people's shadow out of the sunlight, adds each light, and corrects the skylight for what stands in it. Every other ray is the photo's own, so the person is lit exactly as on Set, and nothing comes from the city.
- The code for this is compiled in by `#define PLACE`, so the Set's photo runs the shader it always had.

**One set of light sums.** The place's sun and sky come from `outdoorLight`, in the photo's exposure and through its tone curve. `placeLight.ts` holds those sums and has no browser in it. Ground within a few metres of the people takes their own share of the sun, so that they and the ground they stand on agree. No flash is ever added to three.js.

**Google.** Its city is a background, seen through the same `Ground` as the plain one. Nothing is worked out from it: shade on the person comes from OpenStreetMap, and bounced light from the plan's ground. There is no save button, the credits stay clear, and they now name the lights.

## Limits, to be said in the README

Flash and shadows fall on the ground, not on walls. The quick view has no flash in it. Only the owner can try Google's real city.

## Checks

- Tests: exposure, two stops of shutter, flash power, time of day, sun and shade against the photo's ground, the view turned into the set's axes, the shader text.
- In a browser: the lit and the shadow cheek against the Set's photo, within a tenth of a stop; lined up at 390, 820 and 1280 px through a resize and a turn, in Chrome, Safari's engine and the iPhone simulator, over the plain city and over a stand-in for Google's made of our own textured boxes.

## As built

- Their shadow, and their gear's, falls on walls as well as on the ground. A flash still lights only the ground.
- By their feet the ground takes the same share of the sun as they do, trees included.
- Over Google's city a flash takes the ground colour chosen in the plan, so that no colour is read from Google's pictures.
- Nights are too dark for the pictures of the place to hold, so those are taken brighter, and the photo turns them down again.
- The sun's path is drawn over the finished picture. Mixed in as light, it was lost in a bright sky.
