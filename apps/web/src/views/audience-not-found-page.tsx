import { AlertCircle } from 'lucide-react';
import { ThemeToggle } from '../components/theme/theme-toggle';
import '../styles/app-screens.css';

export function AudienceNotFoundPage() {
  return (
    <div className="wf-app min-h-dvh flex flex-col">
      <header className="wf-app-header">
        <div className="mx-auto flex h-14 w-full max-w-xl items-center justify-between gap-2 px-4">
          <span className="wf-app-brand__title">Agora</span>
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 items-center px-4 py-12">
        <section
          aria-label="Session not found"
          className="wf-app-panel w-full grid gap-4 [&_h1]:text-xl [&_h1]:font-extrabold [&_a]:inline-flex [&_a]:min-h-11 [&_a]:w-full [&_a]:items-center [&_a]:justify-center [&_a]:border-2 [&_a]:border-[var(--color-accent)] [&_a]:bg-[var(--color-accent)] [&_a]:px-4 [&_a]:text-xs [&_a]:font-extrabold [&_a]:text-[var(--color-accent-ink)] [&_a]:no-underline [&_a:hover]:border-[var(--color-ink)] [&_a:hover]:bg-[var(--color-ink)] [&_a:hover]:text-[var(--color-paper)]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-5 w-5 text-destructive" aria-hidden="true" />
            <span className="wf-app-chip">404 · Not found</span>
          </div>
          <div className="grid gap-1.5">
            <h1>Session not found</h1>
            <p className="text-sm text-muted-foreground">
              Check your session code or scan the QR code shown by the presenter.
            </p>
          </div>
          <a href="/">Join a live session</a>
        </section>
      </main>
    </div>
  );
}
