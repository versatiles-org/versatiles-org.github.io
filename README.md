[![License](https://img.shields.io/badge/license-Unlicense-green)](https://unlicense.org/)

# versatiles.org Website

Repository for building the website for [versatiles.org](https://versatiles.org).

## Installation

Clone the repository and install the dependencies:

```bash
git clone "https://github.com/versatiles-org/versatiles-org.github.io.git
cd versatiles-org.github.io
npm install
```

Requires Node.js 24 or newer — the sources are TypeScript and run directly via
Node's type stripping, with no build step.

## Development Scripts

- `npm run dev`: Watches `src/` and `docs/`, rebuilds on change and serves the site
  locally with live reload - basically a "**developer mode**".
- `npm run build`: Builds the site and outputs it to the `/dist/` directory for production use.
- `npm test`: Runs the test suite.
- `npm run test:browsers`: Builds the site and checks the menu, the donation buttons, the foldable
  sections and the tile clock in Chromium, Firefox and WebKit.
  Run `npx playwright install chromium firefox webkit` once first.
- `npm run check:links`: Checks the links and anchors within the built site. CI doesn't deploy a
  site with a broken one. Needs `npm run build` and [lychee](https://lychee.cli.rs)
  (`brew install lychee`).
- `npm run check:links:external`: Checks the links to other sites. CI does this daily and only
  warns, in the summary of the run.
- `npm run check`: Formats, lints, typechecks and tests - everything CI runs.

## The tile clock

The front page shows how many tiles tiles.versatiles.org has delivered, and what they would have cost
at commercial providers. The counts come from <https://tiles.versatiles.org/tile-stats.json>, which that
server updates once a day; the page estimates the tiles since then. Without that file, the clock
stays hidden.

The prices are in `src/tile-clock/costs.ts`. To update a price or add a provider, edit `PROVIDERS`
there, set `PRICES_CHECKED` to today, and adjust the expected costs in `costs.test.ts`.
