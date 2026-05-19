'use client';

import { useEffect, useState, useRef } from 'react';

interface Props {
  duration: number;
  resetKey: string;
}

export default function CountdownTimer({ duration, resetKey }: Props) {
  const [remaining, setRemaining] = useState(duration);
  const startRef = useRef(Date.now());

  useEffect(() => {
    startRef.current = Date.now();
    setRemaining(duration);
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startRef.current) / 1000);
      setRemaining(Math.max(0, duration - elapsed));
    }, 200);
    return () => clearInterval(interval);
  }, [duration, resetKey]);

  const pct = duration > 0 ? (remaining / duration) * 100 : 0;
  const isLow = remaining <= 5;

  return (
    <div className="flex items-center gap-2">
      <div className="w-16 h-1.5 bg-slate-700 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${isLow ? 'bg-red-400' : 'bg-cyan-400'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className={`font-mono font-black text-xs min-w-[2ch] text-right ${isLow ? 'text-red-300' : 'text-cyan-300'}`}>
        {remaining}s
      </span>
    </div>
  );
}
