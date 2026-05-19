export const PLAYER_COLORS = [
  { gradient: 'from-cyan-400 to-cyan-500', border: 'border-cyan-400/50', bg: 'bg-cyan-500/20', text: 'text-cyan-300', ring: 'ring-cyan-400', dot: 'bg-cyan-400', glow: 'shadow-[0_0_10px_rgba(34,211,238,0.5)]' },
  { gradient: 'from-fuchsia-400 to-fuchsia-500', border: 'border-fuchsia-400/50', bg: 'bg-fuchsia-500/20', text: 'text-fuchsia-300', ring: 'ring-fuchsia-400', dot: 'bg-fuchsia-400', glow: 'shadow-[0_0_10px_rgba(217,70,239,0.5)]' },
  { gradient: 'from-amber-400 to-amber-500', border: 'border-amber-400/50', bg: 'bg-amber-500/20', text: 'text-amber-300', ring: 'ring-amber-400', dot: 'bg-amber-400', glow: 'shadow-[0_0_10px_rgba(251,191,36,0.5)]' },
  { gradient: 'from-emerald-400 to-emerald-500', border: 'border-emerald-400/50', bg: 'bg-emerald-500/20', text: 'text-emerald-300', ring: 'ring-emerald-400', dot: 'bg-emerald-400', glow: 'shadow-[0_0_10px_rgba(52,211,153,0.5)]' },
  { gradient: 'from-purple-400 to-purple-500', border: 'border-purple-400/50', bg: 'bg-purple-500/20', text: 'text-purple-300', ring: 'ring-purple-400', dot: 'bg-purple-400', glow: 'shadow-[0_0_10px_rgba(168,85,247,0.5)]' },
  { gradient: 'from-orange-400 to-orange-500', border: 'border-orange-400/50', bg: 'bg-orange-500/20', text: 'text-orange-300', ring: 'ring-orange-400', dot: 'bg-orange-400', glow: 'shadow-[0_0_10px_rgba(251,146,60,0.5)]' },
];

export const PLAYER_AVATARS = ['🦊', '🐺', '🐉', '🦅', '🐯', '🦈'];

export function getPlayerColor(index: number) {
  return PLAYER_COLORS[index % PLAYER_COLORS.length];
}

export function getPlayerAvatar(index: number) {
  return PLAYER_AVATARS[index % PLAYER_AVATARS.length];
}
