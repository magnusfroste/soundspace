# SoundSpace

> Ambient music for businesses — the player a venue uses: curated playlists from a shared catalogue, smart scheduling and announcements. Music is made in a separate app (SoundSpace Studio); agents administer the catalogue over MCP at `/mcp`.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

## Tech Stack

- React + TypeScript + Vite
- Tailwind CSS + shadcn/ui
- Shipholm: Supabase's API on SQLite (`shipholm/server.mjs` – auth, data, storage, edge functions), used through `supabase-js`
- Framer Motion

## Getting Started

```sh
git clone <YOUR_GIT_URL>
cd <YOUR_PROJECT_NAME>
npm i
npm run dev
```

## License

This project is licensed under the [MIT License](LICENSE).

## Support

If you find SoundSpace useful, consider buying me a coffee ☕

[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-ffdd00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/soundspace)

## On Shipholm

This branch (`shipholm`) is the player and the catalogue, live at https://soundspace.shipholm.dev.
A push to it is the deploy. The music is made in a second app,
[soundspace-studio](https://github.com/magnusfroste/soundspace-studio), which delivers finished songs
through this app's `/mcp`.

`shipholm/server.mjs` serves the built site and answers what `supabase-js` asks from SQLite on the
app's disk (`shipholm/schema.sql`, `shipholm/backend.mjs`). `.env` is in the repository on purpose: the
build needs it, and it holds public values only (addresses and the publishable key). Secrets are set on
the app in Shipholm, never here.
