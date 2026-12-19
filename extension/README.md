# The extension

TypeScript in `src/`, pages and icons in `static/`, built into `dist/`, which is the folder Chrome loads.

```
npm install          once
npm run build        src/ + static/ -> dist/
npm run watch        build again on every save
npm run typecheck    find type errors
npm test             unit tests
```

To try it: `chrome://extensions` → Developer mode → "Load unpacked" → `extension/dist`. For a server other than
`http://localhost:8000`, copy `static/config.example.json` to `extension/config.json` (never committed) and build.
`infra/aws/deploy.sh` builds the extension itself.

## Where to change what

| I want to change | File |
| --- | --- |
| a text, or add a language | `src/i18n/mk.json` (how: `src/i18n/translate.ts`) |
| a time, limit or link | `src/config/settings.json` |
| colours and layout on the player | `static/content.css` |
| how the button or the start panel words things | `src/content/ui/buttonView.ts`, `startPanelView.ts` |
| support for another streaming site | a new class like `src/content/site/netflixSite.ts`, and its address in `static/manifest.json` |

## The parts

Chrome runs an extension's code in separate places that can only send each other messages. Each has a folder with a
`main.ts`.

| Folder | Runs | Does |
| --- | --- | --- |
| `src/page/` | inside the site's own page | gets the subtitles from Netflix's or YouTube's player |
| `src/content/` | beside the page | decides what plays when, and draws on the player |
| `src/background/` | in the extension | the only part that calls our server |
| `src/popup/`, `src/welcome/` | their own pages | settings, and the guide after installing |
| `src/website/` | on our website | connects the extension to a server whose link changed |
| `src/shared/`, `src/subtitles/`, `src/i18n/`, `src/config/` | imported by the others | messages and types, subtitle files, texts, settings |

In `src/content/`, `dubbingController.ts` runs ten times a second and asks the others: `session/` (the server),
`clips/` (fetching lines), `audio/` (playing them), `start/` (waiting or starting in English), `ui/` (drawing).

## House rules

- One file, one job. If describing it needs "and", split it.
- A function's name says what it does (`isHeldAtStart`, `requestUpcoming`); a comment says why.
- No texts, links or tunable numbers in the code: they go in `mk.json` and `settings.json`.
- What to show (`…View.ts`) is kept apart from drawing it, so that it can be tested without a browser.
