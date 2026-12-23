import React from 'react';
import { AlertTriangle, Check, Info } from 'lucide-react';

/** One message inside a dialog. `bad` is read out at once, the others when there is a pause. */
export const Say: React.FC<{ tone?: 'plain' | 'warn' | 'bad' | 'good'; children: React.ReactNode; quiet?: boolean }> = ({
  tone = 'plain',
  children,
  quiet,
}) => {
  const Icon = tone === 'good' ? Check : tone === 'plain' ? Info : AlertTriangle;
  return (
    <div className={`care-say care-say--${tone}`} role={quiet ? undefined : tone === 'bad' ? 'alert' : 'status'}>
      <Icon size={15} aria-hidden />
      <div>{children}</div>
    </div>
  );
};
