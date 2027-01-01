# Set-ups from photos

Status: approved by the owner on 29 December 2026. Nothing is built yet.

## Why

The owner collects pictures they admire, and wants to make that light with their own lights. The app already goes from a set to a picture, and names the pattern of light on a face. This goes the other way: from a picture to a set.

They asked for "set ups based from uploaded photos to the app, maybe making use of my inspiration library database if possible". Asked what should read the photo, they chose their own device over sending it to an AI.

## What they will see

1. The Set-ups menu gets **From a photo**, above "Start from". It opens the phone's or computer's own picture chooser.
2. A few seconds later a new set opens, with their lights placed to match. Undo brings back the set they had.
3. Their photo sits beside the app's photo. On a phone, a tap swaps the two.
4. A few lines say what was read, and how sure the app is of each: the side and height of the main light, how hard or soft it is, how deep the shadows are, the tone of the backdrop, and any light from behind. What it couldn't tell, it says.
5. They put it right by moving lights, as on any set.

With several people in the picture, it reads the largest face, and they can tap another. If it finds no face, they tap the eyes, the tip of the nose and the chin, and it goes on from there.

**From their picture library:** an open picture there gets a button, "Light this in Catchlight", which opens the app with that picture and its lighting tags. That button is a small job in the library's own project, and comes last.

## What must hold

- **The photo stays on the device.** It is never sent anywhere, and never goes into sync or onto GitHub. The face finder's files come from Catchlight's own address, so nobody else learns that it was used.
- **Honest about what a photo can't show.** Power, distance and brand can't be read from a picture, and a reflector can't be told from a weak light. The app picks a normal working distance, sets the power with its own meter, and says which parts are its own choice.
- **As good on dark skin as on light.** It goes by how light falls away across one face, never by how bright the face is. The test covers every skin tone the app has.
- **Their lights.** The app knows which lights they own. If a picture needs more, it says what is missing, and leaves out the weakest. It doesn't know which modifiers they own, so it takes the closest from its list and names the size that matters.

## Not in this job

- Sunlit pictures. They need a place and a time, which is Location's side.
- Making the app's person look like the one in the photo, or copying a pose, clothes or props.
- Pictures with nobody in them.
- A list of the modifiers they own. It would help, and is a small job of its own.

## Ways considered

**What reads the photo**

- **The app, on their device. Chosen by the owner.** Free and private. It needs a face it can see, and is surest with one main light.
- Claude looks at it. Copes with more kinds of picture, for about 5 US cents each, but the picture is sent to Anthropic.
- They mark it by hand. Always works, but slower. Kept as the way out when no face is found.

**How the app reads it**

- **Compare it with the app's own head. My choice.** Light that head from hundreds of places, and keep the mix that falls on it the way it falls in the photo. It can use the shadow of the nose, which is what gives away the height of a light.
- Left against right. Easy, but can't tell height, or hard from soft.
- A ready-made model trained to guess light. Heavy, and can't say why.

**How the library joins in**

- **A button there that opens Catchlight. My choice.** They browse where they already browse, and no key to the library sits in this public project.
- A picture browser inside Catchlight. A second one to build and look after, and it would need that key.

## How it works

1. **Find the face.** MediaPipe's Face Landmarker (Apache 2.0) marks 478 points and gives the turn of the head. Its files are about 7 MB, loaded the first time it is used and kept behind `import()`. The Content-Security-Policy already allows it.
2. **Measure.** How bright the bare skin is at those points, in stops below the brightest. Leave out eyes, brows, lips, nostrils, beard, hair, glasses and shine.
3. **Match.** Take the same points on the app's own head, lit from a few hundred places, each from hard to soft, with the shadows that the nose and brow throw. Mix one main light, up to two more and some even light until the two agree. Let the contrast of the photo vary, as editing changes it. To learn which point on the app's head goes with which of the 478, run the face finder on the app's own picture of that head.
4. **Look in the eyes.** When they are large enough, the catchlights confirm the side, the height, and round from square.
5. **Look round the edges.** The backdrop against the face, and a bright line from behind along hair or cheek. The library's tags settle what a face can't show, such as a gel.
6. **Build the set.** Turn the app's person and place the camera as in the photo. Place each light by its angle from the nose and its height. Pick the modifier whose size at a normal distance gives that softness. Set the power so that `meter.ts` gives the same depth of shadow. As everywhere, the readings come from the meter alone.

## First, find out whether it can read

This is the risk, so it comes before any screen.

1. The app draws 200 photos with lights in known places: every skin tone, heads turned up to 35°, hard and soft, shadows from filled to black, with and without added contrast. The reader reads them without being told.
2. **It passes if**, in 8 out of 10, the main light is within 15° in side and in height, the depth of shadow is within 1 stop, and hard, medium or soft is right. No skin tone may do worse than 7 out of 10. The narrower patterns the meter names, such as Loop and Rembrandt, are 26° wide, so at worst 15° gives the next one along.
3. Those drawings are of the very head it compares with, which flatters it. So it then reads 10 real photos that the owner picks, to be judged by eye, side by side. A few shots of one person with one flash in measured places would be the best test of all, and `real-photos` is waiting for the same shots.
4. **If it doesn't pass, stop and show the owner.** Don't build screens on a reader that can't read.

## Who builds it

| Part | Specialist |
| --- | --- |
| The match: light on the head from every place, and how sure each answer is | `light-science` |
| Working out that light ahead of time, and measuring the photo quickly | `webgl-renderer` |
| The test, its drawn photos and its marks | `real-photos` |
| The lens, distance and framing that suit the photo | `camera-optics` |
| The menu, the two pictures side by side, the words, phone width | `screens-and-shot-card` |

In this order: the reader and its test, then a stop to show the owner; the set and the screens; the library's button.

## Left to the builder

File names, how many places to light the head from, whether the face finder runs in a worker, and how the copy kept for no signal treats the 7 MB. The photo is remembered with its set on that device only, in a small copy, so the set opens without it elsewhere. Ask the owner before putting the address of their picture store into `vercel.json`, as this project is public.
