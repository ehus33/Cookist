# Roolinx by Machi

Roolinx is a cloud deployment workspace by Machi. The repository currently contains a
web workspace, native placeholder shells, a Go gateway, and a Kotlin authentication
service. An optional owner-default worker can create Terraform-managed sites,
with configurable tenant roles and entitlement checks.
It is disabled until explicitly configured.

The web app uses an original [catgirl mascot](apps/web/public/roolinx-mascot.svg).
Existing `Cookist` and `COOKIST_*` technical identifiers are retained for compatibility.

The hosted prelaunch site at `https://trymachi.com` is publicly reachable over
HTTPS. It runs the deployment gateway and core together on the existing EC2
worker, behind the [Caddy edge](deploy/edge/Caddyfile). Cognito still protects
workspace access; the public countdown and waitlist do not require a tailnet.
The gateway uses short-lived EC2 instance-role credentials with the scoped
test-site policy, not administrator SSO credentials or stored access keys.
The currently hosted build uses operator-only access and the four-site cap
below. Encrypted EBS and daily encrypted snapshots protect the state volume.
The hosted gateway's `ALLOWED_ORIGINS` must include `https://trymachi.com`;
otherwise browser deployment submissions are rejected even when listing works.
Native apps remain placeholder shells.

On the signed-out landing page, scrolling rotates five original catgirl mascots
around a carousel: **Imagine**, **Build**, **Deploy**, **Connect**, and **Grow**.
The word controls jump to each character without starting sign-in. Continue
scrolling to bring the integration logos into a readable grid. Motion follows
the scroll position in both directions; there is no scroll interception or autoplay.
The sections share a plain background rather than a full-width progress divider;
the integration animation stays inside its own field, clear of the heading.
Product copy is left-aligned beside the carousel on desktop, with one sample-editor
action and one account action. Shared app chrome uses one sans-serif family,
blue primary actions, and outlined secondary controls; customer-site themes remain
independent. Integrations use locally served product logos in their original colors.
With reduced motion enabled, all five characters and the integrations appear in
static grids. On short phone screens, integrations also use normal document flow
instead of a pinned animation so every description stays readable.
The animated carousel uses real Three.js-rendered GLB character
meshes with perspective, lighting, and side/back views. It renders on scroll and
resize, not a continuous animation loop. The original transparent WebP artwork
remains visible while loading, when WebGL 2 is unavailable, or with reduced motion.
All assets are served locally. Regenerate the five stylized models with
`node .\scripts\build-landing-characters.mjs`; the original geometry, materials,
and character palettes are defined in that script. The GLBs can also be imported
into Blender for further modeling. These are procedural interpretations of the
concept art, not image-to-3D reconstructions or rigged animation assets.
Their art direction is adult-proportioned, stylized game characters: restrained
facial features, swept hair, tailored jackets, boots, gloves, and angular
sunglasses on three of the five. The retained WebP loading/accessibility artwork
is the earlier illustration set, not a render of the revised meshes.

**Try a sample site** opens the editor without an account. Pick the restaurant
or contractor starter, edit its content, and try **Phone preview**. Edits stay
in the browser. Choose **Continue with this design** and sign in in the same
tab to open it as an unpublished design once your account can create sites.
Nothing is saved to your account until you choose **Save draft**. Both
starters are also available directly in the deployment workspace.

This is a prelaunch configuration, not a production workspace launch.
The [observability stack](deploy/observability/) is available for rollout;
verify live CloudTrail delivery and CloudWatch alarms before
real-user or production use. Site provisioning must be tested separately:
configuration checks do not create a site or prove a full Terraform apply.

## Source layout

- [Apps](apps/): web application and Android/iOS shells.
- [App](apps/web/src/app/): application screen and its integration tests.
- [Authentication](apps/web/src/features/auth/): Cognito sign-in and session handling.
- [Builder](apps/web/src/features/builder/): visual editor, page blocks and startup sections.
- [Billing](apps/web/src/features/billing/): per-site pricing, checkout and billing accounts.
- [Shared](apps/web/src/shared/): API helpers, domain validation and shared types.
- [Services](services/): backend services, including the Go gateway.
- [Gateway server](services/gateway/internal/server/): HTTP routing, authorization,
  deployment worker, billing, builder and forms, with their tests.
- [Gateway assets](services/gateway/assets/): styles shared by previews and generated sites.
- [Gateway Terraform](services/gateway/terraform/): embedded site templates and provider lock file.
- [Scripts](scripts/): local startup, environment and build helpers.
- [Data](data/): downloaded input data; the local dataset is not committed.
- [Skills](skills/): repository automation guidance.
- [Workflows](.github/workflows/): continuous integration.

Feature tests live alongside their source. The gateway root contains only its
small [entry point](services/gateway/main.go), Go manifests, Dockerfile and
implementation/resource directories. Its implementation shares the internal
`server` package, preserving private helpers without exporting feature internals.
Styles and Terraform templates are embedded by their resource packages; their
filesystem locations are unchanged.
Root manifests, environment configuration and runtime data stay in their existing locations.

On the Deployments screen, use **UI view** or **City view** to switch between the
standard list and a 3D city. Only deployments are built as city buildings, added
left to right in rows as needed. Use **Add deployment** in the city heading to
open the deployment form, or select a labeled building to open its management
controls without switching back to the list. The chosen view is
remembered for the current browser session. City view uses the same account
permissions and live deployment data as the list. Use **Building style** in a
building's panel to choose its appearance. This is a personal preference saved
in the current browser, not a change to the deployed site.

Building height is cosmetic and does not represent storage usage.
While a deployment is being deleted, City view shows a bulldozer, excavator,
and workers in front of the building. They stay still if the browser requests
reduced motion and leave when cleanup succeeds or fails.
The glass tower was modeled in Blender; regenerate its glTF asset with
`blender --background --python-exit-code 1 --python scripts/build-city-tower.py`.
Other building assets are from Prompt Beach; their license and credits are in
`apps/web/public/city-assets/ATTRIBUTION.txt`.

Generated dependencies, build outputs and local tool/runtime directories are hidden
in the VS Code Explorer by [workspace settings](.vscode/settings.json), not deleted.
They remain available to builds and command-line tools. Remove an exclusion there
to show it again. Use `.\scripts\start.ps1` for the local gateway build: its executable
goes in the ignored `.tools/` directory. Bare `go build` outputs in the gateway
source folder are also ignored; binaries are not source files.

## Edit a static site in React

In the Visual Builder, select **React code** to generate editable `App.tsx` and
`styles.css` from your current layout and theme. Use **Run React preview** to
try the code in a sandboxed frame, and **Save draft** to keep both versions.
The code is generated once: later visual edits do not rewrite it, and React edits
do not change the visual layout.

Publishing uses the selected mode. **Publish changes** on an existing site
keeps its URL and infrastructure. React mode supports static sites and React
imports only; managed forms, product catalogs, connected data and shareable
review links remain in Visual mode. The editor runs in the browser without a
terminal or package installer. Staging environments with publishing disabled
can still preview code but cannot provision or update a live site.

## Run on Windows

Requires Node.js 22.12+ (or 24+), Yarn 1.22.22, JDK 17, and Go 1.24+. Run:

```powershell
.\scripts\start.ps1
```

Open http://localhost:8080. For a frontend development server, run
`yarn dev` in another terminal. Vite proxies API requests to the gateway.
Copy [.env.example](.env.example) to `.env` for optional local configuration;
do not commit populated secrets.

For containers, run `docker compose up --build` and open
http://localhost:8080. The gateway binds to loopback.

## Continuous integration

[CI](.github/workflows/ci.yml) runs on pushes, pull requests and manual dispatch.
It tests and builds the frontend with Node 24 and Yarn 1.22.22, tests/vets/builds
the Go gateway, and then starts the full Compose stack on an isolated runner to
smoke-test `/health` and the home page. The smoke-test stack is removed after
the run and uses the demo defaults. Actions are pinned to release commits and
have read-only repository permissions.

CI itself does **not** deploy, publish images, use AWS credentials or enable
live billing. After successful CI on the selected staging branch (default
`master`), the separate [staging workflow](.github/workflows/staging.yml)
assumes a staging-only AWS role via GitHub OIDC and deploys to the isolated host.
Production promotion
remains blocked until the production readiness items above are complete.
The dynamic-app and actual-cost billing forward port is in progress and remains
a separate production deployment prerequisite. Do not enable its configuration
or promote it until customer-data migration, billing reconciliation, recovery,
and deployment gates have been independently validated.
The historical database add-on uses an organization billing customer, whereas
the current model uses separate customers per site. Existing subscriptions and
shared database records are not automatically migrated. Actual-cost billing is
opt-in via `COOKIST_DATABASE_USAGE_BILLING_ENABLED=true`; it fails startup unless
hosted Stripe billing, managed dynamic services, active AWS cost-allocation tags,
and compatible database records are present. It reconciles settled AWS costs
daily and supports operator reconciliation. Do not enable it in production until
the customer/data migration and billing/recovery procedure have been independently
validated. `COOKIST_DATABASE_PRICE_ID` configures the legacy fixed-price add-on;
do not set it together with actual-cost billing.

To rehearse already-published dynamic apps without either database billing
mode, use `COOKIST_UNBILLED_DYNAMIC_RUNTIME_ENABLED=true` on an isolated
gateway with its own DynamoDB table and visitor Cognito pool/client. This
allows app traffic and authorized record management without a database
subscription. It does not grant publishing entitlements, bypass visitor or
tenant authorization, or migrate records. The setting is off by default and
cannot be combined with either database billing mode.

On shutdown, the current gateway stops accepting connections and waits for
active requests and deployment jobs to finish. Compose allows 95 minutes before
forcibly stopping the gateway, since cleanup jobs can take 90 minutes. Other
orchestrators must provide an appropriate stop grace period. This safeguard
applies only after this version is running; it does not drain an older release,
guarantee completion after a forced stop, or replace a validated rollback.

For the first upgrade from a release without this safeguard, use an
operator-controlled quiet window: stop new ingress, allow accepted requests to
finish, and confirm the deployment worker and operation locks are clear before
stopping the old gateway. The old process can exit while asynchronous work is
still running; increasing its container stop grace period does not fix that.

### Staging environment

The [staging stack](deploy/staging/stack.yaml) creates a separate EC2 instance
with encrypted storage, no direct internet ingress, and a dedicated
Systems Manager role with no production deployment or billing permissions.
It uses a public IPv4 address for outbound access; the instance, address,
storage, and other usage incur AWS charges. It is not a production environment.

For browser testing, use [staging.trymachi.com](https://staging.trymachi.com).
The staging-only HTTPS load balancer requires an administrator-provisioned
Cognito account with authenticator MFA before forwarding any request to the
staging host. It reaches the host through the private `cookist-staging-edge`
systemd socket on port 8081, which forwards to the loopback-bound gateway.
Keep that port restricted to the load balancer security group. The SSM tunnel
below remains available for operators.

The separate [workspace identity template](deploy/staging/identity.yaml) creates
an admin-invited Cognito user pool and public OAuth client for app sign-in, with
required authenticator MFA. It does not replace the ALB gate, configure Amazon or
Microsoft Entra federation, create workspace users, or grant AWS permissions.
The pool is retained if its CloudFormation stack is deleted. Cognito usage can
incur charges. Deploy it only in the intended staging account:

```powershell
aws cloudformation deploy --profile <staging-profile> --region us-west-2 --stack-name cookist-staging-workspace-identity --template-file deploy\staging\identity.yaml
aws cloudformation describe-stacks --profile <staging-profile> --region us-west-2 --stack-name cookist-staging-workspace-identity --query "Stacks[0].Outputs"
```

The staging deployment currently continues to use demo authentication; the
workspace pool is not wired into staging automatically.

For a separate staging AWS account, [budget.yaml](deploy/staging/budget.yaml)
defines a monthly cost budget (default $25 USD) with email alerts for actual
spend over 80% and forecast spend over 100%. Deploy it using credentials for
the staging account and supply an authorized alert email and, if needed, a
different threshold. It monitors the account where it is deployed, so verify
the AWS account before deployment. Alerts can be delayed and do not stop
resources or cap charges.

#### Welcome preview and staging sign-out

Open [the welcome preview](https://staging.trymachi.com/welcome) to see the
landing page while the workspace uses demo authentication. It remains behind
the existing ALB/Cognito MFA gate; no public listener exception is needed.
**Open workspace** returns to `/`, where the launch-countdown setting still
applies. Local development also supports `/welcome`; production does not gain
this preview route.

The staging navigation links to **Welcome**, **Workspace**, and **Staging
settings**. **Sign out of staging** posts to `/staging/logout`, expires the
configured ALB session cookie and its four possible shards, then redirects to
Cognito logout. This is separate from application-account sign-out and affects
this browser, not every session or previously issued token. Returning to the
protected staging root should prompt for team sign-in again.

Before deploying, copy these public settings from the **existing** ALB
`authenticate-cognito` action into GitHub's **staging environment** variables:

| Variable | Required value |
| --- | --- |
| `STAGING_AUTH_DOMAIN` | Full managed-login origin, e.g. `https://<domain>.auth.us-west-2.amazoncognito.com`, without a trailing slash. |
| `STAGING_AUTH_CLIENT_ID` | The ALB's Cognito app client ID, not a separate application client. |
| `STAGING_AUTH_COOKIE_NAME` | The ALB's exact `SessionCookieName`; use `AWSELBAuthSessionCookie` only if that is its configured/default name. |

Register `https://staging.trymachi.com/` as an allowed sign-out URL for that
Cognito client. Preserve its existing callback URLs and MFA requirements.
The deployment fails before rollout when any setting is missing. For manual
bootstrap, export the same three values with the `COOKIST_` prefix; manual
deploys accept those environment variables or domain, client ID and cookie
name as arguments after the revision and branch. These values are not secrets;
never supply the app client secret. Ordinary local/production Compose runs
leave them empty, which disables the logout endpoint.

Verify with an authorized staging browser: sign in with MFA, visit `/welcome`,
open the workspace, sign out, then request the workspace again and confirm that
team sign-in is required. Do not remove the MFA gate to perform this check.

#### Deploy a branch to staging

The shared staging host follows one trusted branch at a time. Set the
repository Actions variable `STAGING_BRANCH` to a branch in this repository,
then run **CI** on that branch. A successful CI run from a push or manual
dispatch deploys that exact commit if it is still the branch tip. Pull requests
and forks do not trigger deployment. Only select branches whose code you trust
to build and run on the staging host.

```powershell
gh variable set STAGING_BRANCH --repo ehus33/Cookist --body 'feature/my-change'
gh workflow run ci.yml --repo ehus33/Cookist --ref 'feature/my-change'
```

Set `STAGING_BRANCH` back to `master` to restore the default. Branch staging
does not trigger production candidate builds, which still require a `master`
push. The staging deployment workflow and deploy script run from the default
branch, so this feature must land there before the commands above take effect.

#### Toggle the launch countdown in staging

After signing in at staging, open **Staging settings** and set **Launch
countdown** to **Off**, then select **Back to app**. Choose **On** or **Use
default** to restore the countdown before launch. The setting is saved in this
browser only. It does not require a redeploy or affect team sign-in, other
testers, or production.

#### Pause or resume staging

Use the existing staging instance; don't delete its stack or change production.
Set the repository Actions variable before stopping the instance, so successful
CI runs skip staging while production candidate builds continue independently.
Copy `InstanceId` from the staging stack's outputs, then run in PowerShell:

```powershell
$stagingInstance = '<staging-stack-instance-id>'
gh variable set STAGING_DEPLOY_ENABLED --repo ehus33/Cookist --body false
# In GitHub Actions, let any queued or running Deploy staging jobs finish.
aws ec2 stop-instances --profile cookist --region us-west-2 --instance-ids $stagingInstance
aws ec2 wait instance-stopped --profile cookist --region us-west-2 --instance-ids $stagingInstance
```

Stopping saves EC2 compute charges, but the HTTPS load balancer, EBS storage,
and snapshots still incur charges. Stop does not delete the staging data or
its rollback images.
To resume:

```powershell
aws ec2 start-instances --profile cookist --region us-west-2 --instance-ids $stagingInstance
aws ec2 wait instance-status-ok --profile cookist --region us-west-2 --instance-ids $stagingInstance
aws ssm describe-instance-information --profile cookist --region us-west-2 --filters "Key=InstanceIds,Values=$stagingInstance" --query "InstanceInformationList[0].PingStatus" --output text
# Once Systems Manager reports Online:
gh variable set STAGING_DEPLOY_ENABLED --repo ehus33/Cookist --body true
```

To catch up after a pause, run **CI** on the selected staging branch again.

The [bootstrap script](deploy/staging/bootstrap.sh) builds a specific full Git
commit on the staging host. It enables demo authentication and disables managed
deployments and billing; it must only be used on an isolated staging machine.
Compose binds the app to the host's loopback interface. To access it, install
the AWS Session Manager plugin and start a port-forwarding session using an
authorized AWS profile and the staging stack's `InstanceId` output:

```powershell
aws ssm start-session --profile cookist --region us-west-2 --target <instance-id> --document-name AWS-StartPortForwardingSession --parameters "portNumber=8080,localPortNumber=18080"
```

Keep the session open and visit `http://localhost:18080`. The staging workflow
rebuilds the successful CI revision on the host, checks health, and attempts to
restore the previous images if the rollout fails. It keeps those images tagged
`cookist-staging-rollback-gateway` and `cookist-staging-rollback-core`, with
their source at `/opt/cookist-staging/rollback`. Stop or finish any active
staging deployment before manually restoring them. Because staging rebuilds
images rather than promoting the exact CI artifact, it is not proof that a
production artifact has been validated.

After successful CI on `master`, the [candidate workflow](.github/workflows/candidate.yml)
builds Linux AMD64 images with the public Cognito settings in the repository
variables `CANDIDATE_COGNITO_ISSUER`, `CANDIDATE_COGNITO_CLIENT_ID`, and
`CANDIDATE_COGNITO_DOMAIN`. It smoke-tests those images with deployments and
billing disabled. It also checks synthetic waitlist, deployment metadata and
cached billing access across an upgrade and rollback against a rebuild of
`ROLLBACK_BASE_REVISION`, which must be updated when production changes. The
deployment and billing checks use a mock identity service, dummy Stripe test
credentials and seeded records; they do not provision sites or contact Stripe.
It then retains the images, checksum, revisions and
image IDs as a workflow artifact for seven days. The baseline is rebuilt, not
the exact running production image; this test does not validate other billing
or application state, checkout, provisioning, production configuration, or a
full rollback. The candidate must not be promoted until those checks and the
production prerequisites are complete.

GitHub's `production` environment is restricted to `master` and requires
owner approval without administrator bypass. No workflow deploys to it yet.
Demo mode does not validate real Cognito or Stripe integration. Never enter
real customer data or production credentials into staging.

## Workspace feedback

Signed-in users can open the circular **Share feedback** button to suggest a
feature, report a problem, or share another comment. The topic changes the
prompt, but does not exclude anyone. The platform owner can open **View feedback
inbox** from the same dialog, or retrieve responses with an authenticated
`GET /api/workspace-feedback`.

Feedback requires the deployment worker. It is stored on its private volume in
`.workspace-feedback.json`, separately from published-site leads. The record
contains the topic, message, ID and time, not account ID or email. The inbox
holds up to 500 responses; operators can archive it during maintenance to free
space. Do not include personal information or credentials in a response.

Optional feedback receipts are off unless the gateway has
`COOKIST_FEEDBACK_RESEND_API_KEY` (send-only), `COOKIST_FEEDBACK_FROM` (verified
sender address), and `COOKIST_FEEDBACK_COGNITO_DOMAIN` (the hosted domain for the
same Cognito user pool used by the app). Use the private gateway environment for
the API key. The checkbox starts unchecked. When selected, the gateway uses the
signed-in user's verified address from Cognito's UserInfo endpoint (`openid email`
scopes). Resend receives the address and a generic, one-time receipt, not the
feedback text. A receipt failure does not undo the saved response.

## Per-site feature billing (opt-in)

Set `COOKIST_FEATURE_PRODUCT_ID` to an active Stripe product in the configured
test/live mode to replace the blanket account-subscription gate with per-site
hosting and feature purchases. Hosted Stripe billing, verified Cognito identity
and organization roles are still required. Leave the variable unset to preserve
legacy behavior. No existing subscription is cancelled or migrated automatically.
Keep the legacy recurring-price configuration for management of older subscriptions.

Accounts, editor previews and private drafts are free in this mode. Each paid site
has hosting at **$9/month**, optional contact forms at **+$5/month**, waitlist forms
at **+$5/month**, or both form types at **+$8/month**, and a catalog at **+$10/month**.
For example, a store costs $19/month including hosting, and all features cost
$27/month. These are USD subscriptions; existing themes, layout elements and edits
do not add charges. Each feature is charged once per site, not once per block.
Roolinx charges no per-sale fee for the catalog. Sellers use their own Stripe
Payment Links and pay Stripe processing fees; AWS resource charges are separate.
The server calculates the package price; the browser never supplies price IDs,
amounts, customers or organization IDs.

Select add-ons before checkout. A billing site ID is reserved before provisioning,
included in saved builder drafts and tied to the organization. After Stripe payment,
publish the draft using that ID. Merely returning from Checkout never grants access:
the server verifies a matching active, paid monthly subscription for that site's
product, exact package amount and feature selection. Changing a builder design
cannot enable unpurchased features. Public forms also check current payment status.
The subscription starts at checkout, before provisioning; failed or unused
deployments do not automatically cancel it or refund the initial payment.
Organization permissions, owner/local exemptions and deployment quotas remain.
The existing 20-product catalog limit and shared 1,000-entry inbox/per-form rate
limits remain; this is not unlimited hosting or an automated traffic-overage plan.

`GET /api/billing/site` lists the administrator's billing sites, including reserved
or resource-deleted sites. `POST /api/billing/site` requires a `siteId` even for
new checkout so a retry cannot silently create a different billing account.
Reuse the same 32-character lowercase hexadecimal ID on retries. The endpoint
also accepts `contact`, `waitlist`, `catalog` and `portal`. The UI provides a
portal and a way to resume reserved billing sites. Save your design before leaving
for Stripe; an unsaved editor is not restored automatically.

Older sites and changes to a previously purchased package require operator-reviewed
migration. Existing account subscriptions remain visible through the legacy billing
portal and are not charged again automatically. A separate Stripe customer is
created for each billing site so its subscription and cancellation stay isolated.
Deleting AWS resources does **not** cancel the subscription: cancel it in that site's
portal as well. Cancelling payment blocks publishing/forms but does not automatically
remove already-public static pages or delete AWS resources; the operator must clean
up retained resources to stop hosting costs. Automated suspension/overage enforcement
is not included. Review these lifecycle limitations before enabling this mode publicly.

This feature model does not deploy or enable live Stripe payments. Database
cost attribution, customer-data migration, and usage-billing readiness remain
separate prerequisites, not something this feature model bypasses.

## Stripe Connect localhost sandbox

Money is hidden by default. Turn on **Money preview** in `/feature-flags` on
loopback Vite or `staging.trymachi.com`. The setting is per browser and cannot
enable production Money, grant API access, or connect a financial partner.

The signed-in **Money** tab can embed Stripe onboarding, account notices,
read-only payments, and payout history for US test merchants. This creates a
new sandbox account per Cookist user; it does not connect or migrate existing
live Payment Links. Use only test onboarding details.

1. In **Cookist Connect Sandbox**, use a restricted test key with write
   permissions for connected accounts and Account Sessions, and obtain the
   publishable test key from the same sandbox. Stripe CLI login is separate
   from the application's credentials. Pass the restricted key to the local
   gateway process as `COOKIST_CONNECT_RESTRICTED_KEY` through your local
   secrets workflow. Never put it in a `VITE_` variable, source, or a command
   that saves its value in shell history. Set
   `COOKIST_CONNECT_PUBLISHABLE_KEY` on the gateway as well.
2. Run core and gateway with Cognito using the [auth configuration](#auth-environment-configuration).
   The gateway must bind to loopback (`HOST=127.0.0.1`). Set
   `COOKIST_CONNECT_ROOT` to a private, persistent absolute directory dedicated
   to this sandbox. Run only one gateway writer. Keep the mapping files across
   restarts and key rotation; if a create request remains unresolved for 23
   hours, reconcile it in the sandbox before clearing its pending mapping.
3. Start Vite with `VITE_CONNECT_SANDBOX=true` and point
   `VITE_DEV_GATEWAY_PORT` at that gateway, not the demo-mode Docker gateway.
   Use the same loopback origin as the Cognito app client's registered
   `/auth/callback` and sign-out URLs. Open `/money`, sign in, and select
   **Open Stripe sandbox**. Account Sessions are issued only to signed-in
   users, expire, and are not cached.

This pilot creates no charges or payouts and does not change bank payout
schedules. Live Connect, Treasury, and rewards are not enabled. Before a live
rollout, add signed Connect webhooks and review capability status and production
storage.

## Savings account and subscription funding (partner-gated)

The authenticated workspace includes the account-availability entry point and
provider-neutral backend boundary for a future savings-account integration.
Until a bank/fintech partner and its approved account, transfer, interest, and
subscription-settlement flows are configured, the endpoint reports
`not_configured`. No account is opened, no customer money is accepted or moved,
and no balance or interest is simulated. Deposits, withdrawals, and autopay are
not enabled. A future integration must use partner-confirmed balances and
settlement events; it must not grant subscription access for an initiated or
pending payment. Interest-only autopay should be the default, with any use of
principal requiring the customer's explicit choice.

The authenticated `GET /api/money/account` endpoint reports account availability.
It is a read-only status endpoint; it does not create an account or initiate any
financial transaction. The `/money` page describes planned one-time ACH deposits
and optional scheduled deposits; those controls are disabled until a partner is
connected. Roolinx does not collect external-bank credentials.

## Custom domains (operator-assisted pilot)

Set `COOKIST_CUSTOM_DOMAINS_ENABLED=true` on a test gateway with deployments
enabled. An administrator can open **Manage custom domain** on a ready site.
The pilot supports one direct, DNS-only CNAME subdomain per site (for example
`www.example.com`), not apex/flattened records or proxy mode. The customer adds
the displayed TXT record and keeps it in place. The existing CloudFront link
continues to work.

After checking the TXT value from public DNS against the site's saved request,
the operator provisions a [DNS-validated ACM certificate in `us-east-1`](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cnames-and-https-requirements.html)
and attaches the hostname and certificate to the existing distribution. Make the
change in that site's **retained Terraform configuration** (the distribution's
`aliases` and `viewer_certificate`), not directly in the CloudFront console.
Use a reviewed in-place plan, coordinate with the worker so no other operation can
run against that state, and stop if the plan includes any unrelated resource
changes. Keep the ACM validation record for renewals. Once the distribution is
deployed, the customer adds the CNAME and selects **Check domain status**.
The setup panel shows the last check time and separate ownership, routing, and
HTTPS steps. If a check fails, follow the first pending step: check the TXT
name/value or DNS-only CNAME target, retry an unavailable DNS/HTTPS check before
changing records, or ask the operator to verify the ACM certificate and
CloudFront alias. The branded link is shown only after a successful check;
use **Open site** as a fallback while recovering. This pilot does not
automate certificate or alias changes or add AWS permissions. To remove/change a
hostname, coordinate DNS, the Terraform alias/certificate, and removal of the
site's `custom-domain.json` with the operator; remove the CNAME before deleting
the site so it does not point at a decommissioned distribution.

For the registrar experiment, [create a Namecheap Sandbox account](https://www.namecheap.com/support/api/intro/),
enable API access and allowlist your public IPv4. Set `NAMECHEAP_SANDBOX_USERNAME`,
`NAMECHEAP_SANDBOX_API_KEY`, and `NAMECHEAP_SANDBOX_CLIENT_IP` in the local shell
(not in source), then run `.\scripts\Test-NamecheapSandbox.ps1 -Domain example.com`.
It checks `.com` availability by default. To exercise registration with synthetic
contacts, use `-RegisterInSandbox` and a unique, available, non-premium `.com` test
name. Both commands are restricted to Namecheap Sandbox. Live purchases, pricing
and renewals are not exposed in the app.

## Managed Terraform deployments

When enabled, **New deployment** starts a background Terraform apply for a
blank site, a simple business listing, a product storefront, or a visual-builder
page. The worker creates a **public**
CloudFront site backed by a private S3 bucket. Anyone with the URL can access
the site; it is not Tailscale-private. Blank and business templates do not provide
payments. Storefronts open seller-owned Stripe Payment Links; Cookist does not
process sales, store card details, or provide a cart, inventory database, or an
editor for existing deployed sites. AWS charges continue
until the resources are destroyed; see [S3 pricing](https://aws.amazon.com/s3/pricing/)
and [CloudFront pricing](https://aws.amazon.com/cloudfront/pricing/).

Choose a content template and then a visual style: **Classic** (the existing
simple look), **Modern** (blue accents and rounded cards), **Warm** (cream tones
and serif typography), or **Bold** (dark surfaces and purple accents). The
creation form previews each style and updates as you enter business details.
Preview placeholders are not deployed; blank templates remain empty.
Generated sites include an embedded favicon, so browsers do not request a
missing `favicon.ico` from the private S3 origin.

### Selling products

Choose **Storefront**, enter a store name, and add up to 20 products with names,
optional descriptions, USD prices, and Stripe Payment Links. The themed preview
shows the catalog but disables checkout; deployed **Buy now** buttons open Stripe.
In **your own Stripe account**, create a one-time Payment Link for each offering
at [Stripe Payment Links](https://dashboard.stripe.com/payment_links). Paste the
plain `https://buy.stripe.com/...` URL without query parameters. Match the
displayed price to its Stripe price; the hosted checkout is authoritative.
Use `https://buy.stripe.com/test_...` links for testing; generated pages label them
as test checkouts. Real sales require live links and an activated seller account.

Store payments go to the account that owns each link, independently of Cookist's
subscription billing and sandbox setting. No seller secret keys are requested.
Configure shipping/address collection, taxes, receipts, and payment limits in
Stripe. Sellers manage fulfillment and refunds there; Cookist does not verify
stock or mark orders paid. Existing blank/business deployments are not converted.

### Designing a page visually

#### Startup tools

- **Save draft / Load draft / Delete saved draft** keep one private design per
  authenticated account and organization on the worker's persistent volume.
  Incomplete content and product prices can be saved. Saving is explicit, not
  autosave, and never changes the published site. A draft of an existing site
  retains its edit target; it cannot silently become a new deployment.
- **Create preview link** shares a read-only snapshot of the current builder
  edits without saving or publishing them. Anyone with the link can view it
  without signing in for 24 hours. Each account and organization can have one
  active link: creating another replaces it, and **Revoke preview link** ends
  access early. Forms, checkout, outbound buttons, and site analytics are disabled.
  HTTPS images still load from their hosts. Share the link only with intended
  reviewers; revocation cannot remove copies they've already made.
  The gateway uses `COOKIST_DRAFT_PREVIEW_ORIGIN` when set, otherwise
  `COOKIST_PUBLIC_ORIGIN`. The HTTPS origin must forward requests to the same
  gateway and preview storage that issue the links. For local testing, use a
  separate private HTTPS origin instead of the hosted app's domain; the override
  does not change published forms or billing. The proxy must preserve the
  original host and forward
  `GET` and `HEAD /preview/*` without caching or logging the link (the supplied
  Caddy config forwards these routes without access logging).
- **Create client review link** explicitly enables comments, approval, and
  design download on that snapshot. Anyone holding the link can review; approval
  is not proof of identity. Use **Check client feedback** to read the response.
  Review links share the ordinary preview's lifetime and replacement rules.
  The proxy must also forward review `POST` requests without logging the link
  or caching its response. The recipient can **Import editable copy** in their
  own workspace. The copy does not transfer the live site, AWS resources,
  subscription, or product payment settings.
- **Before your first publish** explains the destination, Roolinx pricing, and
  separate AWS charges without giving an AWS estimate. Once the site is ready,
  the launch report provides the existing public-page and form checks and,
  where enabled, the optional custom-domain DNS and HTTPS checks.
- **Startup sections** insert editable Hero, Features, Pricing, Testimonials,
  and FAQ layouts using standard elements. One Undo removes the whole inserted
  section. Replace sample copy and supply button destinations before publishing;
  sections never silently link visitors to an example website.
- **Edit [site name] / Publish changes** reopen builder sites whose structured
  design was saved by this release. Region, URL, AWS resources, and ownership are
  retained. The worker applies only a reviewed saved Terraform plan that updates
  the existing `aws_s3_object.index` in place; infrastructure drift or replacement
  is rejected. Planning failures keep the published design and report an error.
  Uncertain apply/persistence failures retain a recovery lock for an operator.
  Older sites without a saved structured design cannot be reopened automatically.
- **Publish history** shows the last 10 successful builder publishes, with change
  summaries and the source version of any rollback. Choose an older version
  and confirm **Restore** to republish it into a new version using the same
  reviewed in-place Terraform update and current feature entitlements. Rollback
  keeps the site URL, infrastructure, lead inbox, analytics, and campaign links;
  it does not change saved drafts or billing. Sites published before history
  was added start with their current design; earlier publishes cannot be recovered.
- **Contact form / Waitlist form** collect names, emails, contact messages, and
  explicit contact consent. Published forms submit natively to the gateway;
  successful submissions show a confirmation with a link back to the published
  site. Editing and preview never send submissions. Owners and authorized deployment
  managers use **Submissions for [site name]** to read or permanently delete
  entries in the private organization inbox. Forms do not send email, subscribe
  users to a mailing service, or provide a CRM automatically.

Lead forms require `COOKIST_PUBLIC_ORIGIN` to be the reachable HTTPS portal origin
(for example, `https://trymachi.com`, with no trailing slash or path). The reverse
proxy must forward `POST /forms/{deploymentId}/{formId}` and
`POST /forms/{deploymentId}/analytics/view` to the gateway. The form route
is public only for a published form on a ready site, requires that site's exact
browser Origin, accepts at most 8 KiB, and validates bounded fields and consent.
A honeypot rejects obvious bot submissions; each form accepts at most 30 valid
submissions per minute and each site stores at most 1,000 entries until managers
delete them. Rate counters are in memory; the inbox capacity persists across
restarts. These are basic spam controls, not a CAPTCHA or a substitute for an
edge rate limiter. Display an appropriate privacy policy and delete records when
no longer needed. Site cleanup also removes its saved design, submissions, and launch analytics;
the separate account draft is retained.

For **First publish guide**, open a ready deployment's guide from the Deployments
list. Check that its public CloudFront page responds, open it to review the layout,
and, if it has a form, send a labeled test lead. This checks that a matching form
is present in the public HTML and that the gateway accepts the test data, without
writing to the inbox, counting analytics, or sending email. It does not test the
public proxy or email delivery. Finally, copy a tagged or tracked link in
**Campaign links** to share the site.

The **Deployment alerts** dashboard groups deployment, publish, and cleanup
failures from the deployment list and links to the affected records. It updates
as deployment status refreshes. Users with deployment management access can
also check a ready site's canonical public page on demand. A successful recheck
clears its public-page alert; check results are kept only while the dashboard
is open. This does not run background uptime checks or send notifications. Use
**Manage custom domain** on the deployment to check DNS and custom-domain HTTPS.

For **Launch analytics**, publish or republish a builder page with a contact or waitlist form,
then select **Launch analytics** for that site in Deployments. The private page
at `/deployments/:id/launch` opens on Analytics. Sites with published forms or
saved submissions also have a **Leads** tab with the inbox and waitlist CSV
export. Waitlist email controls appear in Leads only when enabled.
The **Launch scorecard** shows the last seven UTC days (including today): recorded
page views, saved contact messages plus waitlist signups, and submissions per view.
The campaign comparison separates **Unattributed** traffic from **Other campaigns**
(the daily campaign limit). Use **View leads** to open the saved submissions for
that campaign and date range. Deleted entries may still count in analytics; the
inbox and its filtered CSV only include submissions still saved.
Expand **30-day analytics** for page loads, saved contact messages, and
successful waitlist signups in separate daily charts, including a breakdown by
`utm_source` and `utm_campaign` (for example, `?utm_source=newsletter&utm_campaign=launch`).
For any ready deployment, use **Campaign links** to create and copy a tracked
redirect for each channel. This requires `COOKIST_PUBLIC_ORIGIN` and a reverse
proxy forwarding `GET` and `HEAD /go/{deploymentId}/{linkId}` to the gateway
(the supplied Caddy config already forwards these). Each deployment can save
up to 20 links; using the same source and campaign returns the existing link.
The redirect uses the deployment's CloudFront URL and applies the saved tags;
incoming query parameters are not forwarded. Deleting the site removes its
links. Direct tagged links are still available without redirect counts.

The dashboard reports redirect clicks separately from views and signups. Redirect
counts can include bots and link previews. The gateway records up to 120 clicks
per site per minute without blocking extra redirects. Republish existing
contact forms to enable page-view tracking and campaign attribution. Contact
messages received without campaign tags count as untagged.
Tags are lowercased and must be 1–40 ASCII letters, digits, hyphens, or underscores,
starting with a letter or digit. Do not put personal information in campaign tags.
The view endpoint accepts up to 120 events per site per minute from the published
origin; extra campaign combinations are grouped after 50 daily buckets.
Waitlist conversion is signups divided by recorded views, not a per-visitor measure.
No historical views are backfilled. The CSV exports the waitlist entries currently
loaded in the private inbox, including any saved campaign tags, but not contact messages.

**Lead follow-up:** In **Leads**, set each submission to **New**, **Contacted**,
or **Closed**, and optionally save a private note of up to 1,000 characters.
Existing submissions start as **New**. Status and notes stay in the private inbox,
are not included in waitlist CSV exports, and are removed when the submission is deleted.

**Customer CRM:** The workspace **CRM** is available to the platform owner and
organization administrators. The platform owner can enable it for tracking site
owners; organization administrators only see their own organization's records.
For each ready site, authorized managers can open **Customer CRM** and enable a
separate CRM for that site's visitors. Site CRM requires the managed dynamic
service and a paid, provisioned organization database (the platform owner uses
the operator database). The platform CRM also uses the operator database. The
database billing/migration rollout restrictions described above still apply.

Both CRMs support manual customer entry, private notes, and the statuses **New**,
**Contacted**, **Onboarding**, **Active**, and **Closed**. Pages contain up to
10 customers, with a status filter. The platform CRM automatically records a
site owner when their first site is successfully published while tracking is
enabled. Automatically tracked platform accounts show their verified actor ID:
the identity service does not provide their email, so separately entered manual
platform contacts are not automatically merged with them. On sites with dynamic
member accounts, site CRM records successful visitor registrations and sign-ins, including existing
accounts from another site; matching email addresses on the same site are
deduplicated. Existing entries are not imported automatically. Managers can
manually add existing contacts or use **Add to CRM** on a saved lead without
changing the Leads inbox. Form submissions alone do not automatically create
CRM customers.

Turning a CRM off stops tracking and hides its customers without deleting them.
Turning it back on restores access to saved records. Permanently deleting a site
also deletes its site CRM data, including pending records. Automatic records
that cannot immediately reach DynamoDB are queued in the private deployment
state and retried when the CRM is opened; a visitor sees a warning if tracking
cannot be completed during registration or sign-in. Customer records can also
be deleted individually.

Operators can opt approved sites into new-lead email alerts. Set
`COOKIST_LEAD_ALERT_RESEND_API_KEY` (a send-only key), `COOKIST_LEAD_ALERT_FROM`
(a verified bare sender address), and `COOKIST_LEAD_ALERT_RECIPIENTS` (a JSON
object mapping deployment IDs to approved inboxes, e.g.
`{"0123456789abcdef0123456789abcdef":"owner@example.com"}`). Leave all three
blank to disable alerts. Each site can send up to five alerts per minute.
Alerts are best effort, include no submission details, and are never sent for
the first-publish test. Submissions stay saved if email delivery fails.

**Waitlist email pilot:** Keep all waitlist email settings blank to disable sending.
To enable it, configure the gateway with `COOKIST_RESEND_API_KEY` (a send-only key),
`COOKIST_WAITLIST_FROM` (a bare sender address on a verified Resend domain),
`COOKIST_WAITLIST_TEST_TO` (an approved test inbox), `COOKIST_WAITLIST_POSTAL_ADDRESS`
(a mailing address authorized for the site emails), `COOKIST_WAITLIST_TOKEN_KEY`
(32 random bytes, encoded as 64 lowercase hex characters; keep it private and stable),
and `COOKIST_WAITLIST_SITE_IDS` (comma-separated approved deployment IDs).
The pilot uses one sender, postal address and test inbox across enabled sites; only
enable it for sites authorized to use them. The HTTPS portal must also forward
GET and POST `/forms/{deploymentId}/email/{token}/{confirm|unsubscribe}` to the
gateway; avoid including these bearer-link paths in request logs.

Republish waitlist pages to show the optional launch email checkbox. Joining
the waitlist still works without it. An opt-in sends a branded confirmation email;
only confirmed, still-present, subscribed waitlist addresses are eligible for
the one-time announcement. The launch page sends tests only to the configured
inbox and requires review before sending to subscribers. The pilot allows up to
100 recipients per announcement and blocks resends after any attempt; check
Resend if the outcome is unconfirmed. Provider acceptance does not guarantee delivery.

Drafts use `GET`, `PUT`, and `DELETE /api/builder-draft`. Designs use
`GET` and `PATCH /api/deployments/{id}/design`. Inbox access uses
`GET /api/deployments/{id}/submissions` and
`DELETE /api/deployments/{id}/submissions/{submissionId}`. All these API routes
require authentication and enforce account/organization permissions, as does
`GET /api/deployments/{id}/submissions/analytics`.

#### Local Ollama company agents

The public Company Agents marketplace at `/agents` lists three specialists
(Strategist, Launch Planner, Website Copywriter) and Company Builder, a workflow
that runs the three in order. Downloads are optional presets: versioned JSON
references, not executable agents, prompts, or model weights.

An agent definition specifies an objective, model, input and output contracts,
and which tools it may use. A runtime host authenticates the caller, owns
execution and state, enforces tool permissions and budgets, and returns validated
results. The current runtime runs model-backed roles with bounded execution and
explicit handoffs. Company Builder is a fixed workflow, not an autonomous agent.
A future tool-using role should start with a bounded read-only tool such as draft
inspection and report what it actually did. Publishing or other external writes
require separate authorization and explicit user approval.

**Python agent starter:** The marketplace also links to the three files for
Draft Inspector in [`apps/web/public/agent-template`](apps/web/public/agent-template).
`agent.py` implements `run(payload, context)`, `agent.json` declares the
entry point, schemas, requested tools and runtime limit, and `marketplace.json`
supplies the listing and a sample run. The two manifests reference the same
agent version. The template is deterministic, uses only the Python standard
library, and requests no tools. The marketplace can download these files
together as `draft-inspector.zip`; this starter package is not a purchased
agent and cannot yet be published to a site.

Run the listing example with Python 3.12 from the repository root in PowerShell:

```powershell
$template = 'apps\web\public\agent-template'
$listing = Get-Content "$template\marketplace.json" -Raw | ConvertFrom-Json
$listing.examples[0].input | ConvertTo-Json -Compress | python "$template\agent.py"
```

The CLI accepts one JSON input on stdin and returns one JSON result on stdout.
The template is not wired into the local Ollama runner or hosted as its own
service. The runtime manifest is a declaration; a future Cookist-managed worker
must enforce its limits and grants outside the agent process.

**Site worker hosting preview:** Open `/agents/hosting` and sign in to a gateway
with deployments configured. Select a manageable published site and click
**Publish worker** to enable its built-in uptime check. The gateway checks the
canonical published page on a roughly one-minute interval independently of the
browser, and resumes enabled checks from deployment storage after a restart.
Use **Refresh status** to see the last check or **Pause worker** to stop checks.
This worker monitors the site; it does not serve requests, repair outages, run
uploaded packages, or incur usage charges.

**Purchased site agents:** Each first-party package's `marketplace.json` defines
its one-time publication price: $12 USD for each specialist and $29 USD for
Company Builder. The purchase is per account, not per site, and grants permission
to publish that agent to eligible sites. With hosted Stripe billing configured,
choose **Publish** on the marketplace listing or open the agent library at
`/agents/hosting` to purchase through Stripe Checkout. Publish starts checkout
after sign-in for an available agent that the account does not already own.
A verified paid webhook grants the signed-in user access to a ZIP
containing `agent.py`, `agent.json`, and `marketplace.json`. Preset JSON files
and the free Draft Inspector starter are separate from these purchased packages.
Source packages are not DRM: purchase verification controls Cookist's download,
canvas, and hosted-agent services, not what someone can do with copied source.

To enable purchases and AWS hosting, an operator must:

1. Configure the existing hosted deployment worker and Stripe billing, including
   an HTTPS `COOKIST_PUBLIC_ORIGIN`, a restricted Stripe secret key, the existing
   site subscription price, and a webhook signing secret. Create distinct active
   fixed one-time Stripe prices for the desired agents in the same Stripe mode,
   with amounts and currency exactly matching the relevant trusted manifest in
   [`agent_packages`](services/gateway/internal/server/agent_packages). The
   gateway refuses to create checkout if the Stripe price differs.
   Set `COOKIST_AGENT_PRICES` to a JSON object mapping agent IDs to those price
   IDs, for example `{"strategist":"price_REPLACE","launch-planner":"price_OTHER"}`.
   Supported IDs are `strategist`, `launch-planner`, `website-copywriter`, and
   `company-builder`; unlisted agents cannot be purchased. Subscribe the existing
   `/api/billing/webhook` endpoint to `checkout.session.completed` and
   `checkout.session.async_payment_succeeded`. The redirect is not proof of
   purchase. Refunded, partially refunded, or disputed payments lose access.
2. Review the opt-in Terraform in
   [`services/gateway/terraform/agent-hosting`](services/gateway/terraform/agent-hosting).
   Supply exact authorized `bedrock_model_arns`, review and apply it in the
   deployment account, and attach its `worker_policy_arn` output to the deployment
   worker's existing IAM role. Set `COOKIST_AGENT_LAMBDA_ROLE_ARN` to its
   `runtime_role_arn` output and `COOKIST_AGENT_BEDROCK_MODEL_ID` to an enabled,
   Converse-compatible Bedrock model or inference profile ID. The worker must
   retain its existing deployment permissions. Compose passes both settings to
   the gateway; leaving them empty keeps agent hosting disabled. Model and region
   availability, any additional inference-profile model permissions, and
   Bedrock access are the operator's responsibility. The module is not applied
   automatically.
3. Keep the gateway's deployment and billing volumes persistent and backed up:
   they contain purchase/order records, site associations, and pending operations.
   Keep Stripe secrets in a secret manager, not in source control. Configure
   CloudWatch alarms, AWS budgets and appropriate account concurrency limits;
   this feature does not impose a separate per-function concurrency cap. Lambda,
   Bedrock, and logging can incur AWS charges. Agent compute usage is not yet
   metered or billed to customers by the application; existing database usage
   billing does not cover it.

Select a ready site, open **Manage site agents**, and publish an owned agent.
The gateway installs its own first-party code as a private Lambda function; it
does not execute uploaded or edited packages and does not create a public
function URL. Enter a brief and use **Run agent** to send the site's saved
builder text (or a bounded published HTML excerpt) to Bedrock. Results are
suggestions or drafts only: agents do not autonomously edit or republish the
site, handle visitor requests, or run on a schedule. Review outputs before use.
Unpublish every agent before deleting its site. Users can unpublish their own
agents even if their purchase is later refunded; administrators may need to
coordinate removal of other users' agents. Keep billing and hosting configured
until cleanup is complete. Uncertain operations and stale lock files require
operator investigation and reconciliation before retrying; do not remove a lock
while an operation is active.

Run a native, loopback-only gateway with `HOST=127.0.0.1`, Cognito mode, and
matching core authentication. The standalone runtime does not need the deployment
worker, Terraform, or AWS publishing access. Keep the gateway off public proxies.
Start Ollama on `127.0.0.1:11434` with
[`OLLAMA_NO_CLOUD=1`](https://docs.ollama.com/faq) set on the Ollama process.
Pull local models that support JSON responses. In the gateway's `.env`, set:

```dotenv
COOKIST_COMPANY_STRATEGY_MODEL=qwen2.5:7b
COOKIST_COMPANY_LAUNCH_MODEL=qwen2.5:7b
COOKIST_COMPANY_WEBSITE_MODEL=llama3.2:3b
```

Use installed model names; roles can share a model. Leave all three settings
empty to disable the feature. Restart the gateway with `.\scripts\start.ps1`.

For an **experimental local-only** on-demand container instead of the existing
Ollama server, configure the three model names above and set:

```dotenv
COOKIST_COMPANY_RUNTIME_MODE=local-container
COOKIST_COMPANY_CONTAINER_IMAGE=sha256:<local-image-id>
COOKIST_COMPANY_MODELS_DIR=<absolute-local-model-directory>
```

Use the immutable ID of an already-installed, trusted Ollama image containing
Ollama, Bash and `timeout`; `docker image inspect ollama/ollama:latest --format
'{{.Id}}'` displays the ID. The model directory must already contain the chosen
models and must not contain commas. No image or model is pulled. Each run starts
one offline Docker container with a read-only model mount, a read-only root,
2 CPUs, 4 GiB memory, a process limit and a 270-second lifetime. The runtime
has a four-minute request deadline; CPU-only workflows can approach or exceed it.
The runtime removes the container after the run, including failed runs; inspect
gateway logs if cleanup fails. Docker or host failure may still require operator
recovery. This is a trusted local development preview, not production isolation,
hosted cloud execution, usage metering, or payment.

The server-owned package contract selects only the existing strategist, planner
and copywriter roles and their fixed order. Uploaded presets select a supported
package; they do not supply executable code or grant tools. The separate Python
starter manifest is not enforced by this runtime. When the deployment worker is
also enabled, container mode requires the loopback-only local access mode described
below; it does not enable customer billing.

On localhost, choose **Open local agent runtime** from `/agents`, or visit
`/agents/workspace`. After signing in, choose a role or workflow and describe
the business, audience, and offer. The
strategist passes positioning to the launch planner; the website agent receives
both. The workflow produces a launch checklist and text-only landing page.
Standalone roles use the brief directly and return positioning, a launch plan,
or a text-only page preview. The page builder integration remains available
when the deployment worker is configured in local access mode; choosing
**Import agent package** there is optional.
**Refine draft and plan** gives the agents the original brief and their previous
completed handoffs. **Open draft in visual builder** loads the result into a
new editor. Use **Save draft** to keep edits. The agents never publish a site,
send messages, or provision resources.

The gateway keeps private, ephemeral histories scoped to the signed-in user in
the standalone runtime and to the user and tenant in the deployment workspace.
The shared cache holds up to 16 workspaces and expires each one an hour
after its last successful run; it is also lost on gateway restart.
Use **Clear company history** before starting a different company or switching
packages. This does not delete a separately saved builder draft. Manual builder edits are not sent
back to the agents. Avoid putting credentials or private customer data in briefs.

**Branching canvas:** With hosted billing configured, only verified purchased
agents and their branches appear. Existing unowned history is retained but
hidden, including after a refund. Without purchase verification, runs are
blocked and existing history is preserved. The original local agent workspace
remains available independently of the canvas.

Choose **Open branching canvas** in either agent workspace.
Start a brief, select any completed node, and enter a revision to create another
branch. Each run receives its own ancestors, not sibling branches. The canvas
shows queued, running, completed, and failed runs; select a completed node to
review its result or open its page in the visual builder. Drag nodes or use
their directional buttons to arrange them. Clear the canvas separately from
the original company history and saved builder drafts.

Canvas history is stored locally per signed-in user (and per tenant in the
builder workspace), including prompts and generated results. By default it is
under the operating system's user configuration directory in
`Cookist/company-agents`; set `COOKIST_COMPANY_CANVAS_ROOT` to an absolute
directory to change it. Protect and back up that directory: Cookist requests
restrictive file permissions where supported, but does not encrypt the files
or manage Windows access-control lists. Use one gateway process
per canvas directory. The canvas supports up to 60 nodes and a bounded
ancestor context; start a new brief if a branch exceeds the context limit.
Up to 16 runs can be queued across users, and the existing local runtime
executes one at a time, including ordinary company-agent runs. Runs continue
when the page closes, but a gateway restart marks unfinished runs as failed
rather than rerunning them. Real-time multi-user collaboration is not supported.

Choose **Visual builder** to open Cookist's Page studio. The left-hand Add elements
sidebar has square icon tiles with visible labels; it stays within reach while
scrolling on desktop and becomes a compact tile grid above the page on phones.
The desktop editor uses the available screen width and a taller center canvas,
with reduced outer padding. Phone preview remains capped at 390px; published
site dimensions and non-builder screens are unchanged.
Drag a **Heading**,
**Text**, **Image**, **Button**, **Divider**, **Space**, or **Product catalog**
from Add elements onto a marked drop zone. Drag an element's **Drag** handle
to reorder it. Drop to the **Left** or **Right** of a single element to create
an equal-width two-element row; any mix of element types can share a row.
Full rows accept no third column. You can also select a single element and
choose **Add placement → Left/Right of selected** before clicking Add, or use
**Place beside previous** for an existing element. **Stack row vertically**
splits a pair back into separate rows. You can also click Add and use **Up** /
**Down**, including on touch screens and with a keyboard. Select **Edit** or click an element to
change its content, alignment, and size in Element settings. Duplicate or delete
elements, undo/redo changes, and use **Phone preview** or **Preview page** before
deploying. Links and checkout buttons do not navigate while editing or previewing.

Every new deployment and existing-site update shows a **Publish checklist**.
It flags default builder copy and invalid link formats, shows the generated
page title, and points out test Stripe links and forms that need a live check.
It does not contact link destinations, send form submissions, or add publish
requirements. Custom search descriptions and social preview images are not
currently configurable.

Up to 40 elements are supported, including one product catalog using the same
seller-owned Stripe checkout configuration as Storefront. Images require an HTTPS
URL and alternative text; use media you own or have permission to publish.
Images load from the supplied host (not uploaded to Cookist), so that host must
allow public image access and will receive browser requests. Buttons require
HTTPS destinations. Arbitrary HTML, scripts, embeds, and custom CSS are not
accepted. The gateway validates every element and escapes its content.

This is a responsive block editor with at most two elements per row: it
intentionally avoids overlapping absolute positioning. Pairs stack in reading
order on screens up to 600px wide and in Phone preview. **Deploy site** publishes
the current layout to a new S3/CloudFront site. Drafts remain only in the open
form, not across page reloads. Existing deployments are not edited or replaced.
Cookist's original implementation uses general interaction patterns described
in [Wix's public element-editing documentation](https://support.wix.com/en/article/wix-editor-working-with-elements).
That documentation was observed through REA; no signed-in Wix editor, proprietary
source, or Wix assets were inspected or copied.

The selected style is saved with the deployment and embedded in its generated
HTML, with no external fonts or styling service required. Styles apply to new
sites only; existing sites are unchanged. API clients may send `style` as
`classic`, `modern`, `warm`, or `bold`; omitting it preserves Classic.
Unsupported styles are rejected before provisioning.

During the test phase, the worker permits **at most four site deployments total
across all users**, not four per user or four individual AWS resources. Each
site creates multiple AWS resources. The server checks the cap while holding
the shared worker lock and rejects additional creation requests with HTTP 429
(`deployment_limit`) before starting Terraform. Existing, running, failed,
and pending deployment directories all reserve slots, even if metadata is
missing or invalid. The cap survives restarts; it does not delete existing sites
or automatically free a slot after manual destruction. Successful portal cleanup
removes the deployment directory and frees its slot.

Use one durable `COOKIST_DEPLOYMENT_ROOT` for all workers and users; separate
directories, installations, or Terraform runs outside the worker are not covered
by this cap. Never manually delete state to bypass the limit. This is a conservative test-phase active-site
cap, not an AWS account-wide quota, spending limit, or automatic cleanup policy.
Deployment access defaults to the configured operator. Optional server-managed
RBAC/ABAC grants tenant-scoped customer access as described below.

### Deployment RBAC and ABAC

`COOKIST_DEPLOYMENT_OWNER` identifies the platform owner by the full verified
Cognito actor ID returned by `/api/me`, not an email or a browser-provided role.
The owner can view/manage all deployments and bypass subscription and tenant
quotas, but not the shared four-site cap or worker serialization.

Leave `COOKIST_DEPLOYMENT_ACCESS_FILE` empty to keep everyone else denied.
To grant customer access, set it to an absolute path to a private JSON policy:

```json
{
  "version": 1,
  "members": {
    "<verified-actor-id>": { "tenantId": "example-org", "role": "deployer" }
  },
  "tenants": {
    "example-org": {
      "subscriptionStatus": "inactive",
      "deploymentLimit": 1
    }
  }
}
```

Replace the placeholder with the verified actor ID. Roles are `customer_admin`,
`deployer`, and `viewer`. All members can list only their tenant's deployments.
Customer admins and deployers can create with an active entitlement and delete
completed deployments belonging to that tenant; viewers cannot mutate resources.
Customer-admin membership does not grant platform administration. When Stripe is
configured, only customer admins can open their tenant's checkout and billing
portal. Membership changes remain operator-managed.
Each identity belongs to one tenant; `owner` is reserved for legacy owner resources.

Without Stripe enabled, to grant an active entitlement, use `"subscriptionStatus": "active"` and a
`"validUntil"` RFC3339 UTC timestamp. Creation is denied at expiry. Inactive
entitlements must omit `validUntil`. Viewing and authorized deletion remain
available after expiry to allow cost cleanup. Unknown identities are denied.
The web app shows access-required, expired-entitlement, or read-only notices
and hides/disables unavailable actions; backend checks remain authoritative.
`GET /api/deployment-access` returns the caller's permissions, never the member directory.

The policy is re-read and validated on each request; invalid/missing configured
files fail closed (HTTP 503), including for the owner. Replace it atomically so
requests never observe a partially written policy. Restrict write access to the
operator and mount it read-only into containers at the configured path using a
deployment-specific Compose override. Do not store this file in the writable
Terraform state volume or commit populated identities/entitlements.

New deployment metadata contains server-assigned `tenantId` and `createdBy`.
Legacy metadata without both fields is treated as owned by the platform owner;
it is never assigned to a customer. Original Terraform configuration/state is
not rewritten. Cross-tenant deletion returns HTTP 404. Tenant quotas include
running/failed/retained deployments and are checked under the same exclusive
worker lock as the global cap. Unverifiable ownership blocks customer creation.

The access-policy file manages membership and quotas, **not payment collection**.
When Stripe is enabled, Stripe-derived entitlement records override manual
subscription grants for hosted customers. Neither checkout redirects nor
client-supplied subscription flags, roles, or tenant IDs grant access. The shared worker AWS
identity is unchanged: this is application-level isolation, not separate AWS
accounts, per-tenant IAM identities, or a production multi-tenant security boundary.

### Hosted paywall and local development

`COOKIST_DEPLOYMENT_ACCESS_MODE` defaults to `hosted`, even when the gateway
binds locally. Hosted mode requires active entitlements for customer deployment
features; the platform owner remains exempt. Unpaid customers see a paid-access
notice instead of creation controls/site links. The backend omits site URLs for
unpaid members. Recovery records and role-authorized cleanup remain accessible
after expiry so the paywall cannot trap billable resources.

For trusted native local development only, explicitly set:

```dotenv
HOST=127.0.0.1
COOKIST_DEPLOYMENT_ACCESS_MODE=local
```

Local mode skips only the subscription condition for configured memberships.
Authentication, roles, tenant ownership, tenant quotas and the global cap still
apply. Unknown users remain denied. Startup rejects local mode unless `HOST`
is an explicit loopback IP (`127.0.0.1` or `::1`); it never decides from request
Host/Origin/forwarded headers or the browser's hostname. Do not expose a local
gateway through tunnels, reverse proxies or port forwarding. Compose explicitly
uses hosted mode because the container listens on `0.0.0.0`, even when its
published host port is loopback-only.

This gates the Cookist application, not the generated public S3/CloudFront
sites. Previously shared site URLs remain public until resources are deleted.
This setting alone does not configure payment collection; use the separate
Stripe integration below.

### Stripe subscription paywall

Cookist uses Stripe's official Go SDK, hosted subscription Checkout and Customer
Portal. Card details never enter Cookist. Billing is disabled by default and
requires an enabled, Cognito-authenticated deployment worker. Nothing is charged
by installing this code.

1. Start in Stripe **test mode**. Create an active, fixed recurring, licensed
   subscription price. Set `COOKIST_STRIPE_PRICE_ID` to its `price_...` identifier.
   Stripe displays the actual configured price/currency in Checkout; Cookist does
   not invent a price or accept one from the browser.
2. Set private gateway runtime values `COOKIST_BILLING_ENABLED=true`,
   `COOKIST_STRIPE_MODE=test`, `COOKIST_STRIPE_SECRET_KEY=sk_test_...`,
   `COOKIST_STRIPE_WEBHOOK_SECRET=whsec_...`, and
   `COOKIST_PUBLIC_ORIGIN` to the exact HTTPS application origin (no path or
   trailing slash). Test mode also permits explicit loopback HTTP IP origins
   when the gateway itself binds to an explicit loopback IP.
   Configure `ALLOWED_ORIGINS` separately for that origin. Never put secret keys
   in `VITE_` variables, browser code, build arguments or committed files.
3. Configure Stripe Customer Portal for subscription/payment-method management.
   Keep quantity fixed at one and price changes disabled unless the operator
   updates Cookist's configured price. A canceled subscription can be purchased
   again; an existing active, trialing, paused, past-due, unpaid or incomplete
   subscription blocks duplicate checkout. Use the portal to resolve billing;
   an operator may need to resolve/cancel an incomplete payment in Stripe first.
4. Register a **snapshot** webhook endpoint at
   `https://<webhook-host>/api/billing/webhook`, using API version
   `2026-11-18.endive` (the installed Stripe SDK's API version). Subscribe to
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
   `checkout.session.async_payment_failed`, `customer.subscription.created`,
   `customer.subscription.updated`, `customer.subscription.deleted`,
   `invoice.paid`, and `invoice.payment_failed`. Copy that endpoint's signing
   secret into private runtime configuration. Raw-body signatures, timestamp,
   mode, API version and customer mapping are verified; connected-account events
   are not supported. Do not disable these checks.
5. Choose customer onboarding. The default `COOKIST_SELF_SERVICE_BILLING=false`
   requires provisioning verified Cognito actors as `customer_admin`, `deployer`
   or `viewer` in the access policy, including their tenant quota. To allow
   self-service signup, explicitly set `COOKIST_SELF_SERVICE_BILLING=true` with
   configured hosted Stripe billing. Verified actors without assigned membership
   receive an isolated, server-derived personal tenant with a one-deployment
   limit and billing-admin rights only for that tenant. They are not platform
   administrators, and they cannot deploy without payment. Existing policy
   memberships take precedence, including viewer restrictions. Tenant IDs are
   stable across restarts; conflicts with policy-managed tenant IDs fail closed.
   Self-service is not available in local bypass mode. Customer admins select
   **Subscribe with Stripe**, then follow the secure Checkout link. Only a paid
   invoice on an active subscription with the configured price and quantity one
   unlocks that tenant until its paid period ends. No trial/grace access is
   granted. Returning from Checkout is not evidence of payment: the existing
   permission polling displays access only after a verified webhook refreshes
   authoritative Stripe state. Owner and explicit local access remain exempt.

**Webhook ingress:** Stripe requires a public HTTPS endpoint. Forward only
**POST `/api/billing/webhook`** to the gateway on that path, preserving the raw
body and `Stripe-Signature`, with a 1 MB body limit. Do not use a local-bypass
gateway for public hosting. For development, use Stripe CLI forwarding to a
private/loopback test gateway and the CLI's own signing secret.

Customer/checkout mappings and entitlement records are stored privately under
`<deployment-state>/.billing/<test|live>` in the durable deployment volume.
Back up this directory along with deployment state; do not delete it when
cleaning up sites. Test/live mappings are separate. Requests are serialized by
per-tenant lock files; Checkout uses persisted Stripe idempotency keys and reuses
open sessions. Duplicate/out-of-order webhooks re-fetch current subscriptions
instead of applying stale event snapshots. Stripe/storage errors fail explicitly
and webhook errors are retried, rather than granting access.

If the worker crashes holding a billing lock, stop all gateway instances, verify
there is no active billing request, then have the operator remove only the
affected tenant's `.lock` file before restarting. Do not remove customer records.
If changing the configured price while an older Checkout is open, first expire
that session in Stripe; Cookist rejects the old-price session rather than
charging an unintended price. Price changes do not migrate subscriptions.
Missed webhooks may leave the last confirmed grant valid until its paid expiry;
monitor webhook delivery and retry failed events. Expired/unpaid members retain
role-authorized deployment listing and cleanup so the paywall does not trap AWS
resources. Stripe payments do not cover or cap underlying AWS usage charges.

After verifying Checkout, renewals, cancellation and portal behavior in test
mode, configure separate live keys, price, webhook endpoint/signing secret and
`COOKIST_STRIPE_MODE=live`. This repository does not supply those credentials,
create a Stripe account, configure public ingress or deploy the integration.

#### Legacy hosted webhook ingress (Tailscale)

The Lightsail proxy previously served Stripe through this public HTTPS
webhook-only entrance:

```text
https://ip-172-26-9-217.tail18ecfa.ts.net:8443/api/billing/webhook
```

Tailscale Funnel on port 8443 forwards to an Nginx listener bound only to
`127.0.0.1:18084`. That listener forwards only the exact, query-free
`POST /api/billing/webhook` path to the private worker. Other paths return 404;
other methods on the webhook path return 405. Nginx preserves the request body
and Stripe signature header, rejects bodies larger than 1 MiB, and rate-limits
the ingress to 10 requests/second with a burst of 20. No AWS firewall ports or
new AWS resources were added for that setup. Port 8443 avoided replacing the
proxy's private HTTPS listener on port 443.

Funnel permission is restricted to `tag:cookist-webhook`, assigned only to the
Lightsail proxy. The owner's existing SSH access and other network grants were
preserved. Funnel is beta and subject to bandwidth limits; monitor Stripe's
delivery retries. The legacy Nginx and Tailscale services were left in place, but
the public Funnel on port 8443 was disabled after the cutover.

The existing worker now runs `cookist-gateway:startup-4407cc45239e`, with image ID
`sha256:1ef6a7433920aa4f8e7aef0ec6aeeb83fade8d9672c66c1f89e9d280b3e73c1f`.
It uses the archived source at commit
`56d015521ca396b0614ff24596befb2599e50f9f` plus the current web 1.7.2 package
metadata and validated generated-site favicon, storefront, visual-builder,
two-column elements, square-icon sidebar, expanded canvas, and startup tools.
Hosted customers can
choose Classic, Modern, Warm, or Bold styles with live previews, including on
mobile. Billing uses the Glaucous Zipline
**test sandbox**, not live payments. Its enabled snapshot destination listens
to the eight events above, and its default sandbox Customer Portal is configured.
Unsigned webhook POSTs return 400; accepted signed billing events return 204.
Sandbox Checkout, webhook-confirmed access, portal access and cancellation
revocation have been exercised against the hosted application. Style selection,
preview colors, mobile layout, API style validation and selected-style submission
were verified without creating any AWS sites.
The deployed visual editor was verified using isolated API fixtures: actual
palette and reorder drags, editable settings, undo/redo, duplicate/delete,
all original seven element types, left/right placement, moving existing elements beside
others, the two-column limit, phone placement controls, phone layout, preview,
and exact deployment payload. Generated builder HTML was separately verified
locally in all four styles, including equal-width desktop columns, stacking at
600px and below, and no horizontal overflow at 390px.
These editor checks did not create AWS sites or make payments.
The deployed icon sidebar was verified at 1440, 900, 641, 640, 390, and 320px:
square labeled tiles, desktop/tablet sidebar placement, phone grid, visible
keyboard focus, sticky scrolling, actual tile dragging, and no horizontal
overflow. The existing builder and paired-element browser checks also passed.
The startup release passed 41 frontend tests, the full Go test suite and vet,
and a production frontend build. Hosted browser checks used isolated API fixtures
to verify section insertion, drafts across reload, fresh editor history, existing
site update payloads, private inbox controls, contact/waitlist previews, and mobile
layout; the original builder, pairs, and sidebar regressions also passed.
Actual generated contact and waitlist forms were separately submitted cross-origin
to a local TLS gateway, with private persistence and authenticated inbox retrieval.
Hosted `/forms/` POST ingress returned the gateway's expected unknown-form 404;
private draft/inbox requests without authentication returned 401. These checks
did not provision sites or create production submissions. Forms collect entries
in the private inbox, not an email service or CRM; older sites without a saved
structured design cannot automatically reopen in the editor.
Storefront product editing and submission were exercised against the deployed
frontend with isolated API fixtures. Actual Go-generated storefront pages were
verified in all four styles at 390px width, and a real one-time Stripe sandbox
checkout completed for $19.99 USD. Temporary payment links were disabled and
test purchases refunded; this validation did not create a storefront on AWS.

Test credentials are stored as SSM SecureString parameters under
`/cookist/billing/test/`; the existing worker role can read only the two required
parameters. Private runtime configuration and a read-only access-policy mount
keep credentials and tenant membership out of the image and browser. The
existing deployment-state volume, private networking and owner exemption remain
unchanged. `COOKIST_SELF_SERVICE_BILLING=true` is enabled on this worker. Fresh
verified accounts can subscribe in their own isolated tenants without a manual
policy entry; this does not grant platform administration or unpaid deployments.
The flow was verified with a fresh account while the policy had no memberships.
Other installations remain administrator-approved unless they explicitly enable
the setting described above.

The previous expanded-canvas gateway is retained as
`cookist-gateway-before-startup-4407cc45239e`, with environment and startup backups
ending in `.before-startup-4407cc45239e`. The previous sidebar gateway is retained as
`cookist-gateway-before-canvas-3d20d8b7404f`, with environment and startup backups
ending in `.before-canvas-3d20d8b7404f`. The previous paired-builder gateway is retained as
`cookist-gateway-before-sidebar-4908fe4317b2`, with environment and startup backups
ending in `.before-sidebar-4908fe4317b2`. The previous stacked-builder gateway is retained as
`cookist-gateway-before-paired-a27f19cc3554`, with environment and startup backups
ending in `.before-paired-a27f19cc3554`. The previous storefront gateway is retained as
`cookist-gateway-before-builder-4ac4bb44b042`, with environment and startup backups
ending in `.before-builder-4ac4bb44b042`. The previous favicon gateway is retained as
`cookist-gateway-before-storefront-50783e25fa4a`, with environment and startup
backups ending in `.before-storefront-50783e25fa4a`. The previous styles gateway is retained as
`cookist-gateway-before-favicon-92b6a1fb36d7`, with environment and startup backups
ending in `.before-favicon-92b6a1fb36d7`. The previous self-service gateway is retained as
`cookist-gateway-before-styles-56d0155`, with environment and startup backups ending
in `.before-styles-56d0155`. The previous billing gateway is retained as
`cookist-gateway-before-selfserve-83fbde81bf4e`, with environment and startup
backups ending in `.before-selfserve-83fbde81bf4e`. The older cleanup rollback
`cookist-gateway-before-billing-a314b10` and its backups are also retained.
Before an operator rolls
back, stop or finish all active deployment/billing work; restore both backups
and the previous container without deleting the shared deployment-state volume.
This rollout is manual: later merges do not update the running image.

The cutover disabled only this public entrance on the Lightsail proxy:

```sh
sudo tailscale funnel --https=8443 off
```

This left other Tailscale configuration and deployment state unchanged. If
rollback requires restoring the former Stripe route, first confirm the legacy
Nginx upstream works, then re-enable only this Funnel with
`sudo tailscale funnel --bg --https=8443 http://127.0.0.1:18084`. Verify a
signed sandbox delivery before relying on the restored route.

#### Current public HTTPS ingress

The [Caddy edge configuration](deploy/edge/Caddyfile) terminates HTTPS on
`trymachi.com` and proxies to the existing worker on `127.0.0.1:18083`.
It does not replace Cognito or Stripe signature verification. Keep the worker
port private; only the edge needs inbound TCP 80 and 443 for HTTPS and
certificate renewal. Pin the Caddy image by digest and persist its `/data`
directory for certificates and account keys. Do not expose its admin interface.

The Glaucous Zipline sandbox destination now uses
`https://trymachi.com/api/billing/webhook`. Stripe recorded HTTP 204 for a
signed `invoice.paid` redelivery through the public edge. This verifies sandbox
delivery only; live payments are not enabled.
On December 21, 2026, Stripe automatically retried a sandbox `invoice.paid`
delivery after an HTTP 503 and received HTTP 204 at this endpoint. The event
came from an isolated Checkout test, not a production billing account; the 204
does not establish that production customer access was updated.

On the same date, a completed encrypted worker snapshot was used to create an
encrypted, unattached EBS volume, which reached the available state and was then
deleted. This verifies volume creation only, not filesystem integrity or an
application restore. A separate isolated restore rehearsal is still required.

Stage and verify the edge before replacing the apex `A` record at the DNS
provider with a stable public address. Preserve mail and verification records.
Before retiring Funnel, update the existing Stripe endpoint (in the matching
test or live mode) to `https://trymachi.com/api/billing/webhook`. Keep its event
subscriptions and signing secret, and verify a successful Stripe delivery.
Do not treat an unsigned probe as proof of delivery.

Verify the countdown, assets, waitlist origin checks, and protected API
responses from outside the tailnet. Keep the previous ingress available until
DNS has propagated and Stripe delivery is confirmed. Use AWS Systems Manager
for worker administration.

Select a commercial AWS Region for the S3 bucket. The list is not filtered by
account: some regions require opting in before use. CloudFront is global.
See [AWS Regions](https://docs.aws.amazon.com/general/latest/gr/rande.html)
and [enabling Regions](https://docs.aws.amazon.com/accounts/latest/reference/manage-acct-regions.html).

The reusable infrastructure lives in
[services/gateway/terraform/site](services/gateway/terraform/site). Go embeds
the `.tf` files into the gateway binary at build time, so both local and
container workers use the same templates and provider lock file without a runtime
source-tree dependency.
Rebuild the gateway after editing them. Each new deployment receives a private
copy plus `terraform.tfvars.json` containing the account, deployment ID, region,
and rendered HTML. Blank sites have an empty main section; business sites show
the business name, list title (for example Menu, Products, or Services), and
one item per non-empty line. HTML is escaped by the gateway; variable values
are literal data, not Terraform expressions. Storefronts use `businessName` and
`products` (1–20 entries with `name`, optional `description`, integer `priceCents`
from 1 to 99999999 in USD, and a plain `paymentLink` at `buy.stripe.com`). Products
are accepted for `template: "storefront"` or a visual-builder product catalog.
Visual pages use `template: "builder"` and `blocks` (1–40 entries with unique `id`,
`type`, `text`, `url`, `alt`, `align`, and `size`). Types are `heading`, `text`,
`image`, `button`, `divider`, `spacer`, and `products`; alignment is `left`,
`center`, or `right`; size is `small`, `medium`, or `large`. Image/button URLs
must use HTTPS without embedded credentials. Blocks are rejected on other
templates; product data requires a catalog block on builder pages.
An optional boolean `beside: true` places a block in the right column beside
the preceding block. The first block cannot use it, and two consecutive
`beside: true` blocks are rejected. Omitted or false values start a new row,
preserving layouts from the original builder.
All templates share the same
S3/CloudFront resources.

Existing deployment directories are not rewritten. Their original configuration
and state remain authoritative for recovery or destruction. To review a new
deployment manually, use `terraform plan -input=false -out=review.tfplan` in its
private directory with the authorized credentials, then review that plan with
[your Terraform reviewer skill](skills/terraform-plan/SKILL.md). Plans and state
can contain site content; do not commit or share them. The portal worker still
applies automatically when enabled; this extraction does not add a plan-approval
step or enable deployments.

To validate the templates without AWS credentials or resource allocation (the
mock tests require Terraform 1.7+):

```powershell
Push-Location services\gateway\terraform\site
terraform init -backend=false -input=false
terraform fmt -check
terraform validate
terraform test
Pop-Location
```

The worker needs all of the following before it can be enabled:

- Cognito mode on both services, and one trusted operator's exact `actorId`
  from `/api/me`. Self-registration does not grant deployment permission.
- A dedicated, least-privilege AWS identity with **short-lived credentials** for
  Terraform. No credentials or IAM role are created by this repository. Do not
  use the administrator SSO profile or long-lived keys for the hosted service.
  The current Lightsail host does not supply an application IAM role; a
  separately configured credential-bearing host is required. The worker runs
  inside the gateway process, so hosting it elsewhere also requires routing the
  gateway to core over a private, authenticated TLS connection.
- A private, durable, encrypted and backed-up state directory. Each deployment
  stores its configuration, state, status, and Terraform log there. On Windows,
  also restrict the directory ACL to the worker account. The process must have
  read/write access. Never share this directory with untrusted users.
- `COOKIST_DEPLOYMENTS_ENABLED=true`, `COOKIST_DEPLOYMENT_OWNER` (the trusted
  `actorId`), `COOKIST_AWS_ACCOUNT_ID` (12 digits), and absolute paths in
  `COOKIST_DEPLOYMENT_ROOT` and `COOKIST_TERRAFORM_PATH`. Terraform checks the
  target account ID before applying. Buckets are named
  `cookist-<account-id>-<deployment-id>` to support scoping permissions.
  Install Terraform separately for local
  runs; the gateway container includes Terraform and mounts `deployment-state`
  at `/app/deployments`. Configure AWS's standard credential chain on the
  worker host without committing secrets. Back up this volume securely; do not
  run `docker compose down -v`, which deletes it.

### Local scoped worker role

[terraform/worker](services/gateway/terraform/worker) provisions only the local
deployment role and its inline policy. Bootstrap it separately with an authorized
administrative SSO profile, an explicit account ID, and the exact trusted IAM
role ARN. Keep its Terraform state in a private directory outside the source
tree. Review its saved plan before applying; do not apply the site plan while
setting up the role.

The policy was narrowed from IAM Policy Autopilot's site-plan baseline:
no IAM administration, `iam:PassRole`, KMS, access-point, Object Lambda, or
S3 Express permissions are granted. S3 access is limited to this account's
`cookist-<account-id>-*` bucket namespace and `index.html` objects. New CloudFront
distributions require the reserved `CookistManaged=test-site` tag; configuration
reads, updates (needed to disable a distribution), and deletion require that tag.
The read-only `GetDistribution` check uses a wildcard resource without a tag
condition: after deletion, CloudFront cannot resolve the resource's ARN or tags,
and Terraform must receive `NoSuchDistribution` rather than `AccessDenied`.
`aws:ResourceAccount` restricts this read to the configured account when AWS
supplies resource-account context; missing-resource checks also remain allowed.
Do not assign the reserved tag to unrelated distributions.
CloudFront creation uses resource `*` where the API cannot resource-scope it.
Origin access controls cannot be tag-scoped: the worker can create, read, and
delete them within this account. Cleanup uses only resources in the original
deployment state. Reapply the worker role's updated permissions before using
cleanup; existing hosted inline policies are not changed by rebuilding the app.

Create a separate AWS profile with `role_arn` set to the new worker role and
`source_profile` set to the bootstrap SSO profile. Set `AWS_PROFILE` in local
`.env` to that **worker** profile, not the administrator profile. Its short-lived
role credentials refresh through your SSO session; renew the SSO login before
deploying if the session expires. The **Deployments** page checks the worker's
AWS identity independently of Roolinx sign-in. If it shows **AWS sign-in required**,
run `aws sso login --profile <your SSO profile>` on the worker machine using
the source profile, then use **Recheck AWS access**. The worker rechecks its AWS
identity and account before initial publish, builder updates and restores, and
cleanup (including retries). This check verifies identity, not every Terraform
permission. To require a particular assumed role as well, set
`COOKIST_AWS_WORKER_ROLE_NAME` to its exact IAM role name; a mismatched account
or role fails the check. This preflight is not an IAM permission boundary, and
the gateway and Terraform must use the same credential configuration. It does
not block drafts or viewing deployment history. This is only
for a trusted developer's local
machine: the same OS account still owns the source SSO profile. A hosted worker
must instead use a dedicated credential-bearing identity without access to an
administrator's profile or cache.

Restrict the deployment and bootstrap state directories' Windows ACLs to the
worker account and SYSTEM, and ensure disk encryption and secure backups are
configured before storing real site data. Enable CloudTrail, S3 access/data-event
logging, and CloudWatch monitoring before real use. The scoped role and four-site
cap are not a billing cap or a production isolation boundary.

The worker runs one deployment or cleanup at a time and persists its status. A failed
apply or interrupted process may leave billable resources and partial state.
The worker retains `.worker.lock` in those cases and refuses further deployments.
Use **Delete resources** on a ready or failed deployment and confirm permanent
deletion. In City view, the confirmation replaces the building's controls until
you confirm or cancel. `DELETE /api/deployments/<id>` requires an authorized management role
and matching tenant (or the platform owner) and returns HTTP 202
with `deleting` status. Terraform runs `init` with the original provider lock
file, then `destroy` using the original configuration, variables, and state.
CloudFront disabling/deletion can take several minutes; cleanup has a 90-minute
timeout. Only after destroy succeeds and state contains no managed resources
does the worker remove the local deployment directory and release the slot.
This does not delete the Cookist servers or refund incurred charges.

A failed cleanup becomes `cleanup_failed`: state, logs, and the worker lock are
retained. Fix the logged cause (including missing permissions), then use
**Retry cleanup**. Missing/corrupt state is never treated as successful cleanup.
New jobs that failed before any apply are safe to clean without state; older
jobs without state require manual recovery. An older empty worker lock is
recoverable only for the sole failed job, with no running/pending/invalid jobs.
`.operation.lock` prevents concurrent cleanup/creation, including across workers.

Interrupted running/deleting jobs or a stale operation lock require manual
recovery, not an automatic retry. Before removing either lock, stop the worker, verify no Terraform process is
running, and inspect the private log and state; reconcile or destroy any
resources with Terraform using the same state and authorized credentials.
Do not delete the state directory. For manual recovery, use Terraform in the
individual deployment directory and verify removal in AWS. A worker restart
does not automatically retry jobs.
Configure access logging, CloudTrail data events and CloudWatch monitoring before
real use. This initial worker is not a production multi-tenant deployment service.

### Hosted worker observability

The [observability Terraform stack](deploy/observability/) targets the commercial
AWS partition and is separate from the site and worker-role stacks. It enables
a multi-region CloudTrail trail for account management activity (including
global services) and S3 object writes
under the `cookist-<account-id>-*` bucket namespace. S3 object reads are not
recorded by this trail. Logs and integrity digests go to a dedicated private
SSE-S3 bucket with a 365-day expiration rule. The stack also adds CloudWatch
alarms for EC2 status failure or loss of data (two five-minute periods) and
average CPU at or above 85% (three five-minute periods). These alarms do not
check application or public endpoint health and do not remediate automatically.

Use an authorized administrative profile, not the site worker. Before applying,
check `aws cloudtrail describe-trails` for existing account or organization
coverage; avoid overlapping paid data events or replacing a shared trail.
Confirm the hosted EC2 instance ID and region, and review estimated charges
for S3, CloudTrail data events, CloudWatch alarms, and optional SNS. Keep
Terraform state and saved plans in a private operator directory. For example,
from the repository root in PowerShell, with a private directory at
`$stateDir` and the confirmed values set in your shell:

```powershell
$env:AWS_PROFILE = 'cookist'
aws sso login --profile $env:AWS_PROFILE
aws sts get-caller-identity
$env:TF_VAR_account_id = '<target-account-id>'
$env:TF_VAR_region = '<hosted-worker-region>'
$env:TF_VAR_worker_instance_id = '<hosted-worker-instance-id>'
$env:TF_DATA_DIR = Join-Path $stateDir 'terraform-data'
$state = Join-Path $stateDir 'observability.tfstate'
$plan = Join-Path $stateDir 'observability.tfplan'
terraform '-chdir=deploy\observability' init
terraform '-chdir=deploy\observability' plan "-state=$state" "-out=$plan"
terraform '-chdir=deploy\observability' show $plan
terraform '-chdir=deploy\observability' apply "-state=$state" $plan
```

For notifications, set `TF_VAR_alarm_topic_arn` before planning to an existing
SNS topic in the same account and region. Confirm its subscriptions and policy
allow CloudWatch to publish. Without a topic the alarms are visible in CloudWatch
but do not notify anyone. After applying, use `aws cloudtrail get-trail-status`
in the trail's home region with the `trail_arn` output and verify both
`IsLogging` and recent S3 delivery
without a delivery error. Use `aws cloudwatch describe-alarms` with the
`worker_alarm_names` outputs in the worker region to verify evaluation and
notification configuration. Check S3 for delivered management and scoped data
events; CloudTrail Event History does not show data events.

## Experimental authentication

The web app can use Cognito managed login with authorization code and PKCE.
A development user pool can be configured as described below. The private AWS
demo uses the same user pool with a separate web client; sign-in and sign-out
were tested with temporary accounts. Real email verification remains untested.
iOS and Android do not yet support Cognito sign-in. The default local
workspace is unauthenticated.
Do not expose it publicly or use it for real users.

For an isolated test, create a Cognito user pool and public app client with
managed login, authorization-code flow with PKCE, `openid` and `email` scopes,
token revocation, and no client secret. Register `<origin>/auth/callback` as
a callback URL and `<origin>/` as a sign-out URL. Enable email verification and
account recovery. Managed login v2 requires a branding style for each app client.

The local development pool uses a username and password with a verified email
for recovery. Cognito's default email delivery has development-scale limits;
production requires a reviewed email, MFA, and security configuration. AWS
resources may incur charges.

### Before enabling public signup or live billing

Keep the demo private. Before public launch, confirm the
[in-app Privacy Policy and Terms of Service](apps/web/src/features/legal/LegalFooter.tsx)
reflect actual data flows, retention, deletion, and billing practices. Confirm brand
clearance for Roolinx and Machi in the intended markets. Publish stable public URLs for both
notices and configure them in the
[Cognito managed-login signup page](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_CreateTerms.html).
The stable application routes are `https://trymachi.com/privacy` and
`https://trymachi.com/terms`.
Configure and verify any required acknowledgement and acceptance records separately;
a link to a notice does not record acceptance.

To enforce the 13+ account rule, use the [pre-sign-up trigger](services/core/cognito/pre-sign-up.mjs),
not a browser-only control. Deploy it as a Node.js 22 or newer Lambda in the pool's
region, with handler `pre-sign-up.handler`, and grant `cognito-idp.amazonaws.com`
permission to invoke it scoped to the intended user pool ARN. Attach it as the pool's
**Pre sign-up** trigger; do not overwrite an existing trigger without integrating its
checks. Keep the existing pool and app client to preserve account IDs and workspace
access. For self-service signup, the trigger requires `birthdate` in temporary Cognito
`ValidationData`, not in the stored user attributes. Cognito's managed signup does
not send this data: the hosted signup form is no longer a supported signup path
once the trigger is enabled. Managed **sign-in** is unchanged. Admin-created and
first-time federated users still need a valid birth date in their attributes.
Do not expose birth dates through application scopes or log signup payloads.

Keep `VITE_COGNITO_SIGNUP_ENABLED=false` until the rollout is ready. Test with an
isolated Cognito pool that matches the live pool: username sign-in, required email,
email auto-verification with a code, and a public web client with no secret. Set
`VITE_COGNITO_SIGNUP_ENABLED=true` on the isolated web build. Verify that the app
screens for age before collecting account details, that direct signup rejects
under-13 and missing or invalid dates, and that someone turning 13 on the current
UTC date can sign up, receive and confirm a code, and sign in. Verify an existing
account still signs in and retains access. Coordinate the trigger attachment and
web build at rollout (rollback both together); Cognito's built-in signup can
still show a link but must reject requests without validation data. The trigger
checks only self-reported dates and does not check existing accounts retroactively.

In Stripe sandbox, enable subscription cancellation in the default Customer Portal.
From **Manage or cancel subscription** or **Manage or cancel this site's subscription**,
open the portal for a disposable test subscription, cancel it, and verify that access
changes at the configured effective date after Stripe webhooks. Repeat in live mode
under a separate launch checklist before accepting customer payments. Deleting site
resources is not a substitute for canceling a subscription.

### Launch checks for payments, accounts, and traffic

- **Interrupted checkout:** In Stripe test mode, request checkout twice for the
  same organization or site, pay once, then close the tab or go offline before
  returning. Confirm there is only one subscription and the workspace grants
  access only after Stripe confirms payment. A completed Checkout session whose
  subscription has not reconciled returns `checkout_pending` rather than opening
  another session. Reopen the workspace, refresh the billing accounts, and check
  the existing Stripe billing portal before paying again. For a site, resume its
  existing billing account instead of creating a new one. Seller Payment Links
  require separate test purchases and reconciliation in the seller's account.
- **Identity and email:** In an isolated Cognito pool, sign up with a mixed-case
  address and complete managed-login password reset. Verify a reset code goes
  to the verified recovery address, works once, and that the new password
  signs in to the same account. Repeat verification, recovery, and any enabled
  receipts using a real relay address you control; a valid email field does not
  prove relay delivery. Submit names such as `O'Connor` through a staging lead
  form and verify the stored name and inbox display.
- **iPhone photos and booking:** The builder accepts hosted HTTPS image URLs,
  not photo uploads. Verify selected images on Safari using a hosted JPEG or PNG.
  If using an external booking link, verify the displayed appointment and
  confirmation agree for visitors in a different time zone, including a
  daylight-saving transition if applicable.
- **Traffic:** Load-test an authorized staging environment, not the live site.
  Test cached CloudFront page views separately from gateway sign-in, inbox reads,
  and form or waitlist writes. Ramp traffic in steps, record sustained concurrency,
  p95 latency, 5xx and 429 rates, and verify acknowledged writes are retained
  without duplicates. Exercise the documented write caps and `Retry-After`
  behavior deliberately. Stop the test if latency or errors exceed the staging
  budget; do not claim 10,000 concurrent users unless the target traffic mix
  passes. Mock Stripe/Resend and other metered dependencies for load generation.

### Account deletion requests

There is no self-service account deletion. A user can request deletion at
`hello@trymachi.com`. Before public signup, rehearse this process with a
disposable account and document any data that must be retained:

1. Verify the requester controls the account using a trusted channel; never
   request their password or verification code. Identify the Cognito account
   and its tenant, and distinguish personal data from company-owned sites.
2. For a site or tenant being closed, confirm who can authorize closure. Cancel
   the relevant subscriptions in Stripe and confirm the effective dates. For
   retained organization sites, arrange authorized ownership and billing
   continuity instead of deleting shared resources. Separately remove approved
   sites through **Delete resources** and verify cloud cleanup.
3. Inventory private drafts, active review links, and any other applicable
   account data. Revoke the links and remove the drafts as authorized. Clear
   local company-agent history if enabled. Confirm which records or backups
   must be retained, restrict access, and document when they will expire.
4. Remove the account's workspace access, revoke sessions, then remove the
   Cognito account through authorized administration. Verify sign-in and
   workspace access fail. Send a completion notice that distinguishes what
   was deleted, what was retained, and any subscription still in effect.

### Auth environment configuration

Set `COOKIST_AUTH_MODE=cognito` for core and gateway, and configure
`COOKIST_COGNITO_ISSUER` and `COOKIST_COGNITO_CLIENT_IDS` for core. Set
`VITE_AUTH_MODE=cognito`, `VITE_COGNITO_ISSUER`, `VITE_COGNITO_CLIENT_ID`, and
`VITE_COGNITO_DOMAIN` when building the web app. These identifiers are public
configuration, not secrets. Compose derives the web build's mode and issuer
from the core settings; rebuild the gateway image after changes. Use HTTPS
or localhost.

To offer provider choices on the sign-in screen, configure and authorize the
providers in the workspace Cognito pool and app client first. Set
`VITE_COGNITO_AMAZON_ENABLED=true` for Login with Amazon and set
`VITE_COGNITO_ENTRA_PROVIDER` to the exact Cognito identity-provider name for
Microsoft Entra (letters, digits, dot, underscore or hyphen). Both default to
off. Rebuild the web app after changing them. The buttons redirect through
Cognito; they do not grant AWS IAM permissions or configure the providers.
Verify that federated sign-up satisfies the age and account controls below before
enabling it. The separate staging ALB sign-in gate remains in place.

Vite proxies API requests to the loopback gateway on port `8080` by default.
To use a separate local gateway, set `VITE_DEV_GATEWAY_PORT` to its port in
`apps/web/.env.local` and restart Vite. If Cognito returns to the app but sign-in
does not stick, check that the proxy is reaching the Cognito-mode gateway and
core, not a demo-mode stack on `8080`. A healthy demo gateway does not validate
Cognito sessions.

Until January 4, 2027 at midnight Pacific Time (08:00 UTC), the web app shows
the launch countdown and a **Join the waitlist** dialog. The form collects an
email address and explicit age and launch-email consent without creating an account.
After the gateway confirms signup, visitors may optionally create an account
through the existing age-gated Cognito form if Cognito signup is enabled. The sign-in
entry point and workspace are revealed automatically at launch. This uses the
browser clock and is not a backend access control. At the bottom of the countdown
page, the mascot pets a visiting cat; reduced-motion mode shows a still pose.

Enable the countdown waitlist by setting `COOKIST_LAUNCH_WAITLIST_ROOT` to a
private, persistent absolute path (for Compose, `/app/deployments/.launch-waitlist`)
and `COOKIST_PUBLIC_ORIGIN` to the exact HTTPS portal origin. Forward
`GET /api/launch-waitlist?origin=<browser-origin>` (availability) and
`POST /api/launch-waitlist` (signup) to the gateway. If storage isn't configured
or the browser origin doesn't match, the countdown shows an unavailable
message instead of offering the signup form. Run a single gateway writer for
that directory and restrict filesystem access to operators. Each address is
stored once, with consent and the signup time. This list is separate from builder
waitlists and Cognito. To send a one-time signup receipt for each new address,
set `COOKIST_LAUNCH_WAITLIST_RESEND_API_KEY` (a send-only key) and
`COOKIST_LAUNCH_WAITLIST_FROM` (a verified Resend sender). Confirmation sending
requires an HTTPS portal origin. A failed send does not undo the signup or
automatically retry. This does not schedule a launch announcement. Operators can use
the private records for a launch notice, honor removal requests sent to
`hello@trymachi.com`, and delete the records when no longer needed.

For an HTTP preview, restart the gateway with `HOST=127.0.0.1`, a separate
private `COOKIST_LAUNCH_WAITLIST_ROOT`, and both `COOKIST_PUBLIC_ORIGIN` and
`ALLOWED_ORIGINS` set to the exact loopback browser URL, including its port
(for example `http://127.0.0.1:46120`). The first setting allows waitlist
submissions; the second allows browser asset requests. Keep managed deployments disabled:
published builder forms still require an HTTPS public origin.

The Vite dev server (`npm run dev`) skips the countdown by default. Go directly
to `/feature-flags` on the dev preview to turn **Launch countdown** on or off
without restarting Vite. Overrides are saved for the current browser and
preview address. Choose **Use default** to clear the override and use
`VITE_LAUNCH_GATE_ENABLED` (off when unset in development). The portal is not
available in production builds. Run the local gateway and core as described
in [Run on Windows](#run-on-windows) to use the workspace APIs.

On a loopback Vite address, **Deployment access** also lets you preview the
read-only workspace. **Regular access** restores the actions allowed by the
signed-in account. The setting only changes the local UI and cannot grant or
revoke gateway permissions.

Web builds keep the gate on by default, including builds served by the local
gateway. To skip it in a build, set `VITE_LAUNCH_GATE_ENABLED=false` before
building (or in `.env` before running `.\scripts\start.ps1` or rebuilding with
`docker compose up -d --build gateway`). The flag does not change authentication
or the iOS and Android countdowns.

CI still checks that the web, Android, and iOS launch timestamps agree
(`node scripts/check-launch-parity.mjs`). The Android tests and build and the iOS
simulator build are paused by default. To resume both jobs, set the repository
Actions variable `CI_MOBILE_ENABLED` to `true`.
If the iOS job is cancelled before checkout
because no macOS runner was assigned, rerun that job rather than changing the
Xcode project.

In Cognito mode, the gateway validates access through core before forwarding
API requests. Direct access to core must remain private. Health and application
assets remain accessible without signing in. The web app stores OAuth tokens in
per-tab session storage, where scripts can access them. Sign-out attempts
refresh-token revocation and ends the Cognito browser session, but independently
verified access tokens may remain valid until expiry. Protect against XSS and use
short access-token lifetimes.

## Validation

Run `yarn production-readiness` for the local release gate. It checks frontend tests and
build, Go tests and vet, the Compose smoke stack, observability Terraform tests, and
the configured candidate/rollback variables.

Run `npx fallow@3.59.1` from the repository root for the JavaScript/TypeScript
audit. The Fallow configuration declares the externally invoked Cognito trigger,
Go-embedded browser runtime, model generator, and standalone Node test as entry
points. They must not be deleted merely because JavaScript imports do not reach
them. The generator's Three.js dependency is declared at the repository root;
the browser's runtime dependency is declared in the web workspace.

Health warnings remain enabled. Without a coverage report, Fallow's CRAP scores
are static estimates, not measured test coverage. A successful JSON report
command is not a clean audit: inspect its findings, or use `--fail-on-issues`
to enforce them. Use `npx fallow@3.59.1 dead-code --fail-on-issues` for the
dead-code/dependency gate alone. Health still identifies work in the deployment
editor and other workflows; the audit does not replace the tests below.

Workspace destinations are grouped in navigation, and per-site links are grouped
with their deployment actions. Customer-site link styles remain independent of
the application chrome.

The landing integration field uses local SVG product and company logos in
`apps/web/public/landing/integrations`, sourced from
[SVG Logos](https://github.com/gilbarbara/logos/tree/875d71c5a8e4aa90a33f8b3ea15b8945de9cc183/logos).
Logos retain their original colors and proportions. Product names remain
available as image alternative text and tooltips; descriptions and reduced-motion
behavior are preserved. These marks belong to their respective owners and
identify the stack, not an endorsement or partnership.

```powershell
yarn test
yarn build
node --test .\services\core\cognito\pre-sign-up.test.mjs
Push-Location services\gateway; go test ./...; Pop-Location
.\scripts\gradle.ps1 -ProjectDir services\core test
.\scripts\test-env.ps1
```

See the native app READMEs for platform-specific setup. Building iOS requires
macOS and Xcode.

## Release notes

Install dependencies with `yarn install --frozen-lockfile`. Run `yarn changeset`
to record each change and commit the
resulting file in `.changeset`. Choose a major, minor, or patch bump according
to the change. The private `@cookist/web` workspace is the release-note unit for
the app; Changesets does not independently version the native apps or services.

Only when preparing a release, run `yarn changeset version` to consume pending
changesets and generate the workspace changelog. Review and commit the version
and changelog changes. This does not deploy the app or publish a package.
