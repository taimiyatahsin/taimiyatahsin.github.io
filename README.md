# Taimiya Tahsin — Portfolio

Personal portfolio featuring selected Android and web projects.

## Live website

https://taimiyatahsin.github.io/

## Built with

- HTML, CSS and TypeScript, with no framework
- three.js for the room the projects hang in
- Vite for the build

## Features

- Pinned project frames with a camera that pulls focus as you scroll
- A complete still version: the Pause button, reduced-motion settings, no JavaScript, no WebGL, or `?still` in the URL
- Responsive layout, keyboard menu (Ctrl/Cmd K) and accessible navigation
- Optional visitor greeting: `?name=Rupom` greets for that visit only and is never saved

## Connect

- GitHub: https://github.com/taimiyatahsin
- LinkedIn: https://www.linkedin.com/in/taimiyatahsin/
- ORCID: https://orcid.org/0009-0007-9107-0176
- CodePen: https://codepen.io/taimiyatahsin
- Bluesky: https://bsky.app/profile/taimiyatahsin.bsky.social
- Email: taimiyatahsin1@gmail.com

## Run locally

```
npm install
npm run dev
```

## Publish

GitHub Pages serves the root of `main`. `npm run build` writes `index.html`, `assets/` and `images/` there, so run it and commit the result with your change. Edit `src/` and `public/`, never those three.

- Text and projects: `src/index.html`
- Styles: `src/styles/`
- Camera and planes: `src/world/`, adapted from [rupom.dev](https://rupom.dev)
- Pictures: `npm run capture` takes them again from the live projects (needs Google Chrome)

© Taimiya Tahsin
