// Makes the folder `public`, ready to upload to any static web host: node make-public.js
// Only the app itself goes in. Tests, notes and the local server stay here.
const fs = require('fs');
const path = require('path');

const out = path.join(__dirname, 'public');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
fs.copyFileSync(path.join(__dirname, 'index.html'), path.join(out, 'index.html'));
fs.cpSync(path.join(__dirname, 'src'), path.join(out, 'src'), { recursive: true });
// Read by Netlify and Cloudflare Pages. Browsers check for a new version on each visit.
fs.writeFileSync(path.join(out, '_headers'), `/*
  Cache-Control: no-cache
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: microphone=(self), midi=(self)
`);
console.log(`Ready to upload: ${out}`);
