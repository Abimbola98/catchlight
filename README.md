# Catchlight

Plan a lighting set-up or an outdoor shoot, and see what the light will do before you get there.

## Open it

https://catchlight-studio.vercel.app

Only you can open it. It asks you to sign in to Vercel once on each device.

Your saved sets, kit, the lights you typed in and your outdoor plan are the same on every device you sign in on. A change shows on the others when you open or come back to the app there. If two devices change the same thing, the later change stays. The set you are working on stays on that device until you save it.

Each browser keeps its own copy as well. Once you have opened the app in a browser, it opens and works there with no signal, and your changes go up when the connection is back. The map, and shade from buildings, hills and trees, need a connection. Safari clears its copy after a week without use, so open the app once before you leave.

They are kept in a private store on your Vercel project, `catchlight-studio-blob`, in London. The free plan allows 2,000 saves a month, and an hour of changing the outdoor plan uses about 60 at most. Going over closes the store for 30 days. The app then carries on with each browser's own copy.

The set-up menu says "Your set-ups are shared with your other devices." If it ever says "in this browser only", the website cannot find the store. On [vercel.com](https://vercel.com), open the `catchlight-studio` project and check these:

1. Under **Storage**, the store is there, and its **Projects** page lists `catchlight-studio` with **Production, Preview**. To make a new store, choose **Create Database**, **Blob**, **Continue**, set **Region** to London, leave **Access** on **Private**, then **Create**.
2. Under **Environment Variables**, **Enable access to System Environment Variables** is ticked.
3. Under **Deployments**, open the **⋯** menu of the newest one marked **Production** and choose **Redeploy**, so the website picks up the change.

Until then, **Save to a file** and **Open a file** move sets between devices.

## Set

- Your two AD200 Pro IIs are there when you open it. **Add light** lists the other flashes and LEDs. The + and − beside each one record how many you own.
- **Plan**, **Side** and **3D set** show the same set. Drag anything. Hold Shift to keep a light at the same distance, or to change its height in 3D.
- The curved lines on the plan join places that meter the same.
- The photo shows what the camera would record. Click it for a spot reading. **Stops** colours every part by its exposure.
- **Set to f/…** changes a light's power until it meters at your aperture.
- If any part of a light is in the picture, the app says so under the photo and in that light's settings. That includes a light that is off, because it still shows. **Move it out** takes it up, down or to one side, just far enough, and tells you how that changes the light on them. Lights never move unless you ask.
- **Add reflector or flag** stands it where it works, just out of the picture: a reflector where it opens the shadows, a flag where it keeps your light off the backdrop. The list says how many stops each one changes, or that it changes nothing. Its switch takes it off the set, so you can compare.
- A reflector keeps turning to catch your main light when you move things, and steps aside when that would bring it into the picture. It goes back to where you put it once there is room. **Fixed aim** holds it still, and **Best spot** finds it a new place. A flag has **Move it to darken**, for the backdrop, the clothes or the shadow side.
- **Add person**, beside the subject, puts a second person on the set, with their own place, direction, height, skin, hair and top. You then see a reading for each face and the difference in stops, and the app says when one of them stands in the other's light. Location shows both, one either side of the pin.
- With two people, **Points at** aims a light at one of them, or halfway between the two. **Throws light on** does the same for a reflector. What a reflector or flag changes is listed for each of them.
- The set-up menu holds ten starting points and your own saved sets.

## Location

- Search for a place or click the map to put your subject there. Drag the camera round them, and drag the time strip or press play.
- **Sun on this spot** counts nearby buildings, the trees and woods on OpenStreetMap, and hills up to 57 km away. **Sun through trees** gives the times when it only comes through bare branches or the edge of a wood. **What the shade counts**, at the end of the panel, lists what it found, what it estimated and what it could not know.
- **3D** shows the place from above or through your lens, with its trees, its woods and the lie of the land. The trees inside a wood are made up to fill it.
- **Through the lens** stands the people from the photo in the place, with your lights, reflectors and flags, under its own sun and sky. The background blurs as your lens would blur it. An indoor set is drawn as if it stood outdoors, without its room or backdrop.
- The place comes out as light or dark as your camera would record it. The button at the foot, which reads like **f/8 · 1/200 · ISO 100**, changes the aperture, shutter, ISO and ND filter there and then.
- While anything there moves you see a quick view, with a plain grey figure and no flash in it. The photo takes over a moment after you stop, and its grain clears over several seconds.
- The photo beside the map shows daylight alone, exposed for the face whatever your camera is set to. **Add my lights** takes that daylight to the set, where your lights, reflectors and flags are. It puts daylight one stop under your flashes, with the two together on exposure.

**Shot card**, at the top right, makes one picture with the photo, the plan and every setting.

## Google's 3D city (optional)

The plain 3D buildings are free and need no key. For Google's photographed city:

1. In [Google Cloud](https://console.cloud.google.com/), make a project and add billing details.
2. Switch on the [Map Tiles API](https://developers.google.com/maps/documentation/tile/3d-tiles).
3. Create an API key. Limit it to the Map Tiles API and to the website `https://catchlight-studio.vercel.app/*`.
4. In the app, open Location, 3D, Google, and paste the key.

Google lets its city be looked at, but not saved or printed. So the 3D view has no save button, and it is never on the shot card. Nothing is worked out from it either: shade still comes from the map, and where a flash falls on the ground, it shows the colour you chose under **Ground**.

The first 1,000 loads a month are free, then Google charges $6 per 1,000 ([prices](https://developers.google.com/maps/billing-and-pricing/pricing)). Choosing Google after opening the app is one load and lasts about three hours. New Google projects billed in the European Economic Area [cannot use it](https://developers.google.com/maps/comms/eea/faq).

## How far to trust the numbers

- The AD200 figures come from Godox's guide numbers and one published meter test of the original AD200. Lights without a published figure are estimated and can be half a stop out or more. Every light says where its figure comes from under **Match my meter, and flash facts**.
- Meter a light once, type the f-number into **Match my meter**, and the app corrects that light.
- What a reflector or flag changes is the light on each part, as a meter held there would read it. A rim light also shines off the skin, so the edge of the face can change less in the photo than the figure says.
- With two people, the difference between their faces is usually within a quarter of a stop of the photo. It can be about a stop out where the edge of one person's shadow crosses the other's face, or when every light is behind them.
- Passing your sync speed is assumed to cost 1.5 stops. Change it under **Camera**, **My camera body**.
- Daylight is a model of a clear, hazy or overcast sky, with the light that comes back up off the ground you choose. Take a meter reading before you shoot.
- Hills come from land surveys. Viganella, an Italian village, is known for losing the sun behind its mountain [from 11 November to 2 February](https://en.wikipedia.org/wiki/Viganella), and the app makes it 9 November to 2 February. Under a steep slope a few steps can change the time by many minutes, so put the pin exactly where they will stand.
- Few trees have a height on the map. The rest are taken to be 10 m tall, the average of the 199,058 trees in [Paris's own survey](https://opendata.paris.fr/explore/assets/les-arbres/). A wood is taken to be 15 m tall, which is a plain estimate.
- A tree in leaf hides the sun almost completely. A bare one takes about a stop off it, going by [measurements under street trees in Gothenburg](https://doi.org/10.1007/s00704-013-1000-3). The dates between which trees are bare are averages for the latitude, so a mild or a cold year moves them.
- The app cannot know about trees that nobody has mapped, hedges, awnings or new buildings. Shadows on the map are drawn as if the ground were level, so on a slope go by the times.
- **Through the lens** shows the shadows of the people and their gear on the ground and on walls, but the light of a flash on the ground only. When they stand in the shade of a building, other spots that only the sky lights can come out up to about 0.7 of a stop too dark. The floor of the set is level, so on a steep slope a stand can hover a little.

## What goes over the internet

Your own store is contacted when you open the app, come back to it or change something. The others are contacted only when you use them:

| Service | When | What it gets |
| --- | --- | --- |
| Your private store on Vercel | the app is open | your saved sets, kit, the lights you typed in and your outdoor plan, never your Google key |
| OpenFreeMap | Location is open, or the set is outdoors | the map area you look at |
| Mapterhorn | the same, for the hills | which squares of the map the pin is in, about 3 km across at the smallest |
| Geofabrik's Postpass | the same, for single trees | a box of about 1 km round the pin |
| Nominatim (OpenStreetMap) | you search for a place | the words you typed |
| Open-Meteo | you press Forecast | the pin's position and date |
| Google | you choose Google in 3D | your key and the area you look at |

If the hills or the trees do not load, the app says so and still answers from the rest. Geofabrik runs [Postpass](https://github.com/woodpeck/postpass-ops) for light use and does not promise to keep it up.

Vercel's free plan is for [personal, non-commercial use](https://vercel.com/docs/limits/fair-use-guidelines), and so are [Open-Meteo's free forecasts](https://open-meteo.com/en/terms).

## Changing it

One improvement per chat works best. Open this folder in Claude Code or Antigravity, start a new chat and say what you want.

1. The chat works on its own branch, and opens a draft pull request as it starts. The draft says what it's changing, what's done and what's next, so Claude and Antigravity can see each other's work, and one can carry on where the other stopped. A draft isn't finished, and may not have been checked yet.
2. Before the pull request leaves draft, a separate Checker compares the new version with the old one: the photo, the readings, the screens, your older saved sets, and how long the photo takes. You don't have to start it. Its answer is in the pull request, and says what it couldn't check. It needs this Mac, so a job done anywhere else says it wasn't fully checked.
3. Vercel adds a test link to the pull request, so you can try the change on your phone or computer. It asks for the same sign-in, and says **Test link** at the top, which the website never does. Sets you save there show on other test links but not on the website, so nothing you try there touches your real ones.
4. Merge the pull request and the website updates by itself. If a check fails, the website stays as it was.

## Run it on this computer

You need [Node.js](https://nodejs.org) 22.12 or newer. In this folder:

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:5178. It says **On this computer** at the top. It keeps its own sets, separate from the website's, and never reaches your store. To use Google's 3D city here too, add `http://localhost:5178/*` to your key's websites.

`npm test` runs the checks. `npm run build` makes a finished copy in `dist`, and `npm run preview` opens that copy with the website's own security rules. `npm run check` compares your branch with the version it started from, on a Mac. `npm run figure` rebuilds the person.
