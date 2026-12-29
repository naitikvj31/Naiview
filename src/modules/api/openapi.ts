/** The OpenAPI 3.1 description, made from the same definitions the routes use. `npm run api:spec` writes docs/openapi.json. */
import { z } from 'zod';
import { anchorOf, type Endpoint, ENDPOINTS, problemsOf } from './contract';
import { API, PROBLEMS } from './domain';

type Json = Record<string, unknown>;

/** Zod's own long date patterns say nothing that `format` doesn't. */
function tidy(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(tidy);
  if (!v || typeof v !== 'object') return v;
  const o = v as Json;
  return Object.fromEntries(Object.entries(o).filter(([k]) => k !== '$schema' && !(k === 'pattern' && typeof o.format === 'string')).map(([k, x]) => [k, tidy(x)]));
}
const schemaOf = (s: z.ZodType): Json => tidy(z.toJSONSchema(s, { io: 'input' })) as Json;

function parametersOf(place: 'path' | 'query', s: z.ZodObject): Json[] {
  const { properties = {}, required = [] } = schemaOf(s) as { properties?: Record<string, Json>; required?: string[] };
  return Object.entries(properties).map(([name, { description, ...schema }]) => ({ name, in: place, required: required.includes(name), ...(description ? { description } : {}), schema }));
}

const LIMITS = Object.fromEntries(['RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset'].map((h) => [h, { $ref: `#/components/headers/${h}` }]));

function operation(id: string, e: Endpoint, site: string): Json {
  const byStatus = new Map<number, string[]>();
  for (const code of problemsOf(e)) byStatus.set(PROBLEMS[code].status, [...(byStatus.get(PROBLEMS[code].status) ?? []), code]);
  const parameters = [...parametersOf('path', e.params), ...parametersOf('query', e.query)];
  if (e.body) parameters.push({ $ref: '#/components/parameters/IdempotencyKey' });
  return {
    operationId: id,
    summary: e.title,
    description: e.about,
    externalDocs: { url: `${site}/developers#${anchorOf(id)}` },
    security: [{ ApiKey: [e.scope] }],
    ...(parameters.length ? { parameters } : {}),
    ...(e.body ? { requestBody: { required: true, content: { 'application/json': { schema: schemaOf(e.body), example: e.example.body } } } } : {}),
    responses: {
      [e.status]: {
        description: 'Done.',
        headers: { ...LIMITS, ...(e.body ? { 'Idempotent-Replayed': { $ref: '#/components/headers/Idempotent-Replayed' } } : {}) },
        content: { 'application/json': { schema: schemaOf(e.answer), example: e.example.answer } },
      },
      ...Object.fromEntries(
        [...byStatus].sort(([a], [b]) => a - b).map(([status, codes]) => [status, { description: `code: ${codes.join(', ')}`, content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } } }]),
      ),
    },
  };
}

export function openApi(site: string): Json {
  const paths: Record<string, Json> = {};
  for (const [id, e] of Object.entries(ENDPOINTS)) paths[e.path] = { ...paths[e.path], [e.method]: operation(id, e, site) };
  const whole = { type: 'integer' };
  return {
    openapi: '3.1.0',
    info: { title: 'NaiView API', version: '1', summary: 'Read your reviews and leads, send review invites and report conversions.', description: `Guide: ${site}/developers` },
    servers: [{ url: site }],
    paths,
    components: {
      securitySchemes: { ApiKey: { type: 'http', scheme: 'bearer', description: 'A secret key from your API keys page. Use it on a server, never in a browser or an app.' } },
      parameters: {
        IdempotencyKey: { name: 'Idempotency-Key', in: 'header', required: true, description: `A new random value for each new request. Repeating a request within ${API.replayHours} hours gives its first answer again.`, schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,200}$' } },
      },
      headers: {
        'RateLimit-Limit': { description: 'Requests a minute for this key.', schema: whole },
        'RateLimit-Remaining': { description: 'Requests left in this minute.', schema: whole },
        'RateLimit-Reset': { description: 'Seconds until the count starts again.', schema: whole },
        'Idempotent-Replayed': { description: 'true when this is the first answer given again.', schema: { type: 'string', const: 'true' } },
      },
      schemas: {
        Problem: {
          type: 'object',
          description: 'RFC 9457 problem details. Check code: it never changes, and the words may.',
          required: ['type', 'title', 'status', 'detail', 'code', 'request_id'],
          properties: {
            type: { type: 'string', format: 'uri' },
            title: { type: 'string' },
            status: whole,
            detail: { type: 'string' },
            code: { type: 'string', enum: Object.keys(PROBLEMS) },
            request_id: { type: 'string' },
            errors: { type: 'array', items: { type: 'object', required: ['field', 'message'], properties: { field: { type: 'string' }, message: { type: 'string' } } } },
          },
        },
      },
    },
  };
}

export interface FieldLine {
  name: string;
  place: string;
  required: boolean;
  words: string;
}

/** One schema's fields as the developer page lists them. */
export function fieldsOf(s: z.ZodObject, place: string): FieldLine[] {
  const { properties = {}, required = [] } = schemaOf(s) as { properties?: Record<string, Json>; required?: string[] };
  return Object.entries(properties).map(([name, p]) => {
    const kinds = Array.isArray(p.enum) ? `One of ${p.enum.join(', ')}.` : '';
    return { name, place, required: required.includes(name), words: [p.description, kinds].filter(Boolean).join(' ') };
  });
}
