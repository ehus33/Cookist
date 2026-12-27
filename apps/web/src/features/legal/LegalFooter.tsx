import { useEffect, useRef, useState } from 'react';

const documents = {
  privacy: { title: 'Privacy Policy', Content: PrivacyPolicy },
  terms: { title: 'Terms of Service', Content: TermsOfService },
};

export function LegalFooter() {
  const [selected, setSelected] = useState<keyof typeof documents | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const activeDocument = selected ? documents[selected] : null;

  useEffect(() => {
    if (selected && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [selected]);

  return <footer className="legal-footer">
    <nav aria-label="Legal">
      <button type="button" aria-haspopup="dialog" onClick={() => setSelected('privacy')}>Privacy Policy</button>
      <button type="button" aria-haspopup="dialog" onClick={() => setSelected('terms')}>Terms of Service</button>
    </nav>
    <dialog ref={dialog} className="legal-dialog" aria-labelledby="legal-document-title" onClose={() => setSelected(null)}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.currentTarget.close();
        }
      }}>
      {activeDocument && <>
        <header>
          <h2 id="legal-document-title">{activeDocument.title}</h2>
          <form method="dialog"><button type="submit">Close</button></form>
        </header>
        <div className="legal-document" key={selected}>
          <activeDocument.Content />
        </div>
      </>}
    </dialog>
  </footer>;
}

export function PrivacyPolicy() {
  return <>
    <p>This Privacy Policy describes the Roolinx workspace operated by Ethan Hu. It does not cover the separate privacy practices of operators of sites built on Roolinx.</p>
    <h3>Information the service handles</h3>
    <p>Amazon Cognito handles account registration and sign-in, including email verification. If the signup age check is enabled, Cognito uses the birth date you provide to check signup eligibility. The web app keeps sign-in tokens in browser session storage.</p>
    <p>If you join the Roolinx launch waitlist, we store your email, consent, and signup time to manage the waitlist and notify you at launch. If confirmation emails are enabled, Resend sends a signup receipt. This does not create an account. Contact us to leave the waitlist or request deletion.</p>
    <p>If you share workspace feedback, Roolinx stores your selected topic, message, response ID, and submission time to improve the product. The platform owner can review these responses. We do not attach your account ID or email to the response. Please do not include personal information or credentials in your message.</p>
    <p>If you opt in to a workspace feedback receipt, Roolinx uses your verified account email and Resend to send one confirmation. The email does not include your feedback text or subscribe you to updates.</p>
    <p>Roolinx processes project content, deployment settings, and deployment records to build and maintain your sites. If you enable contact or waitlist forms, Roolinx stores submissions for the site operator, who can view and delete them. Published content is visible to anyone who can access the published site.</p>
    <p>Published pages with contact or waitlist forms report daily page-load, contact submission, and waitlist signup totals, grouped by campaign tags. Tracked campaign links also report daily redirect counts. Launch analytics does not use cookies, visitor identifiers, session replay, or full URLs. Campaign tags may be saved with submissions and included in the waitlist export.</p>
    <p>If you separately opt in to launch emails on a published waitlist, Roolinx uses Resend to send a confirmation and, if you confirm, an announcement from the site operator. You can unsubscribe using the link in the email.</p>
    <p>Stripe handles subscription checkout and payment details. Roolinx receives billing identifiers, subscription status, and payment events to manage access. Roolinx does not receive card details from Stripe Checkout.</p>
    <h3>Sharing and external services</h3>
    <p>Roolinx uses AWS for authentication and hosting and Stripe for subscription payments. If you include an externally hosted image, visitors' browsers request it directly from the image host. Links to external services are subject to those services' privacy practices.</p>
    <h3>Children and privacy requests</h3>
    <p>Roolinx is not intended for children under 13. To report an account belonging to a child or to request access, correction, or deletion of your information, contact <a className="app-inline-link" href="mailto:hello@trymachi.com">hello@trymachi.com</a>.</p>
  </>;
}

export function TermsOfService() {
  return <>
    <p>These Terms of Service apply to the Roolinx workspace operated by Ethan Hu. Accounts are intended for users age 13 or older. AWS resource and third-party service charges are separate from Roolinx subscriptions.</p>
    <h3>Accounts and site content</h3>
    <p>Keep your account credentials secure. Only publish content you have the right to use, including photos, logos, fonts, and other material. If your site collects information from visitors, provide an appropriate privacy notice and handle their information in accordance with applicable law.</p>
    <h3>Subscriptions and cancellation</h3>
    <p>Stripe Checkout displays the price and billing interval before payment. Organization administrators can open Stripe from <strong>Manage or cancel subscription</strong>. For a per-site subscription, use <strong>Manage or cancel this site's subscription</strong> under the site's billing account. Stripe displays when cancellation takes effect.</p>
    <p>Deleting a deployment does not cancel its subscription. Cancel it separately in the billing portal. Canceling a subscription does not delete AWS resources.</p>
    <h3>Contact</h3>
    <p>For questions, billing help, or rights complaints, email <a className="app-inline-link" href="mailto:hello@trymachi.com">hello@trymachi.com</a>.</p>
  </>;
}
