'use client';

import { useEffect, useTransition } from 'react';
import { useRouter } from 'next/navigation';

export function AutoRefresh({ interval = 3000 }: { interval?: number }) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  useEffect(() => {
    const refreshIfVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        startTransition(() => {
          router.refresh();
        });
      }
    };

    const timer = setInterval(refreshIfVisible, interval);
    window.addEventListener('focus', refreshIfVisible);
    document.addEventListener('visibilitychange', refreshIfVisible);

    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refreshIfVisible);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [router, interval]);

  return null;
}
