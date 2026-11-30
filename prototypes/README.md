# prototypes/

Static material that is **not part of the CODR application** (`apps/api`, `apps/web`). Nothing in this folder is a production feature of the product, and nothing here talks to the API or to a database.

| Path | Status | What it is |
|---|---|---|
| `landing/` (pages, `css/`, `js/`, `i18n/`, `config/`) | Static prototype site | The public landing page. `apps/web` publishes it at `/` with `npm run build:pages`. It is a prototype: the sign-in page and the contact form send nothing, and the English and Arabic texts are unreviewed drafts. See `docs/PROJECT_STATUS.md` |
| `landing/*.png` | Reference screenshots | Captures of the landing sections at 1440 and 768 pixels. Nothing reads them |
| `landing/serve.js` | **Developer helper** | A dependency-free static server for the landing, for people who open the folder without Vite. It listens on `127.0.0.1` only, answers `GET` and `HEAD`, and serves only files inside `prototypes/landing`. The Pages build never publishes it (`apps/web/src/build/assemblePages.test.ts` asserts that) |
| `landing/dev/primitives.html` | **Developer helper** | A page that shows the landing's UI primitives while they are being built. Not part of the product; the Pages build never publishes it |
| `identity-preview/` | **Experimental design previews** | Four standalone pages that show three alternative visual identity directions (Mühür, Şantiye and Akış) with the same dashboard mock content, plus an `index.html` that links to them |

## The identity previews

- They are design exploration, not an implemented theme: the application does not use them and no build includes them.
- The chooser page still says that no direction has been approved yet. That text predates the owner's decision recorded in `docs/MASTER_ROADMAP_v2.md` (the Şantiye direction); the pages were not updated afterwards.
- They load their fonts from Google Fonts, so opening them from the Internet sends a request to Google. They use fictional sample data.
- Open `identity-preview/index.html` directly in a browser. No server and no build step are needed.

## Running the landing locally

```
cd prototypes/landing
node serve.js            # http://localhost:8080  (PORT=3000 node serve.js for another port)
```

`landing/dev/primitives.html` is then served at `/dev/primitives.html`. With Vite (`apps/web`, `npm run dev`) the landing is served at `/` as well.
