# Email continuity before the website switch

Prepared December 1, 2026 (America/Chicago), from `main` commit
`dbac98a902f6c253649e7fe338477aa114215653`.

## Release requirement

Keep AgriSolar's existing Namecheap/cPanel mail service active while moving the
website. Website readiness does not itself authorize a DNS change, mailbox
migration, secret change, or live email send. The public-domain switch remains a
separate owner decision after a controlled delivery test.

## Current application behavior to preserve

`functions/package.json` loads `mail-runtime.js`. That wrapper overrides the
older defaults still present in `index.js`; reading `index.js` alone gives the
wrong effective SMTP host and sender.

| Setting | Effective value |
| --- | --- |
| SMTP server | `server265.web-hosting.com`, TLS on port 465 |
| SMTP account and From address | `info@agrisolarllc.com` |
| Existing credential | Firebase secret `NAMECHEAP_PASSWORD` |
| Website inquiry recipients | `aaron@agrisolarllc.com`, `info@agrisolarllc.com`, `aaronreifschneider@outlook.com` |
| Inquiry Reply-To | The customer's submitted email address |
| Admin reply recipient | Email read from the saved, authenticated submission |
| Admin reply Reply-To | `info@agrisolarllc.com` |

The current `email_recipients` database list in the admin's Email Distribution tab
does **not** control the wrapper's delivery list. Do not assume that editing that
tab changes website inquiry routing. This repair preserves the actual delivery
list above; wiring the editor to delivery needs a separately reviewed change.

## Public DNS snapshot

Read-only DNS-over-HTTPS lookups on December 1, 2026 returned the following.
Recheck immediately before any approved cutover; this is evidence, not an
instruction to rewrite DNS from a stale snapshot.

| Record | Observed value | Website-switch treatment |
| --- | --- | --- |
| Apex A | `68.65.121.200` | Record for web rollback; replace only after approval with the exact Firebase-provided record |
| `www` CNAME | `agrisolarllc.com` | Change only as required by the approved Firebase setup |
| MX priority 5 | `mx1-hosting.jellyfish.systems` | Preserve |
| MX priority 10 | `mx2-hosting.jellyfish.systems` | Preserve |
| MX priority 20 | `mx3-hosting.jellyfish.systems` | Preserve |
| `mail` A | `68.65.121.200` | Preserve; it is an independent A record, not an alias of the website |
| `server265.web-hosting.com` A | `68.65.120.190` | Provider-owned hostname used by website SMTP; do not replace with the website hostname |
| Apex SPF TXT | Existing `v=spf1` record with `include:spf.web-hosting.com` and explicit hosting IPs | Preserve the complete existing record |
| `default._domainkey` TXT | DKIM record with a public key is present | Preserve |
| `_dmarc` TXT | No record returned (NXDOMAIN) | No authentication-policy change is included in this work |

Snapshot source: Google's public DNS JSON endpoint,
`https://dns.google/resolve?name=agrisolarllc.com&type=MX`, with the corresponding
names/types for the other rows. No settings were changed.

Namecheap documents that cPanel email can remain on its hosting while DNS is
managed elsewhere. The provider's current instructions and actual account
settings are authoritative:

- [Using cPanel email without the hosting nameservers](https://www.namecheap.com/support/knowledgebase/article.aspx/10821/2258/how-to-set-up-namecheap-cpanel-email-without-using-your-hosting-nameservers/)
- [MX records and cPanel email routing](https://www.namecheap.com/support/knowledgebase/article.aspx/9258/29/how-to-change-mx-records-and-email-routing-in-cpanel/)
- [Finding the hosting server name](https://www.namecheap.com/support/knowledgebase/article.aspx/1425/27/what-server-is-my-account-hosted-on/)
- [Firebase custom-domain setup](https://firebase.google.com/docs/hosting/custom-domain)

## Defects reproduced and repaired in this branch

1. **An admin reply could be misrouted based on its subject.** The wrapper treated
   any subject starting with `New quote request:` as an internal notification. A
   customer reply with that subject was redirected to the internal recipients and
   its body was reformatted. The contact trigger now sets an explicit message-type
   header; editable subjects cannot select recipients.
2. **Lead formatting dropped attachment information.** Actual available files
   remained attached, but the summary omitted the submitted file list and the
   warning when a file could not be attached. The formatted plain-text and HTML
   messages now retain both, with HTML escaping.

`npm run test:mail` exercises the real configured entry point with mocked SMTP,
Firebase Auth/Database and Storage. It verifies the existing sender/recipients,
customer Reply-To, subject-independent admin delivery, preserved attachments and
warnings, failed-send status, and authentication/origin rejection. The five tests
sent no mail and wrote no live data. Both regression cases failed against the
original code and passed after the repair. Release and Functions-deployment
checks now include these tests.

## Verification recorded before review

- `npm run test:mail`: five tests passed.
- `npm run check:release`: passed (syntax, HTML, page structure, analytics,
  development/production builds, SEO and release configuration).
- `./scripts/check-deployment.sh --hosting-only`: current development home,
  contact and admin pages all returned HTTP 200.
- `npm run test:form-attachment`: the local Chromium process could not start
  because this execution environment denied its socket operation. This is not a
  passing browser test. The existing pull-request workflow runs it on Node 22.
- Local automated checks ran on Node 24.22.3. The Functions target and existing
  CI configuration remain Node 22.

These checks do not establish which backend commit is currently deployed, SMTP
authentication, current provider sending status, inbox/spam placement, receipt in
all company mailboxes, mail-client settings, or a live round trip. No Functions
deployment, domain/DNS change, or live message is included in this review branch.

## Controlled live test for owner approval

Before the domain switch, deploy the reviewed mail repair to the existing
Firebase backend and perform this clearly identified internal test:

1. Submit one inquiry through the Firebase contact form, with the name
   `AgriSolar INTERNAL EMAIL TEST`, company `AgriSolar LLC — internal test`, and
   customer email `aaronreifschneider@outlook.com`. Use the message:
   `Internal website launch test only. This is not a customer inquiry or a request
   for work. Please verify notification delivery and the attached test PDF.`
   Attach a small PDF containing only `AgriSolar internal email continuity test —
   no customer data`. The existing three inquiry recipients above will receive
   the notification.
2. Confirm delivery, sender, customer Reply-To, attachment and readable content
   in the expected inboxes. Inspect spam folders if needed and confirm the
   provider is accepting sends. A successful form save alone is insufficient.
3. From the admin, send one reply to the test submission's Outlook address.
   Subject: `New quote request: AgriSolar INTERNAL EMAIL TEST`.
   Body: `This is the AgriSolar admin reply test. Please reply to confirm that the
   response returns to info@agrisolarllc.com. No customer action is required.`
   Verify customer delivery and the shared Info Reply-To.
4. Have the owner reply to that test email and confirm it arrives in the shared
   Info inbox. Check ordinary inbound/outbound company mail and any forwarding
   the owner relies on. Browser or connector receipt alone does not verify every
   mail client or mailbox.
5. Inspect the current Thunderbird/phone/webmail server settings without sharing
   passwords. An IMAP/SMTP client using the apex `agrisolarllc.com` as its server
   may follow the new website after cutover. Verify the provider-approved server
   hostname and certificate before any approved client adjustment.

Preserve the Namecheap hosting account, mailboxes, forwarding, aliases and mail
routing. Do not cancel the old hosting just because the website moves. Confirm
the production Hosting/backend choice: the current admin reply URL explicitly
uses the `agrisolar-website` backend, and `/__/firebase/init.js` uses the Hosting
project. A different Firebase project requires coordinated backend preparation.

After the owner approves the separate web cutover, record the previous web DNS
values and Firebase release, change only the agreed website records, and repeat
the same mail checks. Restore the recorded web configuration if the cutover
fails. Keep mail records intact throughout.
