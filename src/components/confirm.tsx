import { create } from 'zustand';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';

export interface ConfirmAction {
  id: string;
  label: string;
  variant?: 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive';
}

interface ConfirmRequest {
  title: string;
  description?: string;
  actions: ConfirmAction[];
  resolve: (id: string) => void;
}

const useConfirmStore = create<{ req: ConfirmRequest | null }>()(() => ({ req: null }));

/**
 * Ask the user to choose one of several actions. Resolves with the chosen action id, or 'cancel'
 * when the dialog is dismissed.
 */
export function confirmChoice(title: string, actions: ConfirmAction[], description?: string): Promise<string> {
  return new Promise((resolve) => {
    useConfirmStore.getState().req?.resolve('cancel');
    useConfirmStore.setState({ req: { title, description, actions, resolve } });
  });
}

export function ConfirmHost() {
  const req = useConfirmStore((s) => s.req);
  const finish = (id: string) => {
    req?.resolve(id);
    useConfirmStore.setState({ req: null });
  };
  return (
    <Dialog open={req !== null} onOpenChange={(o) => !o && finish('cancel')}>
      {req ? (
        <DialogContent title={req.title} description={req.description} className="w-[min(92vw,460px)]">
          <DialogFooter>
            {req.actions.map((a, i) => (
              <Button key={a.id} variant={a.variant ?? (i === req.actions.length - 1 ? 'default' : 'ghost')} onClick={() => finish(a.id)} autoFocus={i === req.actions.length - 1}>
                {a.label}
              </Button>
            ))}
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
