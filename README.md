# Limo

Seat booking for shared rides on fixed routes in Upper Egypt (Jahina to Kawamel and back). Passengers pick a trip, pay by mobile transfer, upload the receipt, and the admin confirms. Drivers publish trips and see their wallet. The admin reviews payments, drivers, complaints and weekly payouts.

Built by Taha Rizk Noreldin Abu Zaid and Ibrahim Mohamed Ali. The interface is Arabic (right to left).

## Live demo (GitHub Pages)

The `docs/` folder is a static demo. It runs a fake API inside the browser with synthetic data (made-up names and phone numbers). There is no server, nothing is saved, and no real user data is included. Use the banner at the top to enter as a passenger, a driver or an admin.

This demo is not the production app. The real app is a Node.js server with a database, so it cannot run on GitHub Pages.

## The real app

- `app/`: Node.js API server (SQLite or Turso), serves the built UI.
- `ui/`: React + Vite interface.
- `test-*.mjs`: regression tests for the server.

Run locally:

```
npm install
cd ui && npm install && npx vite build && cd ..
node app/server.mjs
```

Rebuild the demo: `cd ui && ./build-demo.sh`, then copy `ui/dist-demo` to `docs/`.

Configuration (admin phone, secrets, database URL) comes from environment variables. No secrets are stored in this repository.
