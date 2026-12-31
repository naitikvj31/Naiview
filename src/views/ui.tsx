/** Design-system components (section 19). Markup only: every style lives in /assets/app.css. */
import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"></circle><path d="M20 20l-4-4"></path>',
  check: '<path d="M5 12l5 5L20 7"></path>',
  x: '<path d="M6 6l12 12M18 6L6 18"></path>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"></path>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"></path>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"></path><path d="M8.5 12l2.5 2.5 4.5-5"></path>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"></rect><path d="M3 7l9 6 9-6"></path>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"></rect><path d="M3 10h18M8 3v4M16 3v4"></path>',
  clock: '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path>',
  users: '<circle cx="9" cy="8" r="3.5"></circle><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"></path><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21 20c0-2.6-1.6-4.8-4-5.6"></path>',
  user: '<circle cx="12" cy="8" r="4"></circle><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"></path>',
  award: '<circle cx="12" cy="9" r="6"></circle><path d="M8.5 14L7 21l5-3 5 3-1.5-7"></path>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"></path>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3"></path>',
  globe: '<circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"></path>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"></path><circle cx="12" cy="12" r="3"></circle>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M3 20h18"></path>',
  home: '<path d="M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"></path>',
  box: '<path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10"></path>',
  star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"></path>',
  file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"></path><path d="M14 3v5h5"></path>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"></path>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"></path>',
  info: '<circle cx="12" cy="12" r="9"></circle><path d="M12 11v5M12 8h.01"></path>',
  alert: '<path d="M12 3l10 18H2z"></path><path d="M12 10v5M12 18h.01"></path>',
  compare: '<path d="M8 4v16M16 4v16M4 8h4M16 16h4"></path>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1"></rect><rect x="13" y="4" width="7" height="7" rx="1"></rect><rect x="4" y="13" width="7" height="7" rx="1"></rect><rect x="13" y="13" width="7" height="7" rx="1"></rect>',
  logout: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 8l-4 4 4 4M6 12h10"></path>',
  chat: '<path d="M4 5h16v11H9l-5 4z"></path>',
  flag: '<path d="M5 21V4M5 4h12l-2.5 4.5L17 13H5"></path>',
  upload: '<path d="M12 19V6M6 12l6-6 6 6"></path>',
  shop: '<path d="M4 9l1-5h14l1 5M4 9h16v11H4zM9 20v-6h6v6"></path>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"></path>',
  key: '<circle cx="8" cy="15" r="4"></circle><path d="M11 12l9-9M17 6l3 3M15 8l2 2"></path>',
  plus: '<path d="M12 5v14M5 12h14"></path>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"></path>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"></path>',
} satisfies Record<string, string>;

export type IconName = keyof typeof ICONS;

/** For names that come from data (a category's icon): unknown names fall back to a box. */
export function iconName(v: string): IconName {
  return v in ICONS ? (v as IconName) : 'box';
}

export function Icon(props: { name: IconName; size?: number; class?: string }) {
  const s = props.size ?? 18;
  return (
    <svg class={props.class ? `ic ${props.class}` : 'ic'} width={s} height={s} viewBox="0 0 24 24" aria-hidden="true">
      <g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        {raw(ICONS[props.name])}
      </g>
    </svg>
  );
}

const LENS = 'M4.5 16C8 10.2 11.8 7.6 16 7.6S24 10.2 27.5 16C24 21.8 20.2 24.4 16 24.4S8 21.8 4.5 16Z';
const SPARK = 'M16 10.2Q16.7 15.3 21.8 16Q16.7 16.7 16 21.8Q15.3 16.7 10.2 16Q15.3 15.3 16 10.2Z';

/** Section 39: teal tile, white lens, gold star; "Nai" in ink, "View" in teal. */
function LogoMark(props: { size?: number }) {
  const s = props.size ?? 28;
  return (
    <svg class="logo-mark" width={s} height={s} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#0F5F5C"></rect>
      <path d={LENS} fill="none" stroke="#FFFFFF" stroke-width="2.3" stroke-linejoin="round"></path>
      <path d={SPARK} fill="#F6C453"></path>
    </svg>
  );
}

export function Logo(props: { sub?: string }) {
  return (
    // The spoken name starts with the words on screen, so voice control finds the link by what it shows.
    <a href="/" class="logo" aria-label={props.sub ? `NaiView ${props.sub}, home` : 'NaiView home'}>
      <LogoMark />
      <span class="wordmark">
        Nai<span>View</span>
      </span>
      {props.sub ? <span class="logo-sub">{props.sub}</span> : null}
    </a>
  );
}

/** One star, drawn from its top point in relative steps, so the next can follow after an `m`. */
const STAR = 'l2.9 5.9 6.5.9-4.7 4.6 1.1 6.4-5.8-3-5.8 3 1.1-6.4-4.7-4.6 6.5-.9z';
const n4 = (x: number) => String(Math.round(x * 1e4) / 1e4);

/**
 * Five stars in one drawing, with the 1px gap of .stars drawn in: pixel for pixel the five separate stars it replaced,
 * in under 60% of the markup, which a page of reviews repeats many times.
 */
export function Stars(props: { rating: number; size?: number }) {
  const s = props.size ?? 16;
  const label = `${props.rating.toFixed(1).replace(/\.0$/, '')} out of 5 stars`;
  const on = [0, 1, 2, 3, 4].filter((i) => props.rating >= i + 0.75).length;
  const step = 24 + 24 / s;
  const run = (from: number, count: number) => `M${n4(12 + from * step)} 2.5${STAR}${`m${n4(step)} 0${STAR}`.repeat(count - 1)}`;
  return (
    <span class="stars" role="img" aria-label={label}>
      <svg width={5 * s + 4} height={s} viewBox={`0 0 ${n4(120 + 96 / s)} 24`} aria-hidden="true">
        {on ? <path d={run(0, on)} class="star-on"></path> : null}
        {on < 5 ? <path d={run(on, 5 - on)} class="star-off"></path> : null}
      </svg>
    </span>
  );
}

/** "★★★★☆ 4.6 (128 reviews)". With fewer than 3 reviews no average is shown (section 8). */
export function RatingLine(props: { avg: number | null; count: number; size?: number }) {
  if (props.avg === null || props.count < 3) {
    return (
      <span class="rating-line">
        <span class="muted">{props.count === 0 ? 'No reviews yet' : `${props.count} ${props.count === 1 ? 'review' : 'reviews'} · not enough for a rating yet`}</span>
      </span>
    );
  }
  return (
    <span class="rating-line">
      <Stars rating={props.avg} size={props.size ?? 16} />
      <strong>{props.avg.toFixed(1)}</strong>
      <span class="muted">({num(props.count)} {props.count === 1 ? 'review' : 'reviews'})</span>
    </span>
  );
}

export type Tone = 'neutral' | 'teal' | 'ok' | 'warn' | 'bad' | 'blue' | 'dark';

export function Chip(props: { tone?: Tone; icon?: IconName; children: Child }) {
  return (
    <span class={`chip chip-${props.tone ?? 'neutral'}`}>
      {props.icon ? <Icon name={props.icon} size={14} /> : null}
      {props.children}
    </span>
  );
}

type BtnKind = 'primary' | 'secondary' | 'soft' | 'ghost' | 'danger';
type BtnSize = 'sm' | 'md' | 'lg';

function btnClass(kind: BtnKind = 'primary', size: BtnSize = 'md', block?: boolean, extra?: string) {
  return ['btn', `btn-${kind}`, size !== 'md' ? `btn-${size}` : '', block ? 'btn-block' : '', extra ?? ''].filter(Boolean).join(' ');
}

export function LinkButton(props: {
  href: string; kind?: BtnKind; size?: BtnSize; block?: boolean; icon?: IconName; iconRight?: IconName;
  rel?: string; label?: string; class?: string; children: Child;
}) {
  return (
    <a href={props.href} class={btnClass(props.kind, props.size, props.block, props.class)} rel={props.rel} aria-label={props.label}>
      {props.icon ? <Icon name={props.icon} size={17} /> : null}
      {props.children}
      {props.iconRight ? <Icon name={props.iconRight} size={17} /> : null}
    </a>
  );
}

export function Button(props: {
  kind?: BtnKind; size?: BtnSize; block?: boolean; icon?: IconName; iconRight?: IconName; type?: 'submit' | 'button';
  name?: string; value?: string; class?: string; children: Child; formaction?: string; disabled?: boolean; id?: string;
  /** The id of the form it sends, when the button sits outside it. */
  form?: string;
  /** The accessible name, when the visible words repeat on the page. It must contain them. */
  label?: string;
}) {
  return (
    <button
      type={props.type ?? 'submit'}
      class={btnClass(props.kind, props.size, props.block, props.class)}
      name={props.name}
      value={props.value}
      formaction={props.formaction}
      form={props.form}
      disabled={props.disabled}
      id={props.id}
      aria-label={props.label}
    >
      {props.icon ? <Icon name={props.icon} size={17} /> : null}
      {props.children}
      {props.iconRight ? <Icon name={props.iconRight} size={17} /> : null}
    </button>
  );
}

export function Card(props: { class?: string; label?: string; id?: string; tag?: 'section' | 'div' | 'article' | 'aside'; children: Child }) {
  const Tag = props.tag ?? 'section';
  return (
    <Tag class={`card ${props.class ?? ''}`} aria-label={props.label} id={props.id}>
      {props.children}
    </Tag>
  );
}

const TILE_COLORS = ['indigo', 'orange', 'green', 'pink', 'blue', 'violet', 'teal'] as const;

/** The tile sizes in app.css, given in the markup too so the page doesn't move when a picture arrives. */
const TILE_SIDE = { sm: 40, md: 54, lg: 74 } as const;

/** A product's logo, or its initials until the desk has approved one. Only the large one at a page's top loads at once. */
export function LogoTile(props: { name: string; color?: string; size?: 'sm' | 'md' | 'lg'; logo?: string | null }) {
  const size = props.size ?? 'md';
  if (props.logo) {
    return <img class={`tile tile-${size}`} src={`/logos/${props.logo}`} width={TILE_SIDE[size]} height={TILE_SIDE[size]} alt={`${props.name} logo`} loading={size === 'lg' ? undefined : 'lazy'} />;
  }
  const words = props.name.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean);
  const ini = ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? words[0]?.[1] ?? '')).toUpperCase();
  const color = TILE_COLORS.includes(props.color as never) ? props.color : 'indigo';
  return (
    <span class={`tile tile-${color} tile-${size}`} aria-hidden="true">
      {ini}
    </span>
  );
}

export function Crumbs(props: { items: { name: string; href?: string }[] }) {
  return (
    <nav class="crumbs" aria-label="Breadcrumb">
      <ol>
        {props.items.map((it, i) => (
          <li>
            {it.href && i < props.items.length - 1 ? <a href={it.href}>{it.name}</a> : <span aria-current={i === props.items.length - 1 ? 'page' : undefined}>{it.name}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** A short flow's steps: those before `at` are done, `at` is the one on screen. */
export function Stepper(props: { steps: string[]; at: number }) {
  return (
    <ol class="stepper" aria-label="Steps">
      {props.steps.map((l, i) => (
        <li class={i <= props.at ? 'on' : undefined} aria-current={i === props.at ? 'step' : undefined}>
          <span class="dot">{i < props.at ? <Icon name="check" size={14} /> : i + 1}</span>
          {l}
        </li>
      ))}
    </ol>
  );
}

/** A number with what it counts and a short note under it, as the dashboards show them. */
export function Stat(props: { label: string; value: number | string; note: string }) {
  return (
    <Card tag="div" class="stat">
      <span class="l">{props.label}</span>
      <span class="n">{typeof props.value === 'number' ? num(props.value) : props.value}</span>
      <span class="l">{props.note}</span>
    </Card>
  );
}

/**
 * One bar a day (or a week, with label). Its CSS is in business.css: only signed-in business and desk pages draw it.
 * Sparse charts label every other bar.
 */
export function DayBars(props: { days: { day: string; n: number }[]; title: (day: string, n: number) => string; label?: (day: string) => string; sparse?: boolean }) {
  const top = Math.max(...props.days.map((d) => d.n), 0);
  const step = (n: number) => (top ? Math.round(((n / top) * 100) / 5) * 5 : 0);
  return (
    <div class={props.sparse ? 'vchart vchart-sparse' : 'vchart'} aria-hidden="true">
      <span class="vchart-top small">{num(top)}</span>
      <ol class="vbars">
        {props.days.map((d) => (
          <li title={props.title(d.day, d.n)}>
            <i class={`vh${step(d.n)}`}></i>
          </li>
        ))}
      </ol>
      <ol class="vbars-x small">
        {props.days.map((d) => (
          <li>{props.label ? props.label(d.day) : Number(d.day.slice(8))}</li>
        ))}
      </ol>
    </div>
  );
}

/** Horizontal bar; width comes from a class (w0 to w100) so CSP can forbid inline styles. */
export function Bar(props: { pct: number; tone?: 'star' | 'teal' }) {
  const w = Math.max(0, Math.min(100, Math.round(props.pct)));
  return (
    <span class={`bar bar-${props.tone ?? 'star'}`} aria-hidden="true">
      <i class={`w${w}`}></i>
    </span>
  );
}

/**
 * One box per reviewer who answered: filled when it works for them. Past 20 answers, 20 boxes share them out. The boxes
 * are drawn by CSS from the two classes, so a long list of products stays light on a phone.
 */
function Strip(props: { yes: number; total: number }) {
  const { yes, total } = props;
  // Rounding never hides the one reviewer who disagrees.
  const filled = total <= 20 ? yes : Math.min(yes < total ? 19 : 20, Math.max(yes > 0 ? 1 : 0, Math.round((yes / total) * 20)));
  return <span class={`strip n${Math.min(total, 20)} y${filled}`} aria-hidden="true"></span>;
}

/** "Works for 12 of 13", with the boxes. */
export function WorksFor(props: { name?: string; yes: number; total: number }) {
  return (
    <span class="works">
      <span class="works-line">
        {props.name ? <span class="strong">{props.name}</span> : null}
        <span>
          Works for <strong>{num(props.yes)}</strong> of {num(props.total)}
        </span>
      </span>
      <Strip yes={props.yes} total={props.total} />
    </span>
  );
}

export function Alert(props: { tone: 'info' | 'ok' | 'warn' | 'bad' | 'teal'; title?: string; children?: Child; role?: 'alert' | 'status' }) {
  const icon = props.tone === 'ok' ? 'check' : props.tone === 'info' ? 'info' : props.tone === 'teal' ? 'shield' : 'alert';
  return (
    <div class={`alert alert-${props.tone}`} role={props.role}>
      <Icon name={icon} size={18} />
      <div>
        {props.title ? <p class="alert-title">{props.title}</p> : null}
        {props.children}
      </div>
    </div>
  );
}

/** Needs /assets/passkey.js. The token rides on the button because site pages carry no CSRF meta tag. */
export function PasskeyButton(props: { mode: 'signin' | 'register'; options: string; verify: string; csrf?: string; kind?: 'secondary'; children: Child }) {
  return (
    <>
      <button type="button" class={btnClass(props.kind, undefined, !props.kind)} data-passkey={props.mode} data-options={props.options} data-verify={props.verify} data-csrf={props.csrf}>
        <Icon name="key" size={17} />
        {props.children}
      </button>
      <p class="err" role="alert" data-passkey-error hidden></p>
      <noscript>
        <Alert tone="warn">Passkeys need JavaScript. Turn it on for this site.</Alert>
      </noscript>
    </>
  );
}

export type { FieldError } from '../platform/forms';
import type { FieldError } from '../platform/forms';
import { num } from '../platform/text';

/** "Fix 3 things" box at the top of a form; each item jumps to its field (section 28). */
export function ErrorSummary(props: { errors: FieldError[]; title?: string }) {
  if (props.errors.length === 0) return null;
  const title = props.title ?? (props.errors.length === 1 ? 'Fix 1 thing to continue:' : `Fix ${props.errors.length} things to continue:`);
  return (
    <div class="errsum" role="alert" tabindex={-1} id="error-summary">
      <p class="errsum-title">{title}</p>
      <ul>
        {props.errors.map((e) => (
          <li>
            <a href={`#f-${e.field}`}>{e.message}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function errFor(errors: FieldError[] | undefined, field: string): string | undefined {
  return errors?.find((e) => e.field === field)?.message;
}

function FieldShell(props: { id: string; label: string; hint?: string; error?: string; children: Child; class?: string; optional?: boolean }) {
  return (
    <div class={`field ${props.class ?? ''}`}>
      <label for={`f-${props.id}`}>
        {props.label}
        {props.optional ? <span class="opt"> (optional)</span> : null}
      </label>
      {props.hint ? <span class="hint" id={`h-${props.id}`}>{props.hint}</span> : null}
      {props.children}
      {props.error ? (
        <span class="err" id={`e-${props.id}`}>
          <Icon name="alert" size={14} />
          {props.error}
        </span>
      ) : null}
    </div>
  );
}

function describedBy(id: string, hint?: string, error?: string) {
  return [hint ? `h-${id}` : '', error ? `e-${id}` : ''].filter(Boolean).join(' ') || undefined;
}

export function TextField(props: {
  id: string; name?: string; label: string; value?: string; type?: string; hint?: string; error?: string;
  placeholder?: string; autocomplete?: string; inputmode?: string; maxlength?: number; required?: boolean;
  optional?: boolean; pattern?: string; class?: string; autofocus?: boolean;
}) {
  return (
    <FieldShell id={props.id} label={props.label} hint={props.hint} error={props.error} optional={props.optional} class={props.class}>
      <input
        id={`f-${props.id}`}
        name={props.name ?? props.id}
        type={props.type ?? 'text'}
        class="input"
        value={props.value ?? ''}
        placeholder={props.placeholder}
        autocomplete={props.autocomplete}
        inputmode={props.inputmode as never}
        maxlength={props.maxlength}
        required={props.required}
        pattern={props.pattern}
        autofocus={props.autofocus}
        aria-invalid={props.error ? 'true' : undefined}
        aria-describedby={describedBy(props.id, props.hint, props.error)}
      />
    </FieldShell>
  );
}

/** A file picker. Browsers never put files back into a form that comes back, so a page with errors asks again. */
export function FileField(props: { id: string; label: string; accept: string; hint?: string; error?: string; multiple?: boolean; optional?: boolean }) {
  return (
    <FieldShell id={props.id} label={props.label} hint={props.hint} error={props.error} optional={props.optional}>
      <span class={`proof-pick ${props.error ? 'bad' : ''}`}>
        <input
          type="file"
          id={`f-${props.id}`}
          name={props.id}
          accept={props.accept}
          multiple={props.multiple}
          aria-invalid={props.error ? 'true' : undefined}
          aria-describedby={describedBy(props.id, props.hint, props.error)}
        />
      </span>
    </FieldShell>
  );
}

export function TextArea(props: {
  id: string; label: string; value?: string; hint?: string; error?: string; rows?: number; maxlength?: number;
  minChars?: number; placeholder?: string; optional?: boolean;
  /** Field name, when several forms on one page need different ids for the same field. */
  name?: string;
}) {
  return (
    <FieldShell id={props.id} label={props.label} hint={props.hint} error={props.error} optional={props.optional}>
      <textarea
        id={`f-${props.id}`}
        name={props.name ?? props.id}
        class="input"
        rows={props.rows ?? 4}
        maxlength={props.maxlength}
        placeholder={props.placeholder}
        data-min={props.minChars}
        aria-invalid={props.error ? 'true' : undefined}
        aria-describedby={describedBy(props.id, props.hint, props.error)}
      >
        {props.value ?? ''}
      </textarea>
      {props.minChars ? (
        <span class="counter small" data-counter-for={`f-${props.id}`} aria-live="polite">
          {[...(props.value ?? '').trim()].length} characters · at least {props.minChars}
        </span>
      ) : null}
    </FieldShell>
  );
}

export function SelectField(props: {
  id: string; label: string; options: [string, string][]; value?: string; hint?: string; error?: string;
  optional?: boolean; placeholder?: string;
  /** Submits its form on change (filters). Pair it with a data-js-hide Apply button for no-JS users. */
  autosubmit?: boolean;
  /** Field name, when several forms on one page need different ids for the same field. */
  name?: string;
}) {
  return (
    <FieldShell id={props.id} label={props.label} hint={props.hint} error={props.error} optional={props.optional}>
      <select
        id={`f-${props.id}`}
        name={props.name ?? props.id}
        class="input"
        data-autosubmit={props.autosubmit ? '' : undefined}
        aria-invalid={props.error ? 'true' : undefined}
        aria-describedby={describedBy(props.id, props.hint, props.error)}
      >
        <option value="">{props.placeholder ?? 'Choose…'}</option>
        {props.options.map(([v, t]) => (
          <option value={v} selected={props.value === v}>
            {t}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

/** A group of radio buttons drawn as a segmented control (screen B06). */
export function Segmented(props: {
  id: string; legend: string; hint?: string; options: [string, string][]; value?: string; error?: string; class?: string;
}) {
  return (
    <fieldset class={`fs ${props.class ?? ''}`} id={`f-${props.id}`} aria-describedby={describedBy(props.id, props.hint, props.error)}>
      <legend>{props.legend}</legend>
      {props.hint ? <span class="hint" id={`h-${props.id}`}>{props.hint}</span> : null}
      <div class={`seg ${props.error ? 'seg-invalid' : ''}`}>
        {props.options.map(([v, t]) => (
          <label>
            <input type="radio" name={props.id} value={v} checked={props.value === v} />
            <span>{t}</span>
          </label>
        ))}
      </div>
      {props.error ? (
        <span class="err" id={`e-${props.id}`}>
          <Icon name="alert" size={14} />
          {props.error}
        </span>
      ) : null}
    </fieldset>
  );
}

/** One choice from a list of longer options, one per line. */
export function RadioList(props: { id: string; legend: string; hint?: string; options: [string, string][]; value?: string; error?: string }) {
  return (
    <fieldset class="fs" id={`f-${props.id}`} aria-describedby={describedBy(props.id, props.hint, props.error)}>
      <legend>{props.legend}</legend>
      {props.hint ? <span class="hint" id={`h-${props.id}`}>{props.hint}</span> : null}
      <div class={`radio-list ${props.error ? 'radio-list-invalid' : ''}`}>
        {props.options.map(([v, t]) => (
          <label class="check">
            <input type="radio" name={props.id} value={v} checked={props.value === v} />
            <span>{t}</span>
          </label>
        ))}
      </div>
      {props.error ? (
        <span class="err" id={`e-${props.id}`}>
          <Icon name="alert" size={14} />
          {props.error}
        </span>
      ) : null}
    </fieldset>
  );
}

export function Checkbox(props: { id: string; name?: string; label: Child; checked?: boolean; error?: string; hint?: string; value?: string }) {
  return (
    <div class="check-field">
      <label class="check" for={`f-${props.id}`}>
        <input
          type="checkbox"
          id={`f-${props.id}`}
          name={props.name ?? props.id}
          value={props.value ?? 'yes'}
          checked={props.checked}
          aria-invalid={props.error ? 'true' : undefined}
          aria-describedby={describedBy(props.id, props.hint, props.error)}
        />
        <span>{props.label}</span>
      </label>
      {props.hint ? <span class="hint" id={`h-${props.id}`}>{props.hint}</span> : null}
      {props.error ? (
        <span class="err" id={`e-${props.id}`}>
          <Icon name="alert" size={14} />
          {props.error}
        </span>
      ) : null}
    </div>
  );
}

export function CsrfField(props: { token: string }) {
  return <input type="hidden" name="_csrf" value={props.token} />;
}

export function KeyValue(props: { rows: [string, Child][] }) {
  return (
    <dl class="kv">
      {props.rows.map(([k, v]) => (
        <div>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The site key, and why the check failed last time. */
export interface HumanAsk {
  siteKey: string;
  error?: string;
}

/** Cloudflare Turnstile, shown only when a form is being sent far more than usual (platform/human.ts). */
export function HumanCheck(props: HumanAsk & { why: string }) {
  return (
    <div class="human-check">
      <p>{props.why}</p>
      <div class="cf-turnstile" data-sitekey={props.siteKey} data-size="flexible" />
      <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer />
      <noscript>
        <span class="err">This check needs JavaScript. Turn it on, or try again in an hour.</span>
      </noscript>
      {props.error ? (
        <span class="err" id="e-human" role="alert">
          <Icon name="alert" size={14} />
          {props.error}
        </span>
      ) : null}
    </div>
  );
}
