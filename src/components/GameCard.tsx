import { CardType, CARDS } from '@/src/lib/supabase';
import { getCardIcon } from '@/src/lib/gameLogic';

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
  centerColor: string;
};

const THEMES: Record<CardType, Theme> = {
  K: {
    border: 'border-[#ff716c]/50',
    topBar: 'bg-[#ff716c]',
    glow: 'shadow-[0_0_15px_#ff716c]',
    rank: 'text-[#ff716c]',
    centerColor: 'text-[#ff716c]'
  },
  Q: {
    border: 'border-[#e966ff]/50',
    topBar: 'bg-[#e966ff]',
    glow: 'shadow-[0_0_15px_#e966ff]',
    rank: 'text-[#e966ff]',
    centerColor: 'text-[#e966ff]'
  },
  J: {
    border: 'border-[#81ecff]/50',
    topBar: 'bg-[#81ecff]',
    glow: 'shadow-[0_0_15px_#81ecff]',
    rank: 'text-[#81ecff]',
    centerColor: 'text-[#81ecff]'
  },
  A: {
    border: 'border-[#6ee7b7]/50',
    topBar: 'bg-[#6ee7b7]',
    glow: 'shadow-[0_0_15px_#6ee7b7]',
    rank: 'text-[#6ee7b7]',
    centerColor: 'text-[#6ee7b7]'
  },
  '7': {
    border: 'border-[#ff7520]/50',
    topBar: 'bg-[#ff7520]',
    glow: 'shadow-[0_0_15px_#ff7520]',
    rank: 'text-[#ff7520]',
    centerColor: 'text-[#ff7520]'
  },
  '4': {
    border: 'border-[#60a5fa]/50',
    topBar: 'bg-[#60a5fa]',
    glow: 'shadow-[0_0_15px_#60a5fa]',
    rank: 'text-[#60a5fa]',
    centerColor: 'text-[#60a5fa]'
  }
};

export default function GameCard({ card, isSelected, onClick, disabled, size = 'medium' }: GameCardProps) {
  const cardInfo = CARDS[card];
  const theme = THEMES[card];
  const icon = getCardIcon(card);

  const sizeClasses = {
    small: 'w-24 h-32',
    medium: 'w-28 h-40',
    large: 'w-40 h-56'
  };

  const contentClasses = {
    small: 'p-2.5',
    medium: 'p-3',
    large: 'p-4'
  };

  const rankClasses = {
    small: 'text-xl',
    medium: 'text-2xl',
    large: 'text-3xl'
  };

  const iconClasses = {
    small: 'text-base',
    medium: 'text-lg',
    large: 'text-2xl'
  };

  const centerClasses = {
    small: 'text-4xl',
    medium: 'text-5xl',
    large: 'text-6xl'
  };

  const nameClasses = {
    small: 'text-[8px] tracking-[0.04em]',
    medium: 'text-[9px] tracking-[0.04em]',
    large: 'text-[11px] tracking-[0.06em]'
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || !onClick}
      aria-label={`${cardInfo.name}, ${card}`}
      aria-pressed={onClick ? Boolean(isSelected) : undefined}
      className={[
        sizeClasses[size],
        'shrink-0 overflow-hidden bg-[#0f141a] rounded-2xl border-2 relative shadow-2xl transition-all duration-300 card-tilt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950',
        theme.border,
        isSelected ? 'ring-2 ring-cyan-300 -translate-y-1' : '',
        onClick && !disabled ? 'hover:-translate-y-3 cursor-pointer' : '',
        disabled ? 'opacity-50 cursor-not-allowed' : ''
      ].join(' ')}
    >
      <div className={`absolute top-0 left-0 w-full h-1.5 rounded-t-2xl ${theme.topBar} ${theme.glow}`} />

      <div className={`${contentClasses[size]} flex min-w-0 flex-col h-full`}>
        <div className="flex justify-between items-start">
          <span className={`font-black ${rankClasses[size]} ${theme.rank}`}>{card}</span>
          <span aria-hidden="true" className={`${iconClasses[size]} ${theme.rank}`}>{icon}</span>
        </div>

        <div className="flex-1 flex items-center justify-center">
          <span aria-hidden="true" className={`${centerClasses[size]} ${theme.centerColor} opacity-20 grayscale`}>{icon}</span>
        </div>

        <div className="flex min-h-[2.1em] min-w-0 w-full items-center justify-center text-center">
          <div className={`${nameClasses[size]} max-w-full whitespace-normal break-words [overflow-wrap:anywhere] text-slate-200 font-black uppercase leading-[1.05]`}>{cardInfo.name}</div>
        </div>
      </div>
    </button>
  );
}
