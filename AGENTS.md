# Git Sync Rule

After completing any requested code change and verifying the relevant checks pass:

1. Run `git status` and ensure no `.env`, secret, credential, key, or unintended artifact is staged or untracked.
2. Stage the changed files (`git add <paths>` or `git add .` after verifying `git status`).
3. Commit with a clear conventional commit message (for example, `feat: ...`, `fix: ...`, `chore: ...`, `docs: ...`).
4. Push to the configured GitHub remote (`git push`).
5. Never force-push, rewrite published history, commit secrets, or push broken/failing work unless the user explicitly asks.
6. If `git push` fails (e.g., remote is ahead or authentication fails), stop and report the error clearly without bypassing it.
