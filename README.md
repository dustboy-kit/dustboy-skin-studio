# Example design repository

A repository for the NC28 board's **Skins** list (like a custom repository in Home Assistant).

Add it on the board: open `http://<board>/skin/repos` and add `dustboy-kit/dustboy-skin-studio@skin-repo-example`.
Then Settings > Skins on the board lists these designs; tap one to download it.

## Make your own

1. Make the designs in the Skin Studio and download each `.skin.wasm`.
2. Put them in a public GitHub repository, e.g. in `skins/`.
3. Add `index.json` in the repository root: a list with, for every design,
   `name`, `title`, `path` (relative to the repository root) and `sha256` (of that file).
   Compute it with `shasum -a 256 skins/x.skin.wasm`.
4. Add `owner/repo` (or `owner/repo@branch`) on the board's `/skin/repos` page.

The board only reads `https://raw.githubusercontent.com/owner/repo/branch/`, checks every file against its
`sha256`, and runs the same safety checks as for an upload. A design is data only: it cannot run code.
