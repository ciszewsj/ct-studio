import { Label as LabelPrimitive } from 'radix-ui';
import * as React from 'react';
import { cn } from '@/utils/cn';

export const Label = React.forwardRef<HTMLLabelElement, React.ComponentPropsWithoutRef<typeof LabelPrimitive.Root>>(({ className, ...props }, ref) => (
  <LabelPrimitive.Root ref={ref} className={cn('text-[11px] font-medium text-muted-foreground select-none', className)} {...props} />
));
Label.displayName = 'Label';
