/**
 * Sign-in and password rules (Z04), read-only. Every number comes from the code that enforces it, so this page can't
 * drift from what happens. A change is a code change, with a review and a release: nobody loosens a rule from here.
 */
import { Hono } from 'hono';
import type { AppEnv } from '../../platform/http/context';
import { HUMAN } from '../../platform/human';
import { EMAIL_DOMAIN_LISTS, plural } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { Card, Chip, KeyValue } from '../../views/ui';
import { CONFIRM, EMAIL_CHANGE, OTP, PASSWORD, SESSION_DAYS, TWO_STEP } from '../identity';
import { SECURITY } from '../vendors';
import { requireStaff, STAFF } from '../staff';
import { AUDIT, shell } from './shell';

const NOT_BUILT = <Chip tone="warn">Not built</Chip>;

function SignInRulesPage(props: { staffDomain: string }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Sign-in and password rules</h1>
          <p class="sub">The rules every NaiView sign-in follows, read from the code that enforces them. Changing one is a code change, with a review and a release.</p>
        </div>
      </div>
      <Card label="Email codes">
        <h2 class="h2">Email codes</h2>
        <KeyValue
          rows={[
            ['A code', `${OTP.digits} digits, works for ${OTP.ttlMin} minutes and ${OTP.maxTries} tries, once`],
            ['Wrong codes', `After ${OTP.maxTries}, sign-in for that email pauses ${OTP.pauseMin} minutes on that network; after ${OTP.wrongPerHourPerEmailAll} in an hour, on every network`],
            ['Codes per email', `${OTP.sendsPerHourPerEmail} an hour from one network, ${OTP.sendsPerHourPerEmailAll} from everywhere`],
            ['Codes per network', `${OTP.sendsPerHourPerIp} an hour`],
            ['Person check', `After ${HUMAN.perAddressHour} sign-in tries in an hour from one address, or ${HUMAN.siteWideTenMin} in 10 minutes across the site`],
          ]}
        />
      </Card>
      <Card label="Passwords">
        <h2 class="h2">Passwords</h2>
        <p class="p">Optional for members and businesses. Codes always work, so a forgotten or paused password never locks anyone out.</p>
        <KeyValue
          rows={[
            ['Length', `${PASSWORD.min} to ${PASSWORD.max} characters`],
            ['Refused', 'The person’s name, email or company, “NaiView”, and passwords in known data leaks, checked here without sending them anywhere'],
            ['Leaked later', 'Checked again at each password sign-in; the person gets an email (A08) and a warning until they change it'],
            ['Not asked for', 'Capitals, symbols or a change every few months: they make passwords weaker'],
            ['Stored as', 'Argon2id hashes only'],
            ['Wrong passwords', `Person check after ${PASSWORD.failsBeforeHuman}; password sign-in pauses ${PASSWORD.pauseMin} minutes after ${PASSWORD.failsBeforePause}`],
            ['Tries per network', `${PASSWORD.triesPerNetwork} in 15 minutes`],
            ['Reset links', `Work once, for ${PASSWORD.resetMin} minutes, newest only; ${PASSWORD.resetsPerHourPerEmail} an hour per email`],
          ]}
        />
      </Card>
      <Card label="Sessions">
        <h2 class="h2">Sessions</h2>
        <KeyValue
          rows={[
            ['Members and businesses', `Signed in for ${SESSION_DAYS} days after their last visit`],
            ['Business teams', `An owner can set ${SECURITY.days.min} to ${SECURITY.days.max} days, and a sign-out after ${SECURITY.idle.min} to ${SECURITY.idle.max} minutes without activity`],
            ['A new browser', 'The person gets an email with “Secure my account”, which signs out every device and removes the password and passkeys'],
            ['Confirm it’s you', `A fresh ${CONFIRM.digits}-digit code before a data download, a delete, a first password, a new passkey or a new email`],
            ['New email', `Waits ${EMAIL_CHANGE.waitHours} hours, or ${EMAIL_CHANGE.newDeviceWaitHours} from a new browser; the old address can cancel`],
            ['NaiView team', `${STAFF.passkeysNeeded} passkeys, no password; ends after ${STAFF.idleMinutes} idle minutes or ${STAFF.maxHours} hours`],
          ]}
        />
      </Card>
      <Card label="Second step and sign-in providers">
        <h2 class="h2">Second step and sign-in providers</h2>
        <KeyValue
          rows={[
            ['NaiView team', 'Always: passkeys only'],
            ['Business teams', `Two-step sign-in within ${TWO_STEP.graceDays} days of joining; then team changes, security settings and removal requests need a second step from the last ${TWO_STEP.businessHours} hours. An owner can ask it of everyone.`],
            ['Members', `Optional: a passkey or an authenticator app, with ${TWO_STEP.backupCodes} backup codes`],
            ['Google, LinkedIn, Microsoft, Apple', NOT_BUILT],
          ]}
        />
      </Card>
      <Card label="Addresses">
        <h2 class="h2">Addresses</h2>
        <KeyValue
          rows={[
            [`@${props.staffDomain}`, 'Can’t have a member account, so staff never review or own a listing'],
            ['Business claims', `Need a work address: ${plural(EMAIL_DOMAIN_LISTS.free.length, 'free email service')} and ${plural(EMAIL_DOMAIN_LISTS.throwaway.length, 'throwaway one')} are refused`],
            ['Reviews', 'A throwaway address adds to a review’s risk score'],
          ]}
        />
        <details class="small">
          <summary>See the lists</summary>
          <p class="p">Free: {EMAIL_DOMAIN_LISTS.free.join(', ')}.</p>
          <p class="p">Throwaway: {EMAIL_DOMAIN_LISTS.throwaway.join(', ')}.</p>
        </details>
      </Card>
    </>
  );
}

export function signInRuleRoutes() {
  const r = new Hono<AppEnv>();
  r.get('/sign-in-rules', requireStaff(AUDIT), async (c) =>
    renderDesk(c, 'Sign-in rules', <SignInRulesPage staffDomain={c.var.deps.config.staffDomain} />, { shell: await shell(c, '/sign-in-rules') }),
  );
  return r;
}
