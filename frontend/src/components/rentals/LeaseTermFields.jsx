import Input from '../ui/Input.jsx';
import Select from '../ui/Select.jsx';
import { formatDate } from '../../utils/format.js';
import {
  DEFAULT_LEASE_TERM_YEARS,
  GRACE_PERIOD_OPTIONS,
  LEASE_TERM_OPTIONS,
  leaseEndForTerm,
} from '../../utils/leaseTerm.js';

export function GracePeriodSelect({ value, onChange }) {
  return (
    <Select
      label="Grace period"
      value={String(value || '0')}
      onChange={(e) => onChange(e.target.value)}
      hint="Months granted before the lease starts."
    >
      {GRACE_PERIOD_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </Select>
  );
}

export function LeaseTermSelect({ value, onChange, allowCustom = false, hint }) {
  const options = [...LEASE_TERM_OPTIONS];
  const current = Number(value);
  if (current > 0 && !options.includes(current)) options.push(current);
  return (
    <Select label="Lease term" value={String(value || '')} onChange={(e) => onChange(e.target.value)} hint={hint}>
      {allowCustom ? <option value="">Custom / open-ended</option> : null}
      {options.map((y) => (
        <option key={y} value={String(y)}>{y} year{y === 1 ? '' : 's'}</option>
      ))}
    </Select>
  );
}

export function SaleLeaseFields({ value, onChange }) {
  const years = value.leaseTermYears || DEFAULT_LEASE_TERM_YEARS;
  const end = leaseEndForTerm(value.leaseStart, years);
  return (
    <>
      <Input
        label="Lease start"
        type="date"
        value={value.leaseStart || ''}
        onChange={(e) => onChange({ ...value, leaseStart: e.target.value })}
        hint="The day the lease term begins, after any grace period."
      />
      <LeaseTermSelect
        value={years}
        onChange={(leaseTermYears) => onChange({ ...value, leaseTermYears })}
        hint={end ? `Lease ends ${formatDate(end)}` : 'Set a lease start to calculate the end date.'}
      />
      <GracePeriodSelect
        value={value.gracePeriodMonths}
        onChange={(gracePeriodMonths) => onChange({ ...value, gracePeriodMonths })}
      />
    </>
  );
}
