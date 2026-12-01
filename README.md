# Fencing Distance Game

A free, offline browser game that helps young foil fencers practice **distance** and **timing** between lessons.
The UI is in Korean.

## What it trains

| Stage | Mode | What the child practices |
|---|---|---|
| 1–3 | Attack | Read the gap and pick the action that reaches: extension, lunge, advance-lunge, two advances + lunge (side view with distance bands → no bands with a timer → first-person view) |
| 4–5 | Attack on preparation | Follow the coach's steps, keep out of his reach, and lunge as he steps in (side view with a floor guide → first-person view) |

Parry-riposte drills (lateral parries, circular sixte, counter-riposte) with a measured parry-to-riposte time are planned next.

Distances are set per child in the parent screen (hold the gear for 2 seconds), so the game matches the child's real extension and lunge lengths.

## Run

No build step and no dependencies.

```sh
node tools/serve.mjs 8000   # then open http://localhost:8000/app/
npm test                    # node --test, Node 20+
```

After changing anything under `app/`, run `npm run build:sw` to refresh the offline cache list.

Controls: keys 1–4 (attack stages), ← → and Enter (stages 4–5), or the on-screen buttons on iPad.

## Tech

Vanilla ES modules, Canvas 2D, a service worker for offline play (installable as a PWA on iPad Safari).
Judging uses input timestamps, not frames. Progress is stored only in the browser's localStorage.

## License

MIT
