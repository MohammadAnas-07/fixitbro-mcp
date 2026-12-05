import { ShortcutList } from '../components/HelpDialog';
import { useLoadedDashboard } from '../hooks/useDashboard';
import { setTheme, useTheme } from '../hooks/useTheme';

export function SettingsPage() {
  const { target_url } = useLoadedDashboard();
  const { theme } = useTheme();
  return (
    <div className="flex max-w-2xl flex-col gap-6 p-4">
      <h1 className="font-display text-title">Settings</h1>
      <section className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">Target</h2>
        <p className="font-mono text-sm">{target_url}</p>
        <p className="text-sm text-muted">Set TARGET_URL in the FixItBro config to change it.</p>
      </section>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-base font-semibold">Theme</legend>
        {(['dark', 'light'] as const).map((t) => (
          <label key={t} className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="radio"
              name="theme"
              value={t}
              checked={theme === t}
              onChange={() => {
                setTheme(t);
              }}
            />
            {t === 'dark' ? 'Dark' : 'Light'}
          </label>
        ))}
      </fieldset>
      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Keyboard shortcuts</h2>
        <ShortcutList />
      </section>
    </div>
  );
}
