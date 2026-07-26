# Project Explorer

![Info](./info.png)

Desktop app (**Electron + React**) to save and explore your projects as cards: **search**, filter by **categories** and **tags**, **add / edit / delete**, and open a project folder straight from the system.

## Quick start

```bash
npm install
npm run dev      # live app with hot reload
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app with hot reload (Vite + Electron) |
| `npm run build` | Builds main, preload and renderer into `out/` |
| `npm run preview` | Runs the production build without packaging |
| `npm run dist:win` | Builds the Windows installer into `release/` |
| `npm run generate:icons` | Regenerates every icon from `resources/icons/Logo.png` |
| `npm run migrate:library <file.json>` | Converts a library file from an older version |
| `npm test` | Runs the tests for the shared project model |

## Where the data lives

`data.json` holds the project list. It is stored in `%AppData%\ProjectExplorer\data.json`, both in development and once installed, and is seeded from `resources/data.json` the first time the app runs.

A project looks like this:

```json
{
  "title": "CCN150",
  "images": ["C:\\...\\view1.jpg", "C:\\...\\view2.jpg"],
  "path": "C:\\...",
  "category": ["patio", "mesas"],
  "tag": ["mesa"],
  "id": "faa3e013-..."
}
```

The first image is the cover. Categories and tags are the same kind of thing — a list of labels, typed with `,` or `;` between them. Files written by older versions used a single `img` field, a single category string and no `id`; all three are migrated automatically the first time the app opens them.

### Shared library (several PCs)

Point every PC at the same `.json` file — any name, in any shared folder — and everyone sees the same library. Saving is protected in three layers:

1. **Atomic writes** — the file is written to a temporary name and renamed into place, so a dropped connection can never leave a truncated `data.json`.
2. **A cross-machine lock** — a `.lock` file next to the library stops two PCs from writing at the same instant. It is treated as abandoned after 15 seconds so a machine that was shut down mid-save cannot block the team.
3. **A three-way merge** — before writing, the app re-reads the shared file and applies only the changes this PC actually made, matching projects by `id`. A PC with a stale copy can no longer erase projects someone else added.

When two people edit the *same* project, the last save wins — but only for that project.

Because a library is just a file, you can keep several (`furniture.json`, `architecture.json`, …) and switch between them from the library menu, which remembers the recent ones.

### Missing files

A stored path that no longer exists is dropped from view and marked with a small amber warning — on the card, and listed inside the editor so you can fix or remove it. Nothing is ever deleted automatically: another PC may have that drive mapped and see the file perfectly.

If a whole share stops responding, every path would look missing at once, so that case is detected separately and nothing gets marked at all — the warnings only ever appear for files that are genuinely gone.

## Changing the logo

Replace `resources/icons/Logo.png` (square, 512×512 or larger) and run `npm run generate:icons`. That single file produces the favicon, the in-app logo, the placeholder for projects without an image, the window icon and the `.exe` / installer icon.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Z` | Undo (up to 10 steps) |
| `Ctrl+Y` / `Ctrl+Shift+Z` | Redo |
| `Ctrl+N` | Add project |
| `←` / `→` | Previous / next image, in the detail view |
| `Esc` | Close the open dialog |

Right-clicking a tag or category chip renames it across the whole library; using a name that already exists merges the two.

## How it works

The React UI reads and filters the list; saving goes through IPC to the main process, which owns the JSON file and the system actions (open a folder, pick images and folders, copy text).

Project images are never loaded straight from disk by the renderer. They are served through a dedicated `app-img://` protocol that validates the path and returns a cached, downscaled thumbnail from `%AppData%\ProjectExplorer\thumbs` — which is what keeps the grid fast when the images live on a network share.

## Layout

```
src/
  main/       Electron main process (window, IPC, data store, sync, thumbnails)
  preload/    The bridge exposed to the renderer
  renderer/   React UI
  shared/     The project model, used by both sides
resources/    Logo source and the seed data.json (shipped with the app)
scripts/      Icon generation
```
