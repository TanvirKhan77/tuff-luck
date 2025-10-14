import { CardType, CARDS } from '../lib/supabase';
import { getCardColor, getCardIcon } from '../lib/gameLogic';

interface GameCardProps {
  card: CardType;
  isSelected?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  size?: 'small' | 'medium' | 'large';
}

export default function GameCard({ card, isSelected, onClick, disabled, size = 'medium' }: GameCardProps) {
  const cardInfo = CARDS[card];
  const sizeClasses = {
    small: 'w-16 h-24',
    medium: 'w-24 h-36',
    large: 'w-32 h-48'
  };

  return (
    <button
      onClick={onClick}
      disabled={disabled || !onClick}
      className={`
        ${sizeClasses[size]}
        bg-gradient-to-br ${getCardColor(card)}
        rounded-xl shadow-lg border-4
        ${isSelected ? 'border-yellow-400 scale-110' : 'border-white/20'}
        ${onClick && !disabled ? 'hover:scale-105 cursor-pointer' : ''}
        ${disabled ? 'opacity-50 cursor-not-allowed' : ''}
        transition-all duration-200 transform
        flex flex-col items-center justify-between p-3
        relative overflow-hidden
      `}
    >
      <div className="absolute inset-0 bg-gradient-to-br from-white/10 to-transparent"></div>
      <div className="relative z-10 w-full flex flex-col items-center justify-between h-full">
        <div className="text-white font-black text-2xl">{card}</div>
        <div className="text-4xl">{getCardIcon(card)}</div>
        <div className="text-white font-bold text-xs text-center leading-tight">
          {cardInfo.name}
        </div>
      </div>
    </button>
  );
}
