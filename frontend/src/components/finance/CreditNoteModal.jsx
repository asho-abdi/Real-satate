import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import Modal from '../ui/Modal.jsx';
import Button from '../ui/Button.jsx';
import Input, { Textarea } from '../ui/Input.jsx';
import { rentalApi } from '../../services/rentalApi.js';
import { formatDate } from '../../utils/format.js';
import { formatDateOnly } from '../../utils/dateOnly.js';
import { formatSaleMoney } from '../../utils/saleCurrency.js';
import { downloadBlob } from '../../utils/financeDocs.js';

export async function downloadCreditNote(note) {
  try {
    const blob = await rentalApi.downloadFinanceDocumentPdf(note.id);
    downloadBlob(blob, `${note.number || 'credit-note'}.pdf`);
  } catch (err) {
    toast.error(err.message || 'Could not download credit note');
  }
}

/**
 * target: { amount, paymentDate, currency, maxAmount, label, submit(payload) }
 */
export default function CreditNoteModal({ target, onClose, onDone }) {
  const [form, setForm] = useState({ amount: '', paymentDate: '', reason: '' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!target) return;
    setForm({
      amount: String(Number(target.amount) || 0),
      paymentDate: formatDateOnly(target.paymentDate) || new Date().toISOString().slice(0, 10),
      reason: '',
    });
  }, [target]);

  const currency = target?.currency || 'KES';

  const submit = async () => {
    const amount = Number(form.amount);
    if (form.amount === '' || !Number.isFinite(amount) || amount < 0) {
      toast.error('Enter the corrected amount');
      return;
    }
    if (target.maxAmount != null && amount > Number(target.maxAmount) + 0.001) {
      toast.error(`Corrected amount cannot exceed ${formatSaleMoney(target.maxAmount, currency)}`);
      return;
    }
    if (amount > 0 && !form.paymentDate) {
      toast.error('Enter the corrected date');
      return;
    }
    if (!form.reason.trim()) {
      toast.error('Enter a reason for the credit note');
      return;
    }
    setSaving(true);
    try {
      const result = await target.submit({
        amount,
        paymentDate: form.paymentDate,
        reason: form.reason.trim(),
      });
      const note = result?.creditNote;
      toast.success(note ? `Credit note ${note.number} issued` : 'Credit note issued');
      onClose();
      if (note) downloadCreditNote(note);
      await onDone?.();
    } catch (err) {
      toast.error(err.message || 'Could not issue credit note');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={Boolean(target)}
      onClose={() => !saving && onClose()}
      title="Issue credit note"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? 'Issuing…' : 'Issue credit note'}</Button>
        </div>
      }
    >
      {target ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 text-sm">
            {target.label ? <p className="font-medium text-[var(--text)]">{target.label}</p> : null}
            <p className="text-[var(--text-muted)]">
              Recorded payment: {formatSaleMoney(target.amount, currency)} on {formatDate(target.paymentDate)}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              This reverses the recorded payment and posts it again with the corrected details. Set the amount to 0 to remove it.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label={`Corrected amount (${currency})`}
              type="number"
              min={0}
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
            />
            <Input
              label="Corrected date"
              type="date"
              value={form.paymentDate}
              onChange={(e) => setForm({ ...form, paymentDate: e.target.value })}
            />
          </div>
          <Textarea
            label="Reason"
            required
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
            placeholder="e.g. Wrong payment date entered"
          />
        </div>
      ) : null}
    </Modal>
  );
}

export function CreditNoteList({ notes, currency }) {
  if (!notes?.length) return null;
  return (
    <div className="mt-4">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Credit notes</p>
      <ul className="space-y-1 text-sm">
        {notes.map((n) => (
          <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] py-1">
            <span className="min-w-0">
              <span className="font-medium">{n.number}</span>
              <span className="text-[var(--text-muted)]">
                {' '}· {formatSaleMoney(n.originalAmount, currency)} on {formatDate(n.originalDate)} →{' '}
                {n.correctedAmount > 0
                  ? `${formatSaleMoney(n.correctedAmount, currency)} on ${formatDate(n.correctedDate)}`
                  : 'reversed'}
                {n.reason ? ` · ${n.reason}` : ''}
              </span>
            </span>
            <Button size="xs" variant="ghost" onClick={() => downloadCreditNote(n)}>PDF</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
