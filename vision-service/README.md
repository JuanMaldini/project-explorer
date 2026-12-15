# vision-service

Local Python service behind the **Vision** section of Project Explorer. It indexes
renders from the project folders, analyses them on the GPU and answers searches.
The Electron app starts it on its own the first time the section opens and stops
it when the app closes.

## Read-only rule

Project folders and the server are **never written to**. Every write goes through
`pe_vision/safe_io.py`, which only accepts:

- the library folder (the one with a `.projectexplorer` file),
- this PC's cache (`%LOCALAPPDATA%\ProjectExplorer`).

It also explicitly refuses every scan root. Source images are only opened with `"rb"`.
`tests/test_pipeline.py` compares every path, size and mtime of a source tree
before and after a full indexing run.

## Setup (once per PC)

```
npm run vision:setup        # = cd vision-service && uv sync  (Python 3.11, torch CUDA 13)
```

The models download on first use to `%LOCALAPPDATA%\ProjectExplorer\models` (~15 GB):

- `google/siglip2-so400m-patch16-384`: embeddings for image/text search and zero-shot tags
- `florence-community/Florence-2-large`: object detection with boxes, and captions
- `Qwen/Qwen3-VL-4B-Instruct` (4-bit, ~3 GB VRAM, 8.9 GB download): detailed descriptions

## Pipeline (incremental, resumable)

| Stage    | What it does                                                                                             |
|----------|----------------------------------------------------------------------------------------------------------|
| scan     | `os.scandir` of the roots; keeps images inside folders named like the include words, plus those directly in the project folder named with its code |
| ingest   | reads each new or changed file once: hash, 512px thumbnail (library), 1536px preview (local), pHash, palette |
| siglip   | 1152-d embedding per image (fp16)                                                                          |
| zeroshot | setting, time, space, style, lighting, materials, objects from `config/taxonomy.json`; reads no images      |
| florence | objects with boxes (the description comes from Qwen3-VL)                                                                      |
| describe | Qwen3-VL: description, space, style, materials, lighting, camera, visible text, keywords (~5 s/image, batch 4) |
| groups   | the same render as preview, final or another version → one group                                           |
| publish  | a self-contained copy of the DB in `<library>/db/`, for the other PCs                                       |

Analysis is keyed by file *content*, so identical copies are analysed once.
Editing the taxonomy only re-runs `zeroshot`.

## Project codes and clients under NDA

The folder decides. The code of an image is the one of its topmost folder that has one, typed in any
usual way (`FCi-015`, `MOH06`, `Final-ARC003`); the file name only counts when no folder has a code.

`<library>/config/nda-clients.json` lists the clients under NDA (`[{ "code": "ARC", "name": "Arconas" }, …]`).
With the **NDA** checkbox on, the app sends those codes as `hideClients` and every image with a copy in one of
their folders is left out of results and counts. It comes from the paths: editing the list needs no indexing,
only reopening the app. It hides, it does not protect: thumbnails stay in the library.

## Logs

Every dry run and indexing run writes `<library>/logs/dryrun-*.json|txt` and `index-*.json|txt`
(plus `*-latest.json`): totals, time per stage, problems, and images left out because they are
not inside an include folder.

## Run / test by hand

```
uv run python -m pe_vision --port 0 --token dev     # prints PE_VISION_READY port=<n>
npm run test:vision
```

## Searching by project

The search box first checks whether the text names a project or a client (`pe_vision/projects.py`):
a code (`FMG002`, `fmg-002`), a folder name or part of it (`tenet health`), or a client (`FMG`).
Then only those renders are returned, and `match` in the answer says what was recognised. Anything
else is a description and goes through the visual + text ranking. `everywhere: true` skips the check.
