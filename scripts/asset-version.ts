/** Prints the asset version for a Worker deploy: a hash of the files, the same one the Node server uses. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const hash = createHash('sha256');
for (const f of ['public/assets/app.css', 'public/assets/app.js', 'public/assets/passkey.js', 'public/assets/votes.js', 'public/assets/business.css', 'public/assets/business.js', 'public/assets/zone.js', 'public/assets/hi.css', 'public/assets/hi.js']) hash.update(readFileSync(f));
process.stdout.write(hash.digest('hex').slice(0, 10));
