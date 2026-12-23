# Catchlight

Plan a lighting set-up or an outdoor shoot, and see what the light will do before you get there.

## Open it

https://catchlight-studio.vercel.app

Only you can open it. It asks you to sign in to Vercel once on each device.

Your sets, kit and places are kept in the browser you use, not on the website, so a phone and a computer each have their own. To move a set, use **Save to a file** in the set-up menu, then **Open a file** on the other device.

## Set

- Your two AD200 Pro IIs are there when you open it. **Add light** lists the other flashes and LEDs. The + and − beside each one record how many you own.
- **Plan**, **Side** and **3D set** show the same set. Drag anything. Hold Shift to keep a light at the same distance, or to change its height in 3D.
- The curved lines on the plan join places that meter the same.
- The photo shows what the camera would record. Click it for a spot reading. **Stops** colours every part by its exposure.
- **Set to f/…** changes a light's power until it meters at your aperture.
- **Add reflector or flag** stands it where it works, just out of the picture: a reflector where it opens the shadows, a flag where it keeps your light off the backdrop. The list says how many stops each one changes, or that it changes nothing. Its switch takes it off the set, so you can compare.
- A reflector keeps turning to catch your main light when you move things. **Fixed aim** holds it still, and **Best spot** finds it a new place. A flag has **Move it to darken**, for the backdrop, the clothes or the shadow side.
- The set-up menu holds ten starting points and your own saved sets.

## Location

- Search for a place or click the map to put your subject there. Drag the camera round them, and drag the time strip or press play.
- **Sun on this spot** counts nearby buildings. It does not know about trees, hills or awnings.
- **3D** shows the place from above or through your lens.
- The photo here shows daylight alone. **Add my lights** takes that daylight to the set, where your lights, reflectors and flags are. It puts daylight one stop under your flashes, with the two together on exposure.

**Shot card**, at the top right, makes one picture with the photo, the plan and every setting.

## Google's 3D city (optional)

The plain 3D buildings are free and need no key. For Google's photographed city:

1. In [Google Cloud](https://console.cloud.google.com/), make a project and add billing details.
2. Switch on the [Map Tiles API](https://developers.google.com/maps/documentation/tile/3d-tiles).
3. Create an API key. Limit it to the Map Tiles API and to the website `https://catchlight-studio.vercel.app/*`.
4. In the app, open Location, 3D, Google, and paste the key.

The first 1,000 loads a month are free, then Google charges $6 per 1,000 ([prices](https://developers.google.com/maps/billing-and-pricing/pricing)). Choosing Google after opening the app is one load and lasts about three hours. New Google projects billed in the European Economic Area [cannot use it](https://developers.google.com/maps/comms/eea/faq).

## How far to trust the numbers

- The AD200 figures come from Godox's guide numbers and one published meter test of the original AD200. Lights without a published figure are estimated and can be half a stop out or more. Every light says where its figure comes from under **Match my meter, and flash facts**.
- Meter a light once, type the f-number into **Match my meter**, and the app corrects that light.
- What a reflector or flag changes is the light on each part, as a meter held there would read it. A rim light also shines off the skin, so the edge of the face can change less in the photo than the figure says.
- Passing your sync speed is assumed to cost 1.5 stops. Change it under **Camera**, **My camera body**.
- Daylight is a model of a clear, hazy or overcast sky, with the light that comes back up off the ground you choose. Take a meter reading before you shoot.

## What goes over the internet

The Set side works offline. These are contacted only when you use them:

| Service | When | What it gets |
| --- | --- | --- |
| OpenFreeMap | Location is open, or the set is outdoors | the map area you look at |
| Nominatim (OpenStreetMap) | you search for a place | the words you typed |
| Open-Meteo | you press Forecast | the pin's position and date |
| Google | you choose Google in 3D | your key and the area you look at |

Vercel's free plan is for [personal, non-commercial use](https://vercel.com/docs/limits/fair-use-guidelines), and so are [Open-Meteo's free forecasts](https://open-meteo.com/en/terms).

## Changing it

One improvement per chat works best. Open this folder in Claude Code, start a new chat and say what you want.

1. The chat works on its own branch and opens a pull request.
2. Vercel adds a test link to the pull request, so you can try the change on your phone or computer. Test links ask for the same sign-in.
3. Merge the pull request and the website updates by itself. If a check fails, the website stays as it was.

## Run it on this computer

You need [Node.js](https://nodejs.org) 22.12 or newer. In this folder:

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:5178. It keeps its own sets, separate from the website's. To use Google's 3D city here too, add `http://localhost:5178/*` to your key's websites.

`npm test` runs the checks. `npm run build` makes a finished copy in `dist`, and `npm run preview` opens that copy with the website's own security rules. `npm run figure` rebuilds the person.
