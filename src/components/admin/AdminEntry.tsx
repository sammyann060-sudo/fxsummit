import { useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { useStore } from '@/lib/store';
import { entryClick } from '@/lib/admin-rules';

export function AdminEntry() {
  const count = useRef(0);
  const navigate = useNavigate();
  const { user } = useStore();
  return <Button variant="ghost" aria-label="FX SUMMIT logo" className="size-[48px] shrink-0 overflow-hidden rounded-full bg-gold p-0 ring-2 ring-foreground/80 hover:bg-gold" onClick={() => {
    const next = entryClick(count.current); count.current = next.count;
    if (next.open) void navigate({ to: user ? '/admin' : '/auth' });
  }}><img src="/favicon.png" alt="" className="size-full object-cover"/></Button>;
}
