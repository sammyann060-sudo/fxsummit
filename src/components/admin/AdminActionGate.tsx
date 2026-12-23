import { createContext, useContext, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { unlockAdmin } from '@/lib/admin.functions';

type ProtectedWork = () => Promise<unknown>;
type Pending = { work: ProtectedWork; resolve: (value: unknown) => void; reject: (reason: Error) => void };
const Context = createContext<((work: ProtectedWork) => Promise<unknown>) | null>(null);

export function AdminActionGate({ children }: { children: ReactNode }) {
  const unlock = useServerFn(unlockAdmin);
  const pending = useRef<Pending | null>(null);
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const protect = (work: ProtectedWork) => new Promise((resolve, reject) => {
    if (pending.current) { reject(new Error('Another protected action is waiting for confirmation.')); return; }
    pending.current = { work, resolve, reject };
    setPassword(''); setError(''); setOpen(true);
  });
  const close = (value: boolean) => {
    setOpen(value);
    if (!value && pending.current && !busy) {
      pending.current.reject(new Error('Action cancelled.'));
      pending.current = null;
    }
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const result = await unlock({ data: { password } });
      if (!result.ok) { setError(result.error); return; }
      const task = pending.current;
      if (!task) return;
      const value = await task.work();
      task.resolve(value); pending.current = null; setOpen(false); setPassword('');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not confirm this action.';
      if (message.includes('Incorrect password')) setError(message);
      else { pending.current?.reject(new Error(message)); pending.current = null; setOpen(false); }
    } finally { setBusy(false); }
  };
  return <Context.Provider value={protect}>{children}<Dialog open={open} onOpenChange={close}><DialogContent className="max-w-sm rounded-lg"><DialogHeader><DialogTitle className="flex items-center gap-2"><LockKeyhole className="size-5 text-gold"/>Confirm admin action</DialogTitle><DialogDescription>Enter the admin password to confirm this protected action.</DialogDescription></DialogHeader><form className="space-y-4" onSubmit={submit}><label className="block space-y-2 text-sm">Admin password<Input type="password" aria-label="Admin password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required maxLength={256}/></label>{error && <p role="alert" className="text-sm text-destructive">{error}</p>}<Button disabled={busy} className="w-full">{busy ? 'Confirming...' : 'Confirm and save'}</Button></form></DialogContent></Dialog></Context.Provider>;
}

export function useAdminAction() {
  const protect = useContext(Context);
  if (!protect) throw new Error('useAdminAction must be used inside AdminActionGate');
  return protect;
}
