import { toast } from 'sonner';

import { useEffect, useRef, useState } from 'react';

/** Copies text, says the result in a toast, and keeps the result on the button for 2 s */
export function useCopyStatus() {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
      // sonner is announced by the global Toaster live region
      toast.success('Copied');
    } catch (err) {
      console.error('Failed to copy text:', err);
      setStatus('failed');
      toast.error('Copy failed');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus('idle'), 2000);
  };

  return { status, copy };
}
