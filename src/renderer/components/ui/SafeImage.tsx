import { useState, type ReactNode } from 'react';
import { Box, User } from 'lucide-react';
import { cn } from '../../lib/utils';

interface SafeImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  fallback?: ReactNode;
  pixelated?: boolean;
}

export function SafeImage({
  src,
  alt,
  className,
  fallback,
  pixelated = false,
}: SafeImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!src || failedSrc === src) {
    return (
      <div
        className={cn(
          'inline-flex items-center justify-center bg-bg-tertiary/80 border border-border-primary text-text-muted select-none shrink-0',
          className,
        )}
      >
        {fallback ?? <Box className="w-4 h-4 opacity-70" />}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailedSrc(src)}
      style={pixelated ? { imageRendering: 'pixelated' } : undefined}
      className={cn('object-cover shrink-0', className)}
    />
  );
}

interface PlayerHeadProps {
  username: string;
  size?: number;
  online?: boolean;
  className?: string;
}

export function PlayerHead({ username, size = 36, online, className }: PlayerHeadProps) {
  const clean = username.trim() || 'Steve';
  const avatarUrl = `https://mc-heads.net/avatar/${encodeURIComponent(clean)}/64`;

  return (
    <div
      className={cn('relative inline-flex shrink-0', className)}
      style={{ width: size, height: size }}
    >
      <SafeImage
        src={avatarUrl}
        alt={`${clean} head`}
        pixelated
        className="w-full h-full rounded-lg border border-border-secondary shadow-sm bg-bg-tertiary"
        fallback={
          <span className="font-mono text-xs font-semibold text-text-primary uppercase">
            {clean.slice(0, 2)}
          </span>
        }
      />
      {typeof online === 'boolean' && (
        <span
          className={cn(
            'absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-bg-primary',
            online ? 'bg-semantic-success' : 'bg-text-muted',
          )}
        />
      )}
    </div>
  );
}

export function GithubAvatar({
  src,
  login,
  size = 32,
  className,
}: {
  src?: string | null;
  login?: string | null;
  size?: number;
  className?: string;
}) {
  const initials = (login || 'G').replace(/^@/, '').slice(0, 2).toUpperCase();
  return (
    <div
      className={cn('relative inline-flex shrink-0 overflow-hidden rounded-full', className)}
      style={{ width: size, height: size }}
    >
      <SafeImage
        src={src}
        alt={login ? `@${login}` : 'User avatar'}
        className="w-full h-full rounded-full border border-border-primary"
        fallback={
          login ? (
            <span className="font-mono text-[11px] font-semibold text-text-primary">
              {initials}
            </span>
          ) : (
            <User className="w-3.5 h-3.5 text-text-secondary" />
          )
        }
      />
    </div>
  );
}
