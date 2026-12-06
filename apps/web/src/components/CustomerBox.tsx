import { type FormEvent, useState } from 'react';
import { ApiError } from '../lib/api';
import { countryName } from '../lib/format';
import { useCustomer } from '../state/customer';

/** "Shopping as …": the shopper enters their email so prices show in their currency. */
export function CustomerBox() {
  const { customer, email, isLoading, signIn, signOut } = useCustomer();
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await signIn(input);
      setInput('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  }

  if (email && isLoading) return <div className="customer-box muted">Loading…</div>;

  if (customer) {
    return (
      <div className="customer-box">
        <div>
          <strong>{customer.name}</strong>
          <span className="muted">
            {' '}
            · {countryName(customer.deliveryCountry)} · {customer.orderCurrency}
          </span>
        </div>
        <button type="button" className="link-button" onClick={signOut}>
          Change
        </button>
      </div>
    );
  }

  return (
    <form className="customer-box customer-form" onSubmit={onSubmit} noValidate>
      <label htmlFor="customer-email" className="visually-hidden">
        Your email
      </label>
      <input
        id="customer-email"
        type="email"
        inputMode="email"
        autoComplete="email"
        placeholder="Your email to see your prices"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'customer-email-error' : undefined}
      />
      <button type="submit" className="button" disabled={submitting || !input.trim()}>
        {submitting ? 'Checking…' : 'Continue'}
      </button>
      {error && (
        <p id="customer-email-error" className="field-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
