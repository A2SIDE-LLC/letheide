<p align="center"><img src="brand/lockup-dark.svg" alt="Lethe IDE" width="420"></p>

English · [한국어](README.ko.md)

> Unofficial fan-made tool. Not affiliated with Project Moon or the Lethe developers. Contains no game assets.

Lethe IDE is an editor for making Limbus Company mods with the **Lethe** mod framework. Identity, skill and buff data, localized text, frame-based motions, effects, battle maps and story scenes are all edited in one window. Unity is not required, except for baking particle effects.

There are two ways to use it. Run `letheide` on your own PC and the editor opens in your browser, editing the mods in your game folder directly. Or host it as a site: users sign in with Discord, mods are stored on the server, and a small companion program (`letheide-link`) on each user's PC syncs them into the game folder. Every account also gets an MCP address so users can connect their own AI.

## Features

| Screen | What it does |
|---|---|
| Tutorial | A guided walkthrough that builds a practice mod from start to finish, step by step. |
| Easy / Expert | Easy mode shows skills as cards and effects as blocks, no JSON needed. Expert mode is a Monaco JSON editor with completion, ID names inline, hover docs and go-to-definition (`F12`). Both edit the same file. |
| Dictionary | Search the game data (`dumpedData`) for identities, skills, passives, buffs, E.G.O, enemies, appearances and scripts by ID or name. **Clone to my mod** copies an original entry together with its skills, passives and text. |
| Validator | JSON errors, unknown or duplicate IDs, PNGs the game cannot read, folder naming rules, all with line numbers. |
| Motion studio | Drop PNGs to make frames, position them on a stage, add sound, movement, damage, zoom and shake on a timeline, and preview them in battle. |
| Effects | Props, particles, light, afterimage, flash and hit-stop effects for skills. |
| Story | Dialogue scenes with voice, battle start/end dialogue and chapters. |
| Apply / Game test | Copies changed files into the game, launches it, runs a battle with chosen skills, and collects errors and screenshots. |
| ZIP export | Packs the whole mod folder. |

Overwritten or deleted files are kept in `history/` and `trash/` under the settings folder (`~/.config/letheide`, or `%AppData%\letheide` on Windows). The UI is available in Korean, English, Japanese, Chinese, Spanish and Russian.

## Use it on your PC

```
letheide                  # opens the editor in your browser (http://127.0.0.1:4380)
letheide --lethe <dir>    # point at the Lethe folder (a game or BepInEx folder also works)
letheide --port 4381
letheide --no-open        # do not open a browser
```

On Windows, put `letheide.exe` anywhere and run it. It looks for Lethe in the default Steam paths and asks for a folder if it cannot find one. The dictionary needs game data: run the game once with Lethe installed and `BepInEx/plugins/Lethe/dumpedData` will be created.

## Use it as a site

1. Sign in with Discord (only name and avatar are requested).
2. Upload your game data: zip the `dumpedData` folder. If someone already uploaded the same game version, the shared index is reused.
3. Download `letheide-link` from **Account · MCP**, run it on your PC and paste your MCP address once.
4. Mods edited on the site are now synced into `BepInEx/plugins/Lethe/mods`.

`letheide-link` only touches files it created. Files you changed by hand in the game folder are moved to `letheide-link-backup/` before being replaced. It also re-uploads game data after game updates (`--no-dump` to disable), runs game tests requested by the site, and runs Unity in `-batchmode` to bake particles.

### Connect an AI (MCP)

Each account gets a secret address, `https://<domain>/mcp/<token>`. Add it to an AI client as an MCP server and the AI can read and edit your mods and test them in the game.

- The address works like a password. If it leaks, press **New address** under **Account · MCP**; the old one stops working immediately.
- Tools: `guide`, `list_mods`, `create_mod`, `list_files`, `read_file`, `write_file`, `write_files`, `write_file_base64`, `delete_file`, `search_data`, `get_vanilla`, `import_vanilla`, `validate`, `data_shape`, `script_info`, `apply`, `run_test`, `test_result`, `game_log`, `game_control`, `link_status`, `build_particles`, `job_status`
- Everything the AI did is listed under **AI activity**.

### Baking particle effects

Create `vfx/<name>.particle.json` in a character folder and press **Build particles for this character**. Unity on your PC bakes it into `lvfx_<mod>_<character>.bundle`, which is synced into the game. Reference it from `CharacterVFX.json` with `"prefab": "<name>"`.

- Unity must match the game version (currently 6000.3.12f1) with Windows Build Support. `letheide-link --install-unity` installs it through Unity Hub. Sign in to Unity (free license) once by hand.
- The first build takes 3 to 10 minutes; later builds about a minute.
- The editor preview is approximate. Shader Graph shaders are not supported yet.

## Build

Requirements: Go 1.27+, Node.js (npm), .NET SDK 6+, and a game folder with Lethe installed (the plugins reference game assemblies).

```
(cd web && npm install)
LIMBUS_DIR="/path/to/Limbus Company" ./tools/build.sh
```

Output in `dist/`:

| File | Contents |
|---|---|
| `letheide`, `letheide.exe` | Editor and site server, with the UI embedded |
| `letheide-link`, `letheide-link.exe` | Companion program for users' PCs |

The game plugins (`plugin/`, `plugins/`) are built first and embedded into `letheide-link`, so the link program needs them to build. For UI-only work, `cd web && npm run dev` is faster; rebuild and restart the server to ship UI changes.

### Tests

```
./tools/smoke.sh                 # server API and UI unit tests; exit code is the result
node tools/i18n-keys.cjs         # refresh UI string keys
node tools/i18n-check.cjs en     # missing translations (also ja zh es ru)
```

`smoke.sh` uses ports 4391 and 4392. Link tests that read real game files only run when `LIMBUS_LOCALLOW` (the game's AppData/LocalLow) and `LIMBUS_STREAMING` (StreamingAssets) are set.

## Hosting

```
DISCORD_CLIENT_ID=… DISCORD_CLIENT_SECRET=… \
  letheide serve --data /srv/letheide --addr 127.0.0.1:4380 --public-url https://<domain>
```

- Add `https://<domain>/auth/callback` as an OAuth2 redirect in the Discord developer portal.
- Put an HTTPS reverse proxy (nginx, Caddy, …) in front.
- To offer the link program for download, place `dist/letheide-link{,.exe}` in `<data>/downloads/`.
- Each user's mod folder is limited to 300 MB.
- `--dev-login` allows `/auth/dev?name=…` without Discord, for testing only. Never enable it on a public server.
- Reverse proxy access logs contain MCP addresses including tokens. Do not share them.

## Layout

```
server/   Go server: file API (sandboxed to mod folders), dictionary index, validator, PNG conversion,
          data shape inference, site mode (login, users, MCP), game test relay
web/      React + Monaco UI
  src/blocks/    easy mode blocks
  src/motion/    motion studio
  src/locales/   translations
link/     companion program (Go); link/unity/ is the Unity project template for particles
plugin/   game-side plugins LetheHotEnums, LetheOldEvents (C#)
plugins/  Motions helper plugins MotionsFacing, MotionsFlair (C#)
tools/    build, test and translation tools
brand/    logo
```

## Ground rules

- No original game assets (character art, backgrounds, UI) go into this repository. The editor shows names and colors only; it does not extract or redraw original art.
- Practice and example images were made for this project.

## License

[GNU AGPL-3.0](LICENSE) with a [linking exception](LICENSE-EXCEPTION.md).

- Anyone may use, modify and redistribute it.
- If you distribute a modified version **or run it as a network service**, you must publish its full source under the same license.
- The exception allows combining it with the game, BepInEx, Lethe, Motions and Unity without publishing their source.
- The Lethe IDE name and logo (`brand/`) are not covered by the AGPL: all rights reserved by A2SIDE LLC. Forks must use their own name and logo.
- See [NOTICE.md](NOTICE.md) for trademarks and third-party code.

## References

- Lethe documentation: https://docs.lethelc.site
- LEAGUE-OF-NINE/motions (MIT): motion rules from `Motions/*.cs` and `schema/schema.json` (`third_party/motions/LICENSE`)

---

<p align="center">
  <sub>Developed by</sub><br>
  <a href="https://a2side.com"><img src="brand/a2side.png" alt="A2SIDE" width="200"></a>
</p>
