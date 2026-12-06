import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as apiModule from '../../shared/api';
import { WorkspaceFeedback } from './WorkspaceFeedback';

const session = { actorId: 'owner', token: 'test' };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function open(canReview: boolean, canEmail = false) {
  render(<WorkspaceFeedback session={session} canReview={canReview} canEmail={canEmail} />);
  const dialog = screen.getByRole('dialog', { hidden: true });
  if (!(dialog instanceof HTMLDialogElement)) throw new Error('Expected a feedback dialog.');
  dialog.showModal = () => { dialog.setAttribute('open', ''); };
  fireEvent.click(screen.getByRole('button', { name: 'Share feedback' }));
}

it('branches by topic and confirms only a persisted response', async () => {
  const api = vi.spyOn(apiModule, 'api').mockResolvedValue({ saved: true });
  open(false);
  const topic = screen.getByRole('combobox');
  fireEvent.change(topic, { target: { value: 'issue' } });
  expect(screen.getByLabelText(/what happened instead/)).toBeVisible();
  fireEvent.change(topic, { target: { value: 'feature' } });
  fireEvent.change(screen.getByLabelText(/help you do/), { target: { value: 'Add a calendar block' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
  expect(await screen.findByText('Thanks. Your feedback was saved.')).toBeVisible();
  expect(api).toHaveBeenCalledWith('/api/workspace-feedback', session,
    { method: 'POST', body: { topic: 'feature', message: 'Add a calendar block' } });
  expect(screen.queryByRole('button', { name: 'View feedback inbox' })).not.toBeInTheDocument();
});

it('loads stored feedback for the platform owner', async () => {
  vi.spyOn(apiModule, 'api').mockResolvedValue([{ id: '1', createdAt: '2026-12-05T19:02:00Z', topic: 'feature', message: 'Add a calendar block' }]);
  open(true);
  fireEvent.click(screen.getByRole('button', { name: 'View feedback inbox' }));
  expect(await screen.findByText('Add a calendar block')).toBeVisible();
});

it('keeps the draft when storage fails and allows retry', async () => {
  vi.spyOn(apiModule, 'api').mockRejectedValueOnce(new Error('Unable to save feedback.')).mockResolvedValueOnce({ saved: true });
  open(false);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'other' } });
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Make the builder easier to navigate' } });
  const send = screen.getByRole('button', { name: 'Send feedback' });
  fireEvent.click(send);
  expect(await screen.findByRole('alert')).toHaveTextContent('Unable to save feedback.');
  expect(input).toHaveValue('Make the builder easier to navigate');
  fireEvent.click(send);
  expect(await screen.findByText('Thanks. Your feedback was saved.')).toBeVisible();
});

it.each([
  ['accepted', /confirmation is on its way/],
  ['failed', /there’s no need to resubmit/],
])('saves opted-in feedback and reports receipt status %s independently', async (emailReceipt, notice) => {
  const api = vi.spyOn(apiModule, 'api').mockResolvedValue({ saved: true, emailReceipt });
  open(false, true);
  const checkbox = screen.getByRole('checkbox', { name: /email a one-time confirmation/i });
  expect(checkbox).not.toBeChecked();
  fireEvent.click(checkbox);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'other' } });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Feedback' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
  expect(await screen.findByText(notice)).toBeVisible();
  expect(screen.getByText('Thanks. Your feedback was saved.')).toBeVisible();
  expect(api).toHaveBeenCalledWith('/api/workspace-feedback', session,
    { method: 'POST', body: { topic: 'other', message: 'Feedback', emailReceipt: true } });
});