import { isSafeWebURL, starterCopy } from './pageBlocks';
import type { PageBlock } from './pageBlocks';
import { isStartupCopy } from './startupSections';

export function isPaymentLink(link: string): boolean {
  return /^https:\/\/buy\.stripe\.com\/(?:test_)?[A-Za-z0-9]+$/.test(link) && link.length <= 200;
}

export function PublishChecklist({ pageTitle, blocks, paymentLinks, emptyContent }: {
  pageTitle: string;
  blocks: PageBlock[];
  paymentLinks: string[];
  emptyContent: string;
}) {
  const links = blocks.flatMap((block, index) => {
    if (block.type !== 'button' && block.type !== 'image') return [];
    return [{ label: `Element ${index + 1} ${block.type === 'button' ? 'button link' : 'image URL'}`, valid: isSafeWebURL(block.url) }];
  });
  const checkout = paymentLinks.map((link, index) => ({ label: `Product ${index + 1} Stripe Payment Link`, valid: isPaymentLink(link) }));
  const invalidLinks = [...links, ...checkout].filter(link => !link.valid);
  const testCheckouts = paymentLinks.flatMap((link, index) =>
    isPaymentLink(link) && link.startsWith('https://buy.stripe.com/test_') ? [index + 1] : []);
  const placeholders = blocks.flatMap((block, index) => {
    const text = block.text.trim();
    return text === starterCopy[block.type] || isStartupCopy(block.type, text) ? [index + 1] : [];
  });
  const forms = blocks.flatMap((block, index) =>
    block.type === 'contact' || block.type === 'waitlist' ? [{ number: index + 1, hasTitle: !!block.text.trim() }] : []);
  const untitledForms = forms.filter(form => !form.hasTitle).map(form => form.number);

  return <section className="publish-checklist" aria-labelledby="publish-checklist-title">
    <h4 id="publish-checklist-title">Publish checklist</h4>
    <p>Review before publishing. Existing publish requirements still apply.</p>
    <ul>
      <li><strong>Page content:</strong> {emptyContent || (placeholders.length
        ? `Replace starter text in ${placeholders.length === 1 ? 'element' : 'elements'} ${placeholders.join(', ')}.`
        : 'No default starter text detected. Review the page on desktop and phone.')}</li>
      <li><strong>Links and checkout:</strong> {invalidLinks.length
        ? `Missing or invalid: ${invalidLinks.map(link => link.label).join('; ')}.`
        : links.length || checkout.length ? 'Link formats look valid. Open each destination to check that it works.'
          : 'No button links, image URLs, or checkout links to review.'}
        {testCheckouts.length > 0 && ` Test checkout for ${testCheckouts.length === 1 ? 'product' : 'products'} ${testCheckouts.join(', ')} does not collect real payments.`}</li>
      <li><strong>Search and social:</strong> {pageTitle.trim() ? `Page title: ${pageTitle.trim()}.` : 'Add a page title using the name field above.'}
        {' Custom search descriptions and social preview images are not supported yet.'}</li>
      <li><strong>Forms:</strong> {untitledForms.length > 0 &&
        `Add a title to the form in ${untitledForms.length === 1 ? 'element' : 'elements'} ${untitledForms.join(', ')}. `}
        {forms.length
          ? 'Not verified in preview. After publishing, use the First publish guide to check form validation without saving a lead. To verify public delivery, submit an entry on the published page and confirm it reaches the private inbox.'
          : 'No contact or waitlist forms on this page.'}</li>
    </ul>
  </section>;
}
