import { CardType, CARDS } from '@/src/lib/supabase';

interface GameCardProps {
  card: CardType;
  isSelected?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  size?: 'small' | 'medium' | 'large';
}

type Theme = {
  border: string;
  topBar: string;
  glow: string;
  rank: string;
  icon: string;
  center: string;
  centerColor: string;
};

const THEMES: Record<CardType, Theme> = {
  K: {
    border: 'border-[#ff716c]/50',
    topBar: 'bg-[#ff716c]',
    glow: 'shadow-[0_0_15px_#ff716c]',
    rank: 'text-[#ff716c]',
    icon: '?',
    center: '?',
    centerColor: 'text-[#ff716c]/20'
  },
  Q: {
    border: 'border-[#e966ff]/50',
    topBar: 'bg-[#e966ff]',
    glow: 'shadow-[0_0_15px_#e966ff]',
    rank: 'text-[#e966ff]',
    icon: '?',
    center: '?',
    centerColor: 'text-[#e966ff]/20'
  },
  J: {
    border: 'border-[#81ecff]/50',
    topBar: 'bg-[#81ecff]',
    glow: 'shadow-[0_0_15px_#81ecff]',
    rank: 'text-[#81ecff]',
    icon: '?',
    center: '?',
    centerColor: 'text-[#81ecff]/20'
  },
  A: {
    border: 'border-[#6ee7b7]/50',
    topBar: 'bg-[#6ee7b7]',
    glow: 'shadow-[0_0_15px_#6ee7b7]',
    rank: 'text-[#6ee7b7]',
    icon: '?',
    center: '?',
    centerColor: 'text-[#6ee7b7]/20'
  },
  '7': {
    border: 'border-[#ff7520]/50',
    topBar: 'bg-[#ff7520]',
    glow: 'shadow-[0_0_15px_#ff7520]',
    rank: 'text-[#ff7520]',
    icon: '?',
    center: '??',
    centerColor: 'text-[#ff7520]/20'
  },
  '4': {
    border: 'border-[#60a5fa]/50',
    topBar: 'bg-[#60a5fa]',
    glow: 'shadow-[0_0_15px_#60a5fa]',
    rank: 'text-[#60a5fa]',
    icon: '??',
    center: '?',
    centerColor: 'text-[#60a5fa]/20'
  }
};

export default function GameCard({ card, isSelected, onClick, disabled, size = 'medium' }: GameCardProps) {
  const cardInfo = CARDS[card];
  const theme = THEMES[card];

  const sizeClasses = {
    small: 'w-24 h-32',
    medium: 'w-28 h-40',
    large: 'w-40 h-56'
  };

  return (
    <button
      onClick={onClick}
      disabled={disabled || !onClick}
      className={[
        sizeClasses[size],
        'bg-[#0f141a] rounded-2xl border-2 relative shadow-2xl transition-all duration-300 card-tilt',
        theme.border,
        isSelected ? 'ring-2 ring-cyan-300 -translate-y-1' : '',
        onClick && !disabled ? 'hover:-translate-y-3 cursor-pointer' : '',
        disabled ? 'opacity-50 cursor-not-allowed' : ''
      ].join(' ')}
    >
      <div className={`absolute top-0 left-0 w-full h-1.5 rounded-t-2xl ${theme.topBar} ${theme.glow}`} />

      <div className="p-3 md:p-4 flex flex-col h-full">
        <div className="flex justify-between items-start">
          <span className={`font-black text-xl md:text-2xl ${theme.rank}`}>{card}</span>
          <span className={`text-lg md:text-xl ${theme.rank}`}>{theme.icon}</span>
        </div>

        <div className="flex-1 flex items-center justify-center">
          <span className={`text-5xl md:text-6xl ${theme.centerColor}`}>{theme.center}</span>
        </div>

        <div className="text-center">
          <div className="text-[10px] text-slate-300 font-bold uppercase tracking-widest">{cardInfo.name}</div>
        </div>
      </div>
    </button>
  );
}
