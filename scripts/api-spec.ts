/** Writes docs/openapi.json from the API's own definitions. A test fails when the file is behind them. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApi } from '../src/modules/api/openapi';

writeFileSync(join(import.meta.dirname, '../docs/openapi.json'), `${JSON.stringify(openApi('https://naiview.com'), null, 2)}\n`);
