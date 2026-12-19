# Sending confirmation emails from Gmail

This sets up the pledge form's confirmation emails to send genuinely from
`your-sending-address@gmail.com`, using Gmail's normal free account limit (about 500
emails/day — far more than needed for one email per signup).

**Time:** ~5–10 minutes, one-time. **Cost:** free. Nobody but you needs to do
this — it has to be done from your own Google Account.

---

## 1. Run the database migration first

Before turning on confirmation emails at all: open your Supabase project →
**SQL Editor** → **New query** → paste the contents of
`supabase/email_confirmation.sql` → **Run**.

This adds the columns the confirmation flow needs and keeps every existing
member counted (they're marked confirmed automatically). Do this once,
regardless of which sender option below you use.

---

## 2. Turn on 2-Step Verification (if not already on)

App Passwords require it. Go to
[myaccount.google.com/security](https://myaccount.google.com/security),
signed in as `your-sending-address@gmail.com`, and turn on **2-Step Verification** if
it isn't already. Skip this step if it's already enabled.

## 3. Create an App Password

1. Go to [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)
   (still signed in as `your-sending-address@gmail.com`). If that link asks you to
   search for it instead: Google Account → **Security** → search "App
   Passwords" in the search box at the top.
2. Enter a name to remember it by, e.g. `ASVA Scorecard` → **Create**.
3. Google shows a 16-character password (four groups of four, e.g. `abcd
   efgh ijkl mnop`). Copy it — you won't be able to see it again (though
   you can always revoke it and generate a new one).

This password is scoped to sending mail via this one integration — it's not
your real Google password, and you can revoke it any time from the same
App Passwords page without affecting your normal login.

## 4. Add the two values to Cloudflare

1. Go to your Cloudflare Pages project → **Settings** → **Environment
   variables** → **Production** (repeat for **Preview** if you use preview
   deploys).
2. Add these two variables:

   | Variable | Value |
   |---|---|
   | `GMAIL_USER` | `your-sending-address@gmail.com` |
   | `GMAIL_APP_PASSWORD` | the 16-character password from step 3 (with or without the spaces — either works) |

3. **Encrypt** `GMAIL_APP_PASSWORD` (Cloudflare offers this as a toggle when
   adding a variable) — it's a credential.
4. Redeploy the site (or push any commit) so the new variables take effect.

## 5. Test it

Sign the pledge on the live site with an email address you can check. You
should receive "Confirm your ASVA membership" within a few seconds, sent
from `your-sending-address@gmail.com`. Click the link and confirm you land on the
"Email confirmed" page, and that the constituency's member count on the map
increases by one.

---

## If something goes wrong

- **No email arrives, no error on the site:** the form always succeeds even
  if the email fails to send (so a mail outage never loses a signup) — check
  the Cloudflare Pages **Functions** logs for `Gmail SMTP send failed` to see
  what went wrong.
- **"Authentication failed" in the logs:** double-check `GMAIL_APP_PASSWORD`
  was copied correctly and that 2-Step Verification is still on — turning it
  off automatically invalidates all App Passwords for the account.
- **Want to switch to a real domain later:** buy the domain, verify it with
  Resend, set `RESEND_API_KEY` + `EMAIL_FROM`, and remove `GMAIL_USER` /
  `GMAIL_APP_PASSWORD` (or leave them — Gmail is tried first, so removing
  them is what actually switches the sender). Five-minute change; nothing
  about existing members or in-flight confirmation links depends on which
  sender is configured.

---

## Confirmation emails landing in spam (Outlook, Hotmail, Yahoo, iCloud…)

Mail goes out through Google Workspace as `contact@aisafetyvoteralliance.co.uk`,
and the domain already publishes SPF (`include:_spf.google.com`), a Google DKIM
key (`google._domainkey`) and DMARC (`p=none`). Every email also carries a
plain-text version, `Date` / `Message-ID` headers, and introduces itself with
the sender's own domain. If non-Gmail inboxes still file it as spam, work
through these in order:

1. **Check DKIM is actually signing.** Publishing the DNS key isn't enough on
   its own. In the Google Admin console → **Apps** → **Google Workspace** →
   **Gmail** → **Authenticate email**, the status should say *Authenticating
   email*. If it says *Not authenticating*, click **Start authentication**.
2. **Read a received copy's headers.** Sign up with an Outlook/Hotmail address,
   open the email → **⋯** → **View** → **View message source**, and find
   `Authentication-Results`. You want `spf=pass`, `dkim=pass
   header.d=aisafetyvoteralliance.co.uk` and `dmarc=pass`. Anything else
   points straight at the problem.
3. **Score it.** Send a confirmation to the address
   [mail-tester.com](https://www.mail-tester.com) gives you; it lists every
   remaining issue. Aim for 9/10 or better.
4. **Build reputation.** A young domain sending a few, near-identical
   "click to confirm" emails has little history with Microsoft and Yahoo,
   which is the most likely remaining cause once 1–3 are clean. Each
   recipient who clicks **Not junk** helps; the site's "check your spam
   folder" note is worth keeping. Once DMARC reports show everything passing,
   tightening DMARC to `p=quarantine` also helps a little.

---

## Gmail API via OAuth (the main sender since December 2026)

The site now sends through the **Gmail API first** and only falls back to the
App Password (above) if that fails (`lib/email.js`). Why: every App Password
send is a fresh password login from whichever Cloudflare data-centre address
handled the request, and Google intermittently refuses those logins with
`5.7.8 Username and Password not accepted`, even though the password is
right. In late November and early December 2026 that silently lost about
1 in 10 confirmation emails. The API route uses a token instead of a password
login, so there's nothing for Google's login checks to refuse.

**The 7-day token expiry doesn't apply here.** Google expires the refresh
token after 7 days only for apps whose audience is *External* (and
unverified). Because ASVA is on Google Workspace, the app is set to
**Internal**, which needs no verification and whose token doesn't expire.
(On a personal @gmail.com account, Internal isn't available; use the App
Password there instead.)

The token is cancelled if contact@'s password is changed, an admin removes
the app, or the account is suspended. Sends then fall back to the App Password
(which a password change also breaks), and the error shows in
`members.confirm_send_error` as `Gmail API: token refresh 400 ... invalid_grant`.
Redo steps 6–7 below to get a new token.

### Setup (signed in as contact@aisafetyvoteralliance.co.uk)

1. In [Google Cloud console](https://console.cloud.google.com), create a
   project (ours: `asva-website-email`) **inside the aisafetyvoteralliance.co.uk
   organisation** (Manage resources should show it under the organisation, not
   "No organisation").
2. **APIs & Services → Library → Gmail API → Enable.**
3. **Google Auth Platform → Get started**: app name `ASVA website`, support
   email contact@, **Audience: Internal**, contact email contact@, agree, Create.
4. **Data Access → Add or remove scopes → Manually add scopes**:
   `https://www.googleapis.com/auth/gmail.send` → Add to table → Update → Save.
5. **Clients → Create client**: Web application, name `ASVA website`,
   authorised redirect URI `https://developers.google.com/oauthplayground`.
   Download the JSON (it holds the client ID and secret).
6. In the [OAuth Playground](https://developers.google.com/oauthplayground):
   ⚙️ → **Use your own OAuth credentials** → paste the client ID and secret.
   Step 1 → "Input your own scopes": `https://www.googleapis.com/auth/gmail.send`
   → **Authorize APIs** → choose contact@ → Allow.
7. Step 2 → **Exchange authorization code for tokens** → copy the **Refresh token**.
8. Cloudflare → Workers & Pages → asva-scorecard → Settings → (Production) →
   Variables and secrets. Add as **Secrets** (plain variables are managed by
   `wrangler.toml`, so the dashboard only accepts secrets; the code reads them
   the same way): `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`,
   `GMAIL_REFRESH_TOKEN`, `GMAIL_FROM_ADDRESS` (=
   `contact@aisafetyvoteralliance.co.uk`). Keep `GMAIL_USER` /
   `GMAIL_APP_PASSWORD` as the backup.
9. Redeploy (push any commit, or Deployments → Retry deployment).

To check which route is sending: Google Cloud console → project
`asva-website-email` → APIs & Services → Gmail API → Metrics shows each
`messages.send` call.
