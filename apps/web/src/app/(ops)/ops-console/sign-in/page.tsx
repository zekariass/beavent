import { SignInForm } from "./SignInForm";

export const metadata = { title: "Sign in · Beavent admin" };

/** A-00: a raised panel on the midnight surface, so staff know at once this is not the business console. */
export default function SignInPage() {
  return (
    <main className="flex flex-1 items-center justify-center bg-midnight px-4 py-16">
      <div className="flex w-full max-w-105 flex-col gap-4 rounded-xl bg-surface-raised p-8 text-fg">
        <h1 className="bv-type-title1">Beavent admin</h1>
        <SignInForm />
        <p className="bv-type-caption text-fg-muted">
          Platform staff only. Sign in with a code sent to your phone or email. Google sign-in is
          added when the Google client id is configured. Every action here is written to the audit
          log.
        </p>
      </div>
    </main>
  );
}
