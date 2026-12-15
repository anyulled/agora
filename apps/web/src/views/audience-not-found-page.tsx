import { AlertCircle } from 'lucide-react';
import { ThemeToggle } from '../components/theme/theme-toggle';
import { Card, CardContent, CardDescription, CardHeader } from '../components/ui/card';

export function AudienceNotFoundPage() {
  return (
    <div className="min-h-dvh flex flex-col bg-background text-foreground">
      <header className="flex h-12 items-center justify-between border-b border-border px-4">
        <span className="text-xs font-semibold tracking-tight">Agora</span>
        <ThemeToggle />
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 items-center px-4 py-12">
        <Card className="w-full">
          <CardHeader className="[&_h1]:text-xl [&_h1]:font-bold [&_h1]:tracking-tight">
            <div className="mb-1 inline-flex h-8 w-8 items-center justify-center rounded-md bg-destructive/12 text-destructive">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
            </div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Status 404
            </span>
            <h1>Session not found</h1>
            <CardDescription>
              Check your session code or scan the QR code shown by the presenter.
            </CardDescription>
          </CardHeader>
          <CardContent className="[&_a]:inline-flex [&_a]:min-h-11 [&_a]:w-full [&_a]:items-center [&_a]:justify-center [&_a]:rounded-md [&_a]:bg-primary [&_a]:px-3.5 [&_a]:text-sm [&_a]:font-medium [&_a]:text-primary-foreground [&_a]:shadow-2xs [&_a:hover]:opacity-92">
            <a href="/">Join a live session</a>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
