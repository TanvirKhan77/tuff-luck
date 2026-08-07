'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock3, LogOut, Trophy } from 'lucide-react';

const AUTO_EXIT_SECONDS = 120;

interface GameEndOverlayProps {
  show: boolean;
  winnerName: string | null;
  currentPlayerName: string;
  finalMoney: number;
  finishedAt: string;
  onExit: () => void;
}

export default function GameEndOverlay({
  show,
  winnerName,
  currentPlayerName,
  finalMoney,
  finishedAt,
  onExit
}: GameEndOverlayProps) {
  const [remainingSeconds, setRemainingSeconds] = useState(AUTO_EXIT_SECONDS);
  const [stayingForNow, setStayingForNow] = useState(false);
  const autoExitTriggeredRef = useRef(false);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  const deadline = useMemo(() => {
    const finishedTimestamp = new Date(finishedAt).getTime();
    const safeFinishedTimestamp = Number.isFinite(finishedTimestamp) ? finishedTimestamp : Date.now();
    return safeFinishedTimestamp + AUTO_EXIT_SECONDS * 1000;
  }, [finishedAt]);

  useEffect(() => {
    if (!show) return;
    autoExitTriggeredRef.current = false;
    setStayingForNow(false);

    const updateCountdown = () => {
      const nextRemaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemainingSeconds(nextRemaining);
      if (nextRemaining === 0 && !autoExitTriggeredRef.current) {
        autoExitTriggeredRef.current = true;
        onExitRef.current();
      }
    };

    updateCountdown();
    const timer = window.setInterval(updateCountdown, 250);
    return () => window.clearInterval(timer);
  }, [deadline, show]);

  if (!show) return null;

  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  const timeLabel = `${minutes}:${seconds.toString().padStart(2, '0')}`;
  const progress = Math.max(0, Math.min(100, (remainingSeconds / AUTO_EXIT_SECONDS) * 100));
  const isWinner = Boolean(winnerName && winnerName === currentPlayerName);

  return (
    <div
      className="fixed inset-0 z-[100] flex min-h-screen items-center justify-center overflow-y-auto bg-slate-950/90 p-4 backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="game-ended-title"
    >
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(34,211,238,0.18),transparent_38%),radial-gradient(circle_at_85%_80%,rgba(217,70,239,0.15),transparent_38%)]" />

      <section className="relative w-full max-w-3xl overflow-hidden rounded-[2rem] border border-cyan-300/35 bg-gradient-to-br from-slate-900/95 via-slate-950/95 to-fuchsia-950/80 shadow-[0_30px_100px_rgba(0,0,0,0.75)]">
        <div className="h-1.5 bg-slate-800">
          <div
            className="h-full bg-gradient-to-r from-cyan-300 via-blue-400 to-fuchsia-400 transition-[width] duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>

        <div className="px-6 py-10 text-center sm:px-10 sm:py-12">
          <div className="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-3xl border border-amber-300/40 bg-amber-400/15 shadow-[0_0_45px_rgba(251,191,36,0.24)]">
            <Trophy className="h-10 w-10 text-amber-300" />
          </div>

          <p className="text-xs font-black uppercase tracking-[0.28em] text-cyan-300">
            Final result
          </p>
          <h1 id="game-ended-title" className="mt-3 text-4xl font-black uppercase tracking-tight text-white sm:text-6xl">
            Game ended
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-base text-slate-300 sm:text-lg">
            {isWinner
              ? `Congratulations, ${currentPlayerName}. You won the room.`
              : `${winnerName || 'The highest eligible player'} won the room.`}
          </p>

          <div className="mx-auto mt-7 grid max-w-xl gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-amber-300/25 bg-amber-500/10 p-4">
              <p className="text-[11px] font-black uppercase tracking-[0.16em] text-amber-200">Winner</p>
              <p className="mt-1 truncate text-xl font-black text-white">{winnerName || 'No winner'}</p>
            </div>
            <div className="rounded-2xl border border-emerald-300/25 bg-emerald-500/10 p-4">
              <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-200">Your final stack</p>
              <p className="mt-1 text-xl font-black text-white">${finalMoney}</p>
            </div>
          </div>

          <div className="mx-auto mt-7 flex max-w-xl items-center justify-center gap-3 rounded-2xl border border-cyan-300/20 bg-slate-900/70 px-4 py-4">
            <Clock3 className="h-5 w-5 text-cyan-300" />
            <p className="text-sm font-semibold text-slate-300">
              {stayingForNow ? 'Returning to the lobby automatically in' : 'Do you want to exit the room? Auto-exit in'}
            </p>
            <span className="min-w-[4ch] font-mono text-lg font-black text-cyan-200">{timeLabel}</span>
          </div>

          <div className="mx-auto mt-6 grid max-w-xl gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={onExit}
              className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-300 to-blue-400 px-5 py-3 font-black uppercase tracking-[0.12em] text-slate-950 shadow-[0_10px_30px_rgba(34,211,238,0.25)] transition-transform hover:scale-[1.01]"
            >
              <LogOut className="h-5 w-5" />
              Exit room
            </button>
            <button
              type="button"
              onClick={() => setStayingForNow(true)}
              disabled={stayingForNow}
              className="min-h-12 rounded-xl border border-slate-500/70 bg-slate-800/85 px-5 py-3 font-black uppercase tracking-[0.12em] text-slate-100 transition-colors hover:bg-slate-700 disabled:cursor-default disabled:border-emerald-400/30 disabled:bg-emerald-500/10 disabled:text-emerald-200"
            >
              {stayingForNow ? 'Staying for now' : 'Not yet'}
            </button>
          </div>

          <p className="mt-5 text-xs text-slate-500">
            Your final result and career stats have been saved.
          </p>
        </div>
      </section>
    </div>
  );
}
