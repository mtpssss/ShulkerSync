import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ClipboardCheck,
  Copy,
  ExternalLink,
  Github,
  KeyRound,
  Loader2,
  Settings2,
  X,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import {
  connectGithub,
  getGithubOAuthClientId,
  openExternalUrl,
  pollGithubDeviceFlow,
  setAuthMode as setRustAuthMode,
  setGithubOAuthClientId,
  startGithubDeviceFlow,
} from '../../lib/minecraftApi';
import type { GithubDeviceFlowStart, GithubUser } from '../../lib/types';

interface GithubBrowserAuthPanelProps {
  onSuccess: (user: GithubUser) => void;
  compact?: boolean;
}

const GITHUB_TOKEN_PREFIXES = ['ghp_', 'github_pat_', 'gho_', 'ghu_'];

function looksLikeGithubToken(text: string): boolean {
  const clean = text.trim();
  return (
    clean.length >= 28 &&
    clean.length <= 256 &&
    !/\s/.test(clean) &&
    GITHUB_TOKEN_PREFIXES.some(prefix => clean.startsWith(prefix))
  );
}

export function GithubBrowserAuthPanel({
  onSuccess,
  compact = false,
}: GithubBrowserAuthPanelProps) {
  const [oauthClientId, setOauthClientIdState] = useState<string>('');
  const [clientIdDraft, setClientIdDraft] = useState<string>('');
  const [deviceFlow, setDeviceFlow] = useState<GithubDeviceFlowStart | null>(null);
  const [browserTokenPending, setBrowserTokenPending] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [manualToken, setManualToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    getGithubOAuthClientId()
      .then(saved => {
        if (saved) {
          setOauthClientIdState(saved);
          setClientIdDraft(saved);
        }
      })
      .catch(() => {});
    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
    };
  }, []);

  const finalizeUser = useCallback(
    async (ghUser: GithubUser) => {
      void setRustAuthMode(false).catch(() => {});
      setDeviceFlow(null);
      setBrowserTokenPending(false);
      setManualToken('');
      onSuccess(ghUser);
    },
    [onSuccess],
  );

  const connectWithTokenString = useCallback(
    async (rawToken: string) => {
      const clean = rawToken.trim();
      if (!clean) {
        setError('No authorization token detected yet.');
        return false;
      }
      setConnecting(true);
      setError(null);
      try {
        const ghUser = await connectGithub(clean);
        await finalizeUser(ghUser);
        return true;
      } catch (cause) {
        setError(String(cause));
        return false;
      } finally {
        setConnecting(false);
      }
    },
    [finalizeUser],
  );

  // Auto-detect clipboard token when user returns from browser during browser auth
  useEffect(() => {
    if (!browserTokenPending) return;
    let cancelled = false;

    const tryAutoClipboard = async () => {
      if (cancelled || connecting) return;
      try {
        const clip = await navigator.clipboard.readText();
        if (looksLikeGithubToken(clip)) {
          await connectWithTokenString(clip);
        }
      } catch {
        // Clipboard permission not automatic on focus — user can click Complete button
      }
    };

    window.addEventListener('focus', tryAutoClipboard);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', tryAutoClipboard);
    };
  }, [browserTokenPending, connecting, connectWithTokenString]);

  // Poll GitHub OAuth Device Flow automatically while active
  useEffect(() => {
    if (!deviceFlow) return;
    let active = true;

    const schedulePoll = (delaySecs: number) => {
      if (!active) return;
      pollTimerRef.current = window.setTimeout(async () => {
        if (!active) return;
        try {
          const res = await pollGithubDeviceFlow(deviceFlow.clientId, deviceFlow.deviceCode);
          if (!active) return;
          if (res.status === 'authorized' && res.user) {
            await finalizeUser(res.user);
            return;
          }
          if (res.status === 'expired' || res.status === 'denied') {
            setError(res.message || 'GitHub authorization expired or was cancelled.');
            setDeviceFlow(null);
            return;
          }
          const nextDelay = res.interval ?? deviceFlow.interval ?? 5;
          schedulePoll(nextDelay);
        } catch (cause) {
          if (!active) return;
          setError(String(cause));
          setDeviceFlow(null);
        }
      }, delaySecs * 1000);
    };

    schedulePoll(deviceFlow.interval || 5);
    return () => {
      active = false;
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
    };
  }, [deviceFlow, finalizeUser]);

  const handlePrimaryBrowserSignIn = async () => {
    setError(null);
    const activeClientId = clientIdDraft.trim() || oauthClientId.trim();

    if (activeClientId) {
      setConnecting(true);
      try {
        const started = await startGithubDeviceFlow(activeClientId);
        setOauthClientIdState(started.clientId);
        setDeviceFlow(started);
        try {
          await navigator.clipboard.writeText(started.userCode);
          setCopiedCode(true);
          window.setTimeout(() => setCopiedCode(false), 2500);
        } catch {
          // ignore clipboard error
        }
        await openExternalUrl(started.verificationUri);
      } catch (cause) {
        setError(String(cause));
      } finally {
        setConnecting(false);
      }
      return;
    }

    // Zero-config 1-click Browser Authorization launch
    try {
      await openExternalUrl(
        'https://github.com/settings/tokens/new?description=ShulkerSync%20Desktop&scopes=repo,read:user',
      );
      setBrowserTokenPending(true);
    } catch (cause) {
      setError(`Could not open browser: ${String(cause)}`);
    }
  };

  const handleClipboardComplete = async () => {
    setError(null);
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setError('Clipboard is empty. Generate & copy your authorization key in the opened GitHub tab, or expand Manual Token below.');
        setShowAdvanced(true);
        return;
      }
      await connectWithTokenString(text);
    } catch {
      setShowAdvanced(true);
      setError('Paste the authorization token generated in your browser below to finish connecting.');
    }
  };

  const handleSaveClientId = async () => {
    const clean = clientIdDraft.trim() || null;
    try {
      const saved = await setGithubOAuthClientId(clean);
      setOauthClientIdState(saved ?? '');
      setError(null);
    } catch (cause) {
      setError(String(cause));
    }
  };

  return (
    <div className="space-y-4">
      {/* Active OAuth Device Flow Verification Card */}
      {deviceFlow ? (
        <div className="rounded-xl border border-border-secondary bg-bg-tertiary/75 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] uppercase tracking-wider text-text-secondary flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-text-primary" />
              Waiting for GitHub Browser Confirmation…
            </span>
            <button
              type="button"
              onClick={() => setDeviceFlow(null)}
              className="text-text-muted hover:text-text-primary p-1 rounded-md"
              aria-label="Cancel device sign-in"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-border-primary bg-bg-primary/80 px-4 py-3">
            <div>
              <p className="text-[11px] font-mono text-text-muted uppercase">
                Enter this code on GitHub
              </p>
              <p className="mt-0.5 font-mono text-2xl font-bold tracking-[0.18em] text-text-primary">
                {deviceFlow.userCode}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(deviceFlow.userCode).catch(() => {});
                  setCopiedCode(true);
                  window.setTimeout(() => setCopiedCode(false), 2000);
                }}
                leftIcon={copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              >
                {copiedCode ? 'Copied' : 'Copy'}
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => void openExternalUrl(deviceFlow.verificationUri)}
                rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
              >
                Open Browser
              </Button>
            </div>
          </div>
        </div>
      ) : browserTokenPending ? (
        <div className="rounded-xl border border-border-secondary bg-bg-tertiary/75 p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-text-primary flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Finish Sign-In in Your Browser
              </p>
              <p className="mt-1 text-xs text-text-muted leading-relaxed">
                Click <strong className="text-text-primary">Generate token</strong> in the GitHub tab we just opened and copy it — ShulkerSync will detect it automatically when you switch back!
              </p>
            </div>
            <button
              type="button"
              onClick={() => setBrowserTokenPending(false)}
              className="text-text-muted hover:text-text-primary p-1"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={connecting}
              onClick={() => void handleClipboardComplete()}
              leftIcon={
                connecting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ClipboardCheck className="h-3.5 w-3.5" />
                )
              }
            >
              {connecting ? 'Verifying…' : 'Complete Sign-In from Clipboard'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                void openExternalUrl(
                  'https://github.com/settings/tokens/new?description=ShulkerSync%20Desktop&scopes=repo,read:user',
                )
              }
              rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
            >
              Re-open GitHub
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          variant="primary"
          fullWidth
          size={compact ? 'md' : 'lg'}
          disabled={connecting}
          onClick={() => void handlePrimaryBrowserSignIn()}
          leftIcon={
            connecting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Github className="h-4 w-4" />
            )
          }
          rightIcon={!connecting ? <ExternalLink className="h-3.5 w-3.5 opacity-80" /> : undefined}
        >
          {connecting
            ? 'Connecting to GitHub…'
            : oauthClientId
              ? 'Sign in with GitHub (Browser OAuth)'
              : 'Sign in with GitHub in Browser'}
        </Button>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-semantic-error/30 bg-semantic-error/10 px-3.5 py-2.5 text-xs text-semantic-error"
        >
          {error}
        </div>
      )}

      {/* Secondary Collapsed Advanced Disclosure */}
      <div className="pt-1">
        <button
          type="button"
          onClick={() => setShowAdvanced(prev => !prev)}
          className="inline-flex items-center gap-1.5 font-mono text-[11px] text-text-muted hover:text-text-primary transition-colors"
        >
          <Settings2 className="h-3 w-3" />
          <span>Advanced: OAuth Device Client ID or Manual Token</span>
          <ChevronDown
            className={`h-3 w-3 transition-transform ${showAdvanced ? 'rotate-180' : ''}`}
          />
        </button>

        {showAdvanced && (
          <div className="mt-3 space-y-3 rounded-xl border border-border-primary bg-bg-tertiary/45 p-3.5">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-text-muted">
                <span className="font-mono">GitHub OAuth App Client ID (Device Flow)</span>
                <button
                  type="button"
                  onClick={() => void openExternalUrl('https://github.com/settings/developers')}
                  className="font-mono text-text-secondary hover:text-text-primary hover:underline inline-flex items-center gap-1"
                >
                  OAuth Apps <ExternalLink className="h-2.5 w-2.5" />
                </button>
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder="Ov23liXXXXXXXXXXXXXX"
                  value={clientIdDraft}
                  onChange={e => setClientIdDraft(e.target.value)}
                  className="font-mono text-xs flex-1"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleSaveClientId()}
                >
                  Save ID
                </Button>
              </div>
            </div>

            <div className="border-t border-border-primary pt-3 space-y-2">
              <span className="block font-mono text-[11px] text-text-muted">
                Or paste token directly (`repo` scope)
              </span>
              <div className="flex gap-2">
                <Input
                  type="password"
                  autoComplete="off"
                  placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                  value={manualToken}
                  onChange={e => setManualToken(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && manualToken.trim()) {
                      void connectWithTokenString(manualToken);
                    }
                  }}
                  leftIcon={<KeyRound className="h-3.5 w-3.5" />}
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={connecting || !manualToken.trim()}
                  onClick={() => void connectWithTokenString(manualToken)}
                >
                  Connect
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
