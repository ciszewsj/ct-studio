import { DropdownMenu as DM } from 'radix-ui';
import { Check } from 'lucide-react';
import * as React from 'react';
import { cn } from '@/utils/cn';

export const DropdownMenu = DM.Root;
export const DropdownMenuTrigger = DM.Trigger;
export const DropdownMenuGroup = DM.Group;

export function DropdownMenuContent({ className, align = 'start', ...props }: React.ComponentPropsWithoutRef<typeof DM.Content>) {
  return (
    <DM.Portal>
      <DM.Content
        align={align}
        sideOffset={4}
        className={cn('z-50 min-w-44 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-xl', className)}
        {...props}
      />
    </DM.Portal>
  );
}

export function DropdownMenuItem({ className, shortcut, children, ...props }: React.ComponentPropsWithoutRef<typeof DM.Item> & { shortcut?: string }) {
  return (
    <DM.Item
      className={cn(
        'relative flex cursor-default select-none items-center gap-2 rounded px-2 py-1.5 text-xs outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-accent data-[disabled]:opacity-40 [&_svg]:size-3.5',
        className,
      )}
      {...props}
    >
      {children}
      {shortcut ? <span className="ml-auto pl-4 text-[10px] tracking-wide text-muted-foreground">{shortcut}</span> : null}
    </DM.Item>
  );
}

export function DropdownMenuCheckboxItem({ className, children, shortcut, ...props }: React.ComponentPropsWithoutRef<typeof DM.CheckboxItem> & { shortcut?: string }) {
  return (
    <DM.CheckboxItem
      className={cn(
        'relative flex cursor-default select-none items-center rounded py-1.5 pl-7 pr-2 text-xs outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-accent data-[disabled]:opacity-40',
        className,
      )}
      {...props}
    >
      <span className="absolute left-2 flex size-3.5 items-center justify-center">
        <DM.ItemIndicator>
          <Check className="size-3.5" />
        </DM.ItemIndicator>
      </span>
      {children}
      {shortcut ? <span className="ml-auto pl-4 text-[10px] tracking-wide text-muted-foreground">{shortcut}</span> : null}
    </DM.CheckboxItem>
  );
}

export function DropdownMenuLabel({ className, ...props }: React.ComponentPropsWithoutRef<typeof DM.Label>) {
  return <DM.Label className={cn('px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground', className)} {...props} />;
}

export function DropdownMenuSeparator() {
  return <DM.Separator className="-mx-1 my-1 h-px bg-border" />;
}
