/** The desk's view of help feedback (H01): every “No”, and the yes and no per article. */
import { formatDate, num } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField } from '../../views/ui';
import { ARTICLES, type ArticleScore, type NoView, REASON_LABEL } from '../help';

const TITLE = new Map(ARTICLES.map((a) => [a.slug, a.title]));

export function HelpFeedbackPage(props: { items: NoView[]; scores: ArticleScore[]; csrf: string; site: string; done?: string }) {
  const scores = new Map(props.scores.map((s) => [s.article, s]));
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Help feedback</h1>
          <p class="sub">Read every “No” and update the article within a week. Comments are deleted after 90 days.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      <Card label="Answers in the last 90 days">
        <h2 class="h2">Answers in the last 90 days</h2>
        <div class="tbl-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th scope="col">Article</th>
              <th scope="col" class="num">Yes</th>
              <th scope="col" class="num">No</th>
            </tr>
          </thead>
          <tbody>
            {ARTICLES.map((a) => (
              <tr>
                <td>
                  <a href={`${props.site}/help/${a.slug}`}>{a.title}</a>
                </td>
                <td class="num">{num(scores.get(a.slug)?.yes ?? 0)}</td>
                <td class="num">{num(scores.get(a.slug)?.no ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </Card>
      <h2 class="h2">Every “No”, unread first</h2>
      {props.items.length === 0 ? (
        <Card>
          <p class="p">No one has said an article didn’t help.</p>
        </Card>
      ) : (
        <ul class="stack scam-list">
          {props.items.map((f) => (
            <li>
              <Card>
                <div class="row row-between">
                  <h3 class="h3">{TITLE.get(f.article) ?? f.article}</h3>
                  <span class="small">{formatDate(f.createdAt)}</span>
                </div>
                <p class="row">
                  <Chip tone="warn">{REASON_LABEL[f.reason]}</Chip>
                  {f.read ? <Chip>Read</Chip> : null}
                </p>
                {f.comment ? <p class="p pre scam-body">{f.comment}</p> : <p class="small">No comment.</p>}
                {f.read ? null : (
                  <form method="post" action={`/help-feedback/${f.id}/read`}>
                    <CsrfField token={props.csrf} />
                    <Button kind="secondary" size="sm">
                      Mark read
                    </Button>
                  </form>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      <p class="small">The 100 newest are shown.</p>
    </>
  );
}
