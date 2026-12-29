/**
 * Architecture rules (section 13), checked on every `npm run check`:
 * - a module uses another module only through its index.ts, and only along the allowed edges;
 * - domain.ts files stay pure (no database, no HTTP);
 * - platform and shared views never import a module.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SRC = join(ROOT, 'src');

/** Which modules each module may use. Everything else is a violation. */
const ALLOWED: Record<string, string[]> = {
  catalog: [],
  identity: [],
  trust: [],
  billing: ['identity'],
  vendors: ['catalog', 'identity', 'reviews', 'trust', 'billing'],
  reviews: ['catalog', 'identity', 'trust'],
  commerce: ['catalog', 'vendors', 'identity'],
  discovery: ['catalog', 'reviews', 'commerce', 'help', 'community', 'news'],
  promises: ['catalog', 'identity', 'vendors', 'discovery'],
  pages: ['notices'],
  notices: ['identity'],
  news: ['identity', 'reviews', 'safety'],
  staff: [],
  desk: ['staff', 'reviews', 'catalog', 'identity', 'trust', 'safety', 'help', 'invites', 'support', 'vendors', 'promises', 'discovery', 'status', 'insights', 'privacy', 'notices', 'community', 'news', 'sales', 'billing'],
  privacy: ['catalog', 'identity', 'reviews', 'vendors', 'trust', 'invites', 'shortlists', 'commerce', 'support', 'community', 'news', 'safety', 'automations', 'api', 'sales', 'billing'],
  invites: ['catalog', 'identity', 'vendors', 'reviews', 'billing'],
  insights: ['catalog', 'identity', 'vendors', 'reviews', 'invites', 'discovery'],
  shortlists: ['catalog', 'identity', 'discovery', 'reviews'],
  safety: ['staff'],
  help: ['status'],
  status: [],
  support: ['identity', 'staff', 'vendors', 'help'],
  community: ['catalog', 'identity', 'reviews'],
  automations: ['catalog', 'identity', 'vendors', 'reviews', 'commerce', 'discovery', 'invites', 'billing'],
  api: ['catalog', 'identity', 'vendors', 'reviews', 'commerce', 'discovery', 'invites', 'automations'],
  // Nothing that rates, ranks or moderates may ever appear on a line that allows sales.
  sales: ['catalog', 'discovery', 'staff', 'billing'],
};

const PURE_FORBIDDEN = [/^drizzle-orm/, /^hono/, /^postgres$/, /\/repo$/, /\/service$/, /\/routes$/, /platform\/db/, /platform\/http/, /platform\/store/];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]/g)) out.push(m[1]!);
  for (const m of text.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1]!);
  return out;
}

const moduleOf = (abs: string): string | null => {
  const rel = relative(join(SRC, 'modules'), abs);
  return rel.startsWith('..') ? null : rel.split(sep)[0]!;
};

const problems: string[] = [];
const files = walk(SRC);

for (const file of files) {
  const rel = relative(ROOT, file);
  const own = moduleOf(file);
  const base = file.split(sep).pop()!;
  for (const spec of importsOf(file)) {
    const target = spec.startsWith('.') ? resolve(dirname(file), spec) : null;
    const targetModule = target ? moduleOf(target) : null;

    if (base === 'domain.ts' && PURE_FORBIDDEN.some((re) => re.test(spec))) problems.push(`${rel}: domain files must stay pure, but import "${spec}"`);

    if (!own) {
      const inShared = rel.startsWith(`src${sep}platform`) || rel.startsWith(`src${sep}views`);
      // The schema file is the one place that gathers every module's tables for Drizzle.
      const schemaRoot = rel === join('src', 'platform', 'db', 'schema.ts') && spec.endsWith('/tables');
      if (inShared && targetModule && !schemaRoot) problems.push(`${rel}: platform and shared views must not import modules ("${spec}")`);
      continue;
    }
    if (!targetModule || targetModule === own) continue;

    const intoIndex = target === join(SRC, 'modules', targetModule) || target === join(SRC, 'modules', targetModule, 'index');
    // Type-only imports of another module's tables are not allowed either: go through index.ts.
    if (!intoIndex) problems.push(`${rel}: import "${spec}" reaches inside module "${targetModule}"; use its index.ts`);
    if (!(ALLOWED[own] ?? []).includes(targetModule)) problems.push(`${rel}: module "${own}" may not use module "${targetModule}"`);
  }
}

for (const mod of readdirSync(join(SRC, 'modules'))) {
  if (!(mod in ALLOWED)) problems.push(`src/modules/${mod}: new module; add it to ALLOWED in scripts/check-boundaries.ts`);
  try {
    statSync(join(SRC, 'modules', mod, 'index.ts'));
  } catch {
    problems.push(`src/modules/${mod}: has no index.ts`);
  }
}

if (problems.length) {
  console.error(`Boundary check failed (${problems.length}):\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(`Boundary check passed: ${files.length} files, ${Object.keys(ALLOWED).length} modules.`);
