import { motion } from 'framer-motion';
import { cn } from '../../lib/utils';

interface RollingNumberProps {
  value: number | string;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
  formatThousands?: boolean;
}

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function DigitDrum({ digit }: { digit: number }) {
  const clamped = Math.max(0, Math.min(9, digit));
  return (
    <span
      className="relative inline-block overflow-hidden align-bottom tabular-nums"
      style={{
        height: '1.15em',
        lineHeight: '1.15em',
        width: '1ch',
      }}
    >
      <motion.span
        className="flex flex-col items-center will-change-transform"
        initial={false}
        animate={{ y: `${-clamped * 10}%` }}
        transition={{
          type: 'spring',
          stiffness: 380,
          damping: 30,
          mass: 0.65,
        }}
      >
        {DIGITS.map(d => (
          <span
            key={d}
            className="flex items-center justify-center select-none"
            style={{ height: '1.15em', lineHeight: '1.15em' }}
          >
            {d}
          </span>
        ))}
      </motion.span>
    </span>
  );
}

export function RollingNumber({
  value,
  decimals,
  prefix = '',
  suffix = '',
  className,
  formatThousands = false,
}: RollingNumberProps) {
  const formatted = (() => {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return '0';
      const fixed =
        typeof decimals === 'number'
          ? value.toFixed(decimals)
          : Number.isInteger(value)
            ? String(value)
            : value.toFixed(1);
      if (!formatThousands) return fixed;
      const [intPart, decPart] = fixed.split('.');
      const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      return decPart !== undefined ? `${grouped}.${decPart}` : grouped;
    }
    return String(value);
  })();

  const chars = formatted.split('');
  // Key digits from the right (ones, tens, hundreds...) so adding/removing a leading digit keeps lower places aligned!
  const totalLen = chars.length;

  return (
    <span
      className={cn('inline-flex items-baseline tabular-nums', className)}
      style={{ lineHeight: '1.15em' }}
    >
      {prefix && <span className="whitespace-pre">{prefix}</span>}
      {chars.map((ch, idx) => {
        const placeFromRight = totalLen - 1 - idx;
        if (ch >= '0' && ch <= '9') {
          return <DigitDrum key={`d-${placeFromRight}`} digit={Number(ch)} />;
        }
        return (
          <span
            key={`sep-${idx}-${ch}`}
            className="inline-block whitespace-pre"
            style={{ height: '1.15em', lineHeight: '1.15em' }}
          >
            {ch}
          </span>
        );
      })}
      {suffix && <span className="whitespace-pre">{suffix}</span>}
    </span>
  );
}
