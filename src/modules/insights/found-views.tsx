/** Getting found (sections 83 and 87, for a business): the NaiView pages that show a product and which search engines may list. Only facts NaiView holds. */
import { Alert, Card, Chip, Crumbs, LinkButton } from '../../views/ui';
import type { ListingRow } from '../catalog';
import type { SearchPages } from '../discovery';

export function GettingFoundPage(props: { listing: ListingRow; found: SearchPages; missing: string[]; site: string; canEdit: boolean }) {
  const { listing: l, found: f } = props;
  const base = `/business/listings/${l.slug}`;
  const open = f.pages.filter((p) => p.open).length;
  const reviews = f.pages.find((p) => p.name === 'Reviews');
  const url = `${props.site}/products/${l.slug}/reviews`;
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: base }, { name: 'Getting found' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Getting found</h1>
        <p class="sub">The NaiView pages that show {l.name}, and which of them search engines may list. A page opens to them once it has enough to help a buyer.</p>
      </div>
      {f.listed ? null : (
        <Alert tone="warn" title={`${l.name} isn’t public now`}>
          No NaiView page shows it, so search engines can’t find it here.
        </Alert>
      )}
      <div class="two-col">
        <div class="main">
          <Card label="How search shows your page">
            <h2 class="h2">How search shows your page</h2>
            <div class="preview stack stack-xs">
              <span class="small">{url.replace(/^https?:\/\//, '')}</span>
              <span class="strong">{f.title}</span>
              <span>{f.description}</span>
            </div>
            <p class="small">The title and description of your reviews page. Search engines may show other words.</p>
          </Card>
          {f.listed ? (
            <Card label="Pages that show it">
              <h2 class="h2">NaiView pages that show {l.name}</h2>
              <p class="p">
                {open} of {f.pages.length} open to search engines.
              </p>
              <div class="tbl-wrap">
                <table class="tbl tbl-cards">
                  <thead>
                    <tr>
                      <th scope="col">Page</th>
                      <th scope="col">Search engines</th>
                      <th scope="col">Still needs</th>
                    </tr>
                  </thead>
                  <tbody>
                    {f.pages.map((p) => (
                      <tr>
                        <td data-label="Page">{p.path ? <a href={p.path}>{p.name}</a> : p.name}</td>
                        <td data-label="Search engines">{p.open ? <Chip tone="ok">Open</Chip> : <Chip tone="warn">Not yet</Chip>}</td>
                        <td data-label="Still needs">{p.missing ?? 'Nothing'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p class="small">Open pages are in NaiView’s sitemap. The others ask search engines not to list them yet, and open by themselves once they have enough.</p>
              {reviews && !reviews.open ? (
                <div>
                  <LinkButton href={`${base}/invites`} kind="secondary" icon="mail">
                    Ask customers for reviews
                  </LinkButton>
                </div>
              ) : null}
            </Card>
          ) : null}
        </div>
        <div class="side">
          <Card label="Missing from your listing">
            <h2 class="h2">Missing from your listing</h2>
            {props.missing.length ? (
              <>
                <ul class="list">
                  {props.missing.map((m) => (
                    <li>{m}</li>
                  ))}
                </ul>
                <p class="small">Buyers and search engines read these on your page.</p>
                {props.canEdit ? (
                  <div>
                    <LinkButton href={`${base}/details`} kind="secondary">
                      Fill in your listing
                    </LinkButton>
                  </div>
                ) : null}
              </>
            ) : (
              <p class="p">Nothing. Every detail is filled in.</p>
            )}
            {f.websiteLink ? null : (
              <p class="p">
                No Visit website link yet. {props.canEdit ? <a href={`${base}/links`}>Add your website link</a> : null}
              </p>
            )}
          </Card>
          <Card label="Links from your website">
            <h2 class="h2">Links from your website</h2>
            <p class="p">Search engines find pages through links. Each of these links back to your reviews page.</p>
            <label class="label" for="code-link">
              A plain link
            </label>
            <textarea class="input code" id="code-link" rows={3} readonly>
              {`<a href="${url}">Read our reviews on NaiView</a>`}
            </textarea>
            <div class="row">
              <LinkButton href={`${base}/badges`} kind="secondary" size="sm">
                Get a badge
              </LinkButton>
              <LinkButton href={`${base}/widget`} kind="secondary" size="sm">
                Add the reviews widget
              </LinkButton>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
