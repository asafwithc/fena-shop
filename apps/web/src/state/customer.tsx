import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { CustomerDto } from '@fena/shared';
import { ApiError, api } from '../lib/api';

// There is no login in this assessment: the shopper says who they are by email,
// which is what the brief asks for when creating an order. We remember it locally
// so prices can be shown in their currency while they browse.

const STORAGE_KEY = 'fena.customerEmail';

interface CustomerState {
  email: string | null;
  customer: CustomerDto | null;
  isLoading: boolean;
  /** Looks the email up; throws ApiError if no customer has it. */
  signIn: (email: string) => Promise<CustomerDto>;
  signOut: () => void;
}

const CustomerContext = createContext<CustomerState | null>(null);

export const customerQueryKey = (email: string | null) => ['customer', email] as const;

export function CustomerProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState<string | null>(() => localStorage.getItem(STORAGE_KEY));

  const query = useQuery({
    queryKey: customerQueryKey(email),
    queryFn: () => api.lookupCustomer(email!),
    enabled: email !== null,
    retry: false,
  });

  const signIn = useCallback(
    async (input: string) => {
      const normalised = input.trim().toLowerCase();
      const customer = await queryClient.fetchQuery({
        queryKey: customerQueryKey(normalised),
        queryFn: () => api.lookupCustomer(normalised),
      });
      localStorage.setItem(STORAGE_KEY, normalised);
      setEmail(normalised);
      return customer;
    },
    [queryClient],
  );

  const signOut = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setEmail(null);
  }, []);

  // A remembered email that no longer exists (e.g. after a database reset) is forgotten.
  // Only when the customer is gone, not when the server is briefly unreachable.
  const lookupFailed = query.error instanceof ApiError && query.error.code === 'CUSTOMER_NOT_FOUND';
  useEffect(() => {
    if (lookupFailed) signOut();
  }, [lookupFailed, signOut]);

  const value = useMemo(
    () => ({ email, customer: query.data ?? null, isLoading: query.isLoading, signIn, signOut }),
    [email, query.data, query.isLoading, signIn, signOut],
  );
  return <CustomerContext.Provider value={value}>{children}</CustomerContext.Provider>;
}

export function useCustomer(): CustomerState {
  const ctx = useContext(CustomerContext);
  if (!ctx) throw new Error('useCustomer must be used inside CustomerProvider');
  return ctx;
}
