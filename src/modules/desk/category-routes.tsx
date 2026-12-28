/** Categories (Z08): every category with its products and reviews, adding one, and changing its words. Trust leads and admins. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { audit, emit } from '../../platform/store';
import { num } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { Alert, Button, Card, CsrfField, ErrorSummary, errFor, LinkButton, TextArea, TextField } from '../../views/ui';
import {
  addCategory,
  allCategories,
  CATEGORY,
  type CategoryForm,
  type CategoryRow,
  categoryBySlug,
  changeCategory,
  checkCategory,
  listingBriefs,
} from '../catalog';
import { statsFor } from '../discovery';
import { requireStaff } from '../staff';
import { CATALOG, shell } from './shell';

const BLANK: CategoryForm = { name: '', slug: '', listName: '', description: '' };
const DONE: Record<string, string> = {
  added: 'Category added. Its page stays out of search until products in it have reviews.',
  saved: 'Saved. The category page shows it now; product pages within 15 minutes.',
};

interface Line {
  c: CategoryRow;
  products: number;
  reviews: number;
}

function Fields(props: { form: CategoryForm; errors: FieldError[]; adding: boolean }) {
  const f = props.form;
  return (
    <>
      <TextField id="name" label="Name" hint={`${CATEGORY.nameMin} to ${CATEGORY.nameMax} characters, as buyers would search for it.`} value={f.name} maxlength={80} error={errFor(props.errors, 'name')} />
      {props.adding ? (
        <TextField id="slug" label="Web address" hint="Lowercase letters, numbers and dashes. naiview.com/categories/… It can’t change later." value={f.slug} maxlength={60} autocomplete="off" error={errFor(props.errors, 'slug')} />
      ) : null}
      <TextField
        id="list_name"
        label="In titles"
        hint="How “Best … in India” reads. Leave it blank to use the name."
        value={f.listName}
        maxlength={CATEGORY.titleMax}
        optional
        error={errFor(props.errors, 'list_name')}
      />
      <TextArea
        id="description"
        label="Description"
        hint={`${CATEGORY.descMin} to ${CATEGORY.descMax} characters. Shown on the category page.`}
        value={f.description}
        rows={3}
        maxlength={CATEGORY.descMax}
        minChars={CATEGORY.descMin}
        error={errFor(props.errors, 'description')}
      />
    </>
  );
}

function CategoriesPage(props: { lines: Line[]; form: CategoryForm; errors: FieldError[]; csrf: string; done?: string }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Categories</h1>
          <p class="sub">Every category buyers browse, with its live products and published reviews.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <div class="desk-grid">
        <Card tag="section" label="All categories">
          <div class="tbl-wrap">
            <table class="tbl tbl-cards">
              <thead>
                <tr>
                  <th>Category</th>
                  <th class="num">Products</th>
                  <th class="num">Reviews</th>
                  <th>
                    <span class="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {props.lines.map((l) => (
                  <tr>
                    <td data-label="Category">
                      <span class="stack stack-xs">
                        <span class="strong">{l.c.name}</span>
                        <span class="small muted">/categories/{l.c.slug}</span>
                      </span>
                    </td>
                    <td class="num" data-label="Products">
                      {num(l.products)}
                    </td>
                    <td class="num" data-label="Reviews">
                      {num(l.reviews)}
                    </td>
                    <td data-label="">
                      <span class="row small">
                        <a href={`/categories/${l.c.slug}/edit`} aria-label={`Edit ${l.c.name}`}>
                          Edit
                        </a>
                        <a href={`/needs?category=${l.c.slug}`} aria-label={`Needs of ${l.c.name}`}>
                          Needs
                        </a>
                        <a href={`/question-bank?category=${l.c.slug}`} aria-label={`Questions of ${l.c.name}`}>
                          Questions
                        </a>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p class="small muted">Merging two categories moves their reviews and needs a second admin to approve, which isn’t built.</p>
        </Card>
        <Card tag="section" label="Add a category" id="add">
          <h2 class="h2">Add a category</h2>
          <ErrorSummary errors={props.errors} />
          <form method="post" action="/categories#add" class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <Fields form={props.form} errors={props.errors} adding />
            <Button type="submit">Add category</Button>
          </form>
        </Card>
      </div>
    </>
  );
}

function EditCategoryPage(props: { c: CategoryRow; form: CategoryForm; errors: FieldError[]; csrf: string }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Edit {props.c.name}</h1>
          <p class="sub">/categories/{props.c.slug} stays the same, so links and search results keep working.</p>
        </div>
      </div>
      <Card tag="section" label="Category">
        <ErrorSummary errors={props.errors} />
        <form method="post" action={`/categories/${props.c.slug}/edit`} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <Fields form={props.form} errors={props.errors} adding={false} />
          <div class="row">
            <Button type="submit">Save</Button>
            <LinkButton href="/categories" kind="secondary">
              Cancel
            </LinkButton>
          </div>
        </form>
      </Card>
    </>
  );
}

export function categoryRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(CATALOG);

  const listPage = async (c: Ctx, form: CategoryForm, errors: FieldError[]) => {
    const db = c.var.deps.db;
    const [cats, briefs] = await Promise.all([allCategories(db), listingBriefs(db)]);
    const stats = await statsFor(db, briefs.map((b) => b.id));
    const lines = cats.map((cat) => {
      const mine = briefs.filter((b) => b.categoryId === cat.id);
      return { c: cat, products: mine.length, reviews: mine.reduce((t, b) => t + (stats.get(b.id)?.reviewCount ?? 0), 0) };
    });
    return renderDesk(c, 'Categories', <CategoriesPage lines={lines} form={form} errors={errors} csrf={csrfToken(c)} done={errors.length ? undefined : DONE[c.req.query('done') ?? '']} />, {
      shell: await shell(c, '/categories'),
      status: errors.length ? 422 : 200,
    });
  };

  const formOf = async (c: Ctx): Promise<CategoryForm> => {
    const b = await c.req.parseBody();
    return { name: str(b, 'name', 200), slug: str(b, 'slug', 100), listName: str(b, 'list_name', 200), description: str(b, 'description', 1000) };
  };

  r.get('/categories', only, (c) => listPage(c, BLANK, []));

  r.post('/categories', only, async (c) => {
    const deps = c.var.deps;
    const form = await formOf(c);
    const checked = checkCategory(form, true);
    if (!checked.ok) return listPage(c, form, checked.errors);
    const now = deps.now();
    const res = await deps.db.transaction(async (tx) => {
      const added = await addCategory(tx, checked.value, now);
      if (added.kind !== 'ok') return added;
      await audit(tx, { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'category.added', target: `category:${added.category.id}`, detail: { slug: added.category.slug, name: added.category.name } }, now);
      // The categories page and the sitemap list it.
      await emit(tx, 'category.changed', { categoryId: added.category.id }, now);
      return added;
    });
    if (res.kind !== 'ok') return listPage(c, form, [{ field: 'slug', message: 'Another category uses this address.' }]);
    return c.redirect('/categories?done=added', 303);
  });

  const editPage = async (c: Ctx, cat: CategoryRow, form: CategoryForm, errors: FieldError[]) =>
    renderDesk(c, `Edit ${cat.name}`, <EditCategoryPage c={cat} form={form} errors={errors} csrf={csrfToken(c)} />, {
      shell: await shell(c, '/categories'),
      status: errors.length ? 422 : 200,
    });

  r.get('/categories/:slug/edit', only, async (c) => {
    const cat = await categoryBySlug(c.var.deps.db, c.req.param('slug'));
    if (!cat) return notFound(c);
    return editPage(c, cat, { name: cat.name, slug: cat.slug, listName: cat.listName, description: cat.description }, []);
  });

  r.post('/categories/:slug/edit', only, async (c) => {
    const deps = c.var.deps;
    const cat = await categoryBySlug(deps.db, c.req.param('slug'));
    if (!cat) return notFound(c);
    const form = { ...(await formOf(c)), slug: cat.slug };
    const checked = checkCategory(form, false);
    if (!checked.ok) return editPage(c, cat, form, checked.errors);
    const now = deps.now();
    await deps.db.transaction(async (tx) => {
      const changed = await changeCategory(tx, cat.id, checked.value);
      if (changed.kind !== 'ok') return;
      const before = { name: cat.name, listName: cat.listName, description: cat.description };
      await audit(tx, { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'category.changed', target: `category:${cat.id}`, detail: { before } }, now);
      await emit(tx, 'category.changed', { categoryId: cat.id }, now);
    });
    return c.redirect('/categories?done=saved', 303);
  });

  return r;
}
