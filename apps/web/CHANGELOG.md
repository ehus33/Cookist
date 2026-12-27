# @cookist/web

## 1.28.1

### Patch Changes

- Offer the Python agent starter files together as a ZIP package.
- Start the selected agent's Stripe checkout after sign-in.
- Offer verified agent purchases and on-demand AWS site-agent hosting.
- Keep the agent canvas empty until purchased-agent ownership can be verified.
- Show manifest-defined publication prices and link agents to site hosting.
- Remove the shared four-site deployment cap while retaining configured tenant quotas.

## 1.28.0

### Minor Changes

- 5b2305b: Add a persistent branching canvas for local company agent runs.

## 1.27.0

### Minor Changes

- Add opt-in platform and per-site customer CRM tracking with onboarding statuses, private notes, lead import, and paginated customer lists.

## 1.26.0

### Minor Changes

- Add a local Company Agents workspace and an experimental offline container runtime for the existing strategist, launch planner, copywriter, and Company Builder workflow. Add a downloadable Draft Inspector starter; it is not hosted or enforced by the company runtime.

  Add a React code editor for eligible static sites, a development-only Money preview and Stripe Connect sandbox panel, and clarify that Roolinx does not charge a per-sale catalog fee. These previews do not enable cloud agent hosting or agent usage billing.

## 1.25.1

### Patch Changes

- Improve demo link contrast and staging navigation styling.

## 1.25.0

### Minor Changes

- Introduce the scroll-driven 3D character landing page with local integration logos and accessible reduced-motion artwork. Simplify application styling, group workspace and deployment navigation, and extract deployment actions and response validation. Declare external audit entry points and the model generator dependency without suppressing health warnings.

## 1.24.0

### Minor Changes

- Open Agent Worker Hosting to publish or pause a managed uptime worker for a site you manage. On a gateway with deployments enabled, the worker checks the published page about once a minute, continues after you close the browser, and resumes after a gateway restart. Refresh the status to see the latest result.

  This preview monitors availability. It does not host or repair the site, run uploaded agent packages, or charge for usage.

## 1.23.1

### Patch Changes

- f87fe0c: Test a feature branch before merging by selecting it for private staging and running GitHub Actions CI. Staging deploys the tested commit only if it is still the branch tip. Staging deployments can be paused independently of production.

## 1.23.0

### Minor Changes

- 5091396: Open Savings and subscription payments from the signed-in workspace to check account availability and preview how one-time or scheduled bank deposits and subscription autopay would work. If you open the page while signed out, signing in returns you to it.

  The page is read-only until a banking partner is connected. It does not open accounts, accept or move money, earn interest, or charge subscriptions.

## 1.22.1

### Patch Changes

- Polish the landing page and Company Agents marketplace, and style navigation and inline links consistently across the app.

  Show AWS access status before publishing or deleting deployments, with recheck and reconnection guidance when the deployment worker's credentials expire.

## 1.22.0

### Minor Changes

- Try the visual builder without signing in using the restaurant or contractor starter, then bring your edits into your workspace after sign-in. The landing page now shows the deployment stack separating as you scroll, and the first-publish guide explains Roolinx pricing, separate AWS charges, and domain checks.

  Share an opt-in client review link to collect comments and approval on a draft snapshot. Clients can download an editable copy without taking over the live site or its billing.

## 1.21.0

### Minor Changes

- Add a free Company Agents marketplace with downloadable role packages and a full Company Builder bundle that can be imported into a local Ollama-enabled workspace.

## 1.20.0

### Minor Changes

- Choose a building style for each deployment in City view, including a new Blender-modeled glass tower. Style choices are remembered in the current browser.

  City view keeps deletion confirmation visible and shows a bulldozer, excavator, and workers in action while cleanup is in progress.

## 1.19.0

### Minor Changes

- Add a 3D City view that builds only as many buildings as there are deployments. Create deployments from the city and select a building to manage it without switching to the list. The workspace remembers your chosen view for the current browser session.

## 1.18.0

### Minor Changes

- Add a deployment city view with in-scene management actions, buildings created only for active deployments, and a view preference restored after navigation.
- 74b6bdc: Switch between a read-only deployment preview and your account's regular access from Feature Flags on localhost. Read-only preview hides management actions without changing server permissions or hiding deployment alerts.

## 1.17.0

### Minor Changes

- Share a read-only snapshot of your current visual builder edits without saving or publishing them. Anyone with the link can view the preview for 24 hours. Revoke the link early or create a new one to replace it. Forms, checkout, outbound buttons, and site analytics are disabled in previews.

## 1.16.0

### Minor Changes

- Track lead follow-up in the private inbox. Mark submissions as New, Contacted, or Closed and save a private note that stays out of waitlist CSV exports. Operators can opt sites into email alerts for new submissions without including lead details.

## 1.15.0

### Minor Changes

- See page views, submissions, and submission rates for the last seven UTC days in the Launch scorecard. Compare campaigns, see unattributed activity separately, and open the leads inbox filtered to the matching campaign and dates. The existing 30-day analytics remain available.

## 1.14.0

### Minor Changes

- d8f018c: Guide custom domain setup through TXT ownership, CNAME routing, and HTTPS checks. See when the last check ran, get recovery instructions for DNS and certificate issues, and use the original CloudFront URL while troubleshooting. Certificate setup and hostname changes remain operator-assisted.

## 1.13.0

### Minor Changes

- View the ten most recent successful visual-builder publishes and see what changed. Restore an older design as a new version without changing the site URL or losing leads, analytics, or campaign links. Existing sites start with their current saved design.

## 1.12.0

### Minor Changes

- Add a first publish guide for ready deployments. Verify the public page, run a test lead through form validation without saving it, sending email, or affecting analytics, and create and copy a campaign link.

## 1.11.0

### Minor Changes

- Review a pre-publish checklist that flags starter copy, invalid links, Stripe test links, and forms that need a live check. The checklist warns without blocking publishing.
- Join the public launch waitlist without creating an account and receive a one-time confirmation when email delivery is configured. The refreshed countdown page only offers signup when waitlist storage is configured and the browser origin matches.
- Enable an opt-in email pilot for published-site waitlists with signup confirmations, unsubscribe links, and a one-time launch announcement. This is separate from the public countdown waitlist.
- Create shareable campaign links for ready deployments. Launch Analytics reports redirect clicks separately from page views, contact submissions, and waitlist signups, with a breakdown by campaign. Republish existing contact forms to enable campaign attribution.
- Let signed-in users suggest features or report problems from the workspace. The platform owner can review submissions in a private inbox, and users can opt in to an email receipt when delivery is configured.

## 1.10.0

### Minor Changes

- Add a private Launch Analytics dashboard for published waitlist sites. See 30 days of page views, successful waitlist signups, and conversion in a visual scoreboard, compare UTM campaigns, and export waitlist signups as a CSV. When no events have been recorded, build and copy a campaign-tagged link for your published site.

## 1.9.1

### Patch Changes

- Skip the launch countdown by default in local Vite development so contributors can open the workspace directly. Use the development-only `/feature-flags` route to toggle the countdown for the current browser without restarting Vite. Production builds keep the countdown on by default and do not include the portal.

## 1.9.0

### Minor Changes

- Add a pre-launch signup dialog so visitors can create an age-gated account and verify their email before the sign-in page opens at launch.

  Add a scroll-triggered countdown finale where a silver-haired catgirl pets a visiting cat, with a still pose for visitors who prefer reduced motion.

## 1.8.3

### Patch Changes

- Give the Roolinx sign-in screen a responsive landing page with a cloud deployment illustration.

## 1.8.2

### Patch Changes

- Open the draft Privacy Policy and Terms of Service in an in-app dialog without leaving the current screen.

## 1.8.1

### Patch Changes

- Make subscription cancellation easier to find and link to draft Privacy Policy and Terms of Service pages for the private test.
- Rebrand the deployment workspace as Roolinx by Machi and introduce its catgirl mascot.

## 1.8.0

### Minor Changes

- fc75021: Add private account-scoped builder drafts, safe HTML-only republishing of saved builder sites, reusable startup sections, and working contact/waitlist forms with a tenant-protected submission inbox, consent, honeypot protection, rate limits and bounded storage.

## 1.7.2

### Patch Changes

- a36ca84: Refresh the visual builder with a sticky left sidebar of square, labeled icon tiles. Keep element drag-and-drop, accessible click placement, and settings intact, with a compact tile grid on phones.
- Give the visual builder a wider, taller center canvas by using the available desktop screen width and reducing surrounding padding. Preserve phone preview sizing, responsive controls, and published site layouts.

## 1.7.1

### Patch Changes

- Allow two visual-builder elements of any mix to share a row using left/right drag targets or accessible placement controls. Preserve pairs through undo/redo, movement, duplication and deletion, validate the two-element limit on the server, and stack paired elements on phones.

## 1.7.0

### Minor Changes

- Add themed storefronts with up to 20 products, USD prices, descriptions, and seller-owned Stripe Payment Link checkout. Validate product data and checkout destinations on the server, label sandbox links, and keep storefront revenue separate from Cookist subscription billing. Preserve blank and business templates.
- Add an original visual page builder with drag-and-drop elements, responsive phone preview, editable content and sizing, reorder controls, duplication, deletion, and undo/redo. Publish validated headings, text, images, links, spacing, and seller-owned product catalogs through the existing deployment workflow while preserving existing templates and permissions.

## 1.6.0

### Minor Changes

- Add Classic, Modern, Warm, and Bold visual styles with selectable cards and a live business-content preview. Save the selected style with each new deployment and render it into the generated site. Preserve existing sites and empty blank templates.

## 1.5.1

### Patch Changes

- Add opt-in hosted Stripe onboarding for verified customers without an assigned organization. Give each customer an isolated server-owned billing tenant, keep deployments locked until confirmed payment, and preserve administrator-assigned roles and owner/local exemptions. Correct the membership-required message.

## 1.5.0

### Minor Changes

- Add Stripe-hosted subscription Checkout and Customer Portal for tenant administrators, backed by verified signed webhooks and durable tenant billing records. Preserve owner/local exemptions, RBAC/ABAC, and expired-subscription cleanup. Stripe credentials, a recurring price, and reachable webhook ingress must be configured separately before live payments are available.

## 1.4.0

### Minor Changes

- cae1f9a: Enforce hosted entitlement notices and hide site links for unpaid customers while retaining authorized resource cleanup. Add an explicit loopback-only local subscription bypass that preserves authentication, roles, tenant isolation, and quotas. Payment checkout is not included.

## 1.3.0

### Minor Changes

- 4ce8e45: **Resource cleanup.** Add confirmed resource deletion for ready and
  failed deployments, retryable cleanup failures, and serialized Terraform
  destruction using retained state. Successful cleanup frees a deployment slot;
  worker IAM permissions must be updated before use.

- **Deployment authorization.** Extend the owner-only gate with owner-default
  RBAC/ABAC for tenant-scoped deployments, server-managed expiring entitlements
  and quotas, and a permission-aware UI. Expired members retain authorized cleanup
  access. Payment checkout is not included.

## 1.2.1

### Patch Changes

- 646830b: **Hosted worker configuration.** Pass configured allowed origins to the
  container gateway so hosted deployment submissions work, and keep deployment
  state accessible only to the worker user.

## 1.2.0

### Minor Changes

- 646830b: **Managed deployments.** Add an operator-restricted Terraform deployment
  workflow for blank sites and business listings.

  Embed reusable S3 and CloudFront Terraform files and a provider lock file in the
  gateway, with isolated per-site variables and credential-free mock plan tests.

  Limit test-phase site creation to four deployments across all users sharing the
  worker state directory, including running, failed, and pending deployments.

  Add a separately bootstrapped, scoped local AWS worker role and require Cookist
  tags on new CloudFront distributions.

## 1.1.0

### Minor Changes

- d68e7cc: **Neutral workspace.** Remove the restaurant, ordering, map, and
  delivery features across the app and replace the previous interfaces with a
  neutral workspace.
