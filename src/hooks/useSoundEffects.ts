'use client';

import { useCallback, useMemo, useRef } from 'react';

export function useSoundEffects() {
  const audioCtxRef = useRef<AudioContext | null>(null);

  const getCtx = useCallback(() => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  const playNote = useCallback((freq: number, dur: number, type: OscillatorType = 'square', vol = 0.12) => {
    try {
      const ctx = getCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(vol, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + dur);
    } catch { /* audio not available */ }
  }, [getCtx]);

  const playNoise = useCallback((dur: number, vol = 0.06) => {
    try {
      const ctx = getCtx();
      const bufferSize = ctx.sampleRate * dur;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      source.connect(gain);
      gain.connect(ctx.destination);
      source.start(ctx.currentTime);
    } catch { /* audio not available */ }
  }, [getCtx]);

  return useMemo(() => ({
    playTurnStart: () => {
      playNote(523.25, 0.12, 'sine', 0.08);
      setTimeout(() => playNote(659.25, 0.12, 'sine', 0.08), 80);
      setTimeout(() => playNote(783.99, 0.18, 'sine', 0.08), 160);
    },
    playCardPlay: () => playNote(440, 0.12, 'triangle', 0.1),
    playBluffCall: () => {
      playNote(400, 0.15, 'sawtooth', 0.06);
      setTimeout(() => playNote(300, 0.25, 'sawtooth', 0.06), 120);
    },
    playBluffCorrect: () => {
      playNote(523.25, 0.1, 'square', 0.06);
      setTimeout(() => playNote(659.25, 0.1, 'square', 0.06), 80);
      setTimeout(() => playNote(783.99, 0.12, 'square', 0.06), 160);
    },
    playBluffWrong: () => {
      playNote(300, 0.15, 'sawtooth', 0.08);
      setTimeout(() => playNote(200, 0.25, 'sawtooth', 0.08), 120);
    },
    playDuelStart: () => {
      playNote(392, 0.12, 'square', 0.06);
      setTimeout(() => playNote(523.25, 0.12, 'square', 0.06), 100);
      setTimeout(() => playNote(659.25, 0.12, 'square', 0.06), 200);
      setTimeout(() => playNote(783.99, 0.25, 'square', 0.06), 300);
    },
    playDuelWin: () => {
      playNote(523.25, 0.12, 'sine', 0.1);
      setTimeout(() => playNote(659.25, 0.12, 'sine', 0.1), 100);
      setTimeout(() => playNote(783.99, 0.12, 'sine', 0.1), 200);
      setTimeout(() => playNote(1046.5, 0.35, 'sine', 0.1), 300);
    },
    playDuelLose: () => {
      playNote(400, 0.25, 'triangle', 0.08);
      setTimeout(() => playNote(350, 0.25, 'triangle', 0.08), 180);
      setTimeout(() => playNote(300, 0.4, 'triangle', 0.08), 360);
    },
    playMoneyChange: () => playNote(880, 0.08, 'sine', 0.06),
    playGameOver: () => {
      playNote(523.25, 0.15, 'sine', 0.08);
      setTimeout(() => playNote(587.33, 0.15, 'sine', 0.08), 150);
      setTimeout(() => playNote(659.25, 0.15, 'sine', 0.08), 300);
      setTimeout(() => playNote(783.99, 0.15, 'sine', 0.08), 450);
      setTimeout(() => playNote(1046.5, 0.4, 'sine', 0.1), 600);
    },
    playNotification: () => {
      playNote(880, 0.08, 'sine', 0.05);
      setTimeout(() => playNote(1108.73, 0.08, 'sine', 0.05), 80);
    },
    playButtonClick: () => playNote(660, 0.05, 'sine', 0.04),
    playError: () => playNoise(0.15, 0.04),
  }), [playNote, playNoise]);
}
