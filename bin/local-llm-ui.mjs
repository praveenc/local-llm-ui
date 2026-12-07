#!/usr/bin/env node
// The command of the npm package. `npm run build` makes dist-server/main.js
const { main } = await import('../dist-server/main.js');
await main(process.argv.slice(2));
