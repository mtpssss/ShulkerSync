import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FolderGit2,
  Github,
  HardDrive,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { Button } from '../components/ui/Button';
import { Input, Select } from '../components/ui/Input';
import { InteractiveGlassCard } from '../components/ui/InteractiveGlassCard';
import { GithubAvatar } from '../components/ui/SafeImage';
import { GithubBrowserAuthPanel } from '../components/minecraft/GithubBrowserAuthPanel';
import { APP_VERSION } from '../lib/appVersion';
import {
  AsciiDivider,
  AsciiEndBackground,
  MinecraftPixelIcon,
} from '../components/ui/MinecraftArt';
import { useGithubAccountStore } from '../lib/store';
import {
  createPrivateVaultRepo,
  disconnectGithub,
  listGithubRepositories,
  openExternalUrl,
  setAuthMode as setRustAuthMode,
  validateAndInitStorageRepo,
} from '../lib/minecraftApi';
import type { GithubRepository } from '../lib/types';

const SNAPPY_EASE = [0.22, 1, 0.36, 1] as const;

export function OnboardingFlow() {
  const { authMode, user, repository } = useGithubAccountStore();
  const showRepoStep = authMode === 'github' && Boolean(user) && !repository;

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-bg-primary p-4 sm:p-6">
      <AsciiEndBackground />

      <motion.div
        key={showRepoStep ? 'repo-onboarding' : 'auth-choice'}
        initial={{ opacity: 0, y: 8, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.18, ease: SNAPPY_EASE }}
        className="relative z-10 w-full max-w-4xl"
      >
        {showRepoStep ? <RepoOnboardingCard /> : <AuthChoiceCard />}
      </motion.div>
    </div>
  );
}

function AuthChoiceCard() {
  const { setAuthMode, setUser } = useGithubAccountStore();

  const handleGuestMode = () => {
    void setRustAuthMode(true).catch(() => {});
    setUser(null);
    setAuthMode('guest');
  };

  return (
    <InteractiveGlassCard
      variant="strong"
      padding="none"
      tiltDegree={1.5}
      hoverLift={-2}
      hoverScale={1.002}
      className="shadow-2xl"
    >
      {/* TUI Top Bar */}
      <div className="flex items-center justify-between border-b border-border-primary bg-bg-secondary/85 px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-border-primary bg-bg-tertiary">
            <MinecraftPixelIcon type="shulker" className="h-5 w-5" />
          </div>
          <div className="flex items-center gap-2 font-mono text-xs">
            <span className="font-semibold text-text-primary">shulkersync</span>
            <span className="text-text-muted">::</span>
            <span className="text-text-primary">gateway</span>
            <span className="rounded border border-border-primary bg-bg-tertiary px-1.5 py-0.5 text-[10px] text-text-muted">
              v{APP_VERSION}
            </span>
          </div>
        </div>
        <div className="hidden items-center gap-2 font-mono text-[11px] text-text-muted sm:flex">
          <Terminal className="h-3.5 w-3.5 text-text-primary" />
          <span>ZERO-BACKEND · 100% FREE · LOCAL + GITHUB</span>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid divide-y divide-border-primary lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        {/* Option 1: GitHub Browser Sign-In */}
        <div className="flex flex-col justify-between p-6 sm:p-7">
          <div className="space-y-5">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded border border-border-secondary bg-accent-primary/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-text-primary">
                <Github className="h-3 w-3" />
                Recommended
              </div>
              <h1 className="mt-2.5 text-xl font-semibold tracking-tight text-text-primary">
                Sign in with GitHub
              </h1>
              <p className="mt-1 text-sm text-text-muted">
                Authorize in your browser to enable private repository sync, social profile cards, Friends ACL, and shared servers.
              </p>
            </div>

            <div className="space-y-2 rounded-xl border border-border-primary bg-bg-tertiary/45 p-3.5 font-mono text-xs text-text-secondary">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-text-primary" />
                <span>Private repo cloud vault (configs, worlds, modpacks)</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-text-primary" />
                <span>Friends &amp; per-server ACL via GitHub Collaborators API</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-text-primary" />
                <span>Session stored locally in OS Keyring — zero 24/7 servers</span>
              </div>
            </div>

            <GithubBrowserAuthPanel
              onSuccess={ghUser => {
                setUser(ghUser);
                setAuthMode('github');
              }}
            />
          </div>
        </div>

        {/* Option 2: Guest Mode */}
        <div className="flex flex-col justify-between bg-bg-secondary/35 p-6 sm:p-7">
          <div className="space-y-5">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded border border-border-secondary bg-bg-tertiary px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-text-secondary">
                <HardDrive className="h-3 w-3" />
                Offline / Local
              </div>
              <h2 className="mt-2.5 text-xl font-semibold tracking-tight text-text-primary">
                Guest Mode
              </h2>
              <p className="mt-1 text-sm text-text-muted">
                Manage local Minecraft servers, Modrinth modpacks, Java runtimes, live players, and Discord RPC without an account.
              </p>
            </div>

            <div className="space-y-2 rounded-xl border border-border-primary bg-bg-tertiary/40 p-3.5 font-mono text-xs text-text-secondary">
              <div className="flex items-center gap-2">
                <span className="text-text-primary">[+]</span>
                <span>Local server creation, console, players &amp; properties</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-text-primary">[+]</span>
                <span>Java auto-detect/download &amp; local Discord RPC</span>
              </div>
              <div className="flex items-center gap-2 text-text-muted">
                <span>[-]</span>
                <span>GitHub cloud sync, Friends &amp; shared servers disabled</span>
              </div>
            </div>

            <pre
              aria-hidden="true"
              className="hidden select-none rounded-xl border border-border-primary bg-bg-primary/65 p-3.5 font-mono text-[11px] leading-relaxed text-text-muted sm:block"
            >{`$ shulkersync --mode local
  [+] java-runtime-resolver  ready
  [+] modrinth-v2-client     ready
  [+] discord-ipc-bridge     ready
  [o] github-cloud-vault     standby (guest)`}</pre>
          </div>

          <div className="mt-6 border-t border-border-primary pt-4">
            <Button
              type="button"
              variant="secondary"
              size="lg"
              fullWidth
              onClick={handleGuestMode}
              leftIcon={<HardDrive className="h-4 w-4" />}
            >
              Use Guest Mode
            </Button>
            <p className="mt-2.5 text-center text-[11px] text-text-muted">
              You can sign in with GitHub anytime in Settings → Account.
            </p>
          </div>
        </div>
      </div>
    </InteractiveGlassCard>
  );
}

function RepoOnboardingCard() {
  const { user, setRepository, setProfile, setFriends, resetSession, setAuthMode } =
    useGithubAccountStore();
  const [repositories, setRepositories] = useState<GithubRepository[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [selectedRepo, setSelectedRepo] = useState('');
  const [manualRepo, setManualRepo] = useState('');
  const [newVaultName, setNewVaultName] = useState('shulkersync-vault');
  const [creatingVault, setCreatingVault] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadRepos = async () => {
    setLoadingRepos(true);
    setError(null);
    try {
      const repos = await listGithubRepositories();
      const privateRepos = repos.filter(r => r.private);
      setRepositories(privateRepos);
      if (privateRepos.length > 0) {
        setSelectedRepo(prev => prev || privateRepos[0].fullName);
      }
    } catch (cause) {
      setError(`Could not list your private repositories: ${String(cause)}`);
    } finally {
      setLoadingRepos(false);
    }
  };

  useEffect(() => {
    void loadRepos();
  }, []);

  const targetRepo = manualRepo.trim() || selectedRepo;

  const handleInitialize = async () => {
    if (!targetRepo) {
      setError('Select one of your private repositories, create a new vault below, or enter `owner/repo`.');
      return;
    }
    setInitializing(true);
    setError(null);
    try {
      const result = await validateAndInitStorageRepo(targetRepo);
      setRepository(result.repository);
      setProfile(result.profile);
      setFriends(result.friends);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setInitializing(false);
    }
  };

  const handleCreatePrivateVault = async () => {
    const clean = newVaultName.trim();
    if (!clean) {
      setError('Enter a name for your new private vault repository.');
      return;
    }
    setCreatingVault(true);
    setError(null);
    try {
      const result = await createPrivateVaultRepo(clean);
      setRepository(result.repository);
      setProfile(result.profile);
      setFriends(result.friends);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setCreatingVault(false);
    }
  };

  const handleDisconnect = () => {
    void disconnectGithub().catch(() => {});
    resetSession();
  };

  const handleSwitchGuest = () => {
    void setRustAuthMode(true).catch(() => {});
    setAuthMode('guest');
  };

  return (
    <InteractiveGlassCard
      variant="strong"
      padding="none"
      tiltDegree={1.5}
      hoverLift={-2}
      hoverScale={1.002}
      className="shadow-2xl"
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-primary bg-bg-secondary/85 px-5 py-3">
        <div className="flex items-center gap-3">
          <GithubAvatar src={user?.avatarUrl} login={user?.login} size={32} />
          <div className="font-mono text-xs">
            <span className="font-semibold text-text-primary">@{user?.login}</span>
            <span className="mx-2 text-text-muted">::</span>
            <span className="text-text-secondary">step 2/2 · bind private vault</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={handleSwitchGuest}>
            Use Guest Mode
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            leftIcon={<LogOut className="h-3.5 w-3.5" />}
            onClick={handleDisconnect}
          >
            Sign Out
          </Button>
        </div>
      </div>

      <div className="grid divide-y divide-border-primary lg:grid-cols-[1fr_1.1fr] lg:divide-x lg:divide-y-0">
        {/* Left: 1-Click Auto Create Vault + Architecture */}
        <div className="space-y-5 bg-bg-secondary/35 p-6">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-text-primary" />
            <h2 className="text-base font-semibold text-text-primary">
              Instant Private Vault Creation
            </h2>
          </div>

          <p className="text-sm text-text-muted">
            Don&apos;t have a private repository yet? Create an isolated{' '}
            <strong className="text-text-primary">Private</strong> repository on your GitHub account in one click.
          </p>

          <div className="rounded-xl border border-border-secondary bg-bg-tertiary/55 p-4 space-y-3">
            <Input
              label="New Private Repository Name"
              placeholder="shulkersync-vault"
              value={newVaultName}
              onChange={e => setNewVaultName(e.target.value)}
              leftIcon={<FolderGit2 className="h-4 w-4" />}
            />
            <Button
              type="button"
              variant="primary"
              fullWidth
              disabled={creatingVault || initializing || !newVaultName.trim()}
              onClick={() => void handleCreatePrivateVault()}
              leftIcon={
                creatingVault ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )
              }
            >
              {creatingVault
                ? 'Creating & initializing private repo…'
                : 'Create & Bind Private Vault'}
            </Button>
          </div>

          <div className="rounded-xl border border-border-primary bg-bg-tertiary/35 p-3.5">
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-xs font-medium text-text-primary">Vault Structure</p>
              <button
                type="button"
                onClick={() => void openExternalUrl('https://github.com/new')}
                className="inline-flex items-center gap-1 font-mono text-[11px] text-text-muted hover:text-text-primary"
              >
                github.com/new <ExternalLink className="h-3 w-3" />
              </button>
            </div>
            <pre className="font-mono text-[11px] leading-relaxed text-text-muted">{`shulkersync/
 ├── profile.json      # Avatar, Discord/TG tags
 ├── friends.json      # Friends & ACL matrix
 └── acl/manifest.json # Vault schema
shulkersync-sync/
 └── data-v1.json      # Theme, servers, modpacks`}</pre>
          </div>
        </div>

        {/* Right: Existing Private Repository Selector */}
        <div className="flex flex-col justify-between p-6">
          <div className="space-y-5">
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-text-primary">
                Or Bind Existing Private Repository
              </h1>
              <p className="mt-1 text-sm text-text-muted">
                Select any private repository you own or have write access to.
              </p>
            </div>

            <div className="space-y-4">
              <div className="flex items-end gap-2">
                <Select
                  label={`Detected Private Repositories (${repositories.length})`}
                  value={selectedRepo}
                  onChange={e => {
                    setSelectedRepo(e.target.value);
                    setManualRepo('');
                  }}
                  options={[
                    {
                      value: '',
                      label: loadingRepos
                        ? 'Scanning private repositories…'
                        : repositories.length
                          ? 'Choose a private repository…'
                          : 'No private repositories found — create one on the left',
                    },
                    ...repositories.map(repo => ({
                      value: repo.fullName,
                      label: `${repo.fullName} (Private · ${repo.permission})`,
                    })),
                  ]}
                  disabled={loadingRepos}
                  className="min-w-0 flex-1"
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void loadRepos()}
                  disabled={loadingRepos}
                  leftIcon={
                    loadingRepos ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )
                  }
                >
                  Refresh
                </Button>
              </div>

              <AsciiDivider label="or enter owner/repo manually" />

              <Input
                label="Manual Private Repository Path"
                placeholder={`${user?.login ?? 'username'}/shulkersync-vault`}
                value={manualRepo}
                onChange={e => setManualRepo(e.target.value)}
                leftIcon={<FolderGit2 className="h-4 w-4" />}
                helperText="Repository must be Private and writable by your GitHub account."
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-semantic-error/30 bg-semantic-error/10 px-3.5 py-2.5 text-xs text-semantic-error"
              >
                {error}
              </div>
            )}
          </div>

          <div className="mt-6 space-y-3 border-t border-border-primary pt-4">
            <Button
              type="button"
              variant="primary"
              fullWidth
              onClick={() => void handleInitialize()}
              disabled={initializing || creatingVault || !targetRepo}
              leftIcon={
                initializing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="h-4 w-4" />
                )
              }
            >
              {initializing
                ? 'Verifying & initializing vault…'
                : 'Verify & Bind Selected Repository'}
            </Button>
            <p className="text-center font-mono text-[11px] text-text-muted">
              You can switch or relink your vault anytime in Settings → Account.
            </p>
          </div>
        </div>
      </div>
    </InteractiveGlassCard>
  );
}
